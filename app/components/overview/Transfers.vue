<script setup lang="ts">
/** 這樣轉就結清了。自動註冊名稱是 <OverviewTransfers>。只是預覽,記帳在結算頁。 */
import type { Transfer } from '~~/shared/types';
import { CURRENCY_LABEL } from '~~/shared/money';

const props = defineProps<{
  tripId: string;
  /** 逐幣別,已按要顯示的順序排好 */
  groups: Array<{ currency: string; transfers: Transfer[] }>;
  memberName: (id: string) => string;
  hasExpenses: boolean;
}>();

const LIMIT = 5;
const all = computed(() => props.groups.flatMap(g => g.transfers.map(t => ({ ...t, currency: g.currency }))));
const shown = computed(() => all.value.slice(0, LIMIT));

/** 「另有台幣 3 筆」 */
const rest = computed(() => {
  const count = new Map<string, number>();
  for (const t of all.value.slice(LIMIT)) count.set(t.currency, (count.get(t.currency) ?? 0) + 1);
  return [...count].map(([c, n]) => `${CURRENCY_LABEL[c] ?? c} ${n} 筆`).join('、');
});
</script>

<template>
  <UiPanel title="這樣轉就結清了" grow>
    <template #action>
      <UiAppButton variant="link" size="sm" class="px-0" :to="`/t/${tripId}/settle`">去結算</UiAppButton>
    </template>

    <p v-if="!all.length" class="text-sm text-muted-foreground">
      {{ hasExpenses ? '都結清了,沒有人需要轉帳。' : '還沒有帳可以結。' }}
    </p>
    <ul v-else class="divide-y border-t">
      <li
        v-for="t in shown" :key="`${t.currency}:${t.from}:${t.to}`"
        class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-2 text-sm"
      >
        <span class="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <span class="min-w-0 break-words">{{ memberName(t.from) }}</span>
          <span aria-hidden="true">→</span><span class="sr-only">給</span>
          <span class="min-w-0 break-words">{{ memberName(t.to) }}</span>
        </span>
        <UiMoney :minor="t.amountMinor" :currency="t.currency" class="ml-auto" />
      </li>
    </ul>
    <p v-if="rest" class="text-xs text-muted-foreground">另有{{ rest }}</p>
  </UiPanel>
</template>
