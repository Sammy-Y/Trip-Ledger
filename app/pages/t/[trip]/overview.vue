<script setup lang="ts">
/**
 * 總覽 —— 一頁看完這趟的全貌。
 *
 * 由上而下就是「我最想知道什麼」的順序:
 *  0. 首屏那張「目前」—— 每個幣別花了多少、公費還剩多少
 *  1. 公費的細節:誰出了多少、逐筆金流、投入 / 退還（沒設公費就不顯示這塊）
 *  2. 錢包:每人手上的現金還剩多少(首頁的「我的現金還剩」會用 #wallet 連到這裡)
 *  3. 這趟總共花了多少（逐幣別 + 換算本位幣的估算）
 *  4. 每人合計與淨額（誰墊得多、誰還要付）
 *
 * 第 0 塊是刻意的重複。這兩個數字原本一個在公費卡的最上面、一個在
 * 「這趟總花費」裡 —— 而公費卡把投入 / 已支出 / 已退還、誰投入的、
 * 金流紀錄、兩顆按鈕全都攤開,總花費因此被推到第一屏之外,
 * 「現在花多少了」變成一個要先捲動才能回答的問題。
 * 摘要在上、細節在下,細節照舊完整,不是把它們搬走。
 *
 * 逐幣別分開這件事在這頁同樣不能妥協:日幣和台幣不相加。
 * 只有「換算本位幣」那一欄是估算的參考值,而且必須標明。
 */
import type { Balance, Expense, Kind } from '~~/shared/types';
import { CURRENCY_LABEL, EXPONENT, formatMoney, fromMinor, toMinor } from '~~/shared/money';
import { splitEqually } from '~~/shared/split';

const tripId = useTripId();
const api = useApi();
const { trip, members, pot, people, memberName } = useTrip(tripId);
// 用 trip.id 而不是網址那一段:同一趟可能從 id 或 share_token 進來
const { defaults: entryDefaults } = useEntryDefaults(() => trip.value?.id);

const { shareHref, copyShareLink } = useShareLink();

const baseCurrency = computed(() => trip.value?.base_currency ?? 'TWD');
const pageTitle = computed(() => (trip.value?.name ? `${trip.value.name} — 總覽` : '總覽'));
useHead({ title: pageTitle });

// ── 資料 ────────────────────────────────────────────────────
// 和支出頁共用同一組 useAsyncData key,切頁不會重抓
function useExpenses(kind: Kind) {
  return useAsyncData<Expense[]>(
    () => `expenses:${tripId.value}:${kind}`,
    () => api.get<Expense[]>(`/api/trips/${encodeURIComponent(tripId.value)}/expenses`, { kind }),
    { default: () => [], deep: false, dedupe: 'defer' },
  );
}
const sharedTrack = useExpenses('shared');
const personalTrack = useExpenses('personal');

const balanceState = useAsyncData<Balance | null>(
  () => `balance:${tripId.value}`,
  () => api.get<Balance>(`/api/trips/${encodeURIComponent(tripId.value)}/balance`),
  { default: () => null, deep: false, dedupe: 'defer' },
);

const balance = computed(() => balanceState.data.value);
const potInfo = computed(() => balance.value?.pot ?? null);
/**
 * 每人的錢包(換了多少 / 花了多少 / 還剩多少)。issue #6
 *
 * **完全沒有換匯紀錄的旅程會拿到空陣列** —— 那是回歸保護:
 * 這個功能上線前的每一趟,這頁的每一個數字都必須一個字不變
 * (server 端的結構性保證見 utils/wallet.ts)。
 */
const wallets = computed(() => balance.value?.wallets ?? []);

const loading = computed(() =>
  balanceState.status.value === 'pending' && !balance.value);
// 三個請求都要看。只看 balance 的話,/expenses 掛掉時畫面會顯示
// 「還沒有任何花費」蓋在一趟其實有花費的旅程上 —— 那是靜靜說謊。
const errorMessage = computed(() => {
  for (const e of [balanceState.error.value, sharedTrack.error.value, personalTrack.error.value]) {
    if (e && !isAbortError(e)) return api.errorMessage(e);
  }
  return null;
});

async function refreshAll() {
  await Promise.all([
    balanceState.refresh({ dedupe: 'cancel' }),
    sharedTrack.refresh({ dedupe: 'cancel' }),
    personalTrack.refresh({ dedupe: 'cancel' }),
  ]);
}

// ── 從首頁跳到錢包(#wallet)──────────────────────────────────
/**
 * 錢包區在資料回來之後才存在,路由器內建的 hash 捲動那時多半已經找不到目標。
 * 所以自己補捲一次。三個請求都要等:上面的卡片晚一步長出來會把錢包往下推。
 * 資料已有快取時路由器也會捲,兩邊目標相同,不會打架。
 */
const route = useRoute();
const walletAnchor = ref<HTMLElement | null>(null);
/** 捲過了、使用者自己動了、或離開頁面了 —— 任何一種之後都不再捲 */
const anchorDone = new AbortController();
onBeforeUnmount(() => anchorDone.abort());

onMounted(() => {
  // history.state.forward 有值 = 按上一頁回來的,那時要還原原本的捲動位置
  if (route.hash !== '#wallet' || window.history.state?.forward) return;
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(type, () => anchorDone.abort(), { passive: true, signal: anchorDone.signal });
  }
  const settled = computed(() => !!trip.value && [balanceState, sharedTrack, personalTrack]
    .every(s => s.status.value === 'success' || s.status.value === 'error'));
  watch([walletAnchor, settled], ([el, ready]) => {
    if (!el || !ready) return;
    requestAnimationFrame(() => {
      if (anchorDone.signal.aborted) return;
      anchorDone.abort();
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    });
  }, { immediate: true, flush: 'post' });
});

// ── 這趟總花費（逐幣別）────────────────────────────────────────
interface CurrencyTotal { currency: string; sharedMinor: number; personalMinor: number; count: number }

const totals = computed<CurrencyTotal[]>(() => {
  const map = new Map<string, CurrencyTotal>();
  const add = (list: Expense[], key: 'sharedMinor' | 'personalMinor') => {
    for (const e of list) {
      const row = map.get(e.currency)
        ?? { currency: e.currency, sharedMinor: 0, personalMinor: 0, count: 0 };
      row[key] += e.amount_minor;
      row.count += 1;
      map.set(e.currency, row);
    }
  };
  add(sharedTrack.data.value ?? [], 'sharedMinor');
  add(personalTrack.data.value ?? [], 'personalMinor');
  return [...map.values()].sort((a, b) => byBaseFirst(a.currency, b.currency));
});

/** 本位幣優先,其餘按代碼 —— 不用金額排,跨幣別比大小沒有意義 */
function byBaseFirst(a: string, b: string): number {
  if (a === b) return 0;
  if (a === baseCurrency.value) return -1;
  if (b === baseCurrency.value) return 1;
  return a.localeCompare(b);
}

const hasExpenses = computed(() => totals.value.length > 0);

