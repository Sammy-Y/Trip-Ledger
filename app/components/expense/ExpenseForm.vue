<script setup lang="ts">
/**
 * 記一筆支出。這是整個 App 最重要的畫面。
 *
 * 三個設計重點:
 *
 * 1. **付款人與分攤人是分開的兩組人。**
 *    例如「喧刷卡付了 6,274,但實際是民用 3,857、喧用 2,417」——
 *    付款人是喧,分攤是民/喧各自的金額。原本 Excel 只能把這種事寫進備註,
 *    所以永遠算不出誰欠誰。
 *
 * 2. **即時試算,不讓 server 的 400 打臉使用者。**
 *    分攤與付款的合計必須等於支出金額,server 會擋。
 *    但使用者不該在按下送出後才知道差了 3 塊 —— 所以這裡用
 *    shared/split.ts(和 server 同一份程式碼)即時算出差額並顯示。
 *
 * 3. **新增與編輯共用同一份表單。**
 *    給了 initial 就是編輯(把既有支出預填進來),沒給就是記新的一筆。
 *    刻意不複製一份「編輯版表單」—— 兩邊的驗證、試算、公費規則必須永遠一致,
 *    分成兩份的那一刻就注定會有一邊先壞掉。送出的 payload 兩邊完全相同
 *    (PATCH 是整筆取代語意),差別只在呼叫端打 POST 還是 PATCH。
 *
 * 排版由 layout 決定:'page'(記一筆頁)在寬螢幕分成三欄、全部攤開;
 * 'sheet'(支出頁的編輯面板)和手機一樣是單欄,分攤與日期各收成一列。
 */
import { createReusableTemplate, useMediaQuery } from '@vueuse/core';
import type { Kind, PaymentMethod, Member, Expense } from '~~/shared/types';
import { toMinor, fromMinor, formatMoney, EXPONENT, CURRENCY_LABEL, CURRENCY_SYMBOL } from '~~/shared/money';
import { previewShares, splitEqually } from '~~/shared/split';
import type { EntryDefaults } from '~/composables/useEntryDefaults';
import { todayLocal, yesterdayLocal } from '~/lib/date';
import { categoryStyle } from '~/lib/category';
import { placeholderDescription } from '~/lib/expense';
import { parseAmount } from '@/components/shadcn/input/number';
import type { PayerDraft } from './PayerEditor.vue';
import type { SplitDraft } from './SplitEditor.vue';
import EntrySummary, { type SummaryLine } from './EntrySummary.vue';

const props = defineProps<{
  /** 排版。預設 'sheet':面板裡永遠單欄 */
  layout?: 'page' | 'sheet';
  /** 共同 / 個人切換要搬去哪裡(頁面標題列的 CSS 選擇器)。不給就放在表單最上面 */
  kindTarget?: string;
  /** 各人手上的現金(成員 id → 幣別 → 最小單位)。null / 沒有那一格 = 不知道,摘要不顯示 */
  cashByMember?: Record<string, Record<string, number>> | null;
  members: Member[];
  baseCurrency: string;
  /** 換匯加成的預設值(%),來自 server 設定 */
  fxDefaults?: { cash_spread_pct: number; card_fee_pct: number };
  submitting?: boolean;
  errorMessage?: string | null;
  /**
   * 要編輯的既有支出。給了就預填,沒給就是空白的新表單。
   * 直接吃列表頁已經有的 Expense —— GET /expenses 回傳的每筆都帶完整的
   * payers / shares,所以編輯不需要另外開一個「查單筆」的端點。
   */
  initial?: Expense | null;
  /** 送出鈕的文案。編輯時要改成「儲存修改」之類,不然使用者會以為又記了一筆新的。 */
  submitLabel?: string;
  /** 這台手機上次的記帳情境。只在新增(沒有 initial)時套用。 */
  defaults?: EntryDefaults | null;
  /** 分類快選 */
  categories?: string[];
  /** 最近用過的分攤子集,轉給 SplitEditor */
  recentGroups?: string[][];
  /**
   * 幣別 → 公費剩餘(最小單位)。null = 不知道,不顯示;有物件但沒有該幣別 = 0。
   * 編輯公費付的支出時,呼叫端要先把那筆加回去。
   */
  potRemaining?: Record<string, number> | null;
}>();

const emit = defineEmits<{ submit: [payload: Record<string, unknown>] }>();

/** 公費不是人。它可以付錢,但永遠不該出現在分攤名單裡。 */
const pot = computed<Member | null>(() => props.members.find((m) => m.is_pot) ?? null);
const people = computed<Member[]>(() => props.members.filter((m) => !m.is_pot));

const CURRENCIES = ['JPY', 'TWD'];

const kind = ref<Kind>('shared');
const description = ref('');
const category = ref('');
const currency = ref('JPY');
const amountInput = ref<number | null>(null);
const paymentMethod = ref<PaymentMethod>('cash');
const spentAt = ref(todayLocal());
/** 使用者自己指定過日期(不是今天)就別再幫他對齊 */
const dateTouched = ref(false);
/** 「今天 / 昨天」的基準。回到前景、下一筆時更新 */
const now = ref(new Date());
/** 「日期・付款方式」那一列有沒有展開 */
const detailsOpen = ref(false);
const note = ref('');
const fxOverride = ref<number | null>(null);
const showAdvanced = ref(false);
/** 「誰要分攤」那一列有沒有展開(單欄排版) */
const splitOpen = ref(false);
/** 自訂分類的輸入框有沒有打開(單欄排版) */
const customOpen = ref(false);

const payers = ref<PayerDraft[]>([]);
const split = ref<SplitDraft>({ mode: 'equal', members: [], shares: {}, amounts: {} });

/**
 * 成員載入後給預設值:上次的付款人(沒有就留白)、全員均分。
 * 均分名單刻意排除公費 —— 公費是出錢的一方,不是受益人,
 * 把它勾進去會讓它替自己分攤一份,結算就錯了。
 */
let defaultsApplied = false;

/**
 * 預設付款人:這台手機記得的上次那位。不在名單上(或是公費)就留白讓人自己點 ——
 * 隨便帶一位,沒注意到就送出去的帳會記在別人頭上。整趟只有一個人時沒得選,直接帶他。
 */
function defaultPayerId(): string | undefined {
  if (people.value.length === 1) return people.value[0]!.id;
  const remembered = props.initial ? null : props.defaults?.payerId;
  return people.value.find((m) => m.id === remembered)?.id;
}

function defaultPayers(): PayerDraft[] {
  const id = defaultPayerId();
  return id ? [{ member_id: id, amount: null }] : [];
}

watch(people, (ms) => {
  if (!ms.length) return;
  // 要在這裡同步套用:PayerEditor 在自己的 setup 就讀 model 了
  if (!defaultsApplied && !props.initial) {
    const d = props.defaults;
    if (d?.currency && CURRENCIES.includes(d.currency)) currency.value = d.currency;
    if (d?.paymentMethod) paymentMethod.value = d.paymentMethod;
  }
  defaultsApplied = true;
  if (!payers.value.length) payers.value = defaultPayers();
  if (!split.value.members.length) split.value = { ...split.value, members: ms.map((m) => m.id) };
}, { immediate: true });

