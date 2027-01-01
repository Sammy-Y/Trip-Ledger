<script setup lang="ts">
import type { Balance, Expense, Kind, SettlementRound } from '~~/shared/types';
import { CURRENCY_LABEL, formatMoney } from '~~/shared/money';
import ExpenseRow from '~/components/expense/ExpenseRow.vue';
import ExpenseDetail from '~/components/expense/ExpenseDetail.vue';
import type { MemberStat } from '~/components/expense/Summary.vue';
import { useMediaQuery } from '@vueuse/core';
import { categoryStyle } from '~/lib/category';
import { todayLocal } from '~/lib/date';

/**
 * 支出列表 —— 一趟旅程的預設畫面。
 *
 * 三個設計決定:
 *  1. **雙軌帳本**:共同(要分攤、進結算)和個人(只算自己)各自打
 *     GET /expenses?kind=...。兩軌都會在進頁時抓起來 —— 摘要本來就要同時顯示
 *     兩軌的數字,所以切「全部 / 共同 / 個人」是零延遲的。
 *  2. **逐幣別、絕不相加**。摘要卡與日期小計都是每個幣別一行。
 *     日幣加台幣得到的數字沒有意義,那正是原本 Excel 的錯。
 *  3. **點開就看得到組成**。付款人與分攤人是兩組不同的人,
 *     加上當時的匯率與來源 —— 使用者要敢拿這個數字去跟朋友要錢。
 *
 * 版面:xl 三欄(摘要與篩選 / 列表 / 明細),整頁不捲、各欄自己捲;
 * lg 兩欄、以下一欄,點一筆從面板看明細。
 */
const tripId = useTripId();
const api = useApi();
const toast = useToast();
const { trip, members, people, memberMap, memberName, fxDefaults, pot } = useTrip(tripId);

const baseCurrency = computed(() => trip.value?.base_currency ?? 'TWD');
const baseLabel = computed(() => CURRENCY_LABEL[baseCurrency.value] ?? baseCurrency.value);

// 用 computed 而不是 getter,ref/computed 是 useHead 最沒有爭議的反應式寫法
const pageTitle = computed(() => (trip.value?.name ? `${trip.value.name} — 支出` : '支出'));
useHead({ title: pageTitle });

// ── 資料 ────────────────────────────────────────────────────
/** 每一軌一個 useAsyncData(key 帶 kind),所以切 Tab 不會重抓已經有的那一軌 */
function useExpenses(kind: Kind) {
  return useAsyncData<Expense[]>(
    () => `expenses:${tripId.value}:${kind}`,
    () => api.get<Expense[]>(`/api/trips/${encodeURIComponent(tripId.value)}/expenses`, { kind }),
    { default: () => [], deep: false, dedupe: 'defer' },
  );
}
const sharedTrack = useExpenses('shared');
const personalTrack = useExpenses('personal');

/** per_member 的本位幣統計。刪除後要一起 refresh,不然合計會停在舊數字 */
const balanceState = useAsyncData<Balance | null>(
  () => `balance:${tripId.value}`,
  () => api.get<Balance>(`/api/trips/${encodeURIComponent(tripId.value)}/balance`),
  { default: () => null, deep: false, dedupe: 'defer' },
);

const sharedList = computed<Expense[]>(() => sharedTrack.data.value ?? []);
const personalList = computed<Expense[]>(() => personalTrack.data.value ?? []);

// ── 我是誰 / 我的現金 ───────────────────────────────────────
// 用 trip.id 而不是網址那一段:同一趟可能從 id 或 share_token 進來
const { meId, shouldAsk, choose, skip: skipMe } = useMe(() => trip.value?.id, people);

/** 選完卡片就不見了,所以要回一聲「記住了」,順便說去哪裡改 */
function chooseMe(id: string): void {
  choose(id);
  toast.success(`記住了,你是${memberName(id)}`, { description: '選錯的話到「成員」頁改。' });
}

/** 空陣列 = 首頁不多出任何東西(沒選我是誰、我沒有錢包、還沒抓到或抓失敗) */
const myCash = computed(() => {
  if (balanceState.error.value) return [];
  const wallets = balanceState.data.value?.wallets ?? [];
  return wallets.find((w) => w.memberId === meId.value)?.by_currency ?? [];
});

// ── 全部 / 共同 / 個人 ──────────────────────────────────────
type Tab = 'all' | Kind;
const tab = ref<Tab>('all');
const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'shared', label: '共同' },
  { value: 'personal', label: '個人' },
];

/** 兩軌各自已經是新到舊,併起來要重排一次 */
const allList = computed<Expense[]>(() => [...sharedList.value, ...personalList.value]
  .sort((a, b) => b.spent_at.localeCompare(a.spent_at) || b.created_at.localeCompare(a.created_at)));
const activeList = computed<Expense[]>(() => (
  tab.value === 'all' ? allList.value : tab.value === 'shared' ? sharedList.value : personalList.value
));
const activeTracks = computed(() => (
  tab.value === 'all' ? [sharedTrack, personalTrack] : [tab.value === 'shared' ? sharedTrack : personalTrack]
));
/** 抓失敗時清單是空的,那不代表 0 筆 */
function failed(kind: Kind): boolean {
  return !!messageOf((kind === 'shared' ? sharedTrack : personalTrack).error.value);
}
function countOf(kind: Kind): number {
  return (kind === 'shared' ? sharedList.value : personalList.value).length;
}
/** 第一次還沒抓回來:清單是空的,但不代表 0 筆 */
function loadingFirst(kind: Kind): boolean {
  return (kind === 'shared' ? sharedTrack : personalTrack).status.value === 'pending' && !countOf(kind);
}
function unknownCount(kind: Kind): boolean {
  return failed(kind) || loadingFirst(kind);
}

const tabOptions = computed(() => TABS.map((t) => ({
  value: t.value,
  label: t.label,
  // 抓失敗或還在抓時不寫筆數;「全部」要兩軌都到齊才算得出來
  badge: (t.value === 'all' ? unknownCount('shared') || unknownCount('personal') : unknownCount(t.value))
    ? undefined
    : t.value === 'all' ? sharedList.value.length + personalList.value.length : countOf(t.value),
})));

