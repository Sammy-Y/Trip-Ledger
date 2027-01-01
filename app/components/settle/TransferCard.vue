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
  <!-- 放不下時按鈕換到下一行靠右(320 寬的七位數金額) -->
  <article class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border bg-card px-4 py-3 lg:rounded-xl lg:px-3.5" :aria-label="summary">
    <div class="min-w-0 flex-1 basis-32">
      <p class="text-sm leading-snug break-words text-muted-foreground">
        {{ fromName }}
        <span aria-hidden="true">→</span><span class="sr-only">給</span>
        {{ toName }}
      </p>
      <p class="tnum mt-0.5 text-xl leading-tight font-bold whitespace-nowrap">
        {{ formatMoney(amountMinor, currency) }}
      </p>
    </div>

    <!-- 列表裡每張卡都有一顆,所以用 outline,不搶主要動作 -->
    <UiAppButton
      variant="outline"
      size="sm"
      class="ml-auto min-h-11 shrink-0 text-primary"
      :loading="loading"
      :disabled="disabled"
      @click="emit('settle')"
    >
      標記已還款
    </UiAppButton>
  </article>
</template>