const amountMinor = computed(() =>
  amountInput.value == null || Number.isNaN(amountInput.value)
    ? 0 : toMinor(amountInput.value, currency.value));

// ── 公費 ────────────────────────────────────────────────────
/**
 * 「這筆是公費付的」。打開之後付款人固定是公費、分攤固定是全體成員均分 ——
 * 這就是公費的定義:大家先把錢拿出來,之後從那筆錢付,誰都不用再各付各的。
 * 所以這裡直接把付款人與分攤鎖住,不讓使用者手動改到自相矛盾的組合。
 */
const fromPot = ref(false);

/**
 * applyInitial 正在把既有支出灌回表單 —— 這段期間 fromPot 的連動要靜音。
 *
 * 用普通變數而不是 ref:它只在同一個同步區塊內被讀寫(設 true → 改 fromPot →
 * 下面那個 watcher 以 flush:'pre' 在同一輪跑完 → nextTick 設回 false),
 * 做成 ref 只會多一份沒有人訂閱的響應式依賴。
 */
let potSyncSuspended = false;

/** 切到個人花費、或這趟根本沒設公費時,這個開關要自動關掉 */
watch([kind, pot], () => {
  if (kind.value !== 'shared' || !pot.value) fromPot.value = false;
});

/** 打開公費開關前的真人付款人,關掉時還原 */
let payersBeforePot: PayerDraft[] = [];

/** 公費不能在開關關掉或切成個人花費後,繼續留在付款人上 */
function releasePot(): void {
  const potId = pot.value?.id;
  if (!potId || !payers.value.some((p) => p.member_id === potId)) return;
  const ids = new Set(people.value.map((m) => m.id));
  const back = payersBeforePot.filter((p) => ids.has(p.member_id));
  payers.value = back.length ? back : defaultPayers();
}

watch(fromPot, (on) => { if (!on) releasePot(); });
watch(kind, (k) => { if (k === 'personal') releasePot(); });

watch([fromPot, pot, people, kind], () => {
  // applyInitial 開開關的那一拍要跳過:那筆帳的付款人與分攤已經是正確的值,
  // 這裡再套一次會把它改寫成「全員均分」(見 applyInitial 的說明)。
  if (potSyncSuspended) return;
  if (!fromPot.value || kind.value !== 'shared') return;
  const potId = pot.value?.id;
  if (!potId) return;
  if (!payers.value.some((p) => p.member_id === potId)) payersBeforePot = payers.value;
  payers.value = [{ member_id: potId, amount: null }];
  split.value = { ...split.value, mode: 'equal', members: people.value.map((m) => m.id) };
});

/**
 * 「誰付的錢」的成員名單 —— **只有真人**。
 *
 * 公費在付款人列的最後面是另一顆綠色的 chip(PayerEditor 的 pot),
 * 它不是一個「人選」,而是直接切換 fromPot:付款人是公費、分攤鎖成全員均分。
 * 只有這一條路徑。如果公費混在成員名單裡當一般付款人挑,分攤欄仍然要自己填,
 * 同一件事就有兩條結果不同的走法,其中一條沒有護欄。
 *
 * 唯一的例外是「這筆帳現在真的掛在公費名下、但 fromPot 沒開」——
 * 也就是多人墊款其中一位是公費(只有直接打 API 造得出來)。名單裡不放它的話,
 * PayerEditor 的成員 watcher 會把它從草稿裡默默刪掉,使用者一進編輯
 * 就看到「還差 X 沒有人認」,而畫面上完全看不出少的是誰。
 */
const payerChoices = computed<Member[]>(() => {
  const p = pot.value;
  if (!p || fromPot.value) return people.value;
  return payers.value.some((x) => x.member_id === p.id) ? props.members : people.value;
});


// ── 付款試算 ──
const payerSummary = computed(() => {
  const single = payers.value.length === 1 && payers.value[0]?.amount == null;
  const filledMinor = single
    ? amountMinor.value
    : payers.value.reduce((s, p) => s + (p.amount ? toMinor(p.amount, currency.value) : 0), 0);
  return {
    filledMinor,
    diffMinor: amountMinor.value - filledMinor,
    treatedAsFull: single,
    unfilled: unfilledPayers.value.length > 0,
  };
});

/**
 * 多人墊款時每一列都要大於 0(buildPayload 原樣送出,server 會擋)。
 * 只有一位且沒填金額是合法的「付全額」。
 */
const unfilledPayers = computed(() => (payers.value.length > 1
  ? payers.value.filter((p) => p.amount == null || toMinor(p.amount, currency.value) <= 0)
  : []));

/** 個人花費的「分攤」對象:就是付款人自己 */
const personalOwner = computed(() => payers.value[0]?.member_id ?? '');

// ── 分攤試算(和 server 同一份演算法,而且和測試同一份程式碼)──
// 規則本體在 shared/split.ts 的 previewShares() —— 抽出去才測得到。
// 個人花費「全額算給付款人」這條規則原本埋在這裡,結果送出鈕被永久鎖住
// 而 56 個 API 測試全綠,因為沒有任何測試碰得到 .vue 裡的 computed。
const splitPreview = computed<Record<string, number>>(() => previewShares({
  kind: kind.value,
  amountMinor: amountMinor.value,
  draft: split.value,
  ownerId: personalOwner.value,
  toMinorFn: (v) => toMinor(v, currency.value),
}));

const splitSumMinor = computed(() => Object.values(splitPreview.value).reduce((a, b) => a + b, 0));
const splitDiffMinor = computed(() => amountMinor.value - splitSumMinor.value);

// ── 送出前的驗證(和 server 的規則一致)──
const payerMissing = computed(() => !payers.value.length || payers.value.some((p) => !p.member_id));
const problems = computed(() => {
  const out: string[] = [];
  if (!amountMinor.value) out.push('請填寫金額');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spentAt.value)) out.push('請選擇日期');
  if (payerMissing.value) out.push(kind.value === 'personal' ? '請選這筆是誰花的' : '請選誰付的錢');
  else {
    if (unfilledPayers.value.length) {
      const names = unfilledPayers.value
        .map((p) => props.members.find((m) => m.id === p.member_id)?.name ?? '未知成員')
        .join('、');
      out.push(`${names} 還沒填墊款金額(沒出錢的人請取消勾選)`);
    }
    if (payerSummary.value.diffMinor !== 0) out.push('付款金額合計與支出金額不符');
  }
  if (fxInvalid.value) out.push('自訂匯率必須大於 0');
  if (markupInvalid.value) out.push(`${paymentMethod.value === 'card' ? '手續費' : '價差'}要在 0 到 100% 之間`);
  // 個人花費的分攤是自動推出來的,不會、也不該有「請選擇分攤的人」這種問題
  if (kind.value === 'shared') {
    // 金額還沒填時 preview 一定是空的,不能拿它判斷有沒有選人。
    // 均分看勾選名單;指定金額要有總額才知道誰算有分到。
    const equal = split.value.mode === 'equal';
    if (equal && !split.value.members.length) out.push('請選擇分攤的人');
    else if (amountMinor.value !== 0) {
      if (!Object.keys(splitPreview.value).length) out.push('請選擇分攤的人');
      else if (splitDiffMinor.value !== 0) out.push('分攤金額合計與支出金額不符');
    }
  }
  return out;
});
const canSubmit = computed(() => problems.value.length === 0 && !props.submitting);

