<script setup lang="ts">
import { formatMoney } from '~~/shared/money';
import { toLocalDate } from '~/lib/date';

/**
 * 「已還款紀錄」:手動按「標記已還款」記下的那些。自動註冊名稱是 <SettleRepaymentList>。
 *
 * 只顯示與 emit;抓資料、確認、DELETE 都在頁面 —— 寫入集中一處。
 */
interface Repayment {
  id: string;
  from_member: string;
  to_member: string;
  currency: string;
  amount_minor: number;
  settled_at: string;
  note: string | null;
}

const props = withDefaults(defineProps<{
  settlements: Repayment[];
  /** member_id -> 名字 */
  names: Map<string, string>;
  error?: string | null;
  /** 正在重新載入 */
  retrying?: boolean;
  /** 有寫入正在進行 → 鎖住取消 */
  disabled?: boolean;
}>(), {
  error: null,
  retrying: false,
  disabled: false,
});

const emit = defineEmits<{
  cancel: [settlement: Repayment];
  retry: [];
}>();

/** 次要的紀錄,收著只露筆數,不和轉帳清單搶版面 */
const open = ref(false);

/** settled_at 是 UTC 但沒有 Z,不補的話會被當成當地時間 */
function dayText(raw: string): string {
  const d = new Date(`${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? raw : toLocalDate(d);
}

const rows = computed(() => props.settlements.map((s) => {
  const from = props.names.get(s.from_member) ?? '未知成員';
  const to = props.names.get(s.to_member) ?? '未知成員';
  return {
    raw: s,
    from,
    to,
    day: dayText(s.settled_at),
    cancelLabel: `取消還款:${from} → ${to} ${formatMoney(s.amount_minor, s.currency)}`,
  };
}));
</script>

<template>
  <section v-if="rows.length || error" class="flex min-w-0 flex-col gap-2.5" aria-label="已還款紀錄">
    <!-- 重抓失敗時頁面會留著上一次的清單,要講清楚那不是最新的 -->
    <UiNotice v-if="error" tone="debit" :title="rows.length ? '已還款紀錄重新載入失敗' : '載不到已還款紀錄'">
      {{ error }}<template v-if="rows.length">(下面是上一次拿到的清單)</template>
      <template #action>
        <UiAppButton size="sm" variant="outline" icon="lucide:rotate-cw" :loading="retrying" @click="emit('retry')">
          再試一次
        </UiAppButton>
      </template>
    </UiNotice>

    <ScCard v-if="rows.length" class="flex-1 overflow-hidden rounded-2xl">
      <UiDisclosure
        v-model:open="open"
        as="h2"
        trigger-class="min-h-14 px-4 py-3 hover:bg-muted focus-visible:ring-inset md:px-5.5"
        content-class="border-t"
      >
        <template #trigger>
          <span class="text-base font-bold">已還款紀錄</span>
        </template>
        <template #meta>
          <span class="tnum">{{ rows.length }}</span> 筆
        </template>

        <ul class="divide-y">
          <li v-for="r in rows" :key="r.raw.id" class="px-4 py-2 md:px-5.5">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p class="min-w-0 flex-auto text-sm font-medium break-words">
                {{ r.from }}
                <Icon name="lucide:arrow-right" size="0.875rem" class="mx-0.5 inline align-[-0.15em] text-muted-foreground" aria-hidden="true" />
                <span class="sr-only">還給</span>
                {{ r.to }}
              </p>
              <UiMoney :minor="r.raw.amount_minor" :currency="r.raw.currency" with-label class="ml-auto shrink-0" />
            </div>
            <div class="flex items-center justify-between gap-3">
              <p class="min-w-0 text-xs leading-relaxed break-words text-muted-foreground">
                <span class="tnum">{{ r.day }}</span><template v-if="r.raw.note"> · {{ r.raw.note }}</template>
              </p>
              <UiAppButton
                variant="plain-destructive"
                size="sm"
                class="-mr-2.5 shrink-0"
                :aria-label="r.cancelLabel"
                :disabled="disabled"
                @click="emit('cancel', r.raw)"
              >
                取消
              </UiAppButton>
            </div>
          </li>
        </ul>
      </UiDisclosure>
    </ScCard>
  </section>
</template>