/** 錯誤要顯示出來,但被取消的請求(離開頁面 / 換 tripId)不算錯誤 */
function messageOf(raw: unknown): string | null {
  if (!raw || isAbortError(raw)) return null;
  return api.errorMessage(raw);
}
const listError = computed(() => activeTracks.value.map((t) => messageOf(t.error.value)).find(Boolean) ?? null);
const listLoading = computed(() => (
  activeTracks.value.some((t) => t.status.value === 'pending') && !activeList.value.length
));

const totalCount = computed(() => sharedList.value.length + personalList.value.length);
const summaryLoading = computed(() => (
  (sharedTrack.status.value === 'pending' || personalTrack.status.value === 'pending')
  && totalCount.value === 0
));
/**
 * 整頁的錯誤只在一筆都拿不到時用。有任何一軌拿得到就照常畫,
 * 另一軌的失敗在清單那邊講,使用者才切得到正常的那一軌。
 * 兩軌加起來 0 筆而其中一軌失敗也算:抓不到的那軌可能有資料,不能說「這趟還沒有任何花費」。
 */
const panelError = computed(() => {
  if (totalCount.value || summaryLoading.value) return null;
  return messageOf(sharedTrack.error.value) ?? messageOf(personalTrack.error.value);
});
/** 清單有東西但少了一軌時,放在清單上方的那句話;整張清單都沒有的錯誤畫在清單卡裡 */
const listNotice = computed(() => {
  if (!listError.value || !activeList.value.length) return null;
  if (tab.value !== 'all') return listError.value;
  return failed('personal') ? '個人花費載入失敗,下面只有共同。' : '共同花費載入失敗,下面只有個人。';
});
/** 「全部」先到一軌就先畫,但要說還缺哪一軌 */
const pendingNote = computed(() => {
  if (tab.value !== 'all' || !activeList.value.length) return null;
  if (loadingFirst('personal') && !failed('personal')) return '個人花費還在載入,先列出共同。';
  if (loadingFirst('shared') && !failed('shared')) return '共同花費還在載入,先列出個人。';
  return null;
});
/** 載入失敗時不要擺一張全是「—」的摘要卡在錯誤訊息旁邊 */
const showSummary = computed(() => summaryLoading.value || totalCount.value > 0);

async function retry(): Promise<void> {
  // 兩軌都重抓:只抓目前這一軌的話,另一軌失敗時摘要與徽章會一直是空的
  await Promise.all([
    sharedTrack.refresh({ dedupe: 'cancel' }),
    personalTrack.refresh({ dedupe: 'cancel' }),
    balanceState.refresh({ dedupe: 'cancel' }),
  ]);
}

// ── 摘要:逐幣別加總,絕不把日幣台幣加成一個數字 ──────────────
interface CurrencyTotal { currency: string; minor: number; count: number }

function totalsByCurrency(list: Expense[]): CurrencyTotal[] {
  const map = new Map<string, CurrencyTotal>();
  for (const e of list) {
    const row = map.get(e.currency) ?? { currency: e.currency, minor: 0, count: 0 };
    row.minor += e.amount_minor;
    row.count += 1;
    map.set(e.currency, row);
  }
  // 跨幣別的金額大小沒有可比性,所以排序只看「本位幣優先,再按代碼」——
  // 用 minor 排會讓 ¥1,000 看起來比 NT$900 大。
  return [...map.values()].sort((a, b) => {
    if (a.currency === b.currency) return 0;
    if (a.currency === baseCurrency.value) return -1;
    if (b.currency === baseCurrency.value) return 1;
    return a.currency.localeCompare(b.currency);
  });
}

/** 摘要卡的兩軌。兩軌並列是刻意的:使用者想知道的就是「共同多少、自己多少」。 */
const trackSummaries = computed(() => [
  {
    kind: 'shared' as Kind,
    label: '共同花費',
    hint: '要分攤、進結算',
    icon: 'lucide:users',
    failed: failed('shared'),
    loading: loadingFirst('shared'),
    totals: totalsByCurrency(sharedList.value),
  },
  {
    kind: 'personal' as Kind,
    label: '個人花費',
    hint: '只算自己,不分攤',
    icon: 'lucide:user',
    failed: failed('personal'),
    loading: loadingFirst('personal'),
    totals: totalsByCurrency(personalList.value),
  },
]);

// ── 摘要:每人合計(換算本位幣,估算值)────────────────────────
const ZERO = { sharedOwedBase: 0, personalBase: 0, totalBase: 0, unconverted: 0 };

const memberStats = computed<MemberStat[]>(() => {
  const perMember = balanceState.data.value?.per_member ?? {};
  // 只列真人。公費不會有分攤,列進來就是一列全 0 —— 除了雜訊什麼都不是,
  // 還會讓人以為它是第三個旅伴(結算頁與總覽頁的同一張表也是這樣做的)。
  const rows: MemberStat[] = people.value.map((m) => ({
    id: m.id, name: m.name, ...(perMember[m.id] ?? ZERO),
  }));
  // balance 裡有、上面那份名單沒有的也要列出來,不然合計會少一塊。
  // 兩種情況:成員被移除但分攤還在,或**公費身上出現了分攤**(資料壞掉,
  // 會讓「公費淨額 = −剩餘」失效)。所以上面排除公費、這裡不排除是刻意的。
  for (const [id, stat] of Object.entries(perMember)) {
    if (!rows.some((r) => r.id === id)) rows.push({ id, name: memberName(id), ...stat });
  }
  return rows.sort((a, b) => b.totalBase - a.totalBase);
});

/** 每人合計相加 = 這趟總花費(換算本位幣)。這是估算值,一定要標明。 */
const tripTotalBase = computed(() => memberStats.value.reduce((s, r) => s + r.totalBase, 0));
const unconvertedCount = computed(() => memberStats.value.reduce((s, r) => s + r.unconverted, 0));
const balanceError = computed(() => messageOf(balanceState.error.value));
const balanceLoading = computed(() => balanceState.status.value === 'pending' && !balanceState.data.value);