function buildPayload() {
  const d = split.value;
  let splitPayload: Record<string, unknown>;
  // 個人花費:全額算給付款人自己。用 exact 而不是 equal,
  // 因為 equal 會在未來多人時被誤解成「均分給這些人」。
  if (kind.value === 'personal') {
    splitPayload = { mode: 'exact', amounts: { [personalOwner.value]: amountInput.value } };
  }
  else if (d.mode === 'equal') splitPayload = { mode: 'equal', members: d.members };
  else if (d.mode === 'shares') {
    const s: Record<string, number> = {};
    for (const [k, v] of Object.entries(d.shares)) if (v && v > 0) s[k] = v;
    splitPayload = { mode: 'shares', shares: s };
  } else {
    const a: Record<string, number> = {};
    for (const [k, v] of Object.entries(d.amounts)) if (v != null && v !== 0) a[k] = v;
    splitPayload = { mode: 'exact', amounts: a };
  }
  return {
    kind: kind.value,
    // 說明可以晚點補,但 server 不收空字串
    description: description.value.trim() || placeholderDescription(category.value),
    category: category.value.trim() || undefined,
    currency: currency.value,
    // 注意:這裡送「人類單位」,server 會自己轉最小單位(和 settlements 端點不同)
    amount: amountInput.value,
    payment_method: paymentMethod.value,
    spent_at: spentAt.value,
    note: note.value.trim() || undefined,
    // 切回本位幣後欄位裡可能還留著舊值,不能送出去
    fx_rate_override: hasOverride.value ? fxOverride.value! : undefined,
    // 本位幣不需要換匯,送 undefined 讓 server 自己歸零
    // 自訂匯率是帳單上的實際匯率,手續費已經在裡面了
    fx_markup_pct: isForeign.value ? (hasOverride.value ? 0 : markupPct.value) : undefined,
    payers: payers.value.map((p) => (p.amount == null ? { member_id: p.member_id } : { member_id: p.member_id, amount: p.amount })),
    split: splitPayload,
  };
}

function onSubmit() {
  if (!canSubmit.value) return;
  emit('submit', buildPayload());
}

// ── 連續記帳 ────────────────────────────────────────────────
const amountField = ref<{ focus: () => void } | null>(null);

/** 沒手動改過日期的新增表單,跟著今天走(PWA 可能開著過了午夜) */
function alignToToday(): void {
  now.value = new Date();
  if (!props.initial && !dateTouched.value) spentAt.value = todayLocal(now.value);
}
function onVisibilityChange(): void {
  if (document.visibilityState === 'visible') alignToToday();
}
onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange);
  // 編輯時不自動 focus:進來多半只是改一個欄位
  if (!props.initial) amountField.value?.focus();
});
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisibilityChange));

/**
 * 記完一筆之後把表單準備好記下一筆。**呼叫端是「記一筆」那頁**(編輯不會用到)。
 *
 * 分成兩堆,判準是「這個欄位換一筆之後還會不會是同一個值」:
 *
 *   清掉  說明 / 金額 / 分類 / 備註 / 覆寫匯率(收合區一併收起)
 *         這些是「這一筆是什麼」。留著等於把上一筆的內容偷偷掛到下一筆上,
 *         而使用者只會檢查自己剛打的那格。覆寫匯率尤其危險 —— 它是照著
 *         某一張信用卡帳單填的,套到下一筆就是一個沒人會發現的錯誤匯率。
 *
 *   留著  幣別 / 日期 / 付款方式 / 共同或個人 / 付款人 / 分攤 / 公費開關 / 換匯加成
 *         這些是「現在在什麼情境記帳」。在京都的居酒屋連記三筆,幣別、日期、
 *         誰付的、幾個人分,三次都一樣 —— 每記一筆就重設一次,等於逼使用者
 *         把同樣的東西再點三遍,那正是這個功能要解決的問題。
 *
 * (使用者明確要求過幣別不要跳回預設值;上面那條規則把它一起涵蓋了。)
 */
function startNextEntry(): void {
  description.value = '';
  amountInput.value = null;
  category.value = '';
  note.value = '';
  fxOverride.value = null;
  showAdvanced.value = false;
  detailsOpen.value = false;
  splitOpen.value = false;
  customOpen.value = false;
  alignToToday();
  // 手機上點完送出鍵盤會收起來,focus 回金額欄可以直接接著打下一筆。
  nextTick(() => amountField.value?.focus());
}

defineExpose({ startNextEntry });

const isForeign = computed(() => currency.value !== props.baseCurrency);
const amountStep = computed(() => (EXPONENT[currency.value] === 0 ? '1' : '0.01'));
/** 0 與負數不是匯率:不拿去試算,也擋下送出 */
const hasOverride = computed(() => isForeign.value && fxOverride.value != null && fxOverride.value > 0);
const fxInvalid = computed(() => isForeign.value && fxOverride.value != null && fxOverride.value <= 0);
// 送出被這一格擋住時要看得到它:填錯期間不讓收起來,改對之後收不收由使用者決定
watch([fxInvalid, showAdvanced], ([invalid, open]) => {
  if (invalid && !open) showAdvanced.value = true;
}, { immediate: true });
const currencyOptions = CURRENCIES.map((c) => ({ value: c, label: `${CURRENCY_LABEL[c] ?? c} (${c})` }));
const amountId = useId();

// ── 換匯加成:只有刷卡預設要加 ────────────────────────────────
/**
 * **刷卡**才有國外交易手續費:國際組織費 + 發卡行加收,
 * 台灣的 Visa / Mastercard / JCB 實務上合計約 **1.5%**(AmEx 約 2%)。
 *
 * **現金預設 0%。** 這個團的做法是出發前就在台灣把現金換好,
 * 那筆錢的成本在換鈔當下就固定了 —— 記帳時再加一次價差等於重複計價,
 * 算出來的台幣金額會比實際付出的還多。
 * (在當地 ATM 提領或臨櫃換的話才有價差,那種情況逐筆自己填。)
 *
 * 兩個預設值的唯一來源都是 server 的 runtimeConfig(cardFeePct / cashSpreadPct),
 * 經 GET /api/trips/:trip 的 fx_defaults 帶進來,前端不自己寫死一份。
 */
const DEFAULT_MARKUP = { cash: 0, card: 1.5 };

/**
 * 某個「(幣別, 付款方式)」組合的預設加成。
 * 刻意做成吃參數的函式,而不是只留下面那個 computed —— applyInitial 要問的是
 * **存下來那筆自己的組合**的預設值,而 computed 只認得當下 ref 的值。
 */
