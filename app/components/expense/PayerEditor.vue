<script lang="ts">
/**
 * 付款人(誰墊的錢)。自動註冊名稱是 <ExpensePayerEditor>,
 * 不過 ExpenseForm 是用相對路徑明確 import 的,不依賴自動註冊。
 *
 * 這個編輯器只負責「誰墊錢」,和「誰受益」(SplitEditor)是兩組不同的人 ——
 * 例:喧刷卡付了 6,274,實際是民用 3,857、喧用 2,417。
 * 付款人 = 喧一個人;分攤 = 民 3,857 / 喧 2,417。
 *
 * 兩種模式:
 *   單一付款人 → model 只有一筆且 amount = null。
 *                server 的規則是「payers 只有一筆且沒帶 amount 就視為全額」,
 *                所以這裡刻意保持 amount = null,不要自己填金額進去。
 *   多人共同墊款 → 每人各填金額,合計必須等於支出金額。
 *
 * 合計 / 差額由 ExpenseForm 算好用 summary 傳進來 ——
 * 送出按鈕的啟用條件和這裡顯示的差額必須是同一個數字,不能各算一次。
 */
export interface PayerDraft {
  /** 成員 id */
  member_id: string;
  /** 人類單位金額(日幣 3857 就是 3857)。null = 還沒填 */
  amount: number | null;
}
</script>

<script setup lang="ts">
import type { Member } from '~~/shared/types';
import { CURRENCY_SYMBOL, formatMoney, fromMinor, toMinor } from '~~/shared/money';

const props = withDefaults(defineProps<{
  members: Member[];
  currency: string;
  /** 支出總額(最小單位)。0 = 還沒填金額 */
  amountMinor: number;
  /** 由 ExpenseForm 計算的合計 / 差額 */
  summary: { filledMinor: number; diffMinor: number; treatedAsFull: boolean; unfilled?: boolean };
  /** 個人花費:只會有一位「花錢的人」,不提供多人墊款 */
  singleOnly?: boolean;
  /** 區塊標題(個人花費時改成「這筆是誰花的」) */
  title?: string;
  /** 給了就在人名後面多一顆公費 chip */
  pot?: Member | null;
  potLabel?: string;
  /** 公費名字後面的剩餘,例如「(剩 JP¥9,000)」。手機用小一號的字,才擠得進人名那一排 */
  potNote?: string;
}>(), {
  singleOnly: false,
  title: '誰付的錢',
  pot: null,
  potLabel: '公費',
  potNote: '',
});

/** 公費付:不走付款人名單,由 ExpenseForm 的 fromPot 接手(付款人與分攤一起鎖) */
const potSelected = defineModel<boolean>('potSelected', { default: false });

const model = defineModel<PayerDraft[]>({ required: true });

/** 多人墊款模式。初始值看 model 裡已經有幾筆(表單重掛載時才會 >1) */
const multi = ref(model.value.length > 1);

const symbol = computed(() => CURRENCY_SYMBOL[props.currency] ?? '');
/** 台幣可以填到分,日幣只到整數 */
const step = computed(() => (props.currency === 'JPY' ? 1 : 0.01));

const isMulti = computed(() => multi.value && !props.singleOnly && !potSelected.value);

/** 成員清單的順序 —— 選取結果照這個順序排,勾選誰都不會讓列表跳動 */
const memberOrder = computed(() => new Map(props.members.map((m, i) => [m.id, i])));

function sortRows(rows: PayerDraft[]): PayerDraft[] {
  return [...rows].sort(
    (a, b) => (memberOrder.value.get(a.member_id) ?? 0) - (memberOrder.value.get(b.member_id) ?? 0),
  );
}

const selectedIds = computed(() => new Set(model.value.map(p => p.member_id)));
function isSelected(id: string): boolean {
  return selectedIds.value.has(id);
}
function amountOf(id: string): number | null {
  return model.value.find(p => p.member_id === id)?.amount ?? null;
}

/** 單一模式:點一下就換人(不是勾選,是取代) */
function pickSingle(id: string): void {
  // 從公費點回人名時,先前開過的多人墊款不能跟著回來:點的是「這個人付」
  multi.value = false;
  // 正在用公費付時點人名 = 不用公費了
  if (potSelected.value) potSelected.value = false;
  else if (model.value[0]?.member_id === id) return;
  model.value = [{ member_id: id, amount: null }];
}

function toggle(id: string): void {
  if (isSelected(id)) {
    model.value = model.value.filter(p => p.member_id !== id);
    return;
  }
  model.value = sortRows([...model.value, { member_id: id, amount: null }]);
}