// 換算免責聲明與匯率來源標註是資料來源的授權要求 —— 有顯示換算金額的地方就要跟著出現
const disclaimer = computed(() => balanceState.data.value?.disclaimer ?? '');
const rateAttribution = computed(() => balanceState.data.value?.rate_attribution ?? '');

// ── 篩選 ────────────────────────────────────────────────────
/**
 * 依日期 / 付款人 / 分類篩選。
 *
 * 在前端做而不是打 API:一趟旅程幾十筆,全部已經在記憶體裡,
 * 前端篩是瞬間的;走 API 反而多一次往返、還要處理載入狀態。
 * 選項也直接從當前資料推導 —— 只列出真的出現過的日期與付款人,
 * 不會出現「選了卻沒有結果」的死選項。
 */
const filterDate = ref('');
const filterPayer = ref('');
const filterCategory = ref('');

/** 切換全部/共同/個人時清掉篩選 —— 兩邊的付款人與日期不一定重疊,留著會看到空清單 */
watch(tab, () => { clearFilters(); });

const dateOptions = computed(() => {
  const seen = new Set<string>();
  const out: Array<{ value: string; label: string }> = [];
  // 用 activeList 而不是 filteredList:選項要永遠是「這個 tab 有哪些日期」,
  // 若跟著篩選結果縮減,選了某天之後就只剩那一個選項,換不回其他天。
  for (const e of activeList.value) {
    if (!e.spent_at || seen.has(e.spent_at)) continue;
    seen.add(e.spent_at);
    out.push({ value: e.spent_at, label: dayLabel(e.spent_at) });
  }
  return out;
});

const payerOptions = computed(() => {
  const seen = new Set<string>();
  for (const e of activeList.value) for (const p of e.payers ?? []) seen.add(p.member_id);
  return members.value
    .filter((m) => seen.has(m.id))
    .map((m) => ({ value: m.id, label: m.name }));
});

/** 沒填分類的歸在「其他」,和列首的標籤同一套 */
const categoryOptions = computed(() => [...new Set(activeList.value.map((e) => categoryStyle(e.category).name))]
  .map((name) => ({ value: name, label: name })));

const filteredList = computed<Expense[]>(() => activeList.value.filter((e) => {
  if (filterDate.value && e.spent_at !== filterDate.value) return false;
  if (filterPayer.value && !(e.payers ?? []).some((p) => p.member_id === filterPayer.value)) return false;
  if (filterCategory.value && categoryStyle(e.category).name !== filterCategory.value) return false;
  return true;
}));

const filterActive = computed(() => !!filterDate.value || !!filterPayer.value || !!filterCategory.value);
function clearFilters(): void { filterDate.value = ''; filterPayer.value = ''; filterCategory.value = ''; }

// ── 排序 ────────────────────────────────────────────────────
/**
 * 預設按日期(server 已經 ORDER BY spent_at DESC),另外提供按金額排序。
 *
 * ⚠️ 金額排序刻意**在同一幣別內**進行,而且清單會改成平鋪、不再按日期分組:
 *  - 跨幣別比大小沒有意義(¥1,000 排在 NT$900 前面是錯的),
 *    所以先按幣別分堆(本位幣優先),再在每堆裡比金額。
 *  - 日期分組和金額排序天生衝突 —— 硬要兩者並存,得到的是
 *    「每天各自排好」而不是使用者想要的「這趟最貴的是哪幾筆」。
 */
type SortKey = 'date' | 'amount-desc' | 'amount-asc';

const SORTS: Array<{ value: SortKey; label: string }> = [
  { value: 'date', label: '日期新→舊' },
  { value: 'amount-desc', label: '金額高→低' },
  { value: 'amount-asc', label: '金額低→高' },
];

const sortKey = ref<SortKey>('date');
/** 金額排序時改成平鋪清單,日期分組會失去意義 */
const byAmount = computed(() => sortKey.value !== 'date');

/** 幣別的排序權重:本位幣優先,其餘按代碼 */
function currencyRank(cur: string): string {
  return cur === baseCurrency.value ? `\0${cur}` : cur;
}

const sortedList = computed<Expense[]>(() => {
  if (!byAmount.value) return filteredList.value;
  const dir = sortKey.value === 'amount-desc' ? -1 : 1;
  return [...filteredList.value].sort((a, b) => {
    const ra = currencyRank(a.currency), rb = currencyRank(b.currency);
    if (ra !== rb) return ra < rb ? -1 : 1;
    if (a.amount_minor !== b.amount_minor) return (a.amount_minor - b.amount_minor) * dir;
    // 同額時用日期當第二鍵,順序才穩定(不會每次重繪跳動)
    return a.spent_at < b.spent_at ? 1 : a.spent_at > b.spent_at ? -1 : 0;
  });
});

/** 金額排序時,每個幣別一段(段標顯示幣別與小計) */
interface AmountGroup { currency: string; items: Expense[]; minor: number }

const amountGroups = computed<AmountGroup[]>(() => {
  const out: AmountGroup[] = [];
  for (const e of sortedList.value) {
    const last = out[out.length - 1];
    if (last && last.currency === e.currency) { last.items.push(e); last.minor += e.amount_minor; }
    else out.push({ currency: e.currency, items: [e], minor: e.amount_minor });
  }
  return out;
});

// ── 日期分組 ────────────────────────────────────────────────
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