function defaultMarkupFor(cur: string, method: PaymentMethod): number {
  // 本位幣不需要換匯,任何加成都沒有意義(和 server 同一條規則)
  if (cur === props.baseCurrency) return 0;
  const d = props.fxDefaults;
  return method === 'card'
    ? (d?.card_fee_pct ?? DEFAULT_MARKUP.card)
    : (d?.cash_spread_pct ?? DEFAULT_MARKUP.cash);
}

const markupDefault = computed(() => defaultMarkupFor(currency.value, paymentMethod.value));

const markupInput = ref<number | null>(null);
/** 使用者自己改過的話,就不要再被切換付款方式蓋掉 */
const markupTouched = ref(false);

/** 沒被改過就跟著付款方式 / 幣別自動帶入預設值 */
watch(markupDefault, (next) => {
  if (!markupTouched.value) markupInput.value = next;
}, { immediate: true });

const markupPct = computed(() => {
  if (!isForeign.value) return 0;
  const v = markupInput.value;
  return v == null || !Number.isFinite(v) ? markupDefault.value : v;
});

/** 手續費欄收合時會卸載,input 的 min / max 擋不到送出,要自己檢查 */
const markupInvalid = computed(() =>
  isForeign.value && !hasOverride.value && (markupPct.value < 0 || markupPct.value > 100));

function resetMarkup(): void {
  markupTouched.value = false;
  markupInput.value = markupDefault.value;
}

/** 加成之後,1 外幣實際被當成多少本位幣 —— 讓使用者看得到這個%到底影響什麼 */
const markupHint = computed(() => {
  const pct = markupPct.value;
  if (!isForeign.value) return '';
  if (!pct) {
    return paymentMethod.value === 'cash'
      ? '直接用當日中價換算,不加價差。'
      : '不加計任何手續費,直接用當日中價換算。';
  }
  return `換算時在當日中價上加 ${pct}% —— ${
    paymentMethod.value === 'card' ? '相當於國外交易手續費' : '相當於換鈔價差'}。`;
});

// ── 日期與付款方式摘要 ──────────────────────────────────────
const today = computed(() => todayLocal(now.value));
const yesterday = computed(() => yesterdayLocal(now.value));

const pickedDate = computed<string>({
  get: () => spentAt.value,
  set: (v) => {
    dateTouched.value = v !== today.value;
    spentAt.value = v;
  },
});
/** '' = 兩顆都不選 */
const dateChip = computed<string>({
  get: () => (spentAt.value === today.value ? today.value : spentAt.value === yesterday.value ? yesterday.value : ''),
  set: (v) => { pickedDate.value = v; },
});

const hasDate = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(spentAt.value));
// 日期有問題時摘要直接攤開,使用者才找得到要改哪裡
watch(hasDate, (ok) => { if (!ok) detailsOpen.value = true; }, { immediate: true });

const dateLabel = computed(() => {
  if (!hasDate.value) return '未選日期';
  const [y, m, d] = spentAt.value.split('-');
  const short = y === today.value.slice(0, 4) ? `${Number(m)}/${Number(d)}` : `${y}/${Number(m)}/${Number(d)}`;
  if (spentAt.value === today.value) return `今天 ${short}`;
  if (spentAt.value === yesterday.value) return `昨天 ${short}`;
  return `${short}(不是今天)`;
});

const feeLabel = computed(() => {
  if (!isForeign.value) return '';
  if (hasOverride.value) return '自訂匯率';
  if (!markupPct.value) return '';
  return `${paymentMethod.value === 'card' ? '手續費' : '價差'} ${markupPct.value}%`;
});

// ── 公費剩多少 ──────────────────────────────────────────────
/** null = 不知道,整段不顯示 */
const potLeft = computed<number | null>(() =>
  props.potRemaining ? props.potRemaining[currency.value] ?? 0 : null);
const potAfter = computed<number | null>(() =>
  potLeft.value == null || !fromPot.value || amountMinor.value <= 0 ? null : potLeft.value - amountMinor.value);

function potAmountText(minor: number): string {
  return minor < 0 ? `超支 ${formatMoney(-minor, currency.value)}` : `還剩 ${formatMoney(minor, currency.value)}`;
}

// ── 排版 ────────────────────────────────────────────────────
const [DefineKind, ReuseKind] = createReusableTemplate();
const [DefineText, ReuseText] = createReusableTemplate();
const [DefineSplit, ReuseSplit] = createReusableTemplate();
const [DefineWhenPay, ReuseWhenPay] = createReusableTemplate();
const [DefineFx, ReuseFx] = createReusableTemplate();
const [DefineSubmit, ReuseSubmit] = createReusableTemplate();

const isLarge = useMediaQuery('(min-width: 64rem)');
/** 寬螢幕的記一筆頁:分欄、全部攤開、送出鈕放在摘要卡裡 */
const wide = computed(() => props.layout === 'page' && isLarge.value);

const kindOptions = computed(() => {
  // 標題列裡的小切換:窄螢幕只放兩個字
  if (props.kindTarget) {
    return wide.value
      ? [{ value: 'shared' as const, label: '共同花費' }, { value: 'personal' as const, label: '個人花費' }]
      : [{ value: 'shared' as const, label: '共同' }, { value: 'personal' as const, label: '個人' }];
  }
  return [
    { value: 'shared' as const, label: '共同花費', description: '要分攤' },
    { value: 'personal' as const, label: '個人花費', description: '只算自己的' },
  ];
});

// ── 分類 ──
const customCategory = computed(() => !!category.value && !props.categories?.includes(category.value));
// 已經有自訂值(編輯舊帳)就要看得到。打開後不跟著內容收起,不然刪到一半輸入框會消失
watch(customCategory, (yes) => { if (yes) customOpen.value = true; }, { immediate: true });
const showCustomInput = computed(() => wide.value || customOpen.value || !props.categories?.length);

// ── 名字與分攤摘要 ──
const nameOf = (id: string) => props.members.find((m) => m.id === id)?.name ?? '未知成員';

/** 公費付的分攤是哪些人。新記的一定是全員;編輯舊帳可能只有部分人,要照實寫 */
const potSharers = computed(() => {
  const ids = split.value.mode === 'equal' ? split.value.members : Object.keys(splitPreview.value);
  const names = ids.map(nameOf).join('、');
  const how = split.value.mode === 'equal' ? '均分' : '指定金額';
  return ids.length === people.value.length
    ? { all: true, text: `全部 ${ids.length} 人${how}` }
    : { all: false, text: `${ids.length} 人${how}:${names}` };
});

const splitRow = computed<{ text: string; warn: boolean }>(() => {
  const all = people.value.length;
  if (fromPot.value) {
    const { all: everyone, text } = potSharers.value;
    return { text: `${text}(${pot.value?.name}付${everyone ? ',固定' : ''})`, warn: false };
  }
  if (split.value.mode === 'equal') {
    const ids = split.value.members;
    if (!ids.length) return { text: '還沒選誰要分攤', warn: true };
    if (ids.length === all) return { text: `全部 ${all} 人均分`, warn: false };
    if (ids.length === 1) return { text: `只算${nameOf(ids[0]!)}一個人`, warn: false };
    return { text: `${ids.length} 人均分:${ids.map(nameOf).join('、')}`, warn: false };
  }
  if (amountMinor.value && splitDiffMinor.value !== 0) {
    const diff = splitDiffMinor.value;
    return {
      text: `指定金額,${diff > 0 ? '還差' : '超出'} ${formatMoney(Math.abs(diff), currency.value)}`,
      warn: true,
    };
  }
  const count = Object.keys(splitPreview.value).length;
  return { text: count ? `指定金額 · ${count} 人` : '指定金額', warn: false };
});

