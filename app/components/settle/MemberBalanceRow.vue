<script setup lang="ts">
import { formatMoney } from '~~/shared/money';

/**
 * 某個幣別裡「一個人的淨額」一列。自動註冊名稱是 <SettleMemberBalanceRow>。
 *
 * 淨額語意(分帳的核心):
 *   > 0 = 應收,他先墊了錢,別人要還他 → credit(綠)
 *   < 0 = 應付,他要還別人            → debit(紅)
 *   = 0 = 已結清                     → 灰
 * 手機上寬度有限,正負號改用「應收 / 應付」兩個字講,比 +/- 好懂。
 *
 * bar(只在電腦版畫)是相對長度(ratio),以該幣別最大絕對值為 100%:
 * 向右綠 = 應收、向左紅 = 應付,一眼就能看出誰墊得最多。
 *
 * ⚠️ **公費不會用這個元件。** 它不是人,「應收 / 應付」的語意套在它身上是錯的
 * (它根本不在淨額裡),所以結算頁把它改成卡片上方單獨一行的現況 ——
 * 同一欄擺兩種意義的數字是使用者看不懂的主因。
 *
 * 而且公費**不會影響這裡的文案**:它完全不進結算的算術(兩本分開的帳,
 * 見 server/utils/ledger.ts),所以這一列的對象一定是另一個真人。
 * 曾經有一版讓投入進淨額,那時「還他錢的人」可能是信封,文案得跟著繞 ——
 * 現在不必了。
 */
const props = withDefaults(defineProps<{
  /** 成員名字(頁面用 useTrip 的 memberName 轉好再傳進來) */
  name: string;
  /** 最小單位整數的淨額。>0 應收 <0 應付 */
  netMinor: number;
  /** 這個區塊的幣別 */
  currency: string;
  /** 0..1,相對於同幣別最大絕對淨額。0 或不給就不畫 bar */
  ratio?: number;
}>(), {
  ratio: 0,
});

const state = computed<'credit' | 'debit' | 'zero'>(() => {
  if (props.netMinor > 0) return 'credit';
  if (props.netMinor < 0) return 'debit';
  return 'zero';
});

const stateLabel = computed(() => ({
  credit: '應收',
  debit: '應付',
  zero: '已結清',
}[state.value]));

/** bar 的半邊寬度(%)。中線是 0,所以單邊最多 50% */
const barWidth = computed(() => {
  const r = Number.isFinite(props.ratio) ? Math.min(Math.max(props.ratio, 0), 1) : 0;
  return r * 50;
});
const showBar = computed(() => barWidth.value > 0 && state.value !== 'zero');

const rowLabel = computed(() => {
  const amount = formatMoney(Math.abs(props.netMinor), props.currency);
  if (state.value === 'credit') return `${props.name} 應收 ${amount}`;
  if (state.value === 'debit') return `${props.name} 應付 ${amount}`;
  return `${props.name} 已結清`;
});
</script>

<template>
  <div class="py-1.5" role="group" :aria-label="rowLabel">
    <!-- 名字太長就折行,金額整組掉到下一行靠右,不截斷 -->
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
      <span class="min-w-0 break-words">{{ name }}</span>
      <span
        class="tnum ml-auto font-semibold whitespace-nowrap"
        :class="state === 'credit' ? 'text-credit' : state === 'debit' ? 'text-debit' : 'text-muted-foreground'"
      >{{ stateLabel }} {{ formatMoney(Math.abs(netMinor), currency) }}</span>
    </div>

    <!-- 相對長度 bar。中線 = 0,右綠應收 / 左紅應付 -->
    <div v-if="showBar" class="relative mt-1.5 h-1 rounded-full bg-muted max-lg:hidden" aria-hidden="true">
      <span class="absolute inset-y-0 left-1/2 w-px bg-border" />
      <span
        class="absolute inset-y-0 rounded-full"
        :class="state === 'credit' ? 'left-1/2 bg-credit' : 'right-1/2 bg-debit'"
        :style="{ width: `${barWidth}%` }"
      />
    </div>
  </div>
</template>