// ── 首屏摘要 ────────────────────────────────────────────────
/**
 * 「這個幣別花了多少 / 公費還剩多少」—— 一個幣別一列。
 *
 * 幣別取聯集,兩邊都要留:
 *   只有花費沒有公費   → 這趟根本沒用公費付這個幣別,剩餘欄留白(不是 0,是「沒這回事」)
 *   只有公費沒有花費   → 錢投進去了還沒開始花,那一列在總花費表裡完全不存在,
 *                        少了它,首屏就會漏掉一筆真的躺在信封裡的現金
 */
interface Glance {
  currency: string;
  spentMinor: number;
  /** null = 這個幣別沒有公費金流,不是剩 0 */
  potRemainingMinor: number | null;
}

const glance = computed<Glance[]>(() => {
  const potBy = new Map(
    (potInfo.value?.by_currency ?? []).map(r => [r.currency, r.remainingMinor]),
  );
  const spentBy = new Map(
    totals.value.map(t => [t.currency, t.sharedMinor + t.personalMinor]),
  );
  return [...new Set([...spentBy.keys(), ...potBy.keys()])]
    .sort(byBaseFirst)
    .map(currency => ({
      currency,
      spentMinor: spentBy.get(currency) ?? 0,
      potRemainingMinor: potBy.has(currency) ? potBy.get(currency)! : null,
    }));
});

// ── 每人合計 ────────────────────────────────────────────────
const ZERO = { sharedOwedBase: 0, personalBase: 0, totalBase: 0, unconverted: 0 };

const memberStats = computed(() => {
  const perMember = balance.value?.per_member ?? {};
  // 公費不是人,它的「合計花費」沒有意義(它付的錢已經分攤給人了),所以不列進來
  return people.value
    .map(m => ({ id: m.id, name: m.name, ...(perMember[m.id] ?? ZERO) }))
    .sort((a, b) => b.totalBase - a.totalBase);
});

const tripTotalBase = computed(() => memberStats.value.reduce((s, r) => s + r.totalBase, 0));
const unconvertedCount = computed(() => memberStats.value.reduce((s, r) => s + r.unconverted, 0));

/** 每人的淨額(逐幣別)—— 誰還要付、誰還能收 */
const netsByMember = computed(() => {
  const out = new Map<string, Array<{ currency: string; netMinor: number }>>();
  for (const [cur, block] of Object.entries(balance.value?.by_currency ?? {})) {
    for (const n of block.nets) {
      const list = out.get(n.memberId) ?? [];
      list.push({ currency: cur, netMinor: n.netMinor });
      out.set(n.memberId, list);
    }
  }
  return out;
});

// ── 投入 / 退還公費 ──────────────────────────────────────────
/**
 * 「投入公費」在資料上就是一筆 settlement:某人 → 公費。
 * 用 settlements 而不是新開一張表是刻意的 —— 那就是「錢從 A 移到 B」,
 * 和還款是同一件事,結算引擎已經正確處理了它對淨額的影響。
 *
 * ── UI 的關鍵決定:勾人,金額只填一次 ──────────────────────
 *
 * 投入公費**天生是集體行為**:「今天大家說好各拿 5,000 出來」是一個決定,
 * 不是 N 個決定。所以介面是「勾選誰參與 + 填一次金額」,
 * 而不是每個人開一次對話框填一次(兩個人就要開兩次,四個人四次)。
 *
 * 但資料模型仍然是逐人一筆金額 —— 因為「每人一樣」是常見情況而不是規則
 * (有人先墊多一點、有人身上剛好沒零錢)。所以留一個「自訂金額」的開關,
 * 打開後可以逐人微調。常見情況一次搞定,例外情況也表達得出來。
 */
const potSheetOpen = ref(false);
const potDirection = ref<'in' | 'out'>('in');
const potCurrency = ref('JPY');
/** 共用金額(人類單位)。切到自訂金額時當成各人的預設值。 */
const potAmount = ref<number | null>(null);
/** 勾選的成員 id */
const potPicked = ref<string[]>([]);
/** 打開後可以逐人微調 */
const potPerPerson = ref(false);
/** 成員 id -> 人類單位金額(只有 potPerPerson 時才用) */
const potAmounts = ref<Record<string, number | null>>({});
const potSaving = ref(false);
const potError = ref('');

const CURRENCIES = ['JPY', 'TWD'];

/** 輸入框的 step。日幣沒有輔幣,給 0.01 會讓瀏覽器允許打出 0.5 圓這種不存在的金額。 */
function stepFor(currency: string): string {
  return (EXPONENT[currency] ?? 2) === 0 ? '1' : '0.01';
}
const potStep = computed(() => stepFor(potCurrency.value));
function toMinorPot(v: number | null | undefined): number {
  if (v == null || !Number.isFinite(v)) return 0;
  return toMinor(v, potCurrency.value);
}

/** 面板裡的方向切換。沒有任何金流時沒有東西可退,和外面那顆「退還」同一個條件。 */
const directionOptions = computed(() => [
  { value: 'in' as const, label: '投入' },
  { value: 'out' as const, label: '退還', disabled: !potInfo.value?.by_currency.length },
]);
watch(potDirection, () => { potError.value = ''; });

function openPotSheet(direction: 'in' | 'out') {
  potDirection.value = direction;
  // 帶上次記帳用的幣別;這個 sheet 沒有的幣別就維持 JPY
  const last = entryDefaults.value.currency;
  potCurrency.value = last && CURRENCIES.includes(last) ? last : 'JPY';
  potAmount.value = null;
  // 預設全選 —— 投入公費幾乎都是全體一起,少數不參與的再取消勾選比較快
  potPicked.value = people.value.map(m => m.id);
  potPerPerson.value = false;
  potAmounts.value = {};
  potError.value = '';
  potSheetOpen.value = true;
}

const potPickedSet = computed(() => new Set(potPicked.value));
const isPicked = (id: string) => potPickedSet.value.has(id);

function togglePicked(id: string) {
  potPicked.value = isPicked(id)
    ? potPicked.value.filter(x => x !== id)
    : [...potPicked.value, id];
}
function pickAll() { potPicked.value = people.value.map(m => m.id); }
function pickNone() { potPicked.value = []; }

/**
 * 切到逐人模式時,把共用金額帶進每個人 —— 從零開始填太慢。
 *
 * 刻意做成一個明確的函式,而不是 watch(potPerPerson):下面的「平分」也要打開
 * 這個開關,但它自己已經把每個人的金額算好了。watch 是延後才跑的,
 * 會在平分寫完之後才把共用金額蓋回去,平分的結果就這樣無聲消失。
 */
function seedPerPersonFromShared() {
  const next: Record<string, number | null> = {};
  for (const m of people.value) next[m.id] = potAmount.value;
  potAmounts.value = next;
}
function togglePerPerson() {
  if (!potPerPerson.value) seedPerPersonFromShared();
  potPerPerson.value = !potPerPerson.value;
}