/** 「這筆會這樣記」。數字全部來自上面那幾份試算,這裡只排版 */
const summaryLines = computed<SummaryLine[]>(() => {
  if (amountMinor.value <= 0) return [];
  const money = (minor: number) => formatMoney(minor, currency.value);
  const out: SummaryLine[] = [];

  for (const p of payers.value) {
    const minor = p.amount == null
      ? (payers.value.length === 1 ? amountMinor.value : 0)
      : toMinor(p.amount, currency.value);
    if (p.member_id && minor > 0) out.push({ label: `${nameOf(p.member_id)} 付`, value: money(minor) });
  }

  if (kind.value === 'personal') {
    out.push({ label: '只算自己的,不分攤', value: '' });
  }
  else {
    const entries = Object.entries(splitPreview.value);
    const first = entries[0]?.[1];
    // 除不盡或指定金額時逐人列:寫「各分攤」就會有人對不上
    if (split.value.mode === 'equal' && first != null && entries.every(([, v]) => v === first)) {
      out.push({ label: entries.length === 1 ? `${nameOf(entries[0]![0])} 分攤` : `${entries.length} 人各分攤`, value: money(first) });
    }
    else {
      for (const m of people.value) {
        const v = splitPreview.value[m.id];
        if (v != null) out.push({ label: `${m.name} 分攤`, value: money(v) });
      }
    }
  }

  const single = payers.value.length === 1 ? payers.value[0]!.member_id : null;
  const cashLeft = single ? props.cashByMember?.[single]?.[currency.value] : undefined;
  if (paymentMethod.value === 'cash' && single && cashLeft != null) {
    const after = cashLeft - amountMinor.value;
    out.push(after >= 0
      ? { label: `記完${nameOf(single)}的現金還剩`, value: money(after) }
      // 負號和金額不能拆成兩行
      : { label: `記完${nameOf(single)}的現金變成(可能有換匯或提款還沒記)`, value: `-\u2060${money(-after)}`, tone: 'warn' });
  }
  if (potAfter.value != null) {
    out.push(potAfter.value >= 0
      ? { label: `記完${pot.value?.name}還剩`, value: money(potAfter.value) }
      : { label: `記完${pot.value?.name}會超支`, value: money(-potAfter.value), tone: 'warn' });
  }
  return out;
});

const potChipNote = computed(() => {
  if (potLeft.value == null) return '';
  return potLeft.value < 0
    ? `(超支 ${formatMoney(-potLeft.value, currency.value)})`
    : `(剩 ${formatMoney(potLeft.value, currency.value)})`;
});

// ── 編輯:把既有支出預填回表單 ────────────────────────────────
/**
 * 金額打好了卻還沒選人時,按鈕自己講缺什麼:手機的問題清單在第一屏外,
 * 只看到一顆按不下去的鈕會以為壞了。
 */
const submitText = computed(() => {
  if (!wide.value && amountMinor.value > 0 && payerMissing.value) {
    return kind.value === 'personal' ? '先選是誰花的' : '先選誰付的錢';
  }
  return props.submitLabel || '記下這筆';
});

/**
 * 分攤模式的反推 —— 這是整個編輯功能唯一有失真的地方,所以講清楚。
 *
 * DB 只存「算完的每人金額」(expense_shares),**不存當初選的是
 * equal / shares / exact**。所以編輯時只能從金額回推,而回推必然會失真。
 *
 * 判定規則:拿 shared/split.ts 的 splitEqually()(和 server 寫入時同一份程式碼)
 * 重算一次,每個人都對得上才算 equal,否則一律 exact。
 * 刻意用重算而不是「大家金額一樣就是均分」—— 100 日圓三個人分是 34/33/33,
 * 只比相等會把一個貨真價實的均分誤判成自訂金額。
 *
 * 兩個已知失真,**都是預期行為,不是 bug**:
 *
 *  1. 舊資料裡原本選「按份數」(2:1:1)的,進來會顯示成「指定金額」。
 *     份數本身沒有被存下來,救不回來 —— 而且表單已經不再提供那個模式
 *     (見 SplitEditor 的說明),所以這條只會發生在改動之前記的帳上。
 *  2. 原本用「指定金額」手動填出剛好等於均分的數字,進來會顯示成「均分」。
 *
 * 兩種情況下畫面顯示的每人金額都和 DB 一模一樣,直接按儲存也不會改動任何數字 ——
 * 「送出後的 shares 金額 === 進來時的 shares 金額」才是這裡要保證的不變量,
 * 「還原使用者當初點了哪顆按鈕」做不到,也不影響帳的正確性。
 *
 * 真正會咬人的是第 1 種的後續操作:使用者若在按份數的支出上改了總金額,
 * 系統會按「指定金額」原封不動保留舊的每人金額,合計就對不上 ——
 * 但這時 SplitEditor 的差額提示會立刻紅字擋住送出,不會靜靜寫錯帳。
 */
function inferSplit(src: Expense): SplitDraft {
  const lines = src.shares ?? [];
  const ids = lines.map((s) => s.member_id);
  const equal = splitEqually(src.amount_minor, ids);
  const isEqual = ids.length > 0 && lines.every((s) => equal.get(s.member_id) === s.amount_minor);
  return {
    mode: isEqual ? 'equal' : 'exact',
    // 三種模式的草稿都填好(份數除外,它無從回推)——
    // 使用者切到別的模式時看到的是同一批人,不會突然變成空白。
    members: ids,
    shares: {},
    amounts: Object.fromEntries(lines.map((s) => [s.member_id, fromMinor(s.amount_minor, src.currency)])),
  };
}

/**
 * 預填。難點是單位:DB 的 payers / shares 是 amount_minor(日幣 3857、台幣 123456),
 * 而表單欄位是人類單位 —— 一律走 shared/money.ts 的 fromMinor(),不自己寫除法,
 * 不然 TWD 的兩位小數遲早會在某個地方被除錯。
 */
