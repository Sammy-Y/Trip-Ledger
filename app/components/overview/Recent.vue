<script setup lang="ts">
/** 最近的支出(電腦版中欄)。自動註冊名稱是 <OverviewRecent>。 */
import type { Expense } from '~~/shared/types';

defineProps<{
  tripId: string;
  /** 已經排好、切好的最近幾筆 */
  items: Expense[];
  total: number;
}>();

/** spent_at 是 'YYYY-MM-DD',直接切字串,不經過 Date 免掉時區偏移 */
const day = (raw: string) => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(raw ?? '');
  return m ? `${Number(m[1])}/${Number(m[2])}` : raw;
};
</script>

<template>
  <UiPanel title="最近的支出" grow>
    <template v-if="total" #action>
      <UiAppButton variant="link" size="sm" class="px-0" :to="`/t/${tripId}`">看全部 {{ total }} 筆</UiAppButton>
    </template>

    <UiEmptyState
      v-if="!items.length" dense icon="lucide:receipt" title="還沒有任何花費"
      description="付完錢順手記一筆,這裡就看得到。"
    >
      <UiAppButton variant="outline" :to="`/t/${tripId}/new`" icon="lucide:plus">記一筆</UiAppButton>
    </UiEmptyState>

    <ul v-else class="divide-y border-t">
      <li v-for="e in items" :key="e.id" class="flex min-w-0 items-center gap-3 py-2.5">
        <ExpenseCategoryTag :category="e.category" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-[0.9375rem] font-medium" :title="e.description">{{ e.description || '未填說明' }}</p>
          <p class="tnum text-xs text-muted-foreground">
            {{ day(e.spent_at) }} · {{ e.payment_method === 'card' ? '刷卡' : '現金' }} · {{ e.kind === 'personal' ? '個人' : '共同' }}
          </p>
        </div>
        <UiMoney :minor="e.amount_minor" :currency="e.currency" />
      </li>
    </ul>
  </UiPanel>
</template>
