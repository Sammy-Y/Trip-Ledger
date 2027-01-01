<script setup lang="ts">
/**
 * 一塊錢包(一個人、一個幣別)。自動註冊名稱是 <FxWalletBlock>。
 *
 * 預設只露出「還剩」和「盤點」:旅途中打開來就是為了看這個數字,
 * 明細是對不上的時候才需要,收起來才不會把它擠掉。
 */
import type { WalletCurrency } from '~~/shared/types';
import { CURRENCY_LABEL, exchangeRate, formatMoney, formatRate } from '~~/shared/money';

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
</script>

<template>
  <div class="min-w-0 rounded-xl bg-muted p-3">
    <!-- 允許換行:窄螢幕上金額很長時,讓按鈕掉到下一行而不是把數字擠出去 -->
    <div class="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
      <div class="min-w-0">
        <p class="text-xs font-semibold">
          還剩{{ currencyName }}
        </p>
        <UiMoney
          :minor="row.remainingMinor"
          :currency="row.currency"
          size="lg"
          :class="row.remainingMinor < 0 ? 'text-debit' : 'text-credit'"
        />
      </div>
      <UiAppButton
        variant="outline" size="sm" icon="lucide:calculator" class="ml-auto"
        :aria-label="`盤點 ${name} 的${currencyName}`"
        @click="emit('reconcile')"
      >
        盤點
      </UiAppButton>
    </div>

    <!--
      負數只警告不阻擋:最常見的原因是在當地 ATM 提過款還沒記,
      而那是「少記了一筆」而不是「記錯了」。擋下來只會讓人沒辦法繼續記帳。
    -->
    <UiNotice v-if="row.remainingMinor < 0" variant="inline" tone="warn" class="mt-1.5">
      花掉的比換到的多 —— 通常是在當地 ATM 提過款、或有人先幫你墊了現金還沒記進來。
      補記一筆換匯就會歸位。
    </UiNotice>

    <UiDisclosure class="mt-2 border-t pt-1" trigger-class="min-h-11">
      <template #trigger>
        <span class="text-sm font-medium"><span class="sr-only">{{ name }} 的{{ currencyName }}</span>明細</span>
      </template>
      <!-- 換到多少(以及它實際花了多少台幣、平均匯率多少) -->
      <div class="flex flex-wrap items-baseline justify-between gap-x-3">
        <span class="text-xs font-semibold">
          換到的{{ currencyName }}
        </span>
        <UiMoney :minor="row.exchangedInMinor" :currency="row.currency" />
      </div>
      <p v-if="costText" class="tnum mt-0.5 text-xs break-words text-muted-foreground">
        {{ costText }}
      </p>

      <dl class="mt-2 space-y-1">
        <div v-for="line in lines" :key="line.key" class="flex items-baseline justify-between gap-3">
          <dt class="min-w-0 truncate text-xs text-muted-foreground">
            {{ line.label }}
          </dt>
          <dd class="tnum shrink-0 text-xs">
            {{ line.sign }}{{ formatMoney(line.minor, row.currency) }}
          </dd>
        </div>
      </dl>
    </UiDisclosure>
  </div>
</template>
