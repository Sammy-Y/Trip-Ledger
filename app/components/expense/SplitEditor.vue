<script lang="ts">
import type { SplitMode } from '~~/shared/types';

/**
 * 分攤(誰受益 / 誰要出這筆錢)。自動註冊名稱是 <ExpenseSplitEditor>,
 * 不過 ExpenseForm 是用相對路徑明確 import 的,不依賴自動註冊。
 *
 * 兩種模式對應 server 的 split payload:
 *   均分      → { mode:'equal',  members:[...] }        只列實際參與的人
 *   指定金額  → { mode:'exact',  amounts:{ id: 金額 } }  每人直接填
 *
 * 兩種模式的 draft 各自獨立保存 —— 切模式回來時剛剛填的東西還在,
 * 不會被清掉(在店門口單手操作時最怕手滑切模式,一切就白填)。
 *
 * ⚠️ 「按份數」(mode:'shares')**刻意不出現在這裡**。它在真實使用裡從來沒被用過,
 * 卻要多養一整組輸入欄與百分比顯示,而它能表達的任何拆法「指定金額」都做得到。
 * server 與 shared/split.ts 仍然接受 shares(API 相容,而且 splitByShares
 * 有自己的測試),只是記帳表單不再提供這個入口。
 *
 * 每人分到多少(preview)、合計、差額都由 ExpenseForm 算好傳進來:
 * 送出按鈕的啟用條件必須和畫面上顯示的數字是同一份計算,不能各算一次。
 */
// 型別本體在 shared/split.ts —— 和 previewShares() 放一起,
// 才不會出現「draft 的形狀改了但算分攤的那份沒跟著改」。
//
// ⚠️ 先 import 再 export,不能寫成 `export type { SplitDraft } from '...'`。
// 那種轉出寫法**不會建立本地繫結**(ES 模組的語意),於是下面 <script setup>
// 的 `defineModel<SplitDraft>()` 找不到這個名字 → model 退化成 any
// → 整個檔案的 model.mode / model.members 全部失去型別。
// 這個檔案就是這樣壞了很久而沒人發現的:`pnpm typecheck` 跑不起來
// (vue-tsc 需要 TypeScript 5.x,而 pnpm 解到了 7.x),所以 4 個型別錯誤一直沒露出來。
import type { SplitDraft } from '~~/shared/split';
export type { SplitDraft };
</script>

<script setup lang="ts">
import type { Member } from '~~/shared/types';
import { CURRENCY_SYMBOL, EXPONENT, formatMoney, fromMinor, toMinor } from '~~/shared/money';
import { splitRemainderEqually } from '~/lib/split';

const props = defineProps<{
  members: Member[];
  currency: string;
  /** 支出總額(最小單位)。0 = 還沒填金額 */
  amountMinor: number;
  /** 成員 id -> 分到的最小單位金額。由 ExpenseForm 用和 server 相同的演算法算出 */
  preview: Record<string, number>;
  /** preview 的合計(最小單位) */
  sumMinor: number;
  /** 支出金額 - 合計。0 = 對上了 */
  diffMinor: number;
  /** 最近用過的分攤子集(成員 id),新的在前。可能含已不存在的成員,這裡自己濾掉 */
  recentGroups?: string[][];
  /** 單欄排版時上面那一列已經是標題 */
  hideTitle?: boolean;
}>();

const model = defineModel<SplitDraft>({ required: true });

const MODES: Array<{ value: SplitMode; label: string; icon: string }> = [
  { value: 'equal', label: '均分', icon: 'lucide:equal' },
  { value: 'exact', label: '指定金額', icon: 'lucide:pencil' },
];

/**
 * Partial 是刻意的:SplitMode 還有 'shares',但這個編輯器不提供那個模式,
 * 所以這裡沒有它的文案。讀的時候一律走 modeHint(),不要直接索引。
 */
const MODE_HINT: Partial<Record<SplitMode, string>> = {
  equal: '勾選一起分攤的人,預設全選。',
  exact: '每人直接填實際金額。留空的人不列入這筆分攤。',
};

const symbol = computed(() => CURRENCY_SYMBOL[props.currency] ?? '');
/** 台幣可以填到分,日幣只到整數 */
const step = computed(() => 1 / 10 ** (EXPONENT[props.currency] ?? 2));
const hasAmount = computed(() => props.amountMinor > 0);

function setMode(mode: SplitMode): void {
  model.value = { ...model.value, mode };
}