/**
 * 兩個金額欄位**互斥**:勾了「自訂金額」就只認下面每個人的欄位,
 * 沒勾就只認上面那個共用的。畫面上停用的那一個一定不參與計算。
 *
 * 舊版在逐人模式下會 fallback 回共用金額(還沒個別改過的人跟著上面走)。
 * 拿掉的理由:那讓一個**畫面上已經停用**的欄位繼續在背後決定金額 ——
 * 使用者看到的和送出去的不是同一件事,而「為什麼這個人是 5,000」
 * 在畫面上完全找不到出處。
 *
 * 舊註解擔心的是「先打開開關、共用欄位還是空的」會變成一個算不出總額
 * 又不解釋的死畫面。現在那條路徑是這樣講清楚的:
 *  1. 上面的欄位真的 disabled 並在 hint 說明金額改到下面填(不是壞掉);
 *  2. 下面每個人的欄位在逐人模式下是唯一可以打字的地方,而且長得像可輸入的;
 *  3. 全部都空的時候,問題區直接說「金額欄位換到下面了,請逐人填」,
 *     而不是列出一長串名字的「還沒填金額」。
 */
function amountOf(id: string): number | null {
  if (!potPerPerson.value) return potAmount.value;
  return potAmounts.value[id] ?? null;
}
function setAmountOf(id: string, v: number | null) {
  potAmounts.value = { ...potAmounts.value, [id]: v };
}

// ── 退還:平分剩餘 ───────────────────────────────────────────
/** 目前幣別的公費剩餘 —— 「平分」要分的就是這個數字。 */
const potRemainingMinor = computed(() => remainingOf(potCurrency.value));

/** 不能平分的原因。有值就 disabled,而且要把原因講出來。 */
const splitBlockedReason = computed<string>(() => {
  const label = CURRENCY_LABEL[potCurrency.value] ?? potCurrency.value;
  if (potRemainingMinor.value < 0) return `${label}的公費是超支的,沒有現金可以退還。`;
  if (potRemainingMinor.value === 0) return `${label}的公費剩餘是 0,沒有東西可以分。`;
  if (!potPicked.value.length) return '先勾選要退給誰,才知道這筆要分給幾個人。';
  return '';
});

/**
 * 把剩餘平分給勾選的人。旅程結束把剩下的現金分回去,最常見的就是這個動作。
 *
 * 一定要用 shared/split.ts 的 splitEqually():它用最大餘數法,保證
 * sum(每個人) **精確等於**剩餘。自己寫除法的話 JP¥67,885 分給 2 個人會變成
 * 33,942 × 2 = 67,884,少的那 1 圓會永遠卡在公費裡,剩餘再也歸不了零。
 *
 * 順手打開「自訂金額」—— 有餘數時每個人的數字本來就不一樣(33,943 / 33,942),
 * 一個共用欄位表達不出來。
 */
function splitRemainingEqually() {
  if (splitBlockedReason.value) return;
  const shares = splitEqually(potRemainingMinor.value, potPicked.value);
  const next: Record<string, number | null> = {};
  // 沒勾的人要清成 null,否則上一次平分的殘值會在重新勾選他之後突然冒出來
  for (const m of people.value) next[m.id] = null;
  for (const [id, minor] of shares) next[id] = fromMinor(minor, potCurrency.value);
  potAmounts.value = next;
  potPerPerson.value = true;

  /*
    分不到錢的人要取消勾選,不能留著一個 0。
    剩餘比人數還少的時候會走到這裡(JP¥1 分給 3 個人 = 1 / 0 / 0),
    而勾選的語意是「這個人會拿到錢」—— 留著 0 的話那兩個人既在名單上、
    金額又是 0,potMissing 會把他們當成「還沒填金額」,於是畫面一邊顯示著 0、
    一邊說你沒填,而且「記下來」是鎖住的,使用者完全不知道該做什麼。
    (退還 0 元本來就不該寫成一筆金流,server 端也會擋。)
  */
  potPicked.value = potPicked.value.filter(id => (shares.get(id) ?? 0) > 0);
}

// ── 退還:誰只要拿多少,其餘平分 ───────────────────────────────
/**
 * 「某幾個人先拿固定金額,剩下的平分給其他人」。
 *
 * 為什麼需要這個:投入常常是不均等的(有人多拿一點出來、有人身上剛好沒零錢),
 * 而退還要怎麼分是**幾個人談出來的結果** —— 某人先走、某人說零頭不用找。
 *
 * ⚠️ 不要寫成「沒有一條算得出來的規則」,那句話是錯的:
 * 公費付的支出仍然記著每個人的分攤,所以「他投入的 − 他從公費用掉的」
 * 算得出來,而且那是唯一能讓每個人完全扣平的分法。
 * 這個專案刻意不用它(信封的錢是共有的,花掉不追究是誰用的 —— 那正是
 * 公費存在的意義),代價是投入不均時有人會默默佔便宜。取捨寫在 README。
 * 系統不替使用者假設,但要讓他表達得出談好的結果。
 *
 * 用法:在逐人欄位填好「已經談好的那幾個人」,其他勾選的人留空,按這顆。
 * 空著的那幾個人就均分掉剩下的。
 *
 * 和上面的 splitRemainingEqually() 是兩顆不同的按鈕,不是同一個的變形:
 * 那顆會**覆寫**每個人的金額(全部重新平分),這顆刻意只動留空的人 ——
 * 已經填好的數字是使用者談出來的結果,按錯一顆就得重談一次。
 */
/** 扣掉已經填好的之後,還剩多少可以分。 */
const restToSplitMinor = computed(() => {
  const filled = potPicked.value.reduce((sum, id) => sum + Math.max(0, toMinorPot(amountOf(id))), 0);
  return potRemainingMinor.value - filled;
});
/** 要分給誰 —— 勾了但還沒填金額的人。 */
const restReceivers = computed(() =>
  potPicked.value.filter(id => toMinorPot(amountOf(id)) <= 0));

/** 不能按「其餘平分」的原因。有值就 disabled,而且要把原因講出來。 */
const splitRestBlockedReason = computed<string>(() => {
  const label = CURRENCY_LABEL[potCurrency.value] ?? potCurrency.value;
  // 剩餘 ≤ 0 的理由和「平分剩餘」完全一樣,不要寫第二份說法。
  if (potRemainingMinor.value <= 0) return splitBlockedReason.value;
  if (!potPicked.value.length) return '先勾選要退給誰。';
  if (!potPerPerson.value) return '先打開「自訂金額」,把已經談好的那幾個人填上去。';
  if (!restReceivers.value.length) return '每個勾選的人都填了金額,沒有人需要分剩下的。';
  if (restToSplitMinor.value < 0) {
    return `已經填掉的金額比${label}剩餘還多 ${formatMoney(-restToSplitMinor.value, potCurrency.value)},`
      + '先把上面的數字改小。';
  }
  if (restToSplitMinor.value === 0) return '剩餘已經被填掉的金額分完了,沒有東西可以再分。';
  return '';
});

function splitRestEqually() {
  if (splitRestBlockedReason.value) return;
  // 一律走 splitEqually:最大餘數法,保證加起來精確等於要分的金額。
  const shares = splitEqually(restToSplitMinor.value, restReceivers.value);
  const next = { ...potAmounts.value };
  for (const [id, minor] of shares) next[id] = fromMinor(minor, potCurrency.value);
  potAmounts.value = next;
  // 分不到錢的人取消勾選,理由同 splitRemainingEqually()。
  potPicked.value = potPicked.value.filter(
    id => !restReceivers.value.includes(id) || (shares.get(id) ?? 0) > 0);
}

