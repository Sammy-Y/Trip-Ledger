<script setup lang="ts">
import type { Expense } from '~~/shared/types';
import { isPlaceholderDescription } from '~/lib/expense';

/**
 * 支出列表的一列(可點開明細)。
 *
 * 一列要在一眼之內回答四件事:買了什麼、多少錢、誰墊的、幾個人分。
 * 「誰墊錢」和「誰受益」是兩組不同的人,所以付款人與分攤人數要分開顯示,
 * 不能只印一個名字 —— 那會讓人誤以為付款人就是唯一的使用者。
 *
 * 手機:兩行(說明 / 付款人 · 分攤 · 付款方式)+ 右側金額。
 * lg 以上:攤平成表格式的欄位,掃視一整趟旅程時比較快。
 * 768–1023 扣掉側邊欄放不下固定欄寬(說明欄會被壓成 0),所以沿用兩行版。
 */
const props = withDefaults(defineProps<{
  expense: Expense;
  /** member_id -> 名字。由 useTrip 的 memberMap 傳進來,不要每列自己查 API */
  names: Map<string, string>;
  expanded?: boolean;
  /** 展開後那塊明細的 id,做 aria-controls */
  detailId?: string;
  /**
   * 這筆被蓋章的那次結算是第幾次。expenses 端點只給 settlement_round_id,
   * seq 要另外查結算歷史,所以由列表頁查好傳進來(拿不到就只說「已結算」)。
   */
  roundSeq?: number | null;
}>(), {
  expanded: false,
  detailId: undefined,
  roundSeq: null,
});

defineEmits<{ toggle: [] }>();

function nameOf(id: string): string {
  return props.names.get(id) ?? '未知成員';
}

const payers = computed(() => props.expense.payers ?? []);
const shares = computed(() => props.expense.shares ?? []);
const isPersonal = computed(() => props.expense.kind === 'personal');

/** 頭像那個字:共同帳看「誰墊的錢」,個人帳看「算在誰身上」 */
const leadName = computed(() => {
  const primary = isPersonal.value ? shares.value[0] : payers.value[0];
  const backup = isPersonal.value ? payers.value[0] : shares.value[0];
  const line = primary ?? backup;
  return line ? nameOf(line.member_id) : '';
});

/** 記帳時沒填說明、由前端代填的「未命名 HH:mm」 */
const needsDescription = computed(() => isPlaceholderDescription(props.expense.description));

const payerText = computed(() => {
  const list = payers.value;
  if (!list.length) return '未記付款人';
  const first = nameOf(list[0]!.member_id);
  if (list.length === 1) return isPersonal.value ? first : `${first} 墊付`;
  return `${first} 等 ${list.length} 人墊付`;
});

const shareText = computed(() => {
  const list = shares.value;
  if (!list.length) return isPersonal.value ? '未指定' : '未分攤';
  if (isPersonal.value) {
    return list.length === 1 ? `記在 ${nameOf(list[0]!.member_id)}` : `${list.length} 人`;
  }
  return `${list.length} 人分攤`;
});

/** 手機那行 meta:個人帳只有一個人,不必再寫「誰墊付、幾人分攤」 */
const metaParts = computed(() => (
  isPersonal.value
    ? [leadName.value || '未指定']
    : [payerText.value, shareText.value]
));

const METHODS = {
  cash: { icon: 'lucide:banknote', label: '現金' },
  card: { icon: 'lucide:credit-card', label: '刷卡' },
} as const;
const method = computed(() => METHODS[props.expense.payment_method] ?? METHODS.cash);