// ── 均分 ────────────────────────────────────────────────────
const equalSet = computed(() => new Set(model.value.members));
function isJoined(id: string): boolean {
  return equalSet.value.has(id);
}
function toggleJoined(id: string): void {
  const next = isJoined(id)
    ? model.value.members.filter(x => x !== id)
    : props.members.filter(m => m.id === id || equalSet.value.has(m.id)).map(m => m.id);
  model.value = { ...model.value, members: next };
}
function selectNone(): void {
  model.value = { ...model.value, members: [] };
}

// ── 均分快選 ────────────────────────────────────────────────
const nameOf = (id: string) => props.members.find(m => m.id === id)?.name ?? '成員';

/** 三人以上而且名字串起來太長,就截短成「A、B 等 3 人」 */
function groupLabel(ids: string[]): string {
  const names = ids.map(nameOf);
  const full = names.join('、');
  return ids.length > 2 && full.length > 10 ? `${names[0]}、${names[1]} 等 ${ids.length} 人` : full;
}

/** value 是「照成員順序排好的 id 串」,順序不同的同一組人只會出現一次;'all' = 全員 */
const quickOptions = computed(() => {
  const all = props.members.map(m => m.id);
  const groups = new Map<string, string>();
  for (const group of props.recentGroups ?? []) {
    const ids = all.filter(id => group.includes(id));
    // 濾掉已不存在的成員後變空、或等於全員的不顯示
    if (ids.length && ids.length < all.length) groups.set(ids.join(','), groupLabel(ids));
  }
  return [
    { value: 'all', label: '全員' },
    ...[...groups].map(([value, label]) => ({ value, label })),
  ];
});

/** 目前勾選的剛好是哪一個快選;都不是就給 '',整排不選 */
const quickPick = computed<string>({
  get() {
    const ids = props.members.filter(m => equalSet.value.has(m.id)).map(m => m.id);
    return ids.length && ids.length === props.members.length ? 'all' : ids.join(',');
  },
  set(value) {
    const members = value === 'all' ? props.members.map(m => m.id) : value.split(',');
    model.value = { ...model.value, members };
  },
});

/**
 * 均分除不盡時,server 用「最大餘數法」把餘數各給 1 個最小單位,
 * 拿到多的是誰依成員 id 排序決定(結果可重現,方便日後對帳)。
 * 這裡從 preview 反推出「誰多分了」,直接把名字寫出來 ——
 * 使用者看到自己多 1 元卻沒解釋,會以為程式算錯。
 */
const equalRemainder = computed<{ names: string[]; unit: string } | null>(() => {
  if (model.value.mode !== 'equal' || !hasAmount.value) return null;
  const ids = model.value.members;
  if (ids.length < 2) return null;
  const values = ids.map(id => props.preview[id] ?? 0);
  const min = Math.min(...values);
  const extras = ids.filter(id => (props.preview[id] ?? 0) > min);
  if (!extras.length) return null;
  return { names: extras.map(nameOf), unit: formatMoney(1, props.currency) };
});

// ── 指定金額 ────────────────────────────────────────────────
function amountOf(id: string): number | null {
  return model.value.amounts[id] ?? null;
}
function setAmount(id: string, value: number | null): void {
  model.value = { ...model.value, amounts: { ...model.value.amounts, [id]: value } };
}
/** 把差額補給某個人 —— 最後一個人的金額幾乎都是「剩下的」 */
function fillRemainder(id: string): void {
  const currentMinor = props.preview[id] ?? 0;
  const nextMinor = currentMinor + props.diffMinor;
  model.value = {
    ...model.value,
    amounts: { ...model.value.amounts, [id]: nextMinor / 10 ** exponent.value },
  };
}
// ── 剩下的平分 ──────────────────────────────────────────────
/** null = 沒有剩餘可分、或沒有人是空白的(填 0 的人不算空白) */
const restPlan = computed(() => splitRemainderEqually({
  amountMinor: props.amountMinor,
  amounts: model.value.amounts,
  memberIds: props.members.map(m => m.id),
  toMinor: v => toMinor(v, props.currency),
}));

/** 剛剛被「剩下的平分」填入的人 → 填進去的值。用來標示是誰、以及一鍵清掉 */
const restFilled = ref<Record<string, number>>({});
const restFilledNames = computed(() => Object.keys(restFilled.value).map(nameOf));

// 之後被改過的格子(手動改、魔杖、表單清空)就不再算「剛填的」,清除時才不會誤刪
watch(() => model.value.amounts, (amounts) => {
  restFilled.value = Object.fromEntries(
    Object.entries(restFilled.value).filter(([id, v]) => amounts[id] === v),
  );
});