/** 送給 API 的 entries。只含勾選、且金額 > 0 的人。 */
const potEntries = computed(() =>
  potPicked.value
    .map(id => ({ member_id: id, amount_minor: toMinorPot(amountOf(id)) }))
    .filter(e => e.amount_minor > 0));

const potTotalMinor = computed(() => potEntries.value.reduce((s, e) => s + e.amount_minor, 0));

/** 勾了人但金額沒填 —— 要講出來,不然使用者會以為按鈕壞了 */
const potMissing = computed(() =>
  potPicked.value.filter(id => toMinorPot(amountOf(id)) <= 0));

const potProblems = computed<string[]>(() => {
  const out: string[] = [];
  if (!potPicked.value.length) out.push('請至少勾選一個人');
  // 「先打開逐人開關、共用欄位還是空的」就是這條路徑。列出每一個人的名字
  // 在這裡沒有幫助 —— 要講的是「可以打字的欄位換到下面去了」。
  else if (potPerPerson.value && potMissing.value.length === potPicked.value.length) {
    out.push('已改成逐人填金額 —— 上面的共用欄位停用了,請在下面每個人自己的欄位填。');
  }
  else if (potMissing.value.length) {
    const names = potMissing.value.map(id => memberName(id)).join('、');
    out.push(`還沒填金額:${names}`);
  }
  return out;
});

const potCanSubmit = computed(() =>
  !!pot.value && potProblems.value.length === 0 && potEntries.value.length > 0 && !potSaving.value);

async function submitPot() {
  if (!potCanSubmit.value) return;
  potSaving.value = true;
  potError.value = '';
  try {
    // 一次寫完(server 用 dbh.batch)—— 不會出現「三個人裡寫進兩個」的半套狀態
    await api.post(`/api/trips/${encodeURIComponent(tripId.value)}/pot/moves`, {
      direction: potDirection.value,
      currency: potCurrency.value,
      entries: potEntries.value,
    });
    potSheetOpen.value = false;
    await refreshAll();
    // 紀錄展開著的話一起更新,不然剛記的那幾筆不在列表裡,看起來像沒寫進去
    if (movesOpen.value) await loadMoves();
  } catch (e) {
    potError.value = api.errorMessage(e);
  } finally {
    potSaving.value = false;
  }
}

// ── 逐筆金流:改金額 / 刪除 ──────────────────────────────────
/**
 * 為什麼要逐筆,而不是讓人改上面那個「誰投入的」合計:
 *
 * 那是**每人合計**。MIN 第一天投 5,000、第二天再投 5,000,合計顯示 10,000,
 * 這時候說「把它改成 8,000」是沒有指涉的 —— 要改哪一天那一筆? 所以修改一律
 * 以單筆為單位,而且列表要帶時間,人才分得出來是哪一筆。
 *
 * 在這之前唯一的更正手段是「記一筆反向的退還去沖銷」:剩餘會對,
 * 但帳面上留下兩筆從來沒發生過的金流 —— 數字對了,歷史是假的。
 */
interface PotMove {
  id: string;
  /** in = 人投入公費;out = 公費退還給人 */
  direction: 'in' | 'out';
  member_id: string;
  currency: string;
  amount_minor: number;
  settled_at: string;
  note: string | null;
}

const movesOpen = ref(false);
/** null = 還沒抓過 / 抓失敗(再展開一次會重抓);[] = 抓到了但沒有紀錄 */
const moves = ref<PotMove[] | null>(null);
const movesLoading = ref(false);
const movesError = ref('');

async function loadMoves() {
  movesLoading.value = true;
  movesError.value = '';
  try {
    const r = await api.get<{ moves: PotMove[] }>(
      `/api/trips/${encodeURIComponent(tripId.value)}/pot/moves`);
    moves.value = r?.moves ?? [];
  }
  catch (e) {
    if (isAbortError(e)) return;
    movesError.value = api.errorMessage(e);
    moves.value = null;
  }
  finally {
    movesLoading.value = false;
  }
}

function toggleMoves() {
  movesOpen.value = !movesOpen.value;
  cancelEdit();
  // 只在第一次展開時抓 —— 這頁進來就抓的話,多數人根本不會打開這一區
  if (movesOpen.value && moves.value == null && !movesLoading.value) void loadMoves();
}

/**
 * settled_at 來自 SQLite 的 datetime('now'):'2026-09-07 04:12:33'(UTC 但沒有 Z)。
 * 沒有時區標記時部分瀏覽器會當成當地時間,差 8 小時 —— 自己補上 Z。
 */
