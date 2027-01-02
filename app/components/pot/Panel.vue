<script setup lang="ts">
/**
 * 公費那張卡:剩多少、用掉多少、誰投入的,和三個入口(投入 / 退還 / 金流紀錄)。
 * 自動註冊名稱是 <PotPanel>。面板本身不在這裡,由父層開。
 *
 * 沒設公費時畫的是「怎麼設公費」—— 不給入口的話使用者不知道有這功能。
 */
import type { Member, PotCurrency, PotSummary } from '~~/shared/types';
import { CURRENCY_LABEL, formatMoney } from '~~/shared/money';
import { createReusableTemplate } from '@vueuse/core';

const props = defineProps<{
  tripId: string;
  pot: Member | null;
  potInfo: PotSummary | null;
  /** 幣別的排列順序(和上面的重點數字同一套) */
  currencies: PotCurrency[];
  people: Member[];
  memberName: (id: string) => string;
}>();

defineEmits<{ deposit: []; refund: []; log: [] }>();

// 主幣別和收合的幣別共用同一套明細
const [DefineDetail, Detail] = createReusableTemplate<{ row: PotCurrency }>();

const hasMoves = computed(() => !!props.potInfo?.by_currency.length);
const signed = (minor: number, currency: string) =>
  `${minor < 0 ? '-' : ''}${formatMoney(Math.abs(minor), currency)}`;

/** 進度條畫的是「投入的錢用掉了多少」,超支就整條滿 */
const usedPct = (r: PotCurrency) =>
  r.contributedMinor > 0 ? Math.min(100, Math.round((r.spentMinor / r.contributedMinor) * 100)) : 100;

/** 大家投一樣多是常態,那時一句話講完,不必展開 */
function contributionSummary(r: PotCurrency): string {
  const first = r.contributions[0];
  if (!first) return '誰投入的';
  return r.contributions.every(c => c.amountMinor === first.amountMinor)
    ? `${r.contributions.length} 人各投入 ${formatMoney(first.amountMinor, r.currency)}`
    : `誰投入的(${r.contributions.length} 人)`;
}
</script>

<template>
  <UiPanel v-if="pot" :title="pot.name">
    <template v-if="hasMoves" #action>
      <UiAppButton variant="link" size="sm" class="px-0" @click="$emit('log')">金流紀錄</UiAppButton>
    </template>

    <p v-if="!hasMoves" class="text-sm leading-relaxed text-muted-foreground">
      還沒有人投入公費。先記下每個人拿了多少錢出來,之後記帳時在「誰付的錢」點「{{ pot.name }}」,就會自動均分。
    </p>

    <DefineDetail v-slot="{ row }">
      <div class="tnum mt-1.5 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
        <span>已支出 {{ formatMoney(row.spentMinor, row.currency) }}</span>
        <span v-if="row.refundedMinor">已退還 {{ formatMoney(row.refundedMinor, row.currency) }}</span>
        <span class="ml-auto">投入 {{ formatMoney(row.contributedMinor, row.currency) }}</span>
      </div>
    </DefineDetail>

    <!-- 第一個幣別是主角;其他的各收成一行,卡片才不會長成兩倍 -->
    <div v-for="(row, i) in currencies" :key="row.currency" class="min-w-0" :class="i > 0 ? 'border-t pt-2' : ''">
      <template v-if="!i">
        <p class="text-xs text-muted-foreground">{{ CURRENCY_LABEL[row.currency] ?? row.currency }}剩餘</p>
        <p
          class="tnum text-[1.75rem] leading-tight font-bold break-words"
          :class="row.remainingMinor < 0 ? 'text-debit' : 'text-credit'"
        >{{ signed(row.remainingMinor, row.currency) }}</p>
        <div class="mt-2 h-2 overflow-hidden rounded-full bg-credit-soft" aria-hidden="true">
          <div
            class="h-full rounded-full" :class="row.remainingMinor < 0 ? 'bg-debit' : 'bg-credit'"
            :style="{ width: `${usedPct(row)}%` }"
          />
        </div>
        <Detail :row="row" />
      </template>

      <UiDisclosure v-if="i || row.contributions.length || row.refunds.length" :class="!i && 'mt-1'" trigger-class="min-h-11">
        <template #trigger>
          <span v-if="i" class="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm">
            <span>{{ CURRENCY_LABEL[row.currency] ?? row.currency }}剩</span>
            <span class="tnum font-bold break-words" :class="row.remainingMinor < 0 ? 'text-debit' : 'text-credit'">
              {{ signed(row.remainingMinor, row.currency) }}
            </span>
          </span>
          <span v-else class="min-w-0 text-sm break-words">{{ contributionSummary(row) }}</span>
        </template>

        <Detail v-if="i" :row="row" />
        <ul class="divide-y">
          <li v-for="c in row.contributions" :key="c.memberId" class="flex items-center justify-between gap-3 py-2 text-sm">
            <span class="min-w-0 truncate">{{ memberName(c.memberId) }}</span>
            <UiMoney :minor="c.amountMinor" :currency="row.currency" />
          </li>
        </ul>
        <template v-if="row.refunds.length">
          <h3 class="mt-2 text-xs font-semibold text-muted-foreground">已退還給</h3>
          <ul class="divide-y">
            <li v-for="r in row.refunds" :key="r.memberId" class="flex items-center justify-between gap-3 py-2 text-sm">
              <span class="min-w-0 truncate">{{ memberName(r.memberId) }}</span>
              <UiMoney :minor="r.amountMinor" :currency="row.currency" />
            </li>
          </ul>
        </template>
        <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
          剩餘 = 投入 − 公費付掉的 − 已退還。逐幣別分開算。
        </p>
      </UiDisclosure>

      <!-- 超支(付出去的比收進來的多,有人先墊了)放在收合外面:收起來的幣別也要看得到 -->
      <UiNotice v-if="row.remainingMinor < 0" variant="inline" tone="warn" class="mt-1.5">
        公費超支 —— 付出去的比投入的多,差額實際上是由付款的人先墊著。
      </UiNotice>
    </div>

    <div class="flex gap-2">
      <UiAppButton block icon="lucide:plus" :disabled="!people.length" @click="$emit('deposit')">
        投入公費
      </UiAppButton>
      <UiAppButton
        variant="outline" block icon="lucide:corner-down-left"
        :disabled="!people.length || !hasMoves"
        @click="$emit('refund')"
      >
        退還
      </UiAppButton>
    </div>
    <UiNotice v-if="!people.length" variant="inline" tone="warn">
      這趟只有公費、沒有其他成員,先去「成員」加人。
    </UiNotice>
  </UiPanel>

  <UiPanel v-else title="還沒有設公費">
    <p class="text-sm leading-relaxed text-muted-foreground">
      大家先各拿一筆錢出來放公費、吃飯門票直接從公費付的話,在「成員」頁建立公費,
      之後記帳時在「誰付的錢」點公費就會自動均分,這裡也會算出還剩多少、誰出了多少。
    </p>
    <UiAppButton variant="outline" class="self-start" icon="lucide:users" :to="`/t/${tripId}/members`">
      去建立公費
    </UiAppButton>
  </UiPanel>
</template>