function fillRest(): void {
  if (!restPlan.value) return;
  const filled = Object.fromEntries(
    Object.entries(restPlan.value).map(([id, minor]) => [id, fromMinor(minor, props.currency)]),
  );
  restFilled.value = filled;
  model.value = { ...model.value, amounts: { ...model.value.amounts, ...filled } };
}
function clearRest(): void {
  const cleared = Object.fromEntries(Object.keys(restFilled.value).map(id => [id, null]));
  restFilled.value = {};
  model.value = { ...model.value, amounts: { ...model.value.amounts, ...cleared } };
}

/** 從均分帶入,再手動微調 —— 比一個一個從零開始填快得多 */
function prefillFromEqual(): void {
  if (!hasAmount.value) return;
  const ids = props.members.map(m => m.id).sort();
  const n = ids.length;
  if (!n) return;
  const base = Math.floor(props.amountMinor / n);
  let remainder = props.amountMinor - base * n;
  const next: Record<string, number | null> = {};
  for (const id of ids) {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder--;
    next[id] = (base + extra) / 10 ** exponent.value;
  }
  restFilled.value = {};
  model.value = { ...model.value, amounts: next };
}

const exponent = computed(() => (props.currency === 'JPY' ? 0 : 2));


// ── 合計 / 差額 ─────────────────────────────────────────────
/** 參與人數(依模式各自判定) */
const joinedCount = computed(() => (
  model.value.mode === 'equal'
    ? model.value.members.length
    : props.members.filter(m => amountOf(m.id) != null).length
));

const diffState = computed<{ tone: 'credit' | 'warn' | 'debit'; icon: string; text: string }>(() => {
  if (props.diffMinor === 0) {
    return { tone: 'credit', icon: 'lucide:check', text: '合計剛好等於支出金額' };
  }
  if (props.diffMinor > 0) {
    return {
      tone: 'warn',
      icon: 'lucide:circle-alert',
      text: `還差 ${formatMoney(props.diffMinor, props.currency)} 沒分出去`,
    };
  }
  return {
    tone: 'debit',
    icon: 'lucide:circle-alert',
    text: `超出 ${formatMoney(-props.diffMinor, props.currency)}`,
  };
});

// 成員名單變動:把不存在的人從三種 draft 裡清掉,新成員自動加入均分
watch(() => props.members, (list) => {
  const ids = new Set(list.map(m => m.id));
  const keptMembers = model.value.members.filter(id => ids.has(id));
  const newIds = list.filter(m => !model.value.members.includes(m.id) && !seen.value.has(m.id));
  const nextMembers = [...keptMembers, ...newIds.map(m => m.id)];
  const pick = <T,>(source: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(source).filter(([id]) => ids.has(id)));
  model.value = {
    ...model.value,
    members: list.filter(m => nextMembers.includes(m.id)).map(m => m.id),
    shares: pick(model.value.shares),
    amounts: pick(model.value.amounts),
  };
  seen.value = ids;
});
/** 已經處理過的成員 id —— 用來分辨「新加入的成員」和「使用者自己取消勾選的人」 */
const seen = ref(new Set(props.members.map(m => m.id)));
</script>

