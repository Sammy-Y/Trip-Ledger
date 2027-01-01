<script setup lang="ts">
/**
 * 「我的現金還剩」—— 首頁的一行摘要,點了到總覽的錢包區。自動註冊名稱是 <FxMyCashCard>。
 * 逐幣別各一個數字,絕不相加。
 */
import type { WalletCurrency } from '~~/shared/types';
import { CURRENCY_LABEL, formatMoney } from '~~/shared/money';

const props = defineProps<{
  tripId: string;
  /** 「我」的 WalletSummary.by_currency */
  rows: WalletCurrency[];
}>();

/** 整張卡是一個連結,讀螢幕的人要聽到一句完整的話,而不是一串黏在一起的數字 */
const ariaLabel = computed(() => {
  const amounts = props.rows.map((r) => {
    const sign = r.remainingMinor < 0 ? '負 ' : '';
    return `${CURRENCY_LABEL[r.currency] ?? r.currency} ${sign}${formatMoney(Math.abs(r.remainingMinor), r.currency)}`;
  });
  return `我的現金還剩 ${amounts.join('、')},查看錢包`;
});
</script>

<template>
  <NuxtLink
    :to="{ path: `/t/${tripId}/overview`, hash: '#wallet' }"
    :aria-label="ariaLabel"
    class="block rounded-2xl transition active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
  >
    <ScCard class="flex min-h-14 items-center gap-2 px-4 py-2 md:px-5.5">
      <!-- 放不下時金額整組換到下一行,不擠壓也不截斷數字 -->
      <div class="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <span class="text-sm font-semibold">我的現金還剩</span>
        <span class="ml-auto flex min-w-0 flex-wrap items-baseline justify-end gap-x-3">
          <UiMoney
            v-for="r in rows"
            :key="r.currency"
            :minor="r.remainingMinor"
            :currency="r.currency"
            size="lg"
            :class="r.remainingMinor < 0 ? 'text-debit' : ''"
          />
        </span>
      </div>
      <Icon name="lucide:chevron-right" size="1rem" class="shrink-0 text-muted-foreground" aria-hidden="true" />
    </ScCard>
  </NuxtLink>
</template>