function setAmount(id: string, value: number | null): void {
  model.value = model.value.map(p => (p.member_id === id ? { ...p, amount: value } : p));
}

// ── 模式切換 ────────────────────────────────────────────────
function enableMulti(): void {
  multi.value = true;
}

/** 收回單一模式:留下第一位勾選的真人(公費不留),並把金額清成 null(= 視為全額) */
function disableMulti(): void {
  multi.value = false;
  if (!model.value.length) return;
  const pots = new Set(props.members.filter(m => m.is_pot).map(m => m.id));
  // 沒勾任何真人就留白,不替使用者挑;整趟只有一個人時才直接帶他
  const persons = props.members.filter(m => !m.is_pot);
  const keep = model.value.find(p => !pots.has(p.member_id))?.member_id
    ?? (persons.length === 1 ? persons[0]!.id : undefined);
  model.value = keep ? [{ member_id: keep, amount: null }] : [];
}

// 個人花費只能有一位付全額的人。immediate:編輯舊資料時一掛載就可能是多位。
// 只剩一列但帶著金額也要收 —— 單一模式沒有金額欄,使用者改不掉。
watch(
  () => props.singleOnly && (model.value.length > 1 || model.value[0]?.amount != null),
  (needsCollapse) => { if (needsCollapse) disableMulti(); },
  { immediate: true },
);

// 成員被刪掉 / 名單更新時,把不存在的人從選取中移除
watch(() => props.members, (list) => {
  const ids = new Set(list.map(m => m.id));
  // 公費不在名單裡也留著:它由公費那顆 chip 管,不能在這裡被默默刪掉
  if (props.pot) ids.add(props.pot.id);
  const kept = model.value.filter(p => ids.has(p.member_id));
  if (kept.length !== model.value.length) model.value = kept;
});

// ── 快捷填法 ────────────────────────────────────────────────
/**
 * 平均分配墊款金額。刻意在「最小單位」上除,再換回人類單位,
 * 除不盡的餘數給前幾位 —— 這樣合計一定剛好等於支出金額,
 * 不會出現 908.5 / 3 = 302.83 × 3 = 908.49 這種差一分錢送不出去的狀況。
 */
function fillEvenly(): void {
  const rows = model.value;
  if (!rows.length || props.amountMinor <= 0) return;
  const base = Math.floor(props.amountMinor / rows.length);
  let remainder = props.amountMinor - base * rows.length;
  model.value = rows.map((p) => {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder--;
    return { ...p, amount: fromMinor(base + extra, props.currency) };
  });
}

/** 把還沒填的差額補給某個人(常見情境:只知道其中一人付了多少) */
function fillRemainder(id: string): void {
  const current = amountOf(id);
  const currentMinor = current == null ? 0 : toMinor(current, props.currency);
  setAmount(id, fromMinor(currentMinor + props.summary.diffMinor, props.currency));
}

// ── 顯示用文字 ──────────────────────────────────────────────
const hasAmount = computed(() => props.amountMinor > 0);

const CHIP = 'min-h-11 max-w-full min-w-11 cursor-pointer truncate rounded-full border px-3.5 max-md:px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50';

/** 差額狀態:對上 / 還差 / 超出。文字要講清楚差多少,不能只說「不符」 */
const diffState = computed<{ tone: 'credit' | 'warn' | 'debit'; icon: string; text: string }>(() => {
  const { diffMinor, unfilled } = props.summary;
  // 合計剛好但還有人空著時送不出去,不能顯示打勾
  if (diffMinor === 0 && unfilled) {
    return { tone: 'warn', icon: 'lucide:circle-alert', text: '還有人沒填金額,沒出錢的人請取消勾選' };
  }
  if (diffMinor === 0) {
    return { tone: 'credit', icon: 'lucide:check', text: '剛好對上支出金額' };
  }
  if (diffMinor > 0) {
    return {
      tone: 'warn',
      icon: 'lucide:circle-alert',
      text: `還差 ${formatMoney(diffMinor, props.currency)} 沒有人認`,
    };
  }
  return {
    tone: 'debit',
    icon: 'lucide:circle-alert',
    text: `超出 ${formatMoney(-diffMinor, props.currency)}`,
  };
});
</script>

