<script setup lang="ts">
import { formatMoney } from '~~/shared/money';

/**
 * 一筆轉帳建議:「民 → 喧 ¥4,415」。自動註冊名稱是 <SettleTransferCard>
 * (元件放在 components/settle/ 底下,Nuxt 會加路徑前綴)。
 *
 * 刻意只收「名字」而不是 member_id:轉 id → 名字是 useTrip 的責任,
 * 這個元件保持純顯示,才能在任何列表裡重複使用、也好測。
 *
 * 「標記已還款」只 emit 事件,實際打 API / 確認對話框由頁面負責 ——
 * 寫入操作集中在一處才不會有兩個地方各自送出。
 */
const props = withDefaults(defineProps<{
  /** 付款方(欠錢的人)的名字 */
  fromName: string;
  /** 收款方(墊錢的人)的名字 */
  toName: string;
  /** 最小單位整數。直接用 balance 給的 amountMinor,不要先除以 100 */
  amountMinor: number;
  /** 這個區塊的幣別。日幣台幣分開結算,絕不相加 */
  currency: string;
  /** 這筆正在送出 */
  loading?: boolean;
  /** 別筆正在送出時鎖住,避免同時記兩筆還款 */
  disabled?: boolean;
}>(), {
  loading: false,
  disabled: false,
});

const emit = defineEmits<{
  /** 使用者按下「標記已還款」。頁面接手做確認與 POST /settlements */
  settle: [];
}>();

/** 給讀螢幕的人一句完整的話,而不是散落的三個欄位 */
const summary = computed(
  () => `${props.fromName} 要給 ${props.toName} ${formatMoney(props.amountMinor, props.currency)}`,
);
</script>

<template>
  <article class="flex flex-col rounded-2xl border bg-card p-4" :aria-label="summary">
    <!-- 誰給誰。付款方紅(應付)、收款方綠(應收),和下面每人淨額的顏色語意一致 -->
    <div class="flex items-center gap-2">
      <div class="flex min-w-0 flex-1 items-center gap-2.5">
        <UiPersonAvatar :name="fromName" tone="debit" />
        <div class="min-w-0">
          <p class="truncate text-sm leading-tight font-medium">{{ fromName }}</p>
          <p class="mt-1 text-xs leading-none text-muted-foreground">付款</p>
        </div>
      </div>

      <Icon name="lucide:arrow-right" size="16" class="shrink-0 text-muted-foreground" aria-hidden="true" />

      <div class="flex min-w-0 flex-1 items-center justify-end gap-2.5">
        <div class="min-w-0 text-right">
          <p class="truncate text-sm leading-tight font-medium">{{ toName }}</p>
          <p class="mt-1 text-xs leading-none text-muted-foreground">收款</p>
        </div>
        <UiPersonAvatar :name="toName" tone="credit" />
      </div>
    </div>

    <!-- 金額。右對齊 + .tnum(UiMoney 內建),卡片並排時數字才不會跳動 -->
    <div class="mt-3.5 flex items-baseline justify-between gap-3 border-t pt-3.5">
      <span class="text-xs text-muted-foreground">轉帳金額</span>
      <UiMoney :minor="amountMinor" :currency="currency" size="lg" />
    </div>

    <!-- 列表裡每張卡都有一顆,所以用 outline,不搶主要動作 -->
    <UiAppButton
      class="mt-3.5"
      variant="outline"
      block
      icon="lucide:check"
      :loading="loading"
      :disabled="disabled"
      @click="emit('settle')"
    >
      標記已還款
    </UiAppButton>
  </article>
</template>
