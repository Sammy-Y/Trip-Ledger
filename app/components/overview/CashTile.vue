<script setup lang="ts">
/**
 * 重點數字的「現金還剩」那一格:每個有錢包的人各剩多少。自動註冊名稱是 <OverviewCashTile>。
 *
 * - 電腦版一個人:和其他格一樣的大字,副行寫是誰的。
 * - 電腦版兩人以上:最多三行、一個幣別一行(透支的排前面),其餘到錢包區看。
 *   四格齊高,所以這格不能跟著人數長高。
 * - 手機:只有一行,放不下每個人,所以兩人以上是「看 N 人」的入口,有人透支時直接講。
 * 逐幣別各一個數字,絕不相加。
 */
import type { WalletCurrency, WalletSummary } from '~~/shared/types';
import { formatMoney } from '~~/shared/money';

const props = defineProps<{
  tripId: string;
  /** balance.wallets。完全沒有換匯紀錄時是空陣列 */
  wallets: WalletSummary[];
  hasPeople: boolean;
  /** 手機三格並排的小號 */
  compact: boolean;
  /** 幣別的排列順序,和總覽其他地方一致 */
  compareCurrency: (a: string, b: string) => number;
}>();

const emit = defineEmits<{ open: [] }>();

const LINES = 3;

/** 整數金額不拖 .00;負號放在幣別符號前面,\u2060 讓兩者不會拆成兩行 */
const money = (row: WalletCurrency) =>
  `${row.remainingMinor < 0 ? '-\u2060' : ''}${formatMoney(Math.abs(row.remainingMinor), row.currency).replace(/\.00$/, '')}`;

const overdrawn = (w: WalletSummary) => w.by_currency.some(c => c.remainingMinor < 0);
const overdrawnCount = computed(() => props.wallets.filter(overdrawn).length);

/** 透支的人排前面,其餘照原順序(sort 是穩定的) */
const people = computed(() => [...props.wallets]
  .sort((a, b) => Number(overdrawn(b)) - Number(overdrawn(a)))
  .map(w => ({
    ...w,
    by_currency: [...w.by_currency].sort((a, b) => props.compareCurrency(a.currency, b.currency)),
  })));

/** 放得進三行的那幾位;第一位一定列 */
const listed = computed(() => {
  let lines = 0;
  return people.value.filter((w, i) => (lines += w.by_currency.length) <= LINES || !i);
});

/** 只有一個人時的大字:透支的幣別優先(一定要看得到),再來是還有錢的那個 */
const singleRows = computed(() => {
  const weight = (r: WalletCurrency) => (r.remainingMinor < 0 ? 0 : r.remainingMinor > 0 ? 1 : 2);
  return [...(people.value[0]?.by_currency ?? [])].sort((a, b) => weight(a) - weight(b));
});

const action = computed(() => (props.hasPeople
  ? { onClick: (): void => emit('open') }
  : { to: `/t/${props.tripId}/members` }));
</script>

<template>
  <button
    v-if="!compact && people.length > 1"
    type="button"
    class="flex min-w-0 cursor-pointer flex-col items-stretch justify-start gap-1 rounded-2xl border bg-card p-4 text-left outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.98] motion-reduce:transition-none md:px-5 md:pt-4.5 md:pb-3"
    @click="emit('open')"
  >
    <span class="flex flex-wrap items-baseline justify-between gap-x-2 text-[0.8125rem] leading-snug">
      <span class="text-muted-foreground">現金還剩</span>
      <!-- 放在標題那一行,不另外佔高度 -->
      <span v-if="people.length > listed.length" class="font-semibold text-primary">看全部 {{ people.length }} 人</span>
    </span>
    <span class="flex flex-col gap-0.5">
      <span v-for="w in listed" :key="w.memberId" class="flex items-baseline gap-2 leading-[1.2]">
        <span class="min-w-0 flex-1 truncate text-[0.8125rem]">{{ w.name }}</span>
        <span class="flex shrink-0 flex-col items-end">
          <span
            v-for="row in w.by_currency" :key="row.currency"
            class="tnum text-sm font-bold whitespace-nowrap"
            :class="row.remainingMinor < 0 && 'text-debit'"
          >{{ money(row) }}</span>
        </span>
      </span>
    </span>
  </button>

  <UiStatTile v-else :compact="compact" label="現金還剩" v-bind="action">
    <span v-if="!hasPeople" class="text-muted-foreground">—</span>
    <span v-else-if="!people.length" class="text-muted-foreground" :class="!compact && 'text-xl'">還沒換匯</span>
    <template v-else-if="people.length > 1">
      <span v-if="overdrawnCount" class="text-debit">{{ overdrawnCount }} 人透支</span>
      <span v-else class="text-primary">看 {{ people.length }} 人</span>
    </template>
    <OverviewAmount v-else-if="singleRows[0]" :text="money(singleRows[0])" />
    <template v-if="!compact" #sub>
      <template v-if="!hasPeople">先去「成員」加人</template>
      <template v-else-if="!people.length">記下換了多少,就算得出剩多少</template>
      <template v-else>
        {{ people[0]!.name }}<template v-if="singleRows.length > 1"> · 另有 <template v-for="(row, i) in singleRows.slice(1)" :key="row.currency">{{ i ? '、' : '' }}<span class="whitespace-nowrap" :class="row.remainingMinor < 0 && 'text-debit'">{{ money(row) }}</span></template></template>
      </template>
    </template>
  </UiStatTile>
</template>