/**
 * 鎖的無障礙名稱 / tooltip。
 *
 * 「已結算」三個字是有語意的 —— 它回答的是「為什麼這筆不能改」,
 * 換成純圖示就把那句話弄丟了。所以圖示一定要帶名稱,
 * 而完整的說明(第幾次、怎麼解鎖)在展開的 ExpenseDetail 裡。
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
    class="group/row flex min-h-15 w-full items-center gap-3 px-3.5 max-[359px]:gap-2.5 max-[359px]:px-3 py-2.5 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-muted aria-expanded:bg-muted/60 motion-reduce:transition-none lg:grid lg:grid-cols-[2.25rem_minmax(0,1fr)_7rem_6rem_3.75rem_9.5rem_1rem]"
    :aria-expanded="expanded"
    :aria-controls="detailId"
    @click="$emit('toggle')"
  >
    <!--
      頭像:誰墊的錢(個人帳則是算在誰身上)。

      已列入結算回合的標記疊在頭像右下角。使用者的需求原話是「已結清的記錄就標記起來,
      下次從尚未被標記的地方開始結算」—— 後半段(結算範圍)在 server 做完了,
      但前半段是**看得見的標記**,少了它使用者根本不知道哪幾筆已經算過。
      文案(aria-label / title)刻意不寫「已結清」:章是蓋在支出上,
      而債是由那個回合的轉帳「整批」清掉的,不是一筆一筆對應。

      放在列首而不是描述後面:描述長度每列不同,手機上又會 truncate,
      跟在後面的標籤會飄、也會第一個被擠掉。疊在頭像上不佔寬度,沒蓋章的列也不會位移。
    -->
    <span class="relative size-9 shrink-0">
      <UiPersonAvatar :name="leadName || '?'" size="lg" />
      <span
        v-if="expense.settlement_round_id"
        class="absolute -right-0.5 -bottom-0.5 grid size-[0.9375rem] place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-card"
        role="img"
        :aria-label="settledLabel"
        :title="settledLabel"
      >
        <Icon name="lucide:lock" size="0.5625rem" />
      </span>
    </span>

    <span class="min-w-0 flex-1 text-left">
      <!-- 放不下時標籤換行,說明本身先拿到整行寬度 -->
      <span class="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span
          class="max-w-full truncate text-[0.9375rem] leading-tight font-medium"
          :class="needsDescription ? 'text-muted-foreground' : 'text-foreground'"
        >
          {{ expense.description || '未填說明' }}
        </span>
        <ScBadge v-if="needsDescription" variant="outline" class="text-muted-foreground">待補說明</ScBadge>
        <!-- 分類是自由輸入的:放不下要截斷,不能疊到右邊的金額上 -->
        <ScBadge
          v-if="expense.category" variant="neutral"
          class="max-w-full min-w-0 shrink" :title="expense.category"
        >
          <span class="min-w-0 truncate">{{ expense.category }}</span>
        </ScBadge>
      </span>

      <!-- 手機:付款人 · 分攤 · 付款方式 擠在第二行 -->
      <span class="mt-1 flex items-center gap-1.5 text-xs leading-none text-muted-foreground lg:hidden">
        <span class="truncate py-px">{{ metaParts.join(' · ') }}</span>
        <span class="inline-flex shrink-0 items-center gap-0.5 text-[0.6875rem] whitespace-nowrap">
          <Icon :name="method.icon" size="0.6875rem" />
          <span class="max-[359px]:sr-only">{{ method.label }}</span>
        </span>
      </span>
    </span>

    <!-- lg 以上:攤成欄位。用 grid 固定軌道,金額寬度不同時各欄才不會左右跑 -->
    <span class="hidden min-w-0 truncate text-xs text-muted-foreground lg:block">
      {{ payerText }}
    </span>
    <span class="hidden min-w-0 truncate text-xs text-muted-foreground lg:block">
      {{ shareText }}
    </span>
    <span class="hidden min-w-0 lg:block">
      <span class="inline-flex items-center gap-0.5 text-[0.6875rem] whitespace-nowrap text-muted-foreground">
        <Icon :name="method.icon" size="0.6875rem" />
        {{ method.label }}
      </span>
    </span>

    <span class="min-w-0 justify-self-end text-right">
      <UiMoney :minor="expense.amount_minor" :currency="expense.currency" />
    </span>

    <Icon
      name="lucide:chevron-down"
      size="1rem"
      class="shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none"
      :class="expanded ? 'rotate-180' : ''"
      aria-hidden="true"
    />
  </button>
</template>