<template>
  <div class="min-w-0">
    <UiSectionHeader
      v-if="!hideTitle"
      class="mb-3"
      title="誰要分攤"
      description="實際受益的人。和上面「誰付的錢」可以完全不同。"
    />

    <!-- ── 模式切換 ── -->
    <UiSegmented
      :model-value="model.mode"
      :options="MODES"
      aria-label="分攤方式"
      @update:model-value="setMode"
    />
    <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
      {{ MODE_HINT[model.mode] ?? MODE_HINT.exact }}
    </p>

    <!-- ── 均分 ── -->
    <div v-if="model.mode === 'equal'" class="mt-3">
      <!--
        有組合可選時快選自己佔滿一行:和按鈕擠同一行,窄螢幕上的組合名稱會被截到分不出誰是誰。
        只有「全員」一顆時併成一行,省下的高度讓寬螢幕的送出鈕留在畫面內。
      -->
      <div :class="quickOptions.length === 1 && 'flex items-center justify-between gap-2'">
        <UiSegmented
          v-model="quickPick"
          variant="chips"
          :class="quickOptions.length === 1 && 'w-auto'"
          :options="quickOptions"
          aria-label="快選分攤的人"
        />
        <div class="flex justify-end" :class="quickOptions.length > 1 && 'mt-1'">
          <UiAppButton variant="plain" size="sm" class="-mr-2" @click="selectNone">
            全不選
          </UiAppButton>
        </div>
      </div>
      <div class="mt-1 divide-y">
        <UiToggleRow
          v-for="m in members"
          :key="m.id"
          :model-value="isJoined(m.id)"
          :label="m.name"
          @update:model-value="toggleJoined(m.id)"
        >
          <span class="line-clamp-2 break-words whitespace-normal">{{ m.name }}</span>
          <template v-if="isJoined(m.id) && hasAmount" #trailing>
            <UiMoney :minor="preview[m.id] ?? 0" :currency="currency" size="sm" />
          </template>
        </UiToggleRow>
      </div>
      <UiNotice v-if="equalRemainder" variant="inline" class="mt-2">
        除不盡,{{ equalRemainder.names.join('、') }}
        各多分攤 {{ equalRemainder.unit }}(依成員代碼排序,同一筆的結果固定不變)。
      </UiNotice>
    </div>

    <!-- ── 指定金額 ── -->
    <div v-else-if="model.mode === 'exact'" class="mt-3">
      <div class="flex flex-wrap items-center gap-2">
        <UiAppButton variant="outline" size="sm" icon="lucide:split" :disabled="!restPlan" @click="fillRest">
          剩下的平分
        </UiAppButton>
        <UiAppButton variant="outline" size="sm" icon="lucide:equal" :disabled="!hasAmount" @click="prefillFromEqual">
          從均分帶入
        </UiAppButton>
      </div>
      <div class="mt-1 divide-y">
        <div
          v-for="m in members"
          :key="m.id"
          class="flex min-h-14 items-center gap-2 py-1.5"
        >
          <span class="min-w-0 flex-1">
            <span class="line-clamp-2 break-words text-[0.9375rem] leading-snug">{{ m.name }}</span>
            <span v-if="m.id in restFilled" class="block text-xs text-muted-foreground">剛平分填入</span>
          </span>
          <UiAmountInput
            class="max-[359px]:w-24"
            :class="m.id in restFilled && 'border-primary'"
            :model-value="amountOf(m.id)"
            :prefix="symbol"
            :step="step"
            min="0"
            placeholder="未填"
            :aria-label="`${m.name} 分攤多少`"
            @update:model-value="setAmount(m.id, $event)"
          />
          <UiAppButton
            v-if="hasAmount && diffMinor !== 0"
            variant="outline"
            size="sm"
            icon="lucide:wand-sparkles"
            :aria-label="`把差額填給 ${m.name}`"
            :title="`把差額填給 ${m.name}`"
            @click="fillRemainder(m.id)"
          />
        </div>
      </div>
      <!-- 留空原本代表「不列入分攤」,所以被拉進來的人要點名,而且能整批退回 -->
      <div v-if="restFilledNames.length" class="mt-2 flex items-center justify-between gap-2" aria-live="polite">
        <UiNotice variant="inline" class="min-w-0">
          剩下的金額已平分給 {{ restFilledNames.join('、') }}。
        </UiNotice>
        <UiAppButton variant="plain" size="sm" class="shrink-0" @click="clearRest">
          清掉剛填的
        </UiAppButton>
      </div>
    </div>

    <!-- ── 合計 / 差額(三種模式都要即時顯示)── -->
    <div class="mt-3 rounded-xl bg-muted px-3 py-2.5">
      <p v-if="!hasAmount" class="text-xs text-muted-foreground">
        填上面的金額之後,這裡會即時顯示每人分攤多少。
      </p>
      <UiNotice v-else-if="joinedCount === 0" variant="inline" tone="warn">
        還沒有人要分攤這筆。共同花費至少要有一個人。
      </UiNotice>
      <template v-else>
        <UiStatRow layout="stack" :label="`${joinedCount} 人分攤 · 合計 / 應為`">
          <UiMoney :minor="sumMinor" :currency="currency" size="sm" />
          <span class="mx-1 text-muted-foreground">/</span>
          <UiMoney :minor="amountMinor" :currency="currency" size="sm" />
        </UiStatRow>
        <!-- role="none":打字途中一超出就用 alert 打斷讀螢幕的人太吵 -->
        <UiNotice
          variant="inline"
          role="none"
          class="mt-1.5 font-medium"
          :tone="diffState.tone"
          :icon="diffState.icon"
        >
          {{ diffState.text }}
        </UiNotice>
      </template>
    </div>
  </div>
</template>