function applyInitial(src: Expense): void {
  kind.value = src.kind;
  description.value = src.description ?? '';
  category.value = src.category ?? '';
  currency.value = src.currency;
  amountInput.value = fromMinor(src.amount_minor, src.currency);
  paymentMethod.value = src.payment_method;
  spentAt.value = src.spent_at;
  note.value = src.note ?? '';
  fxOverride.value = src.fx_rate_override;
  // 有覆寫匯率就把進階區打開 —— 收起來的話使用者會看不到自己當初填的數字,
  // 以為它不見了(而它其實還在,而且正影響換算結果)。
  showAdvanced.value = src.fx_rate_override != null;

  /**
   * 加成:存下來的值就是當初的決定,markupDefault 的 watcher 不能在下一拍
   * 用預設值蓋掉它 —— 使用者只是進來改個說明,刷卡手續費就被偷偷從 2% 改回 1.5%。
   * 所以初次載入時**必須**擋住那個 watcher。
   *
   * 但無條件 `markupTouched = true` 擋得太久 —— 它擋的是這張表單的一輩子,
   * 連使用者自己在編輯中換付款方式都不再帶入預設值:JPY 現金(0%)改成刷卡,
   * 手續費會留在 0% 送出,而同一筆用「記一筆」新增成刷卡卻是 1.5% ——
   * 同一筆花費新增和編輯算出不同的本位幣金額。反方向(刷卡改現金)更糟,
   * 把國外交易手續費留在現金花費上,多算 1.5%。
   *
   * 所以只有「當初真的自訂過」才算 touched:把存下來的值和**它自己那個
   * (幣別, 付款方式) 組合**的預設值比,不一樣才是使用者動過手。當初就是走預設的,
   * 就繼續跟隨預設,換付款方式時預設值才跟得上;自訂過的值依舊不會被蓋掉。
   * (比的時候用 defaultMarkupFor(src...) 而不是 markupDefault —— 後者是 computed,
   * 講的是「當下 ref 的組合」,依賴 applyInitial 裡的賦值順序太脆。)
   */
  // 有自訂匯率的那筆存的加成是 0(不是使用者的選擇):讓它跟隨預設,
  // 清掉自訂匯率後才會回到預設值。
  const fallbackMarkup = defaultMarkupFor(src.currency, src.payment_method);
  const savedMarkup = src.fx_rate_override != null ? fallbackMarkup : src.fx_markup_pct ?? 0;
  markupInput.value = savedMarkup;
  markupTouched.value = savedMarkup !== fallbackMarkup;

  /**
   * 付款人:server 對「單一付款人」是把全額寫進 expense_payers 的,
   * 所以讀回來一定有金額。這裡把它還原成 amount = null(= 慣例上的「全額」),
   * PayerEditor 才會停在單一付款人模式,而不是一進來就變成多人墊款、
   * 逼使用者面對一個他從來沒填過的金額欄。
   */
  const paid = src.payers ?? [];
  const single = paid.length === 1 && paid[0]!.amount_minor === src.amount_minor;
  payers.value = paid.map((p) => ({
    member_id: p.member_id,
    amount: single ? null : fromMinor(p.amount_minor, src.currency),
  }));

  split.value = inferSplit(src);

  /**
   * 公費開關:這筆真的是公費付的就打開它。
   *
   * 以前這裡刻意保持關閉,理由是 fromPot 會**改寫**付款人與分攤成
   * 「公費付、全員均分」—— 猜錯(公費付但只有兩個人分攤)等於在使用者
   * 沒動手的情況下改掉他的帳。那個顧慮是對的,但關掉開關的代價更大:
   * 付款人選單現在只放真人(見 payerChoices),開關關著的話這筆帳的付款人
   * 就變成一個選單裡不存在的選項,而公費那顆 chip 卻沒有亮起來。
   *
   * 所以改成「打開開關,但擋掉那一次改寫」——potSyncSuspended 讓連動的
   * watcher 跳過這一拍,載進來的 payers / shares 原封不動。使用者不動手的話
   * 送出去的還是同一筆數字;真的想重新套用公費規則,取消勾選再勾一次就會生效。
   *
   * 判定用「單一付款人而且就是公費」。多人墊款其中一位是公費(只有直接打 API
   * 造得出來)不算 —— 那種形狀沒辦法用這個開關表達,交給 payerChoices 的
   * 例外分支把公費留在選單裡。
   */
  const potId = pot.value?.id;
  const paidByPot = !!potId && paid.length === 1 && paid[0]!.member_id === potId;
  if (fromPot.value !== paidByPot) {
    potSyncSuspended = true;
    fromPot.value = paidByPot;
    nextTick(() => { potSyncSuspended = false; });
  }
}

/**
 * immediate:編輯用的 sheet 是帶著資料一起掛載的,不能等到下一拍才填 ——
 * PayerEditor 的「單一 / 多人」模式是在它自己的 setup 讀 model 長度決定的,
 * 晚一步填,它就已經用空的 model 決定好模式了。
 */
watch(() => props.initial, (src) => {
  if (src) applyInitial(src);
}, { immediate: true });

/**
 * 收起來的分攤列(keep-mounted)裡有填錯的數字時,瀏覽器會擋下送出,卻沒辦法在
 * 看不到的欄位上顯示提示 —— 使用者只覺得按了沒反應。這裡把它展開,再請瀏覽器重講一次。
 * invalid 事件不會冒泡,所以要用 capture 接。
 */
function revealInvalid(event: Event): void {
  const field = event.target as HTMLInputElement;
  // 瀏覽器只指出第一個錯的欄位;它本來就看得到的話不用插手
  if (splitOpen.value || field.checkVisibility() || field !== field.form?.querySelector('input:invalid')) return;
  splitOpen.value = true;
  // 等收合區真的顯示出來才指得到它
  nextTick(() => requestAnimationFrame(() => field.reportValidity()));
}

/**
 * Tab 走到的欄位捲到黏底區之外(距離見下面的 scroll-margin)。瀏覽器聚焦時的自動捲動不夠:
 * 多行欄位只保證游標那一行看得到。只掛在按鍵上,滑鼠和觸控點欄位不會跳。
 */
function revealFocused(event: KeyboardEvent): void {
  (event.target as HTMLElement).scrollIntoView({ block: 'nearest' });
}
</script>