/** 'YYYY-MM-DD' 用當地時間組出 Date。直接 new Date(字串) 會被當成 UTC 而差一天。 */
function parseDay(raw: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function dayLabel(raw: string): string {
  const d = parseDay(raw);
  if (!d) return raw || '未填日期';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((today.getTime() - d.getTime()) / 86_400_000);
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  if (diffDays === 0) return `今天 · ${md}`;
  if (diffDays === 1) return `昨天 · ${md}`;
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}/`;
  return `${year}${md} 週${WEEKDAY[d.getDay()]}`;
}

interface DayGroup { date: string; label: string; items: Expense[]; totals: CurrencyTotal[] }

/** server 已經 ORDER BY spent_at DESC,所以照順序掃一遍就能分組 */
const groups = computed<DayGroup[]>(() => {
  const out: DayGroup[] = [];
  // 這裡吃 filteredList(不是 activeList)—— 清單本體才是要被篩選的東西。
  // 而 Tab 徽章、摘要卡總計、篩選下拉的選項都必須用未篩選的 activeList。
  for (const e of filteredList.value) {
    const last = out[out.length - 1];
    if (last && last.date === e.spent_at) last.items.push(e);
    else out.push({ date: e.spent_at, label: dayLabel(e.spent_at), items: [e], totals: [] });
  }
  for (const g of out) g.totals = totalsByCurrency(g.items);
  return out;
});

// ── 日期收合 ────────────────────────────────────────────────
/**
 * 每天可以收合起來。狀態存 localStorage 並以 trip 為 key,
 * 這樣「已經對過帳的日子收起來」在重新整理後還在。
 *
 * 存「收合的日期」而不是「展開的日期」:新增一天時預設是展開的,
 * 使用者不會因為記錄了新支出卻看不到而困惑。
 */
const collapsedDates = useLocalStorage<string[]>(
  computed(() => `trip-ledger:collapsed:${tripId.value}`),
  [],
  {
    // localStorage 可能被封鎖(無痕視窗、瀏覽器設定),不能讓它炸掉整頁
    onError: () => {},
    serializer: {
      read: (v: string) => { try { const p = JSON.parse(v); return Array.isArray(p) ? p : []; } catch { return []; } },
      write: (v: string[]) => JSON.stringify(v),
    },
  },
);

const collapsedSet = computed(() => new Set(collapsedDates.value));
const isCollapsed = (date: string): boolean => collapsedSet.value.has(date);

function toggleDay(date: string): void {
  collapsedDates.value = isCollapsed(date)
    ? collapsedDates.value.filter((d) => d !== date)
    : [...collapsedDates.value, date];
}

/** 只要還有一天是展開的,主動作就是「全部收合」 */
const anyExpanded = computed(() => groups.value.some((g) => !isCollapsed(g.date)));

function toggleAll(): void {
  collapsedDates.value = anyExpanded.value ? groups.value.map((g) => g.date) : [];
}

// ── 結算章:這筆是第幾次結算蓋的 ─────────────────────────────
/**
 * 列首的鎖(aria-label)和明細裡的說明都要講「第 N 次結算」,
 * 但 GET /expenses 只給 settlement_round_id —— seq 在結算歷史裡,
 * 所以在這裡查一次做成 id -> seq 的表。
 *
 * 刻意 immediate: false:多數旅程在結算之前一筆章都沒有,
 * 不該為了一個可能永遠用不到的標籤,每次進列表都多打一次 API。
 * key 和結算頁用同一個,從結算頁走過來時直接吃快取,不會重抓。
 */
const roundsState = useAsyncData<SettlementRound[]>(
  () => `rounds:${tripId.value}`,
  () => api.get<SettlementRound[]>(`/api/trips/${encodeURIComponent(tripId.value)}/rounds`),
  { default: () => [], immediate: false, deep: false, dedupe: 'defer' },
);

const hasSettled = computed(() => (
  sharedList.value.some((e) => e.settlement_round_id)
  || personalList.value.some((e) => e.settlement_round_id)
));

watch(hasSettled, (yes) => {
  if (yes && roundsState.status.value === 'idle') roundsState.execute();
}, { immediate: true });

const roundSeqById = computed(() => new Map<string, number>(
  (roundsState.data.value ?? []).map((r) => [r.id, r.seq]),
));

/** 查不到就回 null —— 元件會退回只說「已結算」,不會顯示「第 null 次」 */
function roundSeqOf(expense: Expense): number | null {
  const id = expense.settlement_round_id;
  return id ? roundSeqById.value.get(id) ?? null : null;
}

// ── 看明細 ─────────────────────────────────────────────────
/** lg 以上摘要攤開、篩選常駐;xl 才有放明細的第三欄 */
const isWide = useMediaQuery('(min-width: 1024px)');
const hasDetailColumn = useMediaQuery('(min-width: 1280px)');

const selectedId = ref<string | null>(null);
/** 右欄看的那筆:沒點過、或點的那筆被刪掉 / 篩掉了,就是清單上的第一筆 */
const selected = computed<Expense | null>(() => (
  sortedList.value.find((e) => e.id === selectedId.value) ?? sortedList.value[0] ?? null
));

const detailOpen = ref(false);
/** 面板裡那筆。重抓之後要換成新的物件,改完才看得到新數字 */
const detailTarget = ref<Expense | null>(null);
watch(allList, (list) => {
  const fresh = list.find((e) => e.id === detailTarget.value?.id);
  if (fresh) detailTarget.value = fresh;
});
watch(hasDetailColumn, (yes) => { if (yes) detailOpen.value = false; });

function openDetail(expense: Expense): void {
  selectedId.value = expense.id;
  if (hasDetailColumn.value) return;
  detailTarget.value = expense;
  detailOpen.value = true;
}

const filterSheetOpen = ref(false);

// ── 編輯 / 複製 ─────────────────────────────────────────────
/**
 * 編輯用 bottom sheet,不開獨立路由。三個理由:
 *
 *  1. **資料已經在手上。** GET /expenses 回傳的每筆都帶完整的 payers / shares,
 *     sheet 直接把物件遞給 ExpenseForm 就能預填。獨立路由等於重新載入整趟支出、
 *     只為了在裡面找出一筆(server 沒有查單筆的端點),還要多一次載入狀態。
 *  2. **手機單手操作。** sheet 從下方升起,主要動作(儲存修改)落在拇指區;
 *     關掉之後列表還停在原本的捲動位置、原本選的那一筆。
 *     換成路由就是離開再回來,捲動位置與選取狀態都得自己重建。
 *  3. **和刪除確認一致。** 這頁的刪除本來就是同一套面板,
 *     Esc / 點背景關閉 / 焦點鎖那些行為不必再實作一次,也不會兩處不一樣。
 *
 * 代價是編輯狀態不在網址上(不能分享、重新整理會關掉)——
 * 記帳是幾十秒就結束的動作,不值得為此付上面三項成本。
 */
const editTarget = ref<Expense | null>(null);
/** 'copy' 時 editTarget 是來源的淺拷貝,送出是新增一筆 */
const formMode = ref<'edit' | 'copy'>('edit');
/** 每次開複製都換一把 key,上一次沒送出的草稿才不會留著 */
const copySeq = ref(0);
const editOpen = ref(false);
const saving = ref(false);
const editError = ref<string | null>(null);

function askEdit(expense: Expense): void {
  formMode.value = 'edit';
  editTarget.value = expense;
  editError.value = null;
  editOpen.value = true;
}

function askDuplicate(expense: Expense): void {
  const copy: Expense = {
    ...expense,
    spent_at: todayLocal(),
    fx_rate_override: null,
    settlement_round_id: null,
  };
  // 有自訂匯率的那筆,存下的手續費是 0(表單不讓填),不是使用者的選擇;拿掉匯率後要回到預設值
  if (expense.fx_rate_override != null) {
    const d = fxDefaults.value;
    copy.fx_markup_pct = expense.currency === baseCurrency.value
      ? 0
      : (expense.payment_method === 'card' ? d?.card_fee_pct ?? 1.5 : d?.cash_spread_pct ?? 0);
  }
  formMode.value = 'copy';
  copySeq.value += 1;
  editTarget.value = copy;
  editError.value = null;
  editOpen.value = true;
}

// ── 表單的記帳情境 ──────────────────────────────────────────
const { categoryChips, recentGroups, rememberExpense } = useEntryDefaults(() => trip.value?.id);

/** 濾掉已不存在的成員;濾完變空的或等於全員的不必列 */
const groupChips = computed<string[][]>(() => {
  const ids = new Set(people.value.map((m) => m.id));
  return recentGroups.value
    .map((g) => g.filter((id) => ids.has(id)))
    .filter((g) => g.length > 0 && g.length < ids.size);
});

/** 幣別 → 公費剩餘(最小單位)。還沒有 balance 或沒設公費 = null(不知道) */
const potRemaining = computed<Record<string, number> | null>(() => {
  const info = balanceState.data.value?.pot;
  if (!info) return null;
  const out: Record<string, number> = Object.fromEntries(
    info.by_currency.map((r) => [r.currency, r.remainingMinor]),
  );
  // 編輯公費付的支出時,這筆自己扣掉的要先加回去,不然會算兩次
  const source = formMode.value === 'edit' ? editTarget.value : null;
  if (source) {
    const paid = (source.payers ?? [])
      .filter((p) => p.member_id === info.memberId)
      .reduce((sum, p) => sum + p.amount_minor, 0);
    if (paid) out[source.currency] = (out[source.currency] ?? 0) + paid;
  }
  return out;
});

async function saveEdit(payload: Record<string, unknown>): Promise<void> {
  const expense = editTarget.value;
  if (!expense || saving.value) return;
  saving.value = true;
  editError.value = null;
  try {
    // PATCH 是整筆取代(payload 和 POST 完全相同),不是部分更新 ——
    // 表單本來就把每一欄都送出,沒有「只改一欄」這種中間狀態要處理。
    await api.patch(
      `/api/trips/${encodeURIComponent(tripId.value)}/expenses/${encodeURIComponent(expense.id)}`,
      payload,
    );
    editOpen.value = false;
    toast.success(`已更新「${String(payload.description || expense.description || '這筆花費')}」`);

    // 共同 ↔ 個人 被改掉時,把切換鈕切到它的新家(停在「全部」就不用動)。
    // 不切的話,使用者按完儲存只會看到那筆從眼前消失 —— 那看起來像刪掉了,不像搬家。
    const nextKind: Kind = payload.kind === 'personal' ? 'personal' : 'shared';
    if (tab.value !== 'all' && nextKind !== expense.kind) tab.value = nextKind;

    // 編輯可以把共同改成個人(或反過來),所以兩軌都要重抓 ——
    // 只抓原本那一軌的話,那筆會從舊的清單消失但不會出現在新的。
    await Promise.all([
      sharedTrack.refresh({ dedupe: 'cancel' }),
      personalTrack.refresh({ dedupe: 'cancel' }),
      balanceState.refresh({ dedupe: 'cancel' }),
    ]);
  }
  catch (e) {
    editError.value = api.errorMessage(e, '儲存失敗,請再試一次。');
  }
  finally {
    saving.value = false;
  }
}

async function saveCopy(payload: Record<string, unknown>): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  editError.value = null;
  try {
    const created = await api.post<{ id: string }>(`/api/trips/${encodeURIComponent(tripId.value)}/expenses`, payload);
    rememberExpense(payload, members.value);
    editOpen.value = false;
    toast.success(`已記下「${String(payload.description || '這筆花費')}」`);

    // 讓新的那筆看得到:不在它那一軌就切過去,並清掉可能把它濾掉的篩選
    detailOpen.value = false;
    const kind: Kind = payload.kind === 'personal' ? 'personal' : 'shared';
    if (tab.value !== 'all') tab.value = kind;
    clearFilters();
    // 右欄跟著換到新的那筆;清單還沒抓回來之前會先停在第一筆
    selectedId.value = created.id;

    await Promise.all([
      sharedTrack.refresh({ dedupe: 'cancel' }),
      personalTrack.refresh({ dedupe: 'cancel' }),
      balanceState.refresh({ dedupe: 'cancel' }),
    ]);
  }
  catch (e) {
    editError.value = api.errorMessage(e, '儲存失敗,請再試一次。');
  }
  finally {
    saving.value = false;
  }
}

// ── 刪除 ────────────────────────────────────────────────────
const target = ref<Expense | null>(null);
const confirmOpen = ref(false);
const deleting = ref(false);
const deleteError = ref('');

function askDelete(expense: Expense): void {
  target.value = expense;
  deleteError.value = '';
  confirmOpen.value = true;
}

async function confirmDelete(): Promise<void> {
  const expense = target.value;
  if (!expense || deleting.value) return;
  deleting.value = true;
  deleteError.value = '';
  try {
    await api.del(
      `/api/trips/${encodeURIComponent(tripId.value)}/expenses/${encodeURIComponent(expense.id)}`,
    );
    confirmOpen.value = false;
    detailOpen.value = false;
    // 右欄接著看相鄰的那一筆,不要跳回最上面
    if (selected.value?.id === expense.id) {
      const index = sortedList.value.findIndex((e) => e.id === expense.id);
      selectedId.value = (sortedList.value[index + 1] ?? sortedList.value[index - 1])?.id ?? null;
    }
    toast.success(`已刪除「${expense.description || '這筆花費'}」`);
    // 只重抓被影響的那一軌 + balance(結算與合計都要立刻跟著變)
    const track = expense.kind === 'shared' ? sharedTrack : personalTrack;
    await Promise.all([
      track.refresh({ dedupe: 'cancel' }),
      balanceState.refresh({ dedupe: 'cancel' }),
    ]);
  }
  catch (e) {
    deleteError.value = api.errorMessage(e, '刪除失敗,請再試一次。');
  }
  finally {
    deleting.value = false;
  }
}
</script>

<template>
  <!-- xl 高度固定成剩下的視窗高(扣掉外框上下內距),太矮時用 min-height 退回整頁捲動 -->
  <div
    class="flex flex-1 flex-col gap-3 md:gap-5 xl:h-[calc(100dvh-4rem)] xl:flex-none"
    :class="shouldAsk && totalCount ? 'xl:min-h-[52rem]' : 'xl:min-h-[40rem]'"
  >
    <UiPageHeader title="支出" />

    <!-- 不看有沒有花費:剛開的旅程就可以先認人 -->
    <FxWhoAmICard v-if="shouldAsk" :people="people" @choose="chooseMe" @skip="skipMe" />

    <!-- 整頁只有一件事可說的時候(錯誤 / 載入中 / 還沒有帳)不分欄 -->
    <template v-if="!totalCount">
      <FxMyCashCard v-if="myCash.length" :trip-id="tripId" :rows="myCash" />

      <UiNotice v-if="panelError" tone="debit">
        {{ panelError }}
        <template #action>
          <UiAppButton size="sm" variant="outline" icon="lucide:rotate-cw" @click="retry()">
            重新載入
          </UiAppButton>
        </template>
      </UiNotice>

      <UiLoadingBlock v-else-if="summaryLoading" :rows="5" label="正在載入花費" />

      <UiPanel v-else grow class="justify-center">
        <UiEmptyState
          icon="lucide:receipt"
          title="這趟還沒有任何花費"
          description="在店門口付完錢就順手記一筆,回國才不用翻收據對帳。共同花費會自動分攤,個人花費只算你自己的。"
        >
          <UiAppButton :to="`/t/${tripId}/new`" icon="lucide:plus">記第一筆</UiAppButton>
          <UiAppButton variant="ghost" :to="`/t/${tripId}/members`" icon="lucide:users">
            先確認成員
          </UiAppButton>
        </UiEmptyState>
      </UiPanel>
    </template>

    <template v-else>
      <!-- 手機:切換鈕在標題下,篩選收進面板 -->
      <div class="flex flex-col gap-1 lg:hidden">
        <div class="flex items-start gap-2">
          <UiSegmented v-model="tab" variant="chips" :options="tabOptions" aria-label="帳本"
            class="flex-1 flex-nowrap! max-[359px]:gap-1! max-[359px]:[&_button]:px-1.5 max-[359px]:[&_button>span]:gap-x-1"
            :class="totalCount >= 100 && 'max-[359px]:[&_button>span>span.rounded-full]:hidden'" />
          <UiAppButton
            variant="outline" icon="lucide:sliders-horizontal" aria-label="篩選與排序"
            class="size-11 shrink-0 rounded-full"
            :class="(filterActive || byAmount) && 'border-primary bg-primary-soft text-primary'"
            @click="filterSheetOpen = true"
          />
        </div>
        <p v-if="filterActive || byAmount" class="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span v-if="filterActive">篩選中:<span class="tnum">{{ filteredList.length }} / {{ activeList.length }}</span> 筆</span>
          <span v-if="byAmount">依金額排序</span>
          <UiAppButton v-if="filterActive" variant="link" size="sm" class="px-1" @click="clearFilters">清除篩選</UiAppButton>
        </p>
      </div>

      <div class="flex flex-col gap-3 lg:grid lg:flex-1 lg:grid-cols-2 lg:items-stretch lg:gap-5 xl:min-h-0 xl:grid-cols-3 xl:grid-rows-[minmax(0,1fr)]">
        <!-- ═════════ 左:篩選、我的現金、摘要 ═════════ -->
        <div class="flex min-w-0 flex-col gap-3 lg:gap-5 xl:min-h-0">
          <UiPanel v-if="isWide" title="篩選與排序">
            <template v-if="filterActive" #action>
              <UiAppButton variant="link" size="sm" class="px-0" @click="clearFilters">清除篩選</UiAppButton>
            </template>
            <UiSegmented v-model="tab" :options="tabOptions" aria-label="帳本" />
            <ExpenseFilters
              v-model:date="filterDate" v-model:payer="filterPayer"
              v-model:category="filterCategory" v-model:sort="sortKey"
              :dates="dateOptions" :payers="payerOptions" :categories="categoryOptions" :sorts="SORTS"
            />
          </UiPanel>

          <FxMyCashCard v-if="myCash.length" :trip-id="tripId" :rows="myCash" />

          <ExpenseSummary
            v-if="showSummary"
            :class="isWide && 'flex-1 xl:min-h-40'" :scroll="hasDetailColumn"
            :trip-id="tripId" :collapsible="!isWide" :loading="summaryLoading" :total-count="totalCount"
            :tracks="trackSummaries" :members="memberStats" :base-currency="baseCurrency"
            :total-base="tripTotalBase" :unconverted="unconvertedCount"
            :balance-loading="balanceLoading" :balance-error="balanceError"
            :disclaimer="disclaimer" :attribution="rateAttribution"
            @retry="retry()"
          />
        </div>

        <!-- ═════════ 中:列表 ═════════ -->
        <div class="flex min-w-0 flex-col gap-3 lg:gap-5 xl:min-h-0">
          <UiNotice v-if="listNotice" tone="debit">
            {{ listNotice }}
            <template #action>
              <UiAppButton size="sm" variant="outline" icon="lucide:rotate-cw" @click="retry()">
                重新載入
              </UiAppButton>
            </template>
          </UiNotice>

          <section
            class="flex min-w-0 flex-1 flex-col rounded-2xl border bg-card px-2 py-2 md:px-3.5 md:py-3 xl:min-h-0"
            :aria-label="tab === 'all' ? '全部花費' : tab === 'shared' ? '共同花費' : '個人花費'"
          >
            <!-- min-h:沒有「全部收合」時標題也不上下跳,和左右欄對得齊 -->
            <div class="flex min-h-11 min-w-0 items-center justify-between gap-3 px-2">
              <h2 class="text-base font-bold">
                {{ byAmount ? '依金額' : '依日期' }}
                <span v-if="activeList.length || (!listLoading && !listError)" class="tnum ml-1 text-xs font-normal text-muted-foreground">{{ sortedList.length }} 筆</span>
              </h2>
              <!-- 金額排序時是平鋪清單,沒有可收合的「天」 -->
              <UiAppButton
                v-if="!byAmount && sortedList.length"
                variant="plain" size="sm" class="min-h-11"
                :icon="anyExpanded ? 'lucide:chevrons-down-up' : 'lucide:chevrons-up-down'"
                @click="toggleAll"
              >
                {{ anyExpanded ? '全部收合' : '全部展開' }}
              </UiAppButton>
            </div>

            <div class="min-w-0 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:overscroll-contain">
              <p v-if="pendingNote" role="status" class="px-2 py-1.5 text-xs text-muted-foreground">{{ pendingNote }}</p>

              <!-- 載入中、載入失敗都要排在空狀態前面:清單空著不代表沒有花費 -->
              <UiLoadingBlock v-if="listLoading" :rows="5" variant="plain" label="正在載入花費" class="px-2 py-3" />

              <div v-else-if="listError && !activeList.length" class="px-2 py-3">
                <UiNotice tone="debit">
                  {{ listError }}
                  <template #action>
                    <UiAppButton size="sm" variant="outline" icon="lucide:rotate-cw" @click="retry()">
                      重新載入
                    </UiAppButton>
                  </template>
                </UiNotice>
              </div>

              <!-- 這一軌是空的,但另一軌有資料 -->
              <UiEmptyState
                v-else-if="!activeList.length"
                dense
                :icon="tab === 'personal' ? 'lucide:user' : 'lucide:users'"
                :title="tab === 'personal' ? '還沒有個人花費' : '還沒有共同花費'"
                :description="tab === 'personal'
                  ? '自己買的伴手禮、扭蛋、咖啡記在這裡 —— 只算進你自己的統計,不會分給別人。'
                  : '住宿、交通、一起吃的那幾餐記在這裡,結算時會算出誰欠誰多少。'"
              >
                <UiAppButton variant="outline" :to="`/t/${tripId}/new`" icon="lucide:plus">記一筆</UiAppButton>
              </UiEmptyState>

              <!-- 篩到沒東西時要講清楚是篩選造成的,不要讓人以為資料不見了 -->
              <div v-else-if="!sortedList.length" class="px-4 py-8 text-center">
                <p class="text-sm text-muted-foreground">這個條件下沒有支出。</p>
                <UiAppButton variant="outline" size="sm" icon="lucide:x" class="mt-3" @click="clearFilters">
                  清除篩選
                </UiAppButton>
              </div>

              <!-- ── 金額排序:平鋪,按幣別分段 ── -->
              <template v-else-if="byAmount">
                <section v-for="group in amountGroups" :key="group.currency">
                  <h3 class="flex flex-wrap items-baseline gap-x-2 border-b px-2 pt-3 pb-1.5">
                    <span class="text-xs font-bold">{{ CURRENCY_LABEL[group.currency] ?? group.currency }}</span>
                    <span class="text-xs text-muted-foreground">{{ group.items.length }} 筆</span>
                    <span class="tnum ml-auto text-xs text-muted-foreground">{{ formatMoney(group.minor, group.currency) }}</span>
                  </h3>
                  <ul class="divide-y">
                    <li v-for="expense in group.items" :key="expense.id" class="py-0.5">
                      <ExpenseRow
                        :expense="expense" :names="memberMap" :pot-id="pot?.id ?? null"
                        :selected="hasDetailColumn && selected?.id === expense.id"
                        :round-seq="roundSeqOf(expense)"
                        @open="openDetail(expense)"
                      />
                    </li>
                  </ul>
                </section>
                <p class="px-2 pt-2 pb-1 text-xs leading-relaxed text-muted-foreground">
                  金額排序在同一幣別內進行 —— 日幣和台幣的數字沒有可比性,不會混在一起排。
                </p>
              </template>

              <template v-else>
                <section v-for="group in groups" :key="group.date">
                  <UiDisclosure
                    as="h3"
                    keep-mounted
                    :open="!isCollapsed(group.date)"
                    trigger-class="min-h-11 px-2 border-b rounded-none [&>span:first-child]:min-w-min [&>span:first-child]:flex-wrap [&>span:nth-child(2)]:min-w-min [&>span:nth-child(2)]:shrink"
                    @update:open="toggleDay(group.date)"
                  >
                    <template #trigger>
                      <span class="text-xs font-bold whitespace-nowrap">{{ group.label }}</span>
                      <!-- 收合時要看得出「裡面還有東西」,不然會以為資料不見了 -->
                      <ScBadge v-if="isCollapsed(group.date)" variant="neutral" class="tnum">{{ group.items.length }} 筆</ScBadge>
                    </template>
                    <template #meta>
                      <span class="flex flex-wrap items-baseline justify-end gap-x-2 text-xs">
                        <span v-for="row in group.totals" :key="row.currency" class="tnum whitespace-nowrap">
                          {{ formatMoney(row.minor, row.currency) }}
                        </span>
                      </span>
                    </template>

                    <ul class="divide-y">
                      <li v-for="expense in group.items" :key="expense.id" class="py-0.5">
                        <ExpenseRow
                          :expense="expense" :names="memberMap" :pot-id="pot?.id ?? null"
                          :selected="hasDetailColumn && selected?.id === expense.id"
                          :round-seq="roundSeqOf(expense)"
                          @open="openDetail(expense)"
                        />
                      </li>
                    </ul>
                  </UiDisclosure>
                </section>
              </template>
            </div>
          </section>
        </div>

        <!-- ═════════ 右:明細(xl)═════════ -->
        <div v-if="hasDetailColumn" class="flex min-h-0 min-w-0 flex-col">
          <section class="flex min-h-0 flex-1 flex-col rounded-2xl border bg-card" aria-label="支出明細">
            <template v-if="selected">
              <h2 class="shrink-0 px-5.5 pt-5 pb-2 text-base leading-snug font-bold break-words">
                {{ selected.description || '未填說明' }}
              </h2>
              <!-- key:換一筆時從頂端看起;tabindex 讓鍵盤也捲得動 -->
              <div
                :key="selected.id" tabindex="0"
                class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5.5 pb-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
              >
                <ExpenseDetail
                  :expense="selected" :names="memberMap" :base-currency="baseCurrency"
                  :round-seq="roundSeqOf(selected)" :pot-id="pot?.id ?? null"
                />
              </div>
              <div class="shrink-0 border-t px-5.5 py-4">
                <ExpenseActions
                  :locked="!!selected.settlement_round_id"
                  @edit="askEdit(selected)" @delete="askDelete(selected)" @duplicate="askDuplicate(selected)"
                />
              </div>
            </template>
            <p v-else class="m-auto px-5.5 py-8 text-sm text-muted-foreground">
              {{ listLoading ? '正在載入花費' : '沒有可以看的支出' }}
            </p>
          </section>
        </div>
      </div>
    </template>

    <!-- ═════════ 明細面板(沒有第三欄時)═════════ -->
    <UiAppSheet v-model:open="detailOpen" :title="detailTarget?.description || '未填說明'">
      <ExpenseDetail
        v-if="detailTarget"
        :expense="detailTarget" :names="memberMap" :base-currency="baseCurrency"
        :round-seq="roundSeqOf(detailTarget)" :pot-id="pot?.id ?? null"
      />
      <template v-if="detailTarget" #footer>
        <ExpenseActions
          :locked="!!detailTarget.settlement_round_id"
          @edit="askEdit(detailTarget)" @delete="askDelete(detailTarget)" @duplicate="askDuplicate(detailTarget)"
        />
      </template>
    </UiAppSheet>

    <!-- ═════════ 篩選面板(手機 / 窄畫面)═════════ -->
    <UiAppSheet v-model:open="filterSheetOpen" title="篩選與排序">
      <ExpenseFilters
        v-model:date="filterDate" v-model:payer="filterPayer"
        v-model:category="filterCategory" v-model:sort="sortKey"
        :dates="dateOptions" :payers="payerOptions" :categories="categoryOptions" :sorts="SORTS"
      />
      <template #footer>
        <UiAppButton variant="outline" block :disabled="!filterActive" @click="clearFilters">清除篩選</UiAppButton>
        <UiAppButton block @click="filterSheetOpen = false">看 {{ sortedList.length }} 筆</UiAppButton>
      </template>
    </UiAppSheet>

    <!-- ═════════ 編輯 / 複製支出 ═════════ -->
    <UiAppSheet
      v-model:open="editOpen"
      :title="formMode === 'copy' ? '複製:新增一筆' : '編輯這筆花費'"
      size="lg"
      :dismissible="!saving"
    >
      <!--
        v-if 帶 members.length:SplitEditor 會在成員名單「變動」時把新成員自動加進均分名單,
        名單還沒載完就掛載表單,等它載完就會把預填好的分攤對象改掉。
        key:換一筆、或從編輯換成複製時整個表單重掛載,不會留著上一筆的草稿。
      -->
      <div
        v-if="editTarget && members.length"
        :key="formMode === 'copy' ? `copy-${copySeq}` : `edit-${editTarget.id}`"
      >
        <ExpenseForm
          :members="members"
          :base-currency="baseCurrency"
          :fx-defaults="fxDefaults"
          :initial="editTarget"
          :categories="categoryChips"
          :recent-groups="groupChips"
          :pot-remaining="potRemaining"
          :submit-label="formMode === 'copy' ? '記下這筆' : '儲存修改'"
          :submitting="saving"
          :error-message="editError"
          @submit="formMode === 'copy' ? saveCopy($event) : saveEdit($event)"
        />
      </div>
    </UiAppSheet>

    <!-- ═════════ 刪除二次確認 ═════════ -->
    <UiConfirmSheet
      v-model:open="confirmOpen"
      title="刪掉這筆花費?"
      :confirm-label="deleting ? '刪除中' : '確定刪除'"
      confirm-icon="lucide:trash-2"
      destructive
      :loading="deleting"
      :error="deleteError"
      @confirm="confirmDelete()"
    >
      <div v-if="target" class="rounded-xl bg-muted p-3">
        <p class="flex items-baseline justify-between gap-3 text-foreground">
          <span class="min-w-0 flex-1 truncate font-medium">
            {{ target.description || '未填說明' }}
          </span>
          <UiMoney :minor="target.amount_minor" :currency="target.currency" />
        </p>
        <p class="mt-1 text-xs">
          <span class="tnum">{{ target.spent_at }}</span>
          · {{ target.kind === 'shared' ? '共同花費' : '個人花費' }}
          · {{ target.payment_method === 'card' ? '刷卡' : '現金' }}
        </p>
      </div>

      <p>
        {{ target?.kind === 'shared'
          ? '刪掉之後結算會立刻重算,誰欠誰多少會跟著變。這個動作沒辦法復原。'
          : '刪掉之後這個人的個人花費統計會跟著變。這個動作沒辦法復原。' }}
      </p>
    </UiConfirmSheet>
  </div>
</template>
