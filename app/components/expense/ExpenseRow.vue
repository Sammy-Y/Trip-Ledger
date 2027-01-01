<script setup lang="ts">
import type { Expense } from '~~/shared/types';
import { isPlaceholderDescription } from '~/lib/expense';

/**
 * 支出列表的一列,點了看明細(手機是底部面板,電腦版是右欄)。
 *
 * 一列要在一眼之內回答:買了什麼、多少錢、哪天、怎麼付的、共同還是個人、誰墊的。
 * 幾個人分攤、每人多少放在明細裡。
 */
const props = withDefaults(defineProps<{
  expense: Expense;
  /** member_id -> 名字。由 useTrip 的 memberMap 傳進來,不要每列自己查 API */
  names: Map<string, string>;
  /** 公費的 member_id。這趟沒設公費時是 null */
  potId?: string | null;
  /** 右欄正在看的那一筆 */
  selected?: boolean;
  /**
   * 這筆被蓋章的那次結算是第幾次。expenses 端點只給 settlement_round_id,
   * seq 要另外查結算歷史,所以由列表頁查好傳進來(拿不到就只說「已結算」)。
   */
  roundSeq?: number | null;
}>(), {
  potId: null,
  selected: false,
  roundSeq: null,
});

defineEmits<{ open: [] }>();

/** 記帳時沒填說明、由前端代填的「未命名 HH:mm」 */
const needsDescription = computed(() => isPlaceholderDescription(props.expense.description));

const payerText = computed(() => {
  const list = props.expense.payers ?? [];
  if (!list.length) return '未記付款人';
  if (list.length > 1) return `${list.length} 人墊付`;
  const id = list[0]!.member_id;
  return id === props.potId ? '公費付' : `${props.names.get(id) ?? '未知成員'} 付`;
});

/** spent_at 是 'YYYY-MM-DD',直接切字串,不經過 Date 免掉時區偏移 */
const day = computed(() => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(props.expense.spent_at ?? '');
  return m ? `${Number(m[1])}/${Number(m[2])}` : props.expense.spent_at;
});

/** 付款人以外的短欄位:各自不斷行,換行只發生在欄位之間 */
const metaParts = computed(() => [
  day.value,
  props.expense.payment_method === 'card' ? '刷卡' : '現金',
  props.expense.kind === 'personal' ? '個人' : '共同',
]);

/**
 * 鎖的無障礙名稱 / tooltip。
 *
 * 「已結算」三個字是有語意的 —— 它回答的是「為什麼這筆不能改」,
 * 換成純圖示就把那句話弄丟了。所以圖示一定要帶名稱,
 * 而完整的說明(第幾次、怎麼解鎖)在 ExpenseDetail 裡。
 */
const settledLabel = computed(() => (
  props.roundSeq
    ? `已列入第 ${props.roundSeq} 次結算,不能修改或刪除`
    : '已列入結算,不能修改或刪除'
));
</script>

<template>
  <button
    type="button"
    class="flex min-h-15 w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-muted max-[359px]:gap-2 max-[359px]:px-1 motion-reduce:transition-none"
    :class="selected && 'bg-primary-soft hover:bg-primary-soft'"
    :aria-current="selected ? 'true' : undefined"
    @click="$emit('open')"
  >
    <!--
      已列入結算回合的標記疊在分類方塊右下角:不佔寬度,沒蓋章的列也不會位移。
      文案刻意不寫「已結清」:章是蓋在支出上,而債是由那個回合的轉帳「整批」清掉的。
    -->
    <span class="relative shrink-0">
      <ExpenseCategoryTag :category="expense.category" />
      <span
        v-if="expense.settlement_round_id"
        class="absolute -right-1 -bottom-1 grid size-[0.9375rem] place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-card"
        role="img"
        :aria-label="settledLabel"
        :title="settledLabel"
      >
        <Icon name="lucide:lock" size="0.5625rem" />
      </span>
    </span>

    <span class="min-w-0 flex-1">
      <span
        class="block truncate text-[0.9375rem] leading-snug font-medium"
        :class="needsDescription ? 'text-muted-foreground' : 'text-foreground'"
        :title="expense.description"
      >
        {{ expense.description || '未填說明' }}
      </span>
      <!--
        放不下就換行,不截斷:付款人在最後面,截掉就不知道誰墊的。
        「待補說明」放這一行,說明才拿得到整行寬度。
      -->
      <span class="tnum mt-0.5 block text-xs leading-snug text-muted-foreground" :class="selected && 'text-primary-soft-foreground'">
        <ScBadge v-if="needsDescription" variant="outline" class="mr-1 text-muted-foreground">待補說明</ScBadge>
        <template v-for="part in metaParts" :key="part"><span class="whitespace-nowrap">{{ part }} ·</span>{{ ' ' }}</template>
        <span class="break-words [word-break:keep-all]">{{ payerText }}</span>
      </span>
    </span>

    <UiMoney :minor="expense.amount_minor" :currency="expense.currency" class="shrink-0" />
  </button>
</template>