function moveTimeText(raw: string): string {
  if (!raw) return '';
  const t = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const iso = /([Zz]|[+-]\d{2}:?\d{2})$/.test(t) ? t : `${t}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('zh-TW', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

/** 某幣別現在的公費剩餘。那個幣別還沒有任何金流時就是 0。 */
function remainingOf(currency: string): number {
  return potInfo.value?.by_currency.find(r => r.currency === currency)?.remainingMinor ?? 0;
}

/**
 * 把這一筆改成 nextMinor(刪除就是 0)之後,那個幣別的剩餘會變成多少。
 *
 * 確認文案一定要講得出這個數字 —— 「確定刪除?」沒有告訴使用者他會失去什麼,
 * 而公費的剩餘正是他唯一在乎的那個數。
 * 投入的一筆變小 → 剩餘跟著變小;退還的一筆變小 → 錢沒退出去,剩餘反而變大。
 */
function remainingAfter(m: PotMove, nextMinor: number): number {
  const delta = nextMinor - m.amount_minor;
  return remainingOf(m.currency) + (m.direction === 'in' ? delta : -delta);
}

const editingId = ref<string | null>(null);
/** 編輯中的金額(人類單位) */
const editAmount = ref<number | null>(null);
const moveSaving = ref(false);
/**
 * 單筆操作的錯誤。**409(改完剩餘會變負)的原文要原封不動顯示** ——
 * 那句話帶著數字,是使用者唯一能理解「為什麼被擋下來」的線索,
 * 換成「操作失敗」等於把它吞掉。
 */
const moveError = ref('');

// 數字一改,上一次的錯誤就不再是在講它了
watch(editAmount, () => { moveError.value = ''; });

const editing = computed<PotMove | null>(
  () => moves.value?.find(m => m.id === editingId.value) ?? null);

const editMinor = computed(() => {
  const m = editing.value;
  if (!m || editAmount.value == null || !Number.isFinite(editAmount.value)) return 0;
  return toMinor(editAmount.value, m.currency);
});

function startEdit(m: PotMove) {
  editingId.value = m.id;
  editAmount.value = fromMinor(m.amount_minor, m.currency);
  moveError.value = '';
}
function cancelEdit() {
  editingId.value = null;
  editAmount.value = null;
  moveError.value = '';
}

async function saveEdit() {
  const m = editing.value;
  if (!m || moveSaving.value) return;
  if (editMinor.value <= 0) {
    moveError.value = '金額要大於 0。想把這筆整個拿掉請用「刪除」。';
    return;
  }
  // 沒改就當成取消,不要為了同一個數字打一次 API
  if (editMinor.value === m.amount_minor) { cancelEdit(); return; }

  moveSaving.value = true;
  moveError.value = '';
  try {
    await api.patch(
      `/api/trips/${encodeURIComponent(tripId.value)}/pot/moves/${encodeURIComponent(m.id)}`,
      { amount_minor: editMinor.value });
    editingId.value = null;
    editAmount.value = null;
    // 兩邊都要重抓:列表是這一筆的新金額,balance 是上面那塊的剩餘
    await Promise.all([loadMoves(), refreshAll()]);
  }
  catch (e) {
    moveError.value = api.errorMessage(e);
  }
  finally {
    moveSaving.value = false;
  }
}

/** 刪除確認走 UiConfirmSheet,不用 window.confirm —— 那裡塞不進「剩餘會變成多少」。 */
const deleteTarget = ref<PotMove | null>(null);
const deletingMove = ref(false);
const deleteError = ref('');

function askDeleteMove(m: PotMove) {
  deleteTarget.value = m;
  deleteError.value = '';
}

async function confirmDeleteMove() {
  const m = deleteTarget.value;
  if (!m || deletingMove.value) return;
  deletingMove.value = true;
  deleteError.value = '';
  try {
    await api.del(
      `/api/trips/${encodeURIComponent(tripId.value)}/pot/moves/${encodeURIComponent(m.id)}`);
    deleteTarget.value = null;
    if (editingId.value === m.id) cancelEdit();
    await Promise.all([loadMoves(), refreshAll()]);
  }
  catch (e) {
    deleteError.value = api.errorMessage(e);
  }
  finally {
    deletingMove.value = false;
  }
}
</script>

<template>
  <div class="space-y-4">
    <UiPageHeader title="總覽">
      <template #action>
        <UiAppButton
          variant="outline" size="sm" icon="lucide:refresh-cw"
          :loading="balanceState.status.value === 'pending' && !!balance"
          @click="refreshAll"
        >
          重新整理
        </UiAppButton>
        <!-- 手機版的分享入口在「更多」 -->
        <UiAppButton
          v-if="shareHref"
          variant="outline" size="sm" icon="lucide:link" class="hidden md:inline-flex"
          @click="copyShareLink"
        >
          分享連結
        </UiAppButton>
      </template>
    </UiPageHeader>

    <UiLoadingBlock v-if="loading" :rows="6" />

    <UiNotice v-else-if="errorMessage" tone="debit">
      {{ errorMessage }}
      <template #action>
        <UiAppButton variant="outline" size="sm" @click="refreshAll">
          再試一次
        </UiAppButton>
      </template>
    </UiNotice>

    <template v-else>
      <!--
        ── 目前(首屏摘要)──
        每個幣別一列:花了多少、公費還剩多少。下面每一張卡都是它的細節版。
      -->
      <ScCard as="section" v-if="glance.length" class="p-4">
        <UiSectionHeader title="目前" />

        <ul class="mt-1 divide-y">
          <li v-for="row in glance" :key="row.currency" class="py-2.5">
            <span class="text-xs font-semibold">{{ CURRENCY_LABEL[row.currency] ?? row.currency }}</span>

            <!-- 放得下時兩欄等寬;金額或公費名稱太長就讓第二格換行,不能疊在一起。 -->
            <div class="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              <UiStatRow layout="stack" label="花了" class="min-w-fit! flex-1 basis-[calc(50%-0.375rem)]">
                <span class="text-lg font-semibold tracking-tight sm:text-xl">{{ formatMoney(row.spentMinor, row.currency) }}</span>
              </UiStatRow>

              <!--
                沒有公費金流的幣別留白 —— 印一個 0 會被讀成「公費花光了」,
                而事實是這個幣別根本沒走過公費。
              -->
              <UiStatRow layout="stack" :label="`${pot?.name ?? '公費'}剩`" class="min-w-fit! flex-1 basis-[calc(50%-0.375rem)]">
                <span
                  v-if="row.potRemainingMinor != null"
                  class="text-lg font-semibold tracking-tight sm:text-xl"
                  :class="row.potRemainingMinor < 0 ? 'text-debit' : 'text-credit'"
                >{{ formatMoney(row.potRemainingMinor, row.currency) }}</span>
                <span v-else class="text-xl text-muted-foreground">—</span>
              </UiStatRow>
            </div>
          </li>
        </ul>

        <div v-if="hasExpenses" class="rounded-xl bg-muted px-3 py-1.5">
          <UiStatRow>
            <!-- 用 slot 讓它換行:「估算」兩個字不能被截掉 -->
            <template #label>
              <span class="min-w-0 break-words">花費換算{{ CURRENCY_LABEL[baseCurrency] ?? baseCurrency }}(估算)</span>
            </template>
            <UiMoney :minor="tripTotalBase" :currency="baseCurrency" />
          </UiStatRow>
        </div>
      </ScCard>

      <!-- ── 公費 ── -->
      <ScCard as="section" v-if="pot" class="p-4">
        <div class="flex items-start gap-3">
          <UiIconTile icon="lucide:piggy-bank" size="sm" />
          <div class="min-w-0 flex-1">
            <UiSectionHeader :title="pot.name" description="剩餘 = 投入 − 公費付掉的 − 已退還。逐幣別分開算。" />
          </div>
        </div>

        <!-- 還沒有任何金流 -->
        <p
          v-if="!potInfo?.by_currency.length"
          class="mt-3 rounded-xl bg-muted p-3 text-sm leading-relaxed text-muted-foreground"
        >
          還沒有人投入公費。先記下每個人拿了多少錢出來,之後記帳時勾「這筆從{{ pot.name }}付」就會自動均分。
        </p>

        <div v-for="row in potInfo?.by_currency ?? []" :key="row.currency" class="mt-3">
          <div class="rounded-xl bg-muted p-3">
            <div class="flex items-baseline justify-between gap-3">
              <span class="text-xs font-semibold">
                {{ CURRENCY_LABEL[row.currency] ?? row.currency }}剩餘
              </span>
              <span
                class="tnum text-2xl font-semibold tracking-tight"
                :class="row.remainingMinor < 0 ? 'text-debit' : 'text-credit'"
              >
                {{ formatMoney(row.remainingMinor, row.currency) }}
              </span>
            </div>

            <!-- 負數代表公費被超支:付出去的比收進來的多,有人先墊了 -->
            <UiNotice v-if="row.remainingMinor < 0" variant="inline" tone="warn" class="mt-1.5">
              公費超支 —— 付出去的比投入的多,差額實際上是由付款的人先墊著。
            </UiNotice>

            <dl class="mt-2 border-t pt-2">
              <div class="flex items-center justify-between gap-3 py-0.5 text-sm">
                <dt class="text-muted-foreground">投入</dt>
                <dd class="tnum">{{ formatMoney(row.contributedMinor, row.currency) }}</dd>
              </div>
              <div class="flex items-center justify-between gap-3 py-0.5 text-sm">
                <dt class="text-muted-foreground">已支出</dt>
                <dd class="tnum">{{ formatMoney(row.spentMinor, row.currency) }}</dd>
              </div>
              <div class="flex items-center justify-between gap-3 py-0.5 text-sm">
                <dt class="text-muted-foreground">已退還</dt>
                <dd class="tnum">{{ formatMoney(row.refundedMinor, row.currency) }}</dd>
              </div>
            </dl>
          </div>

          <!-- 誰拿多少錢出來 —— 這是使用者明確要看到的東西 -->
          <div v-if="row.contributions.length" class="mt-3 px-1">
            <UiSectionHeader as="h3" size="xs" title="誰投入的" />
            <ul class="mt-1 divide-y">
              <UiStatRow v-for="c in row.contributions" :key="c.memberId" as="li" class="py-2">
                <template #label>
                  <span class="truncate text-foreground">{{ memberName(c.memberId) }}</span>
                </template>
                <UiMoney :minor="c.amountMinor" :currency="row.currency" />
              </UiStatRow>
            </ul>
          </div>

          <div v-if="row.refunds.length" class="mt-3 px-1">
            <UiSectionHeader as="h3" size="xs" title="已退還給" />
            <ul class="mt-1 divide-y">
              <UiStatRow v-for="r in row.refunds" :key="r.memberId" as="li" class="py-2">
                <template #label>
                  <span class="truncate text-foreground">{{ memberName(r.memberId) }}</span>
                </template>
                <UiMoney :minor="r.amountMinor" :currency="row.currency" />
              </UiStatRow>
            </ul>
          </div>
        </div>

        <!--
          ── 逐筆金流 ──
          上面那兩份是**每人合計**,合計沒辦法指認「是哪一天那一筆」,
          所以改錯 / 刪掉一律從這裡進去。摘要留著,這只是多一層可展開的細節。
        -->
        <UiDisclosure
          v-if="potInfo?.by_currency.length"
          :open="movesOpen"
          class="mt-3"
          trigger-class="min-h-11 rounded-xl bg-muted px-3"
          @update:open="toggleMoves"
        >
          <template #trigger>
            <Icon name="lucide:receipt-text" size="0.9375rem" class="shrink-0 text-muted-foreground" />
            <span class="min-w-0 truncate text-sm font-medium">金流紀錄</span>
          </template>

          <div class="mt-2 overflow-hidden rounded-xl border">
            <p class="border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">
              逐筆列出,新的在最上面。改金額或刪除都只動被指定的那一筆。
            </p>

            <UiLoadingBlock v-if="movesLoading && moves == null" :rows="3" variant="plain" class="p-3" />

            <div v-else-if="movesError" class="p-3">
              <UiNotice tone="debit">
                {{ movesError }}
                <template #action>
                  <UiAppButton variant="outline" size="sm" :loading="movesLoading" @click="loadMoves">
                    再試一次
                  </UiAppButton>
                </template>
              </UiNotice>
            </div>

            <p v-else-if="!moves?.length" class="p-3 text-sm leading-relaxed text-muted-foreground">
              還沒有任何公費金流。
            </p>

            <ul v-else class="divide-y">
              <li v-for="m in moves" :key="m.id" class="px-3 pt-2.5 pb-1">
                <div class="flex items-center gap-2">
                  <ScBadge variant="neutral">{{ m.direction === 'in' ? '投入' : '退還' }}</ScBadge>
                  <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ memberName(m.member_id) }}</span>

                  <UiAmountInput
                    v-if="editingId === m.id"
                    v-model="editAmount"
                    :step="stepFor(m.currency)" min="0" placeholder="0"
                    :aria-label="`${memberName(m.member_id)} 這筆的金額`"
                  />
                  <UiMoney v-else :minor="m.amount_minor" :currency="m.currency" />
                </div>

                <div class="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span class="tnum shrink-0">{{ moveTimeText(m.settled_at) }}</span>
                  <span class="shrink-0">{{ CURRENCY_LABEL[m.currency] ?? m.currency }}</span>
                  <span v-if="m.note" class="min-w-0 truncate">{{ m.note }}</span>
                  <!-- 兩顆動作綁成一組:窄版換行時要一起換,不能「刪除」自己掉到下一行 -->
                  <span class="-mr-2 ml-auto flex shrink-0 items-center">
                    <template v-if="editingId === m.id">
                      <UiAppButton variant="plain" size="sm" :disabled="moveSaving" @click="cancelEdit">
                        取消
                      </UiAppButton>
                      <UiAppButton variant="plain" size="sm" icon="lucide:check" :loading="moveSaving" @click="saveEdit">
                        儲存
                      </UiAppButton>
                    </template>
                    <template v-else>
                      <UiAppButton variant="plain" size="sm" icon="lucide:pencil" @click="startEdit(m)">
                        改金額
                      </UiAppButton>
                      <UiAppButton variant="plain-destructive" size="sm" icon="lucide:trash-2" @click="askDeleteMove(m)">
                        刪除
                      </UiAppButton>
                    </template>
                  </span>
                </div>

                <!-- 改完剩餘會變成多少 —— 送出前的人眼檢查,和刪除確認講的是同一件事 -->
                <p v-if="editingId === m.id" class="mb-1.5 text-xs leading-relaxed text-muted-foreground">
                  <template v-if="editMinor > 0">
                    改成 {{ formatMoney(editMinor, m.currency) }} 之後,{{ CURRENCY_LABEL[m.currency] ?? m.currency }}剩餘會從
                    <span class="tnum">{{ formatMoney(remainingOf(m.currency), m.currency) }}</span>
                    變成
                    <span
                      class="tnum font-semibold"
                      :class="remainingAfter(m, editMinor) < 0 ? 'text-warn' : 'text-foreground'"
                    >{{ formatMoney(remainingAfter(m, editMinor), m.currency) }}</span>。
                  </template>
                  <!-- 按過儲存之後下面的錯誤會講同一句,這裡不再重複 -->
                  <template v-else-if="!moveError">
                    金額要大於 0。想把這筆整個拿掉請用「刪除」。
                  </template>
                </p>
                <UiNotice v-if="editingId === m.id && moveError" variant="inline" tone="debit" class="mb-1.5">
                  {{ moveError }}
                </UiNotice>
              </li>
            </ul>
          </div>
        </UiDisclosure>

        <div class="mt-3 flex gap-2">
          <UiAppButton block icon="lucide:plus" :disabled="!people.length" @click="openPotSheet('in')">
            投入公費
          </UiAppButton>
          <UiAppButton
            variant="outline" block icon="lucide:corner-down-left"
            :disabled="!people.length || !potInfo?.by_currency.length"
            @click="openPotSheet('out')"
          >
            退還
          </UiAppButton>
        </div>
        <UiNotice v-if="!people.length" variant="inline" tone="warn" class="mt-2">
          這趟只有公費、沒有其他成員,先去「成員」加人。
        </UiNotice>
      </ScCard>

      <!-- 沒設公費時給一個入口,不然使用者不知道有這功能 -->
      <ScCard as="section" v-else class="p-4">
        <UiSectionHeader icon="lucide:piggy-bank" title="還沒有設公費" />
        <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
          大家先各拿一筆錢出來放公費、吃飯門票直接從公費付的話,在「成員」頁建立公費,
          之後記帳勾一下就會自動均分,這裡也會算出還剩多少、誰出了多少。
        </p>
        <UiAppButton variant="outline" class="mt-3" icon="lucide:users" :to="`/t/${tripId}/members`">
          去建立公費
        </UiAppButton>
      </ScCard>

      <!--
        ── 錢包 ──
        「我手上還剩多少現金」。排在公費之後、總花費之前是刻意的:
        它和公費一樣是**旅途中**會反覆看的數字(要不要再去換錢),
        而總花費與每人合計是**回家之後**才看的。整區包成一個元件的
        理由見 FxWalletSection 自己的說明。
      -->
      <!-- scroll-margin 讓錨點停在手機 sticky 標頭下面 -->
      <div id="wallet" ref="walletAnchor" class="scroll-mt-24 md:scroll-mt-4">
        <FxWalletSection
          :trip-id="tripId"
          :wallets="wallets"
          :people="people"
          :base-currency="baseCurrency"
          :pot-name="pot?.name ?? null"
          @changed="refreshAll"
        />
      </div>

      <!-- ── 這趟總花費 ── -->
      <ScCard as="section" class="p-4">
        <UiSectionHeader title="這趟總花費" />

        <UiEmptyState
          v-if="!hasExpenses"
          dense
          icon="lucide:receipt"
          title="還沒有任何花費"
          description="記第一筆之後,這裡會逐幣別列出共同與個人的合計。"
        >
          <UiAppButton :to="`/t/${tripId}/new`" icon="lucide:plus">
            記一筆
          </UiAppButton>
        </UiEmptyState>

        <template v-else>
          <!-- 一個幣別一塊而不是四欄表格:320px 上七位數的四欄會要橫向捲,合計那欄剛好被藏起來 -->
          <ul class="mt-1 divide-y">
            <li v-for="row in totals" :key="row.currency" class="py-2">
              <UiStatRow strong :label="`${CURRENCY_LABEL[row.currency] ?? row.currency}合計`">
                <UiMoney :minor="row.sharedMinor + row.personalMinor" :currency="row.currency" />
              </UiStatRow>
              <UiStatRow label="共同">
                <UiMoney :minor="row.sharedMinor" :currency="row.currency" size="sm" />
              </UiStatRow>
              <UiStatRow label="個人">
                <UiMoney :minor="row.personalMinor" :currency="row.currency" size="sm" />
              </UiStatRow>
            </li>
          </ul>
          <div class="rounded-xl bg-muted px-3 py-1.5">
            <UiStatRow strong :label="`換算${CURRENCY_LABEL[baseCurrency] ?? baseCurrency}(估算)`">
              <UiMoney :minor="tripTotalBase" :currency="baseCurrency" />
            </UiStatRow>
          </div>
          <UiNotice v-if="unconvertedCount" variant="inline" tone="warn" class="mt-1.5">
            有 {{ unconvertedCount }} 筆沒有匯率可用,沒被算進換算金額裡。
          </UiNotice>
        </template>
      </ScCard>

      <!-- ── 每人合計 ── -->
      <ScCard as="section" v-if="memberStats.length" class="p-4">
        <UiSectionHeader
          title="每人合計"
          :description="`共同分攤 + 個人花費 = 這個人這趟總共花了多少(換算${CURRENCY_LABEL[baseCurrency] ?? baseCurrency},估算值)。`"
        />

        <ul class="mt-2 divide-y">
          <li v-for="m in memberStats" :key="m.id" class="py-2.5">
            <div class="flex items-center gap-3">
              <UiPersonAvatar :name="m.name" />
              <span class="min-w-0 flex-1 truncate font-medium">{{ m.name }}</span>
              <UiMoney :minor="m.totalBase" :currency="baseCurrency" />
            </div>
            <div class="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 pl-11 text-xs text-muted-foreground">
              <span class="tnum">共同 {{ formatMoney(m.sharedOwedBase, baseCurrency) }}</span>
              <span class="tnum">個人 {{ formatMoney(m.personalBase, baseCurrency) }}</span>
              <span
                v-for="n in netsByMember.get(m.id) ?? []" :key="n.currency"
                class="tnum"
                :class="n.netMinor < 0 ? 'text-debit' : 'text-credit'"
              >
                {{ n.netMinor < 0 ? '還要付' : '可收回' }}
                {{ formatMoney(Math.abs(n.netMinor), n.currency) }}
              </span>
            </div>
          </li>
        </ul>

        <UiAppButton variant="outline" block class="mt-3" icon="lucide:scale" :to="`/t/${tripId}/settle`">
          看誰要給誰多少
        </UiAppButton>
      </ScCard>

      <p v-if="balance?.disclaimer" class="px-1 text-xs leading-relaxed text-muted-foreground">
        {{ balance.disclaimer }}<br>
        {{ balance.rate_attribution }}
      </p>
    </template>

    <!-- ── 投入 / 退還公費 ── -->
    <UiAppSheet
      v-model:open="potSheetOpen"
      :title="potDirection === 'in' ? `投入${pot?.name ?? '公費'}` : `${pot?.name ?? '公費'}退還`"
      :dismissible="!potSaving"
    >
      <div class="space-y-4">
        <UiSegmented
          v-model="potDirection"
          aria-label="投入或退還"
          :options="directionOptions"
          :disabled="potSaving"
        />

        <p class="text-sm leading-relaxed text-muted-foreground">
          <template v-if="potDirection === 'in'">
            大家說好各拿多少出來 —— 勾選參與的人,金額只要填一次。
          </template>
          <template v-else>
            公費退還 —— 勾選要退給誰,金額只要填一次。旅程結束把剩下的現金分回去時用。
          </template>
        </p>

        <!--
          幣別 + 共用金額。金額填一次,套用到所有勾選的人。
          打開「自訂金額」之後這個欄位會停用 —— 兩個金額欄位任何時候
          只有一個是活的,停用的那個不參與計算(見 amountOf 的說明)。
        -->
        <div class="grid grid-cols-2 items-start gap-3">
          <UiAppField
            v-model="potCurrency" label="幣別" type="select"
            :options="CURRENCIES.map(c => ({ value: c, label: `${CURRENCY_LABEL[c] ?? c} (${c})` }))"
          />
          <UiAppField
            v-model="potAmount"
            :label="potPerPerson ? '每人金額(停用中)' : '每人金額'"
            type="number" :step="potStep" inputmode="decimal" placeholder="0"
            :disabled="potPerPerson"
            :hint="potPerPerson ? '金額改到下面每個人自己的欄位填' : undefined"
          />
        </div>

        <!-- 勾選參與的人 -->
        <UiFieldGroup :label="potDirection === 'in' ? '誰拿錢出來' : '退還給誰'">
          <template #action>
            <UiAppButton variant="plain" size="sm" @click="pickAll">
              全選
            </UiAppButton>
            <UiAppButton variant="plain" size="sm" @click="pickNone">
              全不選
            </UiAppButton>
          </template>

          <div class="divide-y rounded-xl border px-3">
            <!--
              每個人的金額欄一直在,只是共用模式下停用 —— 它那時顯示的是
              上面那個共用金額(他會被記多少,不用心算)。
              欄位不隨模式消失才看得出來:開關切的是「哪一邊可以打字」。
            -->
            <UiToggleRow
              v-for="m in people" :key="m.id"
              :model-value="isPicked(m.id)"
              :label="m.name"
              @update:model-value="togglePicked(m.id)"
            >
              <template v-if="isPicked(m.id)" #trailing>
                <UiAmountInput
                  class="w-24"
                  :model-value="amountOf(m.id)"
                  :step="potStep" min="0" placeholder="0"
                  :disabled="!potPerPerson"
                  :aria-label="`${m.name} 的金額`"
                  @update:model-value="setAmountOf(m.id, $event)"
                />
              </template>
            </UiToggleRow>
          </div>

          <!--
            平分只在退還時出現 —— 投入是「大家說好各拿多少」,沒有一個既有的
            總額可以分;退還則相反,要分的就是公費現在剩下的現金。
          -->
          <div v-if="potDirection === 'out'" class="mt-2.5">
            <UiAppButton
              variant="outline" block icon="lucide:split"
              :disabled="!!splitBlockedReason"
              @click="splitRemainingEqually"
            >
              平分剩餘 {{ formatMoney(Math.max(potRemainingMinor, 0), potCurrency) }}
            </UiAppButton>
            <UiNotice v-if="splitBlockedReason" variant="inline" tone="warn" class="mt-1.5">
              {{ splitBlockedReason }}
            </UiNotice>
            <p v-else class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              分給勾選的 {{ potPicked.length }} 個人。除不盡的餘數會分給前面幾個人,
              所以加起來精確等於剩餘 —— 不會有 1 塊錢卡在公費裡歸不了零。
            </p>

            <!--
              第二種分法:「誰只要拿多少,其餘平分」。
              投入常常不均等,而退還怎麼分是幾個人談出來的結果
              (某人先走、某人說零頭不用找)。系統不替他假設,
              但要讓他表達得出來。(為什麼不自動算,見上面 splitRestEqually 的說明。)
            -->
            <div class="mt-2.5">
              <UiAppButton
                variant="outline" block icon="lucide:users"
                :disabled="!!splitRestBlockedReason"
                @click="splitRestEqually"
              >
                其餘平分
                <template v-if="!splitRestBlockedReason">
                  {{ formatMoney(restToSplitMinor, potCurrency) }} 給 {{ restReceivers.length }} 人
                </template>
              </UiAppButton>
              <UiNotice v-if="splitRestBlockedReason" variant="inline" tone="warn" class="mt-1.5">
                {{ splitRestBlockedReason }}
              </UiNotice>
              <p v-else class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                已經談好金額的人照你填的,剩下的
                {{ formatMoney(restToSplitMinor, potCurrency) }}
                平分給還沒填的那 {{ restReceivers.length }} 個人。
                <b>已經填好的數字不會被蓋掉。</b>
              </p>
            </div>
          </div>

          <UiNotice v-if="!people.length" variant="inline" tone="warn" class="mt-2">
            這趟只有公費、沒有其他成員,先去「成員」頁加人。
          </UiNotice>
        </UiFieldGroup>

        <!-- 例外情況的逃生門:多數時候每人一樣,但不是規則 -->
        <UiToggleRow
          control="switch"
          class="rounded-xl bg-muted px-3"
          label="自訂金額"
          :description="potPerPerson
            ? '金額改由每個人自己的欄位決定,上面那個共用欄位停用中。'
            : '有人先墊多一點、或身上沒零錢的時候打開,可以逐人微調(上面填好的金額會先帶進每個人)。'"
          :model-value="potPerPerson"
          @update:model-value="togglePerPerson"
        />

        <!-- 合計。這是送出前最後一道人眼檢查。 -->
        <div v-if="potEntries.length" class="rounded-xl bg-muted px-3 py-1.5">
          <UiStatRow strong :label="`${potEntries.length} 人 · 合計${potDirection === 'in' ? '投入' : '退還'}`">
            <UiMoney :minor="potTotalMinor" :currency="potCurrency" />
          </UiStatRow>
        </div>

        <UiNotice v-if="potProblems.length" tone="warn" alert :items="potProblems" />

        <UiNotice v-if="potError" tone="debit">
          {{ potError }}
        </UiNotice>
      </div>

      <template #footer>
        <UiAppButton variant="ghost" block :disabled="potSaving" @click="potSheetOpen = false">
          取消
        </UiAppButton>
        <UiAppButton block :loading="potSaving" :disabled="!potCanSubmit" @click="submitPot">
          記下來
        </UiAppButton>
      </template>
    </UiAppSheet>

    <!--
      ── 刪除單筆金流的確認 ──
      文案必須說出後果:剩餘會從多少變成多少。只問「確定刪除?」等於要使用者
      自己心算公費還剩多少 —— 而那正是他刪這筆的原因。
    -->
    <UiConfirmSheet
      :open="!!deleteTarget"
      title="刪掉這筆公費金流?"
      confirm-label="刪除"
      destructive
      :loading="deletingMove"
      :error="deleteError"
      @update:open="(v) => !v && (deleteTarget = null)"
      @confirm="confirmDeleteMove"
    >
      <template v-if="deleteTarget">
        <div class="rounded-xl bg-muted px-3 py-2.5">
          <div class="flex items-center gap-2 text-foreground">
            <ScBadge variant="neutral">{{ deleteTarget.direction === 'in' ? '投入' : '退還' }}</ScBadge>
            <span class="min-w-0 flex-1 truncate">{{ memberName(deleteTarget.member_id) }}</span>
            <UiMoney :minor="deleteTarget.amount_minor" :currency="deleteTarget.currency" />
          </div>
          <p class="mt-1 text-xs">
            <span class="tnum">{{ moveTimeText(deleteTarget.settled_at) }}</span>
            <span class="mx-1">·</span>
            <span>{{ CURRENCY_LABEL[deleteTarget.currency] ?? deleteTarget.currency }}</span>
          </p>
        </div>

        <p class="text-foreground">
          刪掉之後,{{ CURRENCY_LABEL[deleteTarget.currency] ?? deleteTarget.currency }}的{{ pot?.name ?? '公費' }}剩餘會從
          <span class="tnum font-semibold">{{ formatMoney(remainingOf(deleteTarget.currency), deleteTarget.currency) }}</span>
          變成
          <span class="tnum font-semibold">{{ formatMoney(remainingAfter(deleteTarget, 0), deleteTarget.currency) }}</span>。
          這筆會從歷史裡整個消失,無法復原。
        </p>

        <UiNotice v-if="remainingAfter(deleteTarget, 0) < 0" variant="inline" tone="warn">
          這會讓剩餘變成負的(公費付出去的比手上的多),伺服器會擋下來。
        </UiNotice>
      </template>
    </UiConfirmSheet>
  </div>
</template>
