<script setup lang="ts">
/**
 * 一塊錢包(一個人、一個幣別)。自動註冊名稱是 <FxWalletBlock>。
 *
 * 大字是「還剩」:旅途中打開來就是為了看這個數字。
 * 底下一行算式交代它怎麼來的,對不上的時候不必再點開。
 */
import type { WalletCurrency } from '~~/shared/types';
import { CURRENCY_LABEL, exchangeRate, formatMinor, formatMoney, formatRate } from '~~/shared/money';

const props = defineProps<{
  row: WalletCurrency;
  /** 錢包是誰的。畫面上標題已經有了,這裡只用在按鈕的無障礙名稱 */
  name: string;
  /** 公費的名字,用在「投入公費」那一列的標籤。沒設公費時是 null */
  potName: string | null;
}>();

const emit = defineEmits<{ reconcile: [] }>();

const currencyName = computed(() => CURRENCY_LABEL[props.row.currency] ?? props.row.currency);

/**
 * 加權平均匯率。付出的幣別只有一種時才算得出來 ——
 * 一個錢包同時用台幣和美金換進來的話,「平均匯率」是哪一個幣別的平均?
 * 沒有答案,所以回 null 而不是硬算一個看起來像數字的東西。
 *
 * 算的是 Σ付出 ÷ Σ換到,不是把每筆的匯率再平均
 * (那個會得到 0.2075 而正確答案是 0.2067,推導見 schema.sql 的 fx_exchanges)。
 */
const avgRate = computed(() => {
  const row = props.row;
  if (row.costs.length !== 1) return null;
  const paid = row.costs[0]!;
  return exchangeRate(row.exchangedInMinor, row.currency, paid.amountMinor, paid.currency);
});

/** 「NT$3,100 · 平均 0.2067」。多種付出幣別時只列金額,不講平均。 */
const costText = computed(() => {
  if (!props.row.costs.length) return '';
  const amounts = props.row.costs.map(c => formatMoney(c.amountMinor, c.currency)).join(' + ');
  return avgRate.value == null ? amounts : `${amounts} · 平均 ${formatRate(avgRate.value)}`;
});

/**
 * 「離手 / 收到」的明細。
 *
 * 前兩列(自己花、投入公費)**一律顯示,即使是 0** —— 它們是主要內容,
 * 忽隱忽現的話使用者每次看到的版面都不一樣,而且 0 本身是有意義的答案
 * (「我還沒開始花」)。後面三列只在非 0 時出現:多數旅程根本不會用到。
 */
const lines = computed(() => {
  const row = props.row;
  const potLabel = props.potName ? `投入${props.potName}` : '投入公費';
  const out: Array<{ key: string; label: string; minor: number; sign: '-' | '+' }> = [
    { key: 'cash', label: '自己花', minor: row.cashSpentMinor, sign: '-' },
    { key: 'pot', label: potLabel, minor: row.potContributedMinor, sign: '-' },
  ];
  // 拿這個幣別再去換別的:換回台幣、當地 ATM 用日幣現金換……都是這一種。
  // 漏掉它的症狀正好是這個功能最不能出的錯:把日幣換回台幣之後,
  // 錢包還說你手上有那筆錢。
  if (row.exchangedOutMinor) {
    out.push({ key: 'out', label: '換成其他幣別', minor: row.exchangedOutMinor, sign: '-' });
  }
  if (row.repaidOutMinor) {
    out.push({ key: 'repaid', label: '還款付出', minor: row.repaidOutMinor, sign: '-' });
  }
  if (row.receivedInMinor) {
    out.push({ key: 'received', label: '收到還款 / 退還', minor: row.receivedInMinor, sign: '+' });
  }
  return out;
});
/** 「換到 50,000 − 自己花 12,600 − 投入公費 20,000」。幣別上面已經講了,這裡只放數字 */
const formula = computed(() => [
  `換到 ${formatMinor(props.row.exchangedInMinor, props.row.currency)}`,
  ...lines.value.map(l => `${l.sign === '-' ? '−' : '+'} ${l.label} ${formatMinor(l.minor, props.row.currency)}`),
]);
</script>

<template>
  <div class="min-w-0">
    <p class="text-xs text-muted-foreground">還剩{{ currencyName }}</p>
    <p
      class="tnum text-[1.75rem] leading-tight font-bold break-words"
      :class="row.remainingMinor < 0 ? 'text-debit' : 'text-foreground'"
    >{{ row.remainingMinor < 0 ? '-' : '' }}{{ formatMoney(Math.abs(row.remainingMinor), row.currency) }}</p>

    <!-- 每一項整組換行,「− 自己花」不會和它的數字分家 -->
    <p class="tnum mt-1 flex flex-wrap gap-x-1 text-xs leading-relaxed text-muted-foreground">
      <span v-for="part in formula" :key="part">{{ part }}</span>
    </p>
    <p v-if="costText" class="tnum text-xs leading-relaxed break-words text-muted-foreground">
      付了 {{ costText }}
    </p>

    <!--
      負數只警告不阻擋:最常見的原因是在當地 ATM 提過款還沒記,
      而那是「少記了一筆」而不是「記錯了」。擋下來只會讓人沒辦法繼續記帳。
    -->
    <UiNotice v-if="row.remainingMinor < 0" variant="inline" tone="warn" class="mt-1.5">
      花掉的比換到的多 —— 通常是在當地 ATM 提過款、或有人先幫你墊了現金還沒記進來。
      補記一筆換匯就會歸位。
    </UiNotice>

    <div class="flex flex-wrap items-center gap-x-4">
      <span class="flex flex-wrap items-center gap-x-1.5">
        <span class="text-xs text-muted-foreground">和實際數的不一樣?</span>
        <UiAppButton
          variant="link" size="sm" class="px-0"
          :aria-label="`盤點 ${name} 的${currencyName}`"
          @click="emit('reconcile')"
        >
          盤點
        </UiAppButton>
      </span>
      <slot name="actions" />
    </div>
  </div>
</template>