<template>
  <form
    :class="wide ? 'grid flex-1 grid-cols-2 items-stretch gap-5 xl:grid-cols-3' : 'flex flex-col gap-2.5 md:gap-3'"
    @submit.prevent="onSubmit" @keyup.tab="revealFocused" @invalid.capture="revealInvalid"
  >
    <!-- 窄版與寬版放在不同位置的區塊,先定義一次 -->
    <DefineKind>
      <UiSegmented
        v-model="kind"
        emphasis
        aria-label="花費類型"
        :class="kindTarget && (wide ? 'w-64' : 'w-32')"
        :options="kindOptions"
      />
    </DefineKind>

    <DefineText>
      <UiAppField v-model="description" label="說明(選填)" placeholder="例如:3/8 吃飯" />
      <UiAppField v-model="note" label="備註" type="textarea" placeholder="選填" />
    </DefineText>

    <DefineSplit>
      <ExpenseSplitEditor
        v-if="!fromPot"
        v-model="split" :members="people" :currency="currency"
        :amount-minor="amountMinor" :preview="splitPreview"
        :sum-minor="splitSumMinor" :diff-minor="splitDiffMinor"
        :recent-groups="recentGroups" :hide-title="!wide" />
      <!-- 公費模式:不給編輯,但要看得到結果,不然是黑箱 -->
      <div v-else>
        <h3 class="text-base font-bold">每人分攤</h3>
        <ul class="mt-2">
          <UiStatRow v-for="m in people" :key="m.id" as="li" :label="m.name">
            <UiMoney :minor="splitPreview[m.id] ?? 0" :currency="currency" size="sm" />
          </UiStatRow>
        </ul>
      </div>
    </DefineSplit>

    <DefineWhenPay>
      <div :class="wide ? 'space-y-3' : 'space-y-4'">
        <!-- 寬螢幕併成一行:省下的高度讓送出鈕留在第一屏 -->
        <div :class="wide ? 'flex items-end gap-2' : 'space-y-2'">
          <UiAppField v-model="pickedDate" label="日期" type="date" :class="wide && 'min-w-0 flex-1'" />
          <UiSegmented
            v-model="dateChip"
            variant="chips"
            :class="wide && 'w-auto shrink-0'"
            aria-label="日期快選"
            :options="[{ value: today, label: '今天' }, { value: yesterday, label: '昨天' }]"
          />
        </div>

        <UiFieldGroup label="付款方式">
          <UiSegmented
            v-model="paymentMethod"
            aria-label="付款方式"
            :options="[
              { value: 'cash', label: '現金', icon: 'lucide:banknote' },
              { value: 'card', label: '刷卡', icon: 'lucide:credit-card' },
            ]"
          />
        </UiFieldGroup>

        <!-- 換算誤差要講清楚,不要讓使用者以為這是精準金額 -->
        <!-- 寬螢幕的現金:下面價差欄的說明講的是同一件事,省掉這段 -->
        <p
          v-if="isForeign && !hasOverride" class="text-xs leading-relaxed text-muted-foreground"
          :class="wide && paymentMethod === 'cash' && 'hidden'"
        >
          <template v-if="paymentMethod === 'card'">
            刷卡的匯率以店家請款日為準,這裡先用當日中價估算;收到帳單後可用「自訂匯率」回填。
          </template>
          <template v-else>
            現金直接用當日中價換算,不加計價差 —— 出發前換好的現金,成本在換鈔當下就固定了。
            在當地才換的話可以自己填價差。
          </template>
        </p>
        <p v-else-if="hasOverride" class="text-xs leading-relaxed text-muted-foreground">
          已填自訂匯率,直接用它換算,不另加手續費。
        </p>

        <!-- 國外交易手續費 / 換鈔價差。有預設值,但一定要能改 —— 每張卡都不一樣 -->
        <UiFieldGroup
          v-if="isForeign && !hasOverride"
          :label="paymentMethod === 'card' ? '國外交易手續費' : '換匯價差'"
        >
          <template v-if="markupPct !== markupDefault" #action>
            <UiAppButton variant="plain" size="sm" @click="resetMarkup">
              回到預設 {{ markupDefault }}%
            </UiAppButton>
          </template>
          <UiAmountInput
            v-model="markupInput"
            suffix="%" step="0.1" min="0" max="100"
            :invalid="markupInvalid"
            :placeholder="String(markupDefault)"
            :aria-label="paymentMethod === 'card' ? '國外交易手續費百分比' : '換匯價差百分比'"
            @input="markupTouched = true"
          />
          <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {{ markupHint }}
            <template v-if="paymentMethod === 'card' && !markupTouched">
              Visa / Mastercard / JCB 多為 1.5%(AmEx 約 2%)。
            </template>
            <template v-else-if="paymentMethod === 'cash' && !markupTouched">
              在當地提款或換鈔才需要填。
            </template>
          </p>
        </UiFieldGroup>
      </div>
    </DefineWhenPay>

    <!-- 進階:匯率覆寫。收合起來,因為多數時候不需要 -->
    <DefineFx>
      <UiDisclosure v-model:open="showAdvanced" title="進階:自訂匯率" trigger-class="min-h-11" content-class="space-y-2 pt-1">
        <UiAppField
          v-model="fxOverride" type="number" step="0.000001"
          :label="`1 ${currency} = ? ${baseCurrency}`" placeholder="留空則用當日匯率"
          :error="fxInvalid ? '自訂匯率必須大於 0' : null" />
        <p class="text-xs text-muted-foreground">
          收到信用卡帳單後,可以用帳單上的實際匯率回填,這筆的換算金額就會精準。
        </p>
      </UiDisclosure>
    </DefineFx>

    <DefineSubmit>
      <!-- 錯誤跟著送出鈕走:表單很長,放在上面會按了沒反應 -->
      <div v-if="errorMessage" class="mb-2 rounded-xl bg-card">
        <UiNotice tone="debit">{{ errorMessage }}</UiNotice>
      </div>
      <UiAppButton type="submit" variant="primary" size="lg" block icon="lucide:check" :disabled="!canSubmit" :loading="submitting">
        {{ submitText }}
      </UiAppButton>
    </DefineSubmit>

    <!-- 共同 / 個人:雙軌帳本的入口。記一筆頁放在標題列右側 -->
    <Teleport v-if="kindTarget" defer :to="kindTarget">
      <ReuseKind />
    </Teleport>
    <ReuseKind v-else />

    <!-- ── 左欄:這一筆是什麼 ── -->
    <div :class="wide ? 'flex min-w-0 flex-col gap-5' : 'contents'">
      <!-- 金額:櫃檯前最確定的一個數字,放最前面、字最大 -->
      <!-- 手機版這兩張卡的上下留白收一點,分攤那一列才露得出來 -->
      <UiPanel class="max-md:gap-2.5! max-md:py-3!">
        <div class="flex items-center justify-between gap-3">
          <ScLabel :for="amountId" class="leading-5 font-bold">
            金額 <span class="text-debit">*</span>
          </ScLabel>
          <!-- 寬螢幕收掉上下高度,三欄的標題才會對齊 -->
          <UiAppSelect v-model="currency" :options="currencyOptions" size="sm" class="lg:-my-2.5" aria-label="幣別" />
        </div>
        <div class="relative">
          <span
            class="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-base text-muted-foreground"
            aria-hidden="true"
          >{{ CURRENCY_SYMBOL[currency] }}</span>
          <ScInput
            :id="amountId"
            ref="amountField"
            type="number"
            inputmode="decimal"
            :step="amountStep"
            placeholder="0"
            required
            :model-value="amountInput"
            class="tnum h-14 border-2 border-primary pr-3.5 pl-14 text-right text-3xl font-bold tracking-tight md:text-4xl xl:h-18"
            @update:model-value="amountInput = parseAmount($event)"
          />
        </div>

        <div class="flex flex-wrap gap-1.5" role="group" aria-label="分類">
          <button
            v-for="c in categories ?? []"
            :key="c"
            type="button"
            class="min-h-11 max-w-full min-w-11 cursor-pointer truncate rounded-full border-2 px-2 text-[0.8125rem] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            :class="[categoryStyle(c).tone, category === c ? 'border-current font-bold' : 'border-transparent']"
            :aria-pressed="category === c"
            @click="category = category === c ? '' : c; customOpen = false"
          >
            {{ c }}
          </button>
          <button
            v-if="!wide && categories?.length"
            type="button"
            class="min-h-11 max-w-full min-w-11 cursor-pointer truncate rounded-full border border-dashed border-input px-2 text-[0.8125rem] text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            :class="customCategory && 'border-solid border-primary font-bold text-primary'"
            :aria-expanded="showCustomInput"
            :aria-label="customCategory ? `自訂分類:${category}` : undefined"
            @click="customOpen = !customOpen"
          >
            <!-- 收起輸入框之後,填了什麼還是要看得到 -->
            {{ customCategory ? category : '自訂' }}
          </button>
        </div>
        <UiAppField
          v-if="showCustomInput"
          v-model="category"
          :label="wide ? '自訂分類' : undefined"
          aria-label="自訂分類"
          placeholder="自己打一個分類(選填)"
        />
      </UiPanel>

      <UiPanel v-if="wide" grow>
        <ReuseText />
      </UiPanel>
    </div>

    <!-- ── 中欄:誰付、誰分攤 ── -->
    <div :class="wide ? 'flex min-w-0 flex-col gap-5' : 'contents'">
      <UiPanel :grow="wide" class="max-md:gap-2.5! max-md:py-3!">
        <ExpensePayerEditor
          v-model="payers" :members="payerChoices" :currency="currency"
          :amount-minor="amountMinor" :summary="payerSummary"
          :single-only="kind === 'personal'"
          :title="kind === 'personal' ? '這筆是誰花的' : undefined"
          :pot="kind === 'shared' ? pot : null"
          :pot-label="pot?.name"
          :pot-note="potChipNote"
          :pot-selected="fromPot"
          @update:pot-selected="fromPot = $event" />

        <UiNotice v-if="potAfter !== null && potAfter < 0" variant="inline" tone="warn">
          超過{{ pot?.name }}剩下的錢,記完會{{ potAmountText(potAfter) }}。仍然可以送出。
        </UiNotice>
        <UiNotice v-if="fromPot" variant="inline">
          付款人與分攤已鎖定,{{ potSharers.text }}。{{ pot?.name }}本身不分攤 ——
          它是出錢的一方,剩多少會在「總覽」算出來。
        </UiNotice>

        <UiNotice v-if="kind === 'personal'" icon="lucide:user">
          個人花費不分攤,全額算在付款人自己頭上。
        </UiNotice>

        <template v-if="wide">
          <div v-if="kind === 'shared'" class="border-t pt-4">
            <ReuseSplit />
          </div>
        </template>

        <!-- 單欄:分攤、日期與付款方式各收成一列,原地展開 -->
        <div v-else class="-mb-2 divide-y border-t">
          <UiDisclosure
            v-if="kind === 'shared'" v-model:open="splitOpen" keep-mounted
            trigger-class="min-h-12" content-class="pb-3"
          >
            <template #trigger>
              <span class="min-w-0 truncate text-sm font-medium" :class="splitRow.warn && 'font-semibold text-warn'">
                {{ splitRow.text }}
              </span>
            </template>
            <template #meta>
              <span class="text-sm font-semibold text-primary">{{ fromPot ? '看分攤' : '改分攤' }}</span>
            </template>
            <ReuseSplit />
          </UiDisclosure>

          <!-- 摘要一直看得到日期,記錯天才會發現 -->
          <UiDisclosure v-model:open="detailsOpen" trigger-class="min-h-12" content-class="pt-1 pb-3">
            <template #trigger>
              <span class="min-w-0 text-sm font-medium">
                <span
                  class="tnum"
                  :class="!hasDate ? 'font-semibold text-debit' : spentAt !== today && 'font-semibold text-warn'"
                >{{ dateLabel }}</span>
                <span class="inline-block">・{{ paymentMethod === 'card' ? '刷卡' : '現金' }}</span>
                <span
                  v-if="feeLabel" class="inline-block"
                  :class="markupInvalid ? 'font-semibold text-debit' : 'text-muted-foreground'"
                >・{{ feeLabel }}</span>
              </span>
            </template>
            <template #meta>
              <span class="text-sm font-semibold text-primary">改日期或付款方式</span>
            </template>
            <ReuseWhenPay />
          </UiDisclosure>
        </div>
      </UiPanel>

      <!-- 單欄的摘要緊跟著付款人 / 分攤 / 日期,改了馬上看得到結果 -->
      <EntrySummary v-if="!wide && summaryLines.length" compact :lines="summaryLines" :problems="[]" />
    </div>

    <!-- ── 右欄:日期付款方式、摘要與送出。只有兩欄時(lg)橫跨底下、兩張並排 ── -->
    <div v-if="wide" class="col-span-2 grid min-w-0 grid-cols-2 gap-5 xl:col-span-1 xl:flex xl:flex-col">
      <UiPanel title="日期與付款方式">
        <ReuseWhenPay />
        <div v-if="isForeign" class="border-t pt-1">
          <ReuseFx />
        </div>
      </UiPanel>
      <UiPanel title="這筆會這樣記" tone="primary-soft" grow>
        <EntrySummary :lines="summaryLines" :problems="problems" />
        <!-- 緊接在摘要後面:推到欄底的話,常常掉出第一屏 -->
        <div class="pt-2">
          <ReuseSubmit />
        </div>
      </UiPanel>
    </div>

    <template v-else>
      <UiPanel>
        <ReuseText />
      </UiPanel>
      <UiPanel v-if="isForeign" class="py-1.5! md:py-1.5!">
        <ReuseFx />
      </UiPanel>

      <!-- 差額要在送出前就講明白,不要讓 server 的 400 來打臉 -->
      <EntrySummary v-if="problems.length" compact :lines="[]" :problems="problems" />

      <!--
        黏在底部,拇指可及。手機的頁面上要停在分頁列之上;
        在 UiAppSheet(編輯支出)裡沒有分頁列,但要蓋住面板自己的底部留白,底色也是卡片色。
      -->
      <div
        class="sticky bottom-[calc(var(--tab-bar-h)+var(--safe-b))] z-20 bg-linear-to-t from-background from-70% to-transparent pt-3 pb-2 md:bottom-0
               [[data-sheet-panel]_&]:-bottom-[calc(var(--safe-b)+1rem)] [[data-sheet-panel]_&]:from-card [[data-sheet-panel]_&]:pb-[calc(var(--safe-b)+0.75rem)]"
      >
        <ReuseSubmit />
      </div>
    </template>
  </form>
</template>

<style scoped>
/*
 * 鍵盤 Tab 到的欄位不能藏在黏底的送出區(手機再加分頁列)或黏頂標頭後面。
 * 用 scroll-margin 掛在欄位自己身上:不動 html 的 scroll-padding,離開這頁什麼都不會留下。
 */
form :deep(:is(input, textarea, button:not([type='submit']), a, [tabindex])) {
  scroll-margin-top: 5.5rem;
  scroll-margin-bottom: calc(var(--tab-bar-h) + var(--safe-b) + 4.5rem);
}

@media (min-width: 48rem) {
  form :deep(:is(input, textarea, button:not([type='submit']), a, [tabindex])) {
    scroll-margin-top: 0;
    scroll-margin-bottom: 4.5rem;
  }
}

/* sheet 裡沒有標頭和分頁列 */
[data-sheet-panel] form :deep(:is(input, textarea, button:not([type='submit']), a, [tabindex])) {
  scroll-margin-top: 0;
  scroll-margin-bottom: calc(var(--safe-b) + 4.5rem);
}
</style>