<template>
  <div class="min-w-0">
    <UiSectionHeader
      class="mb-2"
      :title="!isMulti && !potSelected && !model.length ? `${title}(還沒選)` : title"
      :description="singleOnly
        ? '個人花費就記在這個人名下。'
        : isMulti ? '每人填自己實際付出去的金額。' : undefined"
    >
      <template v-if="!singleOnly && !potSelected" #action>
        <UiAppButton
          variant="plain"
          size="sm"
          class="-my-2.5 -mr-2"
          :icon="isMulti ? 'lucide:user' : 'lucide:users'"
          @click="isMulti ? disableMulti() : enableMulti()"
        >
          {{ isMulti ? '單一付款人' : '多人墊款' }}
        </UiAppButton>
      </template>
    </UiSectionHeader>

    <!-- ── 單一付款人:一排人名,點一下就選好;公費排最後,顏色不同(它不是人)── -->
    <!-- 手機的間距收一點:少換一排,下面的分攤列才不會被黏底的送出鈕蓋住 -->
    <div v-if="!isMulti" class="flex flex-wrap gap-2 max-md:gap-1.5" role="group" :aria-label="title">
      <button
        v-for="m in members.filter(x => !x.is_pot)"
        :key="m.id"
        type="button"
        :class="[CHIP, !potSelected && model[0]?.member_id === m.id
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-card',
          // 長名字自己佔一行的話,手機第一屏會看不到最後面的公費
          'max-md:max-w-36']"
        :title="m.name"
        :aria-pressed="!potSelected && model[0]?.member_id === m.id"
        @click="pickSingle(m.id)"
      >
        {{ m.name }}
      </button>
      <button
        v-if="pot"
        type="button"
        :class="[CHIP, potSelected
          ? 'border-credit bg-credit text-credit-foreground'
          : 'border-credit/30 bg-credit-soft text-credit']"
        :aria-pressed="potSelected"
        @click="potSelected = !potSelected"
      >
        {{ potLabel }}<span v-if="potNote" class="tnum max-md:text-xs">{{ potNote }}</span>
      </button>
    </div>

    <!-- ── 多人共同墊款:勾選 + 各自金額 ── -->
    <div v-else class="divide-y">
      <UiToggleRow
        v-for="m in members"
        :key="m.id"
        class="min-h-14"
        :model-value="isSelected(m.id)"
        :label="m.name"
        @update:model-value="toggle(m.id)"
      >
        <span class="line-clamp-2 break-words whitespace-normal">{{ m.name }}</span>
        <template v-if="isSelected(m.id)" #trailing>
          <UiAmountInput
            class="max-[359px]:w-24"
            :model-value="amountOf(m.id)"
            :prefix="symbol"
            :step="step"
            min="0"
            placeholder="0"
            :aria-label="`${m.name} 付了多少`"
            @update:model-value="setAmount(m.id, $event)"
          />
          <UiAppButton
            v-if="hasAmount && summary.diffMinor !== 0 && amountOf(m.id) === null"
            variant="outline"
            size="sm"
            icon="lucide:wand-sparkles"
            :aria-label="`把差額填給 ${m.name}`"
            :title="`把差額填給 ${m.name}`"
            @click="fillRemainder(m.id)"
          />
        </template>
      </UiToggleRow>
    </div>

    <button
      v-if="isMulti && pot"
      type="button"
      class="mt-1"
      :class="[CHIP, 'border-credit/30 bg-credit-soft text-credit']"
      aria-pressed="false"
      @click="potSelected = true"
    >
      改由{{ potLabel }}{{ potNote }}付
    </button>

    <!--
      ── 合計 / 差額 ── 單一付款人付全額時不用講,摘要裡看得到。
      單一模式還沒選人也不放這塊:剛進頁面就是這個狀態,多一塊會把手機第一屏往下推,
      標題的「還沒選」和送出前的問題清單已經講了。
    -->
    <div v-if="isMulti || (model.length && !summary.treatedAsFull)" class="mt-3 rounded-xl bg-muted px-3 py-2.5">
      <p v-if="!model.length" class="text-xs text-muted-foreground">
        還沒選付款人。沒有付款人就算不出誰欠誰,所以這欄一定要填。
      </p>

      <!-- 多人模式只勾一人又沒填:欄位是 0,實際是付全額,要講出來 -->
      <UiNotice v-else-if="summary.treatedAsFull" variant="inline">
        <span v-if="hasAmount">
          {{ members.find(m => m.id === model[0]?.member_id)?.name ?? '這個人' }}
          付了全額
          <UiMoney :minor="amountMinor" :currency="currency" size="sm" />
        </span>
        <span v-else>先填上面的金額,這裡就會顯示他付了多少。</span>
      </UiNotice>

      <template v-else>
        <UiStatRow layout="stack" label="已填 / 應為">
          <UiMoney :minor="summary.filledMinor" :currency="currency" size="sm" />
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
        <UiAppButton
          v-if="hasAmount && model.length > 1"
          variant="outline"
          size="sm"
          icon="lucide:split"
          class="mt-2"
          @click="fillEvenly"
        >
          平均分配墊款
        </UiAppButton>
      </template>
    </div>
  </div>
</template>
