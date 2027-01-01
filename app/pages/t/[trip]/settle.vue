<script setup lang="ts">
import type { ComputedRef, Ref } from 'vue';
import type {
  Balance, Net, RoundPreview, RoundPreviewBlock, SettlementRound, Transfer,
} from '~~/shared/types';
import type { TripPayload } from '~/composables/useTrip';
import { CURRENCY_LABEL, formatMoney } from '~~/shared/money';
import { recordedTransfers, roundFingerprint } from '~/lib/confirm-snapshot';
import { transferText } from '~/lib/transfer-text';

/**
 * 結算 —— 「誰要給誰多少錢」。這頁是整個產品存在的理由。
 *
 * 五個不可妥協的規則:
 *  1. **逐幣別分開結算**。日幣和台幣絕不相加成一個總額,每個幣別自己一個區塊。
 *  2. 轉帳建議是貪婪近似解,文案寫「已簡化」而不是「最少」
 *     (最小化轉帳筆數可歸約到 Subset Sum,是 NP-Complete)。
 *  3. balance.disclaimer 與 balance.rate_attribution 必須顯示 ——
 *     前者是「換算值只是估算」的誠實聲明,後者是匯率來源的授權要求。
 *  4. **公費不參與這頁的算術。** 它只以「還剩多少 / 超支多少」出現一行現況,
 *     實際的投入 / 退還動作一律歸「總覽」。理由見下面那一整段 ——
 *     順帶保住鐵則:任一端是公費的轉帳建議永遠不會長出寫入按鈕
 *     (公費根本不在 nets 裡,minCashFlow 生不出那種腿)。
 *  5. 被結算蓋章的支出叫「已列入第 N 次結算」,**不是「已結清」**。
 *     債務是由那一輪的轉帳整體清掉的,不是一筆一筆對消 ——
 *     叫它「已結清」會讓人以為可以逐筆勾銷,那個心智模型會算錯錢。
 *
 * ══ 公費在這頁只是一則現況,不參與任何算術 ═══════════════════
 *
 * 兩本分開的帳(見 server/utils/ledger.ts):
 *
 *   信封    餘額 = 投入 − 公費付掉的 − 已退還。公費付的支出在記帳當下就從
 *           餘額扣掉,不追究是誰用的,所以**一毛人對人的債都不產生**。
 *   人對人  只看誰自己先墊了錢。公費從頭到尾不出現在這頁的淨額裡。
 *
 * 使用者親口描述的規格是:「A 先墊錢,但就是 A 墊錢,跟公費沒關係,
 * 不會變多,不會變少,也跟 A 拿出多少公費沒關係。」
 *
 * 所以這頁的公費那一行是**一則現況**(信封還剩多少 / 超支多少),
 * 不是算式的一半 —— 它和下面每個人的淨額沒有任何加總關係。
 * 曾經有一版把投入算進淨額、宣稱「下面每個人的淨額加起來剛好是這個數」,
 * 那讓人對人的債被偷偷改道走信封:
 *
 *   三人各投 5,000(信封 15,000,一毛沒花),A 自己墊了 3,000 的飯三人均分
 *     那個版本  這頁寫「人跟人之間不用轉帳」,改成信封退 A 7,000 / B 4,000 / C 4,000
 *     這一版    B→A 1,000、C→A 1,000,信封照舊各退 5,000
 *
 * 兩種走法每個人最後都掏 1,000,錢沒有算錯。但前者在畫面上寫
 * 「人跟人之間不用轉帳」,而事實是 B 和 C 各欠 A 一千 —— 那不是簡化,是說謊。
 *
 * ⚠️ 信封的餘額**不代表現在可以去要錢**:那筆現金旅程還沒結束就還要用。
 * 所以它永遠不會長成一筆可以按下去的轉帳,旅程結束到「總覽」按「退還」。
 *
 * ══ 結算回合(rounds)的兩個範圍 ═══════════════════════════════
 *
 * 這頁同時顯示兩種範圍的數字,而它們**刻意不同**:
 *   明細範圍  只有 settlement_round_id IS NULL 的支出 → 「本次要結算」列的那幾筆
 *   算術範圍  整趟到目前為止的共同花費(含公費付掉的)→ 所有的淨額與轉帳金額
 *
 * 只把未結的子集拿來算會**重複要錢**(settlement 這一列沒有任何欄位指向
 * 它清掉的是哪一筆債,所以真子集一定會遇到「還款在範圍內、對應的債在範圍外」),
 * 完整推導在 server/utils/ledger.ts。畫面上因此必須明講「金額不是上面那幾筆的加總」,
 * 否則使用者會自己去驗、發現對不起來,然後不敢信任這個 App。
 *
 * 這頁是要拿給朋友看的,所以寧可多一行說明,也不要讓人懷疑數字是怎麼來的。
 */
useHead({ title: '結算 — 旅遊記帳' });

const tripId = useTripId();
const api = useApi();
// people = 扣掉公費的真人。這一頁的兩張表都只講真人 —— 公費不是人,
// 「他這趟花了多少」「他應收應付多少」套在它身上都沒有意義。
const { trip: tripInfo, people, memberName, memberMap, pot, refresh: refreshTrip } = useTrip(tripId);
/** useTrip 底下那份快取。重抓失敗時要靠它把名單放回去(見 reloadTrip) */
const { data: tripData } = useNuxtData<TripPayload | null>(`trip:${tripId.value}`);

/** 公費的 member_id。這趟沒設公費時是 null。 */
const potId = computed<string | null>(() => pot.value?.id ?? null);
const potName = computed(() => pot.value?.name ?? '公費');

// ── 資料 ──────────────────────────────────────────────────────
/**
 * 留住最後一次成功的結果。useAsyncData 重抓失敗時會把 data 重設成 default(),
 * 直接讀 data 的話,斷線按一下「重新計算」整頁數字就不見了。
 * 結果綁著抓它時的 key:換旅程(或換一輪)立刻讀不到,絕不拿別趟的數字頂著。
 */
function useLastGood<T>(
  state: { data: Readonly<Ref<unknown>>; status: Readonly<Ref<string>> },
  key: () => string,
): ComputedRef<T | null> {
  const last = shallowRef<{ key: string; value: T } | null>(null);
  watch([state.status, state.data], ([status, value]) => {
    if (status === 'success' && value != null) last.value = { key: key(), value: value as T };
  }, { immediate: true });
  return computed(() => (last.value?.key === key() ? last.value.value : null));
}

// 以 tripId 當 key,和 useTrip 同一套做法:tripId 變了自動重抓。
const balanceState = useAsyncData<Balance | null>(
  () => `balance:${tripId.value}`,
  () => api.get<Balance>(`/api/trips/${encodeURIComponent(tripId.value)}/balance`),
  {
    enabled: computed(() => !!tripId.value),
    default: () => null,
    deep: false,
    dedupe: 'defer',
  },
);

const balance = useLastGood<Balance>(balanceState, () => tripId.value);
/** 第一次載入(還沒有任何資料)才顯示骨架;refresh 時保留舊數字不要跳空 */
const firstLoad = computed(() => balanceState.status.value === 'pending' && !balance.value);
const loadError = computed<string | null>(() => {
  const e = balanceState.error.value;
  // 被取消的請求(換頁 / 換 tripId)不是錯誤
  if (!e || isAbortError(e)) return null;
  return api.errorMessage(e);
});
/** 畫面上的淨額與轉帳建議是舊的(重抓失敗) */
const balanceStale = computed(() => !!loadError.value && !!balance.value);

// ── 結算回合 ──────────────────────────────────────────────────
/**
 * 三份資料,分開抓:
 *   preview  這一輪要結什麼(明細 + 結果)
 *   rounds   結算歷史列表
 *   detail   某一輪的完整明細(展開時才抓)
 *
 * 刻意不合併成一支 API:歷史列表就算 preview 掛了也該看得到
 * (「幾個月後回來查這 1,850 是什麼」不該被今天的網路問題擋住)。
 */
const previewState = useAsyncData<RoundPreview | null>(
  () => `rounds-preview:${tripId.value}`,
  () => api.get<RoundPreview>(`/api/trips/${encodeURIComponent(tripId.value)}/rounds/preview`),
  {
    enabled: computed(() => !!tripId.value),
    default: () => null,
    deep: false,
    dedupe: 'defer',
  },
);

const roundsState = useAsyncData<SettlementRound[]>(
  () => `rounds:${tripId.value}`,
  () => api.get<SettlementRound[]>(`/api/trips/${encodeURIComponent(tripId.value)}/rounds`),
  {
    enabled: computed(() => !!tripId.value),
    default: () => [],
    deep: false,
    dedupe: 'defer',
  },
);

/** 一次只展開一輪 —— 和支出列表的 openId 同一套做法,不會殘留一堆展開狀態 */
const openRoundId = ref<string | null>(null);

/**
 * 展開那一輪的明細。key 帶 roundId,所以同一輪收起再展開會沿用已抓到的資料;
 * 但結算 / 撤銷之後一定要 refresh,不然會顯示過期的快照。
 */
const detailState = useAsyncData<RoundDetail | null>(
  () => `round-detail:${tripId.value}:${openRoundId.value ?? ''}`,
  () => {
    const id = openRoundId.value;
    if (!id) return Promise.resolve(null);
    return api.get<RoundDetail>(
      `/api/trips/${encodeURIComponent(tripId.value)}/rounds/${encodeURIComponent(id)}`,
    );
  },
  {
    // 刻意**不用 enabled**。這裡靠的是「反應式 key 變了就重抓」——
    // 和 useTrip / balance 同一個機制,已知有效。
    // 用 enabled 從 false 翻成 true 來觸發第一次抓取是另一條路徑,
    // 萬一那條沒觸發,展開歷史就會永遠停在載入中(而且不會有任何錯誤訊息)。
    // 沒有 openRoundId 時 handler 直接回 null,不會打出任何請求。
    default: () => null,
    deep: false,
    dedupe: 'defer',
  },
);

/** GET /rounds/:id 的形狀。shared/types 沒有宣告(這頁是唯一的消費者)。 */
interface RoundDetail {
  id: string;
  currency: string;
  seq: number;
  label: string | null;
  note: string | null;
  created_at: string;
  reverted_at: string | null;
  items: Array<{
    id: string; description: string; amount_minor: number; spent_at: string;
    note?: string | null;
    payers: Array<{ member_id: string; amount_minor: number }>;
    shares: Array<{ member_id: string; amount_minor: number }>;
  }>;
  nets: Array<{ memberId: string; netMinor: number }>;
  transfers: Array<{
    id: string; from_member: string; to_member: string;
    currency: string; amount_minor: number; settled_at: string;
  }>;
}

const preview = useLastGood<RoundPreview>(previewState, () => tripId.value);
const previewBlocks = computed<RoundPreviewBlock[]>(() => preview.value?.blocks ?? []);
const lastRounds = useLastGood<SettlementRound[]>(roundsState, () => tripId.value);
const rounds = computed<SettlementRound[]>(() => lastRounds.value ?? []);
const roundDetail = useLastGood<RoundDetail>(
  detailState,
  () => `${tripId.value}:${openRoundId.value ?? ''}`,
);

/** 被取消的請求(換頁 / 換 tripId)不是錯誤,不要顯示 */
function messageOf(raw: unknown): string | null {
  if (!raw || isAbortError(raw)) return null;
  return api.errorMessage(raw);
}
const previewError = computed(() => messageOf(previewState.error.value));
/**
 * 舊畫面上的寫入要擋,server 的保護不夠:
 *   結算這一輪  expect 只核對筆數,金額改過也放行,寫下的會和畫面上的不同
 *   標記已還款  上限是 min(欠款, 債權),已經記過的那一筆仍可能在上限內、再記一次
 * 撤銷與取消還款是指名 id 的,重複按只會得到 409 / 404,不用擋。
 */
const closeStale = computed(() => balanceStale.value || (!!previewError.value && !!preview.value));
/** 第一次載入才顯示骨架;refresh 時保留舊面板不要跳空 */
const previewPending = computed(
  () => previewState.status.value === 'pending' && !preview.value,
);
const roundsError = computed(() => messageOf(roundsState.error.value));
const detailError = computed(() => messageOf(detailState.error.value));
const detailPending = computed(() => detailState.status.value === 'pending');
const roundsFirstLoad = computed(
  () => roundsState.status.value === 'pending' && rounds.value.length === 0,
);

// ── 手動記的還款(「標記已還款」那些) ─────────────────────────
interface Repayment {
  id: string;
  from_member: string;
  to_member: string;
  currency: string;
  amount_minor: number;
  settled_at: string;
  note: string | null;
}

const repaymentsState = useAsyncData<Repayment[]>(
  () => `settlements:${tripId.value}`,
  async () => (await api.get<{ settlements: Repayment[] }>(
    `/api/trips/${encodeURIComponent(tripId.value)}/settlements`,
  )).settlements,
  {
    enabled: computed(() => !!tripId.value),
    default: () => [],
    deep: false,
    dedupe: 'defer',
  },
);
const lastRepayments = useLastGood<Repayment[]>(repaymentsState, () => tripId.value);
const repayments = computed<Repayment[]>(() => lastRepayments.value ?? []);
const repaymentsError = computed(() => messageOf(repaymentsState.error.value));

function toggleRound(id: string): void {
  openRoundId.value = openRoundId.value === id ? null : id;
}

/**
 * 成員名單也要重抓:別人剛加的成員會出現在新的帳裡。
 * useAsyncData 失敗時會把資料清掉,放回原本那份,名單和標頭才不會變空。
 */
async function reloadTrip(): Promise<void> {
  const before = tripData.value;
  await refreshTrip();
  // 不能拿 tripData 自己判斷:它讀不到值時會退回上次成功的那份,看起來永遠不是空的
  if (!tripInfo.value) tripData.value = before;
}

/** 換旅程時整頁重新掛載、這裡的 tripId 不會變,要靠卸載判斷「已經離開」 */
let alive = true;
onBeforeUnmount(() => { alive = false; });

const refreshing = ref(false);
/**
 * 任何寫入之後都要重抓**全部六份**。
 *
 * 少抓一份就會出現「畫面上還是舊的」而使用者照著舊畫面再按一次 ——
 * 結算和標記還款都是寫真實金錢的操作,重複寫入就是重複要錢。
 */
async function reload(): Promise<void> {
  // 離開後才發出的重抓會留下一份沒人更新的快取,回到這頁時被當成新的
  if (!alive) return;
  refreshing.value = true;
  try {
    // 名單先到,新的數字畫出來時才不會出現「未知成員」
    await reloadTrip();
    if (!alive) return;
    // 'cancel':標記還款後一定要拿到重算過的結果,不能沿用可能在路上的舊請求
    await Promise.all([
      balanceState.refresh({ dedupe: 'cancel' }),
      previewState.refresh({ dedupe: 'cancel' }),
      roundsState.refresh({ dedupe: 'cancel' }),
      repaymentsState.refresh({ dedupe: 'cancel' }),
      openRoundId.value ? detailState.refresh({ dedupe: 'cancel' }) : Promise.resolve(),
    ]);
  }
  finally {
    refreshing.value = false;
  }
}

// ── 逐幣別分區 ────────────────────────────────────────────────
interface TransferRow extends Transfer {
  key: string;
}
interface CurrencySection {
  code: string;
  /** 【日幣】【台幣】 */
  label: string;
  /** 兩端都是真人的轉帳建議 —— 這頁**只顯示這些**,也只有這些能按「標記已還款」 */
  transfers: TransferRow[];
  /** 真人的非零淨額,應收多的排前面。公費濾掉了(見下面 nets 的註解) */
  nets: Net[];
  /** 同幣別最大絕對淨額,bar 的分母 */
  maxAbs: number;
  /** 這個幣別淨額為 0(沒出現在 nets)的**真人**名字 */
  settledNames: string[];
  /**
   * 這個幣別的公費現況。null = 沒設公費 / 這個幣別的公費從沒經手過錢
   *   → 那一整塊不畫。
   */
  pot: PotLine | null;
  /** 這個幣別的結算預覽區塊。preview 還沒回來 / 抓失敗時是 null */
  preview: RoundPreviewBlock | null;
}

/** 卡片上方那一行公費要講的四個數字 —— 信封那一本帳的全部內容。 */
interface PotLine {
  /** 投入 − 付掉 − 已退還。>0 信封裡還有現金,<0 超支 */
  remainingMinor: number;
  contributedMinor: number;
  spentMinor: number;
  refundedMinor: number;
}

/**
 * 幣別 → 這個幣別的公費現況。
 *
 * 刻意讀 `pot.by_currency[]` 而不是從 nets 反推公費那一列:那幾個欄位
 * 總覽頁本來就在用(標題是「投入 / 已支出 / 剩餘」),兩頁指到同一組數字,
 * 使用者跨頁對帳時不會看到兩個「差不多但不一樣」的金額。
 *
 * 這裡是信封那一本帳唯一的來源 —— 結算的算術裡根本沒有公費(見 utils/ledger.ts),
 * 所以沒有第二條路徑可以對照。那是刻意的取捨:換來的是信封變成一個
 * 可以獨立對帳的現金餘額,而不是一個要靠淨額反推的量。
 */
const potByCurrency = computed<Record<string, PotLine>>(() => {
  const out: Record<string, PotLine> = {};
  for (const r of balance.value?.pot?.by_currency ?? []) {
    // 三個數字全是 0 = 這個幣別的信封從來沒動過,那一塊不必畫。
    if (!r.contributedMinor && !r.spentMinor && !r.refundedMinor) continue;
    out[r.currency] = {
      remainingMinor: r.remainingMinor,
      contributedMinor: r.contributedMinor,
      spentMinor: r.spentMinor,
      refundedMinor: r.refundedMinor,
    };
  }
  return out;
});

const sections = computed<CurrencySection[]>(() => {
  const b = balance.value;
  if (!b) return [];
  const base = b.base_currency;

  // 外幣(旅行中真正在花的那個)排前面,本位幣排最後 —— 順序固定,
  // 標記還款後區塊不會上下跳。
  const codes = Object.keys(b.by_currency).sort((a, c) => {
    const aBase = a === base ? 1 : 0;
    const cBase = c === base ? 1 : 0;
    if (aBase !== cBase) return aBase - cBase;
    return a.localeCompare(c);
  });

  return codes.map((code) => {
    const bucket = b.by_currency[code]!;
    /*
      公費本來就不在 bucket.nets 裡(見 server/utils/ledger.ts:它不進算術)。
      這個 filter 因此是**防線**而不是功能:萬一哪天公費重新進了淨額,
      這頁也不會把它畫成一列「應收 / 應付」—— 那兩個詞套在一個信封上是錯的。
    */
    const nets = (bucket.nets ?? [])
      .filter(n => n.memberId !== potId.value)
      .sort((a, c) => c.netMinor - a.netMinor);
    const withNet = new Set(nets.map(n => n.memberId));

    /*
      ⚠️ 只渲染 recorded(兩端都是真人)。公費不在 nets 裡(見 utils/ledger.ts),
      所以 minCashFlow 根本生不出碰到它的腿 —— deferred 恆為空。
      這兩個欄位留著當**防線**:萬一哪天公費重新進了淨額,它的腿會落進 deferred
      而不是被寫成真的轉帳(那等於第一晚就把信封清空,而那筆錢明天還要用)。
    */
    const recorded = recordedTransfers(bucket, potId.value);

    return {
      code,
      label: CURRENCY_LABEL[code] ?? code,
      // 大筆的排前面:先處理金額大的那幾筆最有感
      transfers: [...recorded]
        .sort((a, c) => c.amountMinor - a.amountMinor)
        .map((t, i) => ({ ...t, key: `${code}:${t.from}:${t.to}:${i}` })),
      nets,
      maxAbs: nets.reduce((max, n) => Math.max(max, Math.abs(n.netMinor)), 0),
      // server 的 nets 已濾掉 0,所以這些人就是已結清的人。
      // 不畫成一整列 ¥0,只在區塊底下列名字,免得洗掉真正要看的數字。
      // 公費不算在這裡面 —— 這張卡整張只講真人,公費出現在名單裡會讓人以為它是人。
      settledNames: people.value.filter(m => !withNet.has(m.id)).map(m => m.name),
      pot: potByCurrency.value[code] ?? null,
      preview: previewBlocks.value.find(p => p.currency === code) ?? null,
    };
  });
});

/**
 * preview 有、但 balance 沒有的幣別。
 *
 * 理論上兩邊都走 utils/ledger.ts 所以幣別集合一致,但明細與算術是兩個查詢 ——
 * 寧可多畫一塊,也不要讓某個幣別的結算面板整個消失。
 */
const orphanBlocks = computed<RoundPreviewBlock[]>(() => {
  const known = new Set(sections.value.map(s => s.code));
  return previewBlocks.value.filter(b => !known.has(b.currency));
});

const hasCurrencies = computed(() => sections.value.length > 0);
const openTransferCount = computed(
  () => sections.value.reduce((sum, s) => sum + s.transfers.length, 0),
);
/** 有共同花費,而且每個幣別都不需要人跟人之間再轉帳 */
const allSettled = computed(() => hasCurrencies.value && openTransferCount.value === 0);

/**
 * 「人跟人之間不用轉帳」底下那句話。
 *
 * 公費不進這頁的算術(見檔頭),所以「有淨額卻沒有轉帳建議」這個狀態
 * **不可能發生**了 —— nets 非空就一定配得出至少一條腿。
 * 留著那個分支是防線:真的走到了代表 minCashFlow 出了問題,
 * 而那時候說「已結清」會讓人把一筆沒清掉的債當成清了。
 */
function noTransferHint(s: CurrencySection): string {
  if (!s.nets.length) return `所有人在${s.label}的墊款都對得上了。`;
  return `所有人在${s.label}的墊款彼此都對得上了。`;
}

// ── 每人這趟總花費(換算本位幣的估算值) ──────────────────────
interface MemberTotalRow {
  id: string;
  name: string;
  sharedOwedBase: number;
  personalBase: number;
  totalBase: number;
  unconverted: number;
}

const ZERO_TOTALS = { sharedOwedBase: 0, personalBase: 0, totalBase: 0, unconverted: 0 };

const memberTotals = computed<MemberTotalRow[]>(() => {
  const b = balance.value;
  if (!b) return [];
  const perMember = b.per_member ?? {};

  /*
    只列真人。公費**不出現在這張表裡** —— 它不會有分攤,所以永遠是一列全 0,
    而那一列除了雜訊什麼都不是,還會讓人以為公費是第三個旅伴。
    (總覽頁的「每人合計」早就是這樣做的,兩頁要一致。)
  */
  const rows: MemberTotalRow[] = people.value.map(m => ({
    id: m.id,
    name: m.name,
    // per_member 只含「有分攤記錄」的人,沒花錢的成員也要出現(顯示 0),
    // 不然名單少一個人會讓人以為漏帳。
    ...(perMember[m.id] ?? ZERO_TOTALS),
  }));

  /*
    反過來:per_member 有、上面那份名單沒有的 id 也要補上,不要靜靜漏掉一筆錢。
    兩種情況會走到這裡:
      ① 成員被刪掉了,但他的分攤還在(那筆錢要看得見)
      ② **公費身上出現了分攤** —— 那是資料壞掉(有人把公費放進分攤名單,
         或把已經有帳的成員改標成公費),那會讓信封的餘額和實際狀況對不上。
    所以上面排除公費、這裡不排除,是刻意的:正常情況它不出現,
    真的出事的時候它必須出現,而不是被藏起來。
  */
  const known = new Set(rows.map(r => r.id));
  for (const [id, v] of Object.entries(perMember)) {
    if (!known.has(id)) rows.push({ id, name: memberName(id), ...v });
  }

  return rows.sort((a, c) => c.totalBase - a.totalBase || a.name.localeCompare(c.name));
});

const baseCurrency = computed(() => balance.value?.base_currency ?? 'TWD');
const baseLabel = computed(() => CURRENCY_LABEL[baseCurrency.value] ?? baseCurrency.value);

const grandTotals = computed(() => memberTotals.value.reduce(
  (acc, r) => ({
    shared: acc.shared + r.sharedOwedBase,
    personal: acc.personal + r.personalBase,
    total: acc.total + r.totalBase,
    unconverted: acc.unconverted + r.unconverted,
  }),
  { shared: 0, personal: 0, total: 0, unconverted: 0 },
));

/** 全部是 0 又沒有無法換算的紀錄 → 這趟還沒開始記帳,不要畫一堆 0 */
const showTotals = computed(
  () => memberTotals.value.length > 0
    && (grandTotals.value.total !== 0 || grandTotals.value.unconverted > 0),
);

// ── 會寫錢的確認框(標記已還款、結算這一輪共用) ───────────────
/**
 * 框裡的金額是打開當下的快照,而 server 核對不了金額
 * (rounds 的 expect 只比筆數;settlements 只擋超過上限,同一筆可能記兩次)。所以:
 *   舊資料或重抓中       確認鈕停用,原因寫在框內(頁面上的提示被框蓋住)
 *   框開著時帳變了       換成新的數字,要再按一次
 *   按下確認、POST 之前  再抓一次比對;不同或抓不到就不送
 * ⚠️ 比對完到 server 寫入之間仍有極短空窗,要根除得讓後端核對金額。
 */
type Verdict = 'same' | 'changed' | 'gone';

function warnLeft(): void {
  toast.warn('已經離開結算頁,剛才那筆還沒有送出。');
}

const reloading = computed(() => refreshing.value
  || balanceState.status.value === 'pending'
  || previewState.status.value === 'pending');

function useMoneyConfirm<T>(o: {
  open: Ref<boolean>;
  sending: Ref<boolean>;
  error: Ref<string | null>;
  stale: () => boolean;
  /** 頁面上最新一次抓成功的資料 */
  latest: () => T | null;
  fetchLatest: () => Promise<T>;
  /** 拿 fresh 和快照比,不同就順手更新快照 */
  apply: (fresh: T) => Verdict;
  goneMessage: string;
  post: () => Promise<void>;
}) {
  const changed = ref(false);
  const checkError = ref<string | null>(null);
  /** 數字剛換掉的那一瞬間不收點擊:連點的第二下會把還沒看到的金額送出去 */
  const holding = ref(false);
  let holdTimer: ReturnType<typeof setTimeout> | undefined;

  const disabled = computed(() => o.stale() || reloading.value || holding.value);

  const notes = computed<string[]>(() => {
    // 送出中與關閉動畫期間不寫,成功後的 reload 會讓提示閃一下
    if (!o.open.value || o.sending.value) return [];
    const out: string[] = [];
    if (changed.value) out.push('剛剛有人改了帳,金額已更新,請再確認一次。');
    if (reloading.value) out.push('正在重新載入最新的帳,載入完才能確認。');
    else if (o.stale()) out.push('最新的帳沒有載入成功,這裡的金額可能是舊的,重新載入成功之前不能確認。');
    if (checkError.value) out.push(checkError.value);
    return out;
  });

  function reset(): void {
    changed.value = false;
    checkError.value = null;
    holding.value = false;
    o.error.value = null;
  }

  function sync(fresh: T): Verdict {
    const verdict = o.apply(fresh);
    if (verdict === 'changed') {
      changed.value = true;
      o.error.value = null;
      holding.value = true;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => { holding.value = false; }, 800);
    }
    else if (verdict === 'gone') {
      // 先關面板:toast 在面板底下看不到
      o.open.value = false;
      toast.warn(o.goneMessage);
    }
    return verdict;
  }

  watch(o.latest, (fresh) => {
    if (fresh && o.open.value && !o.sending.value) sync(fresh);
  });

  async function confirm(): Promise<void> {
    // 鍵盤 Enter 也走這裡,不能只靠按鈕的 disabled
    if (!o.open.value || o.sending.value || disabled.value) return;
    o.sending.value = true;
    o.error.value = null;
    checkError.value = null;
    try {
      let fresh: T;
      try {
        fresh = await o.fetchLatest();
      }
      catch (e) {
        if (!alive) warnLeft();
        else checkError.value = `送出前沒辦法確認最新的金額,所以還沒有送出,請再按一次。原因:${api.errorMessage(e)}`;
        return;
      }
      // 等待期間離開了結算頁就不送
      if (!alive) {
        warnLeft();
        return;
      }
      if (sync(fresh) !== 'same') {
        // 不 await:sending 要先放掉,之後抓回來的資料才會再比一次
        void reload();
        return;
      }
      await o.post();
    }
    catch (e) {
      // 錯誤留在面板裡(尤其 409),使用者可以直接再試,不要丟回頁面
      o.error.value = (e as Error).message;
    }
    finally {
      o.sending.value = false;
    }
  }

  return reactive({ disabled, notes, reset, confirm });
}

/**
 * 面板捲到下面時,框內的提示出現或換了內容要捲回來讓人看到。
 * 只看文字:在框裡打字之類的重繪不可以把面板捲走。
 */
function useRevealNotes(refName: string, gate: { notes: string[] }): void {
  const el = useTemplateRef<HTMLElement>(refName);
  watch(() => gate.notes.join('\n'), (text) => {
    if (text) el.value?.scrollIntoView({ block: 'nearest' });
  }, { flush: 'post' });
}

// ── 標記已還款 ────────────────────────────────────────────────
interface PendingSettle {
  key: string;
  from: string;
  to: string;
  fromName: string;
  toName: string;
  currency: string;
  amountMinor: number;
}

const confirmOpen = ref(false);
const pending = ref<PendingSettle | null>(null);
const posting = ref(false);
const postError = ref<string | null>(null);

function askSettle(section: CurrencySection, t: TransferRow): void {
  pending.value = {
    key: t.key,
    from: t.from,
    to: t.to,
    fromName: memberName(t.from),
    toName: memberName(t.to),
    currency: section.code,
    amountMinor: t.amountMinor,
  };
  settleGate.reset();
  confirmOpen.value = true;
}

const settleGate = useMoneyConfirm<Balance>({
  open: confirmOpen,
  sending: posting,
  error: postError,
  stale: () => balanceStale.value,
  latest: () => balance.value,
  fetchLatest: () => api.get<Balance>(`/api/trips/${encodeURIComponent(tripId.value)}/balance`),
  apply(fresh) {
    const t = pending.value;
    if (!t) return 'gone';
    const now = recordedTransfers(fresh.by_currency[t.currency], potId.value)
      .find(x => x.from === t.from && x.to === t.to);
    if (!now) return 'gone';
    if (now.amountMinor === t.amountMinor) return 'same';
    pending.value = { ...t, amountMinor: now.amountMinor };
    return 'changed';
  },
  goneMessage: '這筆剛剛已經有人記了(或帳有變動,建議裡沒有這一筆了),沒有送出。',
  async post() {
    const t = pending.value!;
    // 這支收的是 amount_minor(最小單位整數),和新增支出的人類單位 amount 不同。
    // 原封不動把 balance 給的數字送回去,才不會差一分錢讓餘額永遠歸不了零。
    await api.post(`/api/trips/${encodeURIComponent(tripId.value)}/settlements`, {
      from_member: t.from,
      to_member: t.to,
      currency: t.currency,
      amount_minor: t.amountMinor,
    });
    confirmOpen.value = false;
    toast.success(`已記下還款:${t.fromName} → ${t.toName} ${formatMoney(t.amountMinor, t.currency)}`);
    await reload();
  },
});

// ── 關閉一次結算回合 ──────────────────────────────────────────
/**
 * **單階段。** 關閉回合等於宣告「這些錢已經付了」,沒有 paid_at、沒有「之後再逐筆勾」。
 *
 * 兩階段(先產生待付清單、之後逐筆標記)會讓同一筆債同時出現在回合裡
 * 和上面的「標記已還款」按鈕旁,而兩邊都沒有 idempotency ——
 * 點兩次就會在 1,500 的債上記下 3,000,然後帳本開始要求反向轉帳。
 * 所以確認面板必須把「這是已付款的宣告」講到不可能誤解;
 * 想要部分付款的人應該不要關回合,先用上面的按鈕逐筆標記。
 */
const closeOpen = ref(false);
const closeTarget = ref<RoundPreviewBlock | null>(null);
const closeLabel = ref('');
const closing = ref(false);
const closeError = ref<string | null>(null);

/** 收 null 也不會炸:模板裡 v-if 過的東西,TS 在事件處理器上看不出已經 narrow 過 */
function askClose(block: RoundPreviewBlock | null): void {
  if (!block) return;
  closeTarget.value = block;
  closeLabel.value = '';
  closeGate.reset();
  closeOpen.value = true;
}

const closeRecorded = computed(() => closeTarget.value?.recorded ?? []);
const closeRecordedTotal = computed(
  () => closeRecorded.value.reduce((s, t) => s + t.amountMinor, 0),
);
const closeCurrencyLabel = computed(() => {
  const code = closeTarget.value?.currency ?? '';
  return CURRENCY_LABEL[code] ?? code;
});

const closeGate = useMoneyConfirm<RoundPreview>({
  open: closeOpen,
  sending: closing,
  error: closeError,
  stale: () => closeStale.value,
  latest: () => preview.value,
  fetchLatest: () => api.get<RoundPreview>(
    `/api/trips/${encodeURIComponent(tripId.value)}/rounds/preview`,
  ),
  apply(fresh) {
    const shown = closeTarget.value;
    const now = fresh.blocks.find(x => x.currency === shown?.currency);
    if (!shown || !now || (!now.item_count && !(now.recorded ?? []).length)) return 'gone';
    if (roundFingerprint(now) === roundFingerprint(shown)) return 'same';
    closeTarget.value = now;
    return 'changed';
  },
  goneMessage: '這一輪剛剛已經有人結算了(或帳有變動,沒有東西可結了),沒有送出。',
  async post() {
    const b = closeTarget.value!;
    /*
      expect 是「我看到的畫面長這樣」的指紋。兩個人同時操作時,
      server 會拿它跟現況核對,不一致就回 409 叫我們重新整理 ——
      否則會照著舊畫面關掉一個內容已經變了的回合(例如別人剛記了一筆帳,
      那筆會被蓋章進這一輪,但轉帳金額是舊的)。
    */
    const res = await api.post<{ id: string; seq: number }>(
      `/api/trips/${encodeURIComponent(tripId.value)}/rounds`,
      {
        currency: b.currency,
        label: closeLabel.value.trim() || undefined,
        expect: { item_count: b.item_count, recorded_count: (b.recorded ?? []).length },
      },
    );
    closeOpen.value = false;
    const n = (b.recorded ?? []).length;
    const seq = res?.seq ?? b.seq;
    // 取消過還款之後可以只有轉帳、沒有新明細
    const done = [
      b.item_count ? `${b.item_count} 筆明細已標記為「已列入第 ${seq} 次結算」` : '',
      n ? `${n} 筆轉帳已記為已付款` : '',
    ].filter(Boolean).join(',');
    toast.success(
      `已完成【${CURRENCY_LABEL[b.currency] ?? b.currency}】第 ${seq} 次結算:${done}。`,
      { duration: 6000 },
    );
    // 剛結完的那一輪自動展開,使用者馬上看得到「記下了什麼」
    if (res?.id) openRoundId.value = res.id;
    await reload();
  },
});

useRevealNotes('settleNotice', settleGate);
useRevealNotes('closeNotice', closeGate);

// ── 撤銷一次結算回合 ──────────────────────────────────────────
/**
 * 誤按「結算」是會發生的事,而結算寫的是真實金錢的紀錄。
 * 撤銷會刪掉這一輪產生的轉帳(只有 source='round' 的)、把章拆掉,
 * 並留下 reverted_at —— 那一列不會消失,帳上看得出「這裡曾經結算過又撤銷」。
 */
const revertOpen = ref(false);
const revertTarget = ref<SettlementRound | null>(null);
const reverting = ref(false);
const revertError = ref<string | null>(null);

/** 有寫入正在進行 → 其他寫入按鈕全部鎖住,不要讓同一個人同時改兩處帳 */
const busy = computed(
  () => posting.value || closing.value || reverting.value || cancelling.value,
);

function askRevert(round: SettlementRound): void {
  revertTarget.value = round;
  revertError.value = null;
  revertOpen.value = true;
}

async function confirmRevert(): Promise<void> {
  const r = revertTarget.value;
  if (!r || reverting.value) return;
  reverting.value = true;
  revertError.value = null;
  try {
    await api.del(
      `/api/trips/${encodeURIComponent(tripId.value)}/rounds/${encodeURIComponent(r.id)}`,
    );
    revertOpen.value = false;
    toast.success(
      `已撤銷【${CURRENCY_LABEL[r.currency] ?? r.currency}】第 ${r.seq} 次結算`
      + `:${r.transfer_count} 筆轉帳已刪除`
      + (r.item_count ? `,${r.item_count} 筆明細回到「還沒結算」。` : '。'),
      { duration: 6000 },
    );
    // 保持展開:撤銷後那一輪的內容會變空,使用者要看得到「真的撤掉了」
    openRoundId.value = r.id;
    await reload();
  }
  catch (e) {
    revertError.value = (e as Error).message;
  }
  finally {
    reverting.value = false;
  }
}

// ── 取消一筆手動記的還款 ──────────────────────────────────────
const cancelOpen = ref(false);
const cancelTarget = ref<Repayment | null>(null);
const cancelling = ref(false);
const cancelError = ref<string | null>(null);

function askCancel(r: Repayment): void {
  cancelTarget.value = r;
  cancelError.value = null;
  cancelOpen.value = true;
}

async function confirmCancel(): Promise<void> {
  const r = cancelTarget.value;
  if (!r || cancelling.value) return;
  cancelling.value = true;
  cancelError.value = null;
  try {
    await api.del(
      `/api/trips/${encodeURIComponent(tripId.value)}/settlements/${encodeURIComponent(r.id)}`,
    );
    cancelOpen.value = false;
    toast.success(
      `已取消還款:${memberName(r.from_member)} → ${memberName(r.to_member)} `
      + formatMoney(r.amount_minor, r.currency),
    );
    await reload();
  }
  catch (e) {
    if ((e as { statusCode?: number }).statusCode === 404) {
      // 先關面板:toast 在面板底下看不到
      cancelOpen.value = false;
      toast.warn('這筆還款紀錄已經不在了,可能是別人剛取消的。畫面已重新整理。');
      await reload();
    }
    else {
      cancelError.value = (e as Error).message;
    }
  }
  finally {
    cancelling.value = false;
  }
}

// ── 複製 / 分享待轉帳清單 ─────────────────────────────────────
const toast = useToast();
const { copyText, canShare, shareText } = useShareText();

/** 直接吃畫面上那份已排序的 transfers,不重算 */
function listText(s: CurrencySection): string {
  // 帶上日期:貼到群組後看得出是哪一天的快照
  const d = new Date();
  return transferText({
    currency: s.code,
    heading: `【${s.label}】待轉帳(${d.getMonth() + 1}/${d.getDate()})`,
    transfers: s.transfers,
    nameOf: memberName,
  });
}

async function copyList(s: CurrencySection): Promise<void> {
  if (await copyText(listText(s))) toast.success('已複製轉帳清單');
  else toast.error('沒辦法複製,請截圖或手動抄下來');
}

async function shareList(s: CurrencySection): Promise<void> {
  if (await shareText({ text: listText(s) }) === 'failed') toast.error('沒辦法分享,請改用「複製轉帳清單給大家」');
}

/** 幣別標題下面那一行 */
function sectionStatus(s: CurrencySection): string {
  // 「已簡化」不是「最少」:最小化轉帳筆數可歸約到 Subset Sum,是 NP-Complete
  if (s.transfers.length) return `${s.code} · 已簡化為 ${s.transfers.length} 筆轉帳`;
  // 還有淨額卻沒有轉帳建議 → 不能說「已結清」
  return `${s.code} · ${s.nets.length ? '人跟人之間不用轉帳' : '這個幣別已結清'}`;
}
// ── 版面(只管顯示) ──────────────────────────────────────────
/**
 * 手機、平板直向一次只看一個幣別(上面的切換列寫著各幣別還有什麼事,另一個不會被漏掉);
 * lg 以上全部攤開。用 CSS 藏,不是 v-if。
 */
const currencyCodes = computed(() => [
  ...sections.value.map(s => s.code),
  ...orphanBlocks.value.map(b => b.currency),
]);
const currencyTab = ref('');
// 只在還沒選(或選的幣別不見了)時代選:還清一個幣別的最後一筆不可以自己跳走
watch(currencyCodes, (codes) => {
  if (codes.includes(currencyTab.value)) return;
  currencyTab.value = codes.find(code => transferCount(code)) ?? codes[0] ?? '';
}, { immediate: true });
/** 這個幣別還有幾筆要轉。只有 preview 有的幣別(orphanBlocks)沒有淨額,看 preview 記的那幾筆 */
function transferCount(code: string): number {
  const s = sections.value.find(x => x.code === code);
  return s ? s.transfers.length : orphanBlocks.value.find(b => b.currency === code)?.recorded.length ?? 0;
}
/** 切換列第二行:沒切過去也要看得出那個幣別有沒有事要做 */
function currencyHint(code: string): string {
  const block = previewBlocks.value.find(b => b.currency === code);
  if (block?.blocked_reason) return '有問題要修';
  const n = transferCount(code);
  if (n) return `還有 ${n} 筆要轉`;
  return block?.item_count ? `${block.item_count} 筆明細未結算` : '不用轉帳';
}
const currencyOptions = computed(() => currencyCodes.value.map(code => ({
  value: code,
  label: CURRENCY_LABEL[code] ?? code,
  description: currencyHint(code),
})));
function tabClass(code: string): string {
  return code === currencyTab.value ? '' : 'max-lg:hidden';
}

/** 頁首的重點數字:各幣別還要轉多少(同幣別才相加) */
const currencyTotals = computed(() => sections.value.map(s => ({
  code: s.code,
  label: s.label,
  count: s.transfers.length,
  total: s.transfers.reduce((sum, t) => sum + t.amountMinor, 0),
})));

/** 算不出淨額時只剩還款紀錄和歷史,三欄會空一欄,改成單欄 */
const columns = computed(() => !loadError.value || !!balance.value);

const totalsOpen = ref(false);
const historyOpen = ref(false);
const notesOpen = ref(false);
// 電腦版有位置,花費和歷史直接攤開
onMounted(() => {
  if (!window.matchMedia('(min-width: 64rem)').matches) return;
  totalsOpen.value = true;
  historyOpen.value = true;
});
// 剛結算 / 撤銷的那一輪會自動展開,歷史本身收著的話看不到
watch(openRoundId, (id) => { if (id) historyOpen.value = true; });
</script>

<template>
  <div class="flex flex-1 flex-col gap-3 md:gap-5">
    <!-- ───────── 頁首 ───────── -->
    <UiPageHeader
      title="結算"
      description="誰要給誰多少錢。日幣和台幣各自結算,不會加在一起。"
    >
      <template #action>
        <UiAppButton
          variant="outline"
          icon="lucide:refresh-cw"
          aria-label="重新計算"
          :loading="refreshing"
          @click="reload"
        />
      </template>
    </UiPageHeader>

    <UiNotice v-if="loadError && !balance && !firstLoad" tone="debit" title="算不出結算金額">
      {{ loadError }}
      <template #action>
        <UiAppButton
          size="sm"
          variant="outline"
          icon="lucide:rotate-cw"
          :loading="refreshing"
          @click="reload"
        >
          再試一次
        </UiAppButton>
      </template>
    </UiNotice>

    <template v-if="balance">
      <!-- refresh 失敗時舊數字還在畫面上,要講清楚「這不是最新的」 -->
      <UiNotice v-if="loadError" variant="inline" tone="warn">
        重新計算失敗,下面顯示的是上一次算出來的結果;
        重新計算成功之前,不能標記已還款或結算。原因:{{ loadError }}
      </UiNotice>

      <!-- ───────── 全部結清 ───────── -->
      <ScCard
        v-if="allSettled"
        as="section"
        class="flex flex-col items-center rounded-2xl p-5 text-center"
      >
        <UiIconTile icon="lucide:check-check" tone="credit" size="lg" class="mb-3" />
        <h2 class="text-base font-bold">人跟人之間已經全部結清</h2>
        <p class="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
          每個幣別的墊款都對得上,沒有人需要再轉帳給誰。之後再記共同花費,這裡會重新算。
        </p>
        <!--
          有設公費就留一句指路:人跟人之間清乾淨了不等於整趟結束了,
          信封裡可能還有現金。金額不寫在這裡 —— 各幣別的那一行已經有了,
          這裡只負責讓人知道還有一步要做。
        -->
        <p v-if="potId" class="mt-2.5 max-w-sm text-xs leading-relaxed text-muted-foreground">
          {{ potName }}裡如果還有現金,旅程結束到「總覽」按「退還」分回去 ——
          那一步不會出現在這頁的轉帳清單裡。
        </p>
      </ScCard>

      <!-- 重點數字。手機不放:切換列和轉帳清單已經看得到 -->
      <div
        v-else-if="hasCurrencies"
        class="hidden gap-5 lg:grid"
        :class="currencyTotals.length > 1 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'"
      >
        <UiStatTile label="還沒結清" tone="warn">
          {{ openTransferCount }} 筆轉帳
          <template #sub>
            {{ sections.length > 1 ? `分 ${sections.length} 個幣別各自結算` : `只有${sections[0]?.label}要結算` }}
          </template>
        </UiStatTile>
        <UiStatTile
          v-for="c in currencyTotals"
          :key="c.code"
          :label="`${c.label}要轉`"
          :value="formatMoney(c.total, c.code)"
        >
          <template #sub>{{ c.count ? `${c.count} 筆轉帳` : '不用轉帳' }}</template>
        </UiStatTile>
      </div>

      <!-- 手機 / 平板直向的幣別切換;每一格都寫著那個幣別還有什麼事,不會因為沒切過去就漏掉 -->
      <UiSegmented
        v-if="currencyOptions.length > 1"
        v-model="currencyTab"
        aria-label="要看哪個幣別"
        class="lg:hidden"
        :options="currencyOptions"
      />
    </template>

    <!--
      三欄:左 每人淨額與花費、中 轉帳、已還款與結算歷史、右 結算這一輪與說明。
      lg 以下欄的外框用 contents 拆掉,改用 order 排成手機的順序。
      還款紀錄和歷史刻意放在 balance 的 v-if 之外:算不出淨額時還是要能取消按錯的還款、
      查得到「這 1,850 是什麼」。
    -->
    <div
      class="flex flex-col gap-3 md:gap-5"
      :class="columns && 'lg:grid lg:flex-1 lg:grid-cols-2 lg:items-stretch xl:grid-cols-3'"
    >
      <!-- ═════ 左欄 ═════ -->
      <div
        class="min-w-0 flex-col gap-3 md:gap-5 lg:*:last:flex-1"
        :class="columns ? 'flex max-lg:contents' : 'contents'"
      >
        <UiLoadingBlock v-if="firstLoad" class="max-lg:order-1" :rows="4" label="正在計算結算金額" />

        <template v-else-if="balance">
          <UiPanel
            title="每個人現在的狀況"
            class="max-lg:order-1"
            :class="!hasCurrencies && 'max-lg:hidden'"
          >
            <p v-if="!hasCurrencies" class="text-sm leading-relaxed text-muted-foreground">
              記了共同花費之後,這裡會逐幣別列出誰應收、誰應付。
            </p>

            <section
              v-for="(s, i) in sections"
              :key="s.code"
              class="min-w-0"
              :class="[tabClass(s.code), i && 'lg:border-t lg:pt-3']"
              :aria-label="`${s.label}每人淨額`"
            >
              <h3 class="text-xs font-semibold text-muted-foreground">{{ s.label }}</h3>

              <div class="mt-1">
                <SettleMemberBalanceRow
                  v-for="n in s.nets"
                  :key="n.memberId"
                  :name="memberName(n.memberId)"
                  :net-minor="n.netMinor"
                  :currency="s.code"
                  :ratio="s.maxAbs ? Math.abs(n.netMinor) / s.maxAbs : 0"
                />
              </div>

              <p
                v-if="s.settledNames.length"
                class="py-1.5 text-xs leading-relaxed break-words text-muted-foreground"
              >
                <template v-if="s.nets.length">其他人在{{ s.label }}沒有未結的金額:</template>
                <template v-else>所有人在{{ s.label }}都沒有未結的金額:</template>
                {{ s.settledNames.join('、') }}
              </p>

              <!--
                公費現況。用分隔線和真人淨額隔開 —— 它和上面那排數字
                **沒有任何加總關係**(兩本分開的帳,見檔頭)。
                「現在不要去動它」那半句一定要看得到:看到一筆餘額的人會直接開始
                跟朋友分錢,而那筆現金明天還要買車票。
              -->
              <div v-if="s.pot" class="mt-1.5 border-t pt-2">
                <p class="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                  <span class="min-w-0 break-words">{{ potName }}{{ s.pot.remainingMinor < 0 ? '超支' : '還剩' }}</span>
                  <span
                    class="tnum ml-auto font-semibold whitespace-nowrap"
                    :class="s.pot.remainingMinor < 0 ? 'text-debit' : 'text-credit'"
                  >{{ formatMoney(Math.abs(s.pot.remainingMinor), s.code) }}</span>
                </p>
                <p class="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  <template v-if="s.pot.remainingMinor > 0">
                    <b>那筆錢明天還要用,不用現在轉帳</b> —— 旅程結束到「總覽」按「退還」分回去。
                  </template>
                  <template v-else-if="s.pot.remainingMinor < 0">
                    {{ potName }}付出去的比手上的多,差額是當時付錢的人先墊著的 ——
                    到「總覽」按「投入{{ potName }}」補上。
                  </template>
                  <template v-else>
                    信封剛好用完。
                  </template>
                </p>
                <UiDisclosure trigger-class="min-h-11">
                  <template #trigger>
                    <span class="text-xs font-semibold text-primary">{{ potName }}怎麼算的</span>
                  </template>
                  <p class="text-xs leading-relaxed text-muted-foreground">
                    投入 <span class="tnum">{{ formatMoney(s.pot.contributedMinor, s.code) }}</span>
                    <template v-if="s.pot.spentMinor">
                      、{{ potName }}付掉 <span class="tnum">{{ formatMoney(s.pot.spentMinor, s.code) }}</span>
                    </template>
                    <template v-if="s.pot.refundedMinor">
                      、已退還 <span class="tnum">{{ formatMoney(s.pot.refundedMinor, s.code) }}</span>
                    </template>。
                    {{ potName }}付掉的支出不會出現在上面的淨額裡 ——
                    那筆錢在記帳當下就從信封扣掉了,沒有人要為它還錢給誰。
                  </p>
                </UiDisclosure>
              </div>
            </section>
          </UiPanel>

          <!-- ───────── 每人這趟總花費 ───────── -->
          <section v-if="showTotals" class="min-w-0 rounded-2xl border bg-card px-4 max-lg:order-5 md:px-5.5">
            <UiDisclosure v-model:open="totalsOpen" as="h2" trigger-class="min-h-14" content-class="space-y-3 pb-4">
              <template #trigger>
                <span class="text-base font-bold">每人這趟花費</span>
              </template>
              <template #meta>折合{{ baseLabel }}(估算)</template>

              <!-- 全隊合計。共同 + 個人 = 這趟總支出 -->
              <div class="rounded-xl bg-muted px-3 py-2">
                <p class="flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
                  <span>這趟總支出(全員)</span>
                  <UiMoney :minor="grandTotals.total" :currency="baseCurrency" class="ml-auto" />
                </p>
                <p class="tnum flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
                  <span>共同花費 {{ formatMoney(grandTotals.shared, baseCurrency) }}</span>
                  <span>個人花費 {{ formatMoney(grandTotals.personal, baseCurrency) }}</span>
                </p>
              </div>

              <UiNotice v-if="grandTotals.unconverted > 0" variant="inline" tone="warn">
                有 <span class="tnum">{{ grandTotals.unconverted }}</span> 筆沒有匯率無法換算,
                沒有計入下面的{{ baseLabel }}合計。上面各幣別的結算金額不受影響。
              </UiNotice>

              <ul class="divide-y">
                <li v-for="r in memberTotals" :key="r.id" class="py-2">
                  <p class="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                    <span class="min-w-0 font-medium break-words">{{ r.name }}</span>
                    <UiMoney :minor="r.totalBase" :currency="baseCurrency" class="ml-auto" />
                  </p>
                  <p class="tnum flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>共同分攤 {{ formatMoney(r.sharedOwedBase, baseCurrency) }}</span>
                    <span>個人 {{ formatMoney(r.personalBase, baseCurrency) }}</span>
                  </p>
                  <p v-if="r.unconverted > 0" class="text-xs text-warn">
                    <span class="tnum">{{ r.unconverted }}</span> 筆無匯率未計入
                  </p>
                </li>
              </ul>

              <p class="text-xs leading-relaxed text-muted-foreground">
                每人的金額 = 共同花費裡他該分攤的 + 他自己的個人花費。這是換算成{{ baseLabel }}後的估算,
                不是任何一個幣別的結算金額。
              </p>
            </UiDisclosure>
          </section>
        </template>
      </div>

      <!-- ═════ 中欄 ═════ -->
      <div
        class="min-w-0 flex-col gap-3 md:gap-5 lg:*:last:flex-1"
        :class="columns ? 'flex max-lg:contents' : 'contents'"
      >
        <UiLoadingBlock v-if="firstLoad" class="max-lg:order-2" :rows="4" />

        <!-- ───────── 還沒有共同花費 ───────── -->
        <ScCard
          v-else-if="balance && !hasCurrencies"
          as="section"
          class="flex flex-col justify-center rounded-2xl max-lg:order-2"
        >
          <UiEmptyState
            icon="lucide:scale"
            title="還沒有東西可以結算"
            description="結算要有「誰付了錢、誰要分攤」才算得出來。記一筆共同花費、選好付款人和分攤的人,這頁就會告訴你誰該給誰多少。"
          >
            <UiAppButton :to="`/t/${tripId}/new`" icon="lucide:plus">
              記一筆共同花費
            </UiAppButton>
          </UiEmptyState>
        </ScCard>

        <!--
          ───────── 轉帳建議 ───────── 手機上每筆自己一張卡;lg 以上收進同一張面板。
          全部結清時手機整塊藏起來:上面那張卡已經講過了,不要重複。
        -->
        <section
          v-else-if="balance"
          class="flex min-w-0 flex-col gap-3 max-lg:order-2 lg:rounded-2xl lg:border lg:bg-card lg:px-5.5 lg:py-5"
          :class="allSettled && 'max-lg:hidden'"
        >
          <h2 class="text-base leading-snug font-bold max-lg:px-0.5">
            {{ allSettled ? '不用轉帳' : '這樣轉就結清了' }}
          </h2>

          <section
            v-for="(s, i) in sections"
            :key="s.code"
            class="flex min-w-0 flex-col gap-2.5"
            :class="[tabClass(s.code), i && 'lg:border-t lg:pt-3']"
            :aria-label="`${s.label}結算`"
          >
            <h3 class="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold max-lg:px-0.5">
              {{ s.label }}
              <span class="text-xs font-normal text-muted-foreground">{{ sectionStatus(s) }}</span>
            </h3>

            <SettleTransferCard
              v-for="t in s.transfers"
              :key="t.key"
              :from-name="memberName(t.from)"
              :to-name="memberName(t.to)"
              :amount-minor="t.amountMinor"
              :currency="s.code"
              :loading="posting && pending?.key === t.key"
              :disabled="balanceStale || (busy && !(posting && pending?.key === t.key))"
              @settle="askSettle(s, t)"
            />
            <!-- 全部結清時這塊只剩電腦版看得到,一句帶過;部分結清才說明是哪種情況 -->
            <p v-if="!s.transfers.length" class="rounded-2xl border bg-card px-4 py-3 text-sm leading-relaxed text-muted-foreground lg:rounded-xl">
              <template v-if="allSettled">沒有需要轉帳的款項。</template>
              <template v-else>人跟人之間不用轉帳。{{ noTransferHint(s) }}</template>
            </p>

            <p v-if="s.transfers.length && balanceStale" class="px-0.5 text-xs leading-relaxed text-warn">
              這些是舊的數字,「標記已還款」和複製 / 分享清單先停用 —— 按右上角的「重新計算」,成功後才能按。
            </p>

            <div v-if="s.transfers.length" class="flex flex-wrap gap-2">
              <UiAppButton
                variant="outline"
                icon="lucide:copy"
                class="flex-1 basis-56"
                :disabled="balanceStale"
                @click="copyList(s)"
              >
                複製轉帳清單給大家
              </UiAppButton>
              <UiAppButton
                v-if="canShare"
                variant="outline"
                icon="lucide:share-2"
                :disabled="balanceStale"
                @click="shareList(s)"
              >
                分享
              </UiAppButton>
            </div>
          </section>

          <p
            v-if="openTransferCount && !balanceStale"
            class="px-0.5 text-xs leading-relaxed text-muted-foreground"
            :class="!currencyTotals.find(c => c.code === currencyTab)?.count && 'max-lg:hidden'"
          >
            某個人先把錢還了 → 按那一筆的「標記已還款」。要一次把整輪結掉 → 用「本次要結算」。
          </p>
        </section>

        <!-- 沒有還款列時這裡最多只有一則錯誤提示,撐高的事交給上面那塊 -->
        <SettleRepaymentList
          class="max-lg:order-3"
          :settlements="repayments"
          :names="memberMap"
          :error="repaymentsError"
          :retrying="refreshing"
          :disabled="busy"
          @cancel="askCancel"
          @retry="reload"
        />

        <!-- ───────── 結算歷史 ───────── -->
        <section class="flex min-w-0 flex-col gap-2 rounded-2xl border bg-card px-4 max-lg:order-6 md:px-5.5" aria-label="結算歷史">
          <!-- xl 三欄時限高內捲:展開一輪很長,不限的話左、中兩欄底下會拖出一大片空白 -->
          <UiDisclosure
            v-model:open="historyOpen"
            as="h2"
            trigger-class="min-h-14"
            content-class="space-y-2.5 pb-4 xl:max-h-144 xl:overflow-y-auto"
          >
            <template #trigger>
              <span class="text-base font-bold">結算歷史</span>
            </template>
            <template #meta>
              <span class="tnum">{{ roundsFirstLoad ? '載入中' : rounds.length ? `${rounds.length} 次` : roundsError ? '載入失敗' : '還沒有' }}</span>
            </template>

            <UiLoadingBlock v-if="roundsFirstLoad" :rows="2" variant="plain" label="正在載入結算歷史" />

            <p v-else-if="!rounds.length && !roundsError" class="text-sm leading-relaxed text-muted-foreground">
              還沒有結算過。每天晚上(或旅程結束)按一次「結算這一輪」,這裡就會留下那一次列入了哪些明細、誰給誰多少,之後有人問起就答得出來。
            </p>

            <template v-else-if="rounds.length">
              <p class="text-xs leading-relaxed text-muted-foreground">
                點開任一次就看得到當時列入的明細、記下的轉帳與淨額快照。
              </p>
              <div v-for="r in rounds" :key="r.id">
                <SettleRoundHistoryCard
                  :round="r"
                  :names="memberMap"
                  :pot-id="potId"
                  :expanded="openRoundId === r.id"
                  :detail="openRoundId === r.id ? roundDetail : null"
                  :loading="openRoundId === r.id && detailPending"
                  :error="openRoundId === r.id && !roundDetail ? detailError : null"
                  :reverting="reverting && revertTarget?.id === r.id"
                  :disabled="busy"
                  @toggle="toggleRound(r.id)"
                  @revert="askRevert(r)"
                />
                <UiNotice
                  v-if="openRoundId === r.id && roundDetail && detailError"
                  variant="inline"
                  tone="warn"
                  class="mt-1.5 px-1"
                >
                  重新載入這次明細失敗,上面是上一次拿到的內容。原因:{{ detailError }}
                </UiNotice>
              </div>
            </template>

            <p v-else class="text-sm leading-relaxed text-muted-foreground">
              清單沒有載入成功,按下面的「再試一次」。
            </p>
          </UiDisclosure>

          <!-- 錯誤放在收合外面:收著也要看得到 -->
          <div v-if="roundsError" class="pb-4">
            <UiNotice v-if="!rounds.length" tone="debit">
              {{ roundsError }}
              <template #action>
                <UiAppButton
                  size="sm"
                  variant="outline"
                  icon="lucide:rotate-cw"
                  :loading="refreshing"
                  @click="reload"
                >
                  再試一次
                </UiAppButton>
              </template>
            </UiNotice>
            <UiNotice v-else variant="inline" tone="warn">
              重新載入歷史失敗,上面是上一次拿到的清單。原因:{{ roundsError }}
            </UiNotice>
          </div>
        </section>
      </div>

      <!-- ═════ 右欄 ═════ -->
      <div
        class="min-w-0 flex-col gap-3 md:gap-5 lg:col-span-2 lg:*:last:flex-1 xl:col-span-1"
        :class="columns ? 'flex max-lg:contents' : 'contents'"
      >
        <UiLoadingBlock v-if="firstLoad" class="max-lg:order-4" :rows="4" />

        <!-- ── 本次要結算(明細 → 結果 → 結算)── -->
        <div v-else-if="balance && currencyCodes.length" class="flex min-w-0 flex-col gap-3 max-lg:order-4 md:gap-5">
          <div v-for="s in sections" :key="s.code" class="flex min-w-0 flex-col gap-2" :class="tabClass(s.code)">
            <UiNotice v-if="previewError && s.preview" variant="inline" tone="warn" class="px-1">
              重新載入「本次要結算」失敗。下面是上一次的明細,重新計算成功之前不能結算。原因:{{ previewError }}
            </UiNotice>
            <SettleRoundPanel
              v-if="s.preview"
              class="rounded-2xl"
              :block="s.preview"
              :names="memberMap"
              :pot-id="potId"
              :pot-name="potName"
              :closing="closing && closeTarget?.currency === s.code"
              :disabled="closeStale || (busy && !(closing && closeTarget?.currency === s.code))"
              @close="askClose(s.preview)"
            />
            <UiLoadingBlock
              v-else-if="previewPending && !previewError"
              :rows="2"
              label="正在整理這次要結算的明細"
            />
            <UiNotice v-else-if="previewError" variant="inline" tone="warn" class="px-1">
              載不到{{ s.label }}「本次要結算」的明細({{ previewError }})。<template v-if="!balanceStale">淨額與轉帳建議還是正確的,
              只是</template>現在沒辦法結算這一輪。
            </UiNotice>
          </div>

          <!--
            preview 有、balance 沒有的幣別。兩邊都走同一份 ledger 所以理論上不會發生,
            但寧可多畫一塊,也不要讓某個幣別的結算面板整個消失(那會掉錢)。
          -->
          <div v-for="b in orphanBlocks" :key="`orphan:${b.currency}`" class="flex min-w-0 flex-col gap-2" :class="tabClass(b.currency)">
            <UiNotice v-if="previewError" variant="inline" tone="warn" class="px-1">
              重新載入「本次要結算」失敗。下面是上一次的明細,重新計算成功之前不能結算。原因:{{ previewError }}
            </UiNotice>
            <SettleRoundPanel
              class="rounded-2xl"
              :block="b"
              :names="memberMap"
              :pot-id="potId"
              :pot-name="potName"
              :closing="closing && closeTarget?.currency === b.currency"
              :disabled="closeStale || (busy && !(closing && closeTarget?.currency === b.currency))"
              @close="askClose(b)"
            />
          </div>
        </div>

        <!-- ───────── 這些數字怎麼來的(匯率聲明與來源必須顯示,不能收起來) ───────── -->
        <section v-if="balance" class="min-w-0 rounded-2xl border bg-card px-4 pb-4 max-lg:order-7 md:px-5.5">
          <UiDisclosure v-model:open="notesOpen" as="h2" trigger-class="min-h-14" content-class="pb-3">
            <template #trigger>
              <span class="text-base font-bold">關於這些數字</span>
            </template>
            <ul class="space-y-2 text-xs leading-relaxed text-muted-foreground">
              <li>
                轉帳建議是把彼此的債務抵銷後的簡化結果,不保證是筆數最少的組合;
                金額一定對得上,筆數可能還有別的組法。
              </li>
              <li>每個幣別各自結算。跨幣別的換算只用在「這趟花費」的參考數字,不會混進轉帳金額。</li>
              <li>
                每人淨額 = 他自己先墊掉的 − 他該分攤的 − 他已經收到的還款。
              </li>
              <li v-if="potId">
                <strong class="font-medium text-foreground">{{ potName }}完全不進這頁的算術</strong> ——
                用{{ potName }}付的錢在記帳當下就從信封扣掉了,不追究是誰用的,
                所以它一毛人對人的債都不產生;投入 / 退還也只是把現金搬進搬出信封,
                不是還款。
                <br>
                換句話說:<b>某個人先墊了錢,就是他墊的</b>,不會因為他拿出多少
                {{ potName }}而變多或變少。{{ potName }}還剩多少是另一本帳,在「總覽」。
              </li>
              <li>
                結算的<strong class="font-medium text-foreground">明細</strong>只列還沒列入任何結算的那幾筆,
                但<strong class="font-medium text-foreground">金額</strong>一律是把整趟到現在的共同花費<template
                  v-if="potId"
                >(含{{ potName }}付掉的)</template>一起算出來的。
                只算未結的那一小段會重複要錢,所以刻意不那樣算。
              </li>
              <li>
                結算過的支出會標記成「已列入第 N 次結算」,而不是「已結清」——
                債務是由那一輪的轉帳整體清掉的,不是一筆一筆對消。
              </li>
            </ul>
          </UiDisclosure>
          <p class="border-t pt-3 text-xs leading-relaxed text-muted-foreground">
            {{ balance.disclaimer }}<br>
            {{ balance.rate_attribution }}
          </p>
        </section>
      </div>
    </div>

    <!-- ───────── 標記已還款的確認 ───────── -->
    <UiConfirmSheet
      v-model:open="confirmOpen"
      title="標記已還款?"
      confirm-label="確認已還款"
      confirm-icon="lucide:check"
      :loading="posting"
      :disabled="settleGate.disabled"
      :error="postError"
      @close="postError = null"
      @confirm="settleGate.confirm"
    >
      <template v-if="pending">
        <div v-if="settleGate.notes.length" ref="settleNotice">
          <UiNotice tone="warn" alert>
            <p v-for="n in settleGate.notes" :key="n">{{ n }}</p>
            <template v-if="balanceStale || reloading" #action>
              <UiAppButton
                size="sm"
                variant="outline"
                icon="lucide:rotate-cw"
                :loading="reloading"
                @click="reload"
              >
                重新載入
              </UiAppButton>
            </template>
          </UiNotice>
        </div>
        <SettleTransferSummary
          :from-name="pending.fromName"
          :to-name="pending.toName"
          :amount-minor="pending.amountMinor"
          :currency="pending.currency"
        />

        <p>
          這會記下一筆還款,結算金額會立刻重算。請先確認錢真的已經給出去了 ——
          按錯了可以在這頁的「已還款紀錄」取消。
        </p>
      </template>
    </UiConfirmSheet>

    <!-- ───────── 取消還款的確認 ───────── -->
    <UiConfirmSheet
      v-model:open="cancelOpen"
      title="刪除這筆還款紀錄?"
      confirm-label="刪除紀錄"
      destructive
      :loading="cancelling"
      :error="cancelError"
      @close="cancelError = null"
      @confirm="confirmCancel"
    >
      <template v-if="cancelTarget">
        <SettleTransferSummary
          :from-name="memberName(cancelTarget.from_member)"
          :to-name="memberName(cancelTarget.to_member)"
          :amount-minor="cancelTarget.amount_minor"
          :currency="cancelTarget.currency"
        />
        <p>這筆還款紀錄會刪掉,結算金額立刻重算,這筆欠款會重新出現。</p>
      </template>
    </UiConfirmSheet>

    <!--
      ───────── 結算這一輪的確認 ─────────
      這是**單階段**的:按下去就等於宣告那些錢已經付了,沒有「之後再標記已付」。
      所以這裡必須把它講到不可能誤解 —— 兩階段的設計會讓同一筆債
      同時出現在回合裡和「標記已還款」旁邊,點兩次就在 1,500 的債上記下 3,000。
    -->
    <UiConfirmSheet
      v-model:open="closeOpen"
      size="lg"
      :title="closeTarget ? `結算【${closeCurrencyLabel}】第 ${closeTarget.seq} 次?` : '結算這一輪?'"
      confirm-label="確認已付款並結算"
      confirm-icon="lucide:stamp"
      :loading="closing"
      :disabled="closeGate.disabled || !!closeTarget?.blocked_reason"
      :error="closeError"
      @close="closeError = null"
      @confirm="closeGate.confirm"
    >
      <template v-if="closeTarget">
        <div v-if="closeGate.notes.length" ref="closeNotice">
          <UiNotice tone="warn" alert>
            <p v-for="n in closeGate.notes" :key="n">{{ n }}</p>
            <template v-if="closeStale || reloading" #action>
              <UiAppButton
                size="sm"
                variant="outline"
                icon="lucide:rotate-cw"
                :loading="reloading"
                @click="reload"
              >
                重新載入
              </UiAppButton>
            </template>
          </UiNotice>
        </div>
        <UiNotice v-if="closeTarget.blocked_reason" tone="warn" icon="lucide:shield-alert">
          {{ closeTarget.blocked_reason }}
        </UiNotice>
        <!--
          最重要的一句話放最上面,不要藏在說明的第三行。
          用警示框而不是灰字:「按下去等於錢已經付了」是這個動作唯一不可逆的部分。
          ⚠️ 沒有轉帳的時候必須換一套說法 —— 「宣告 0 筆轉帳已經付了」
          既是廢話又會讓人以為自己漏看了什麼(實測踩到)。
        -->
        <UiNotice tone="warn">
          <span v-if="closeRecorded.length">
            按下確認等於宣告下面
            <span class="tnum font-semibold">{{ closeRecorded.length }}</span> 筆轉帳
            <strong class="font-semibold">已經付了</strong>。
            這是一次完成的動作,<strong class="font-semibold">沒有「之後再標記已付」</strong>——
            錢還沒給出去就先不要結算。
            只有某幾個人先還了的話,回上一頁用那一筆的「標記已還款」比較準。
          </span>
          <span v-else>
            這一輪<strong class="font-semibold">沒有任何轉帳要記</strong>——
            算下來沒有人需要付錢給別人,所以按下確認<strong class="font-semibold">不會</strong>宣告任何人付了錢,
            只是把下面那些明細標記成已列入這一輪。
          </span>
        </UiNotice>

        <!-- 會被寫進帳的那些 -->
        <section v-if="closeRecorded.length" class="pt-1 text-foreground">
          <UiSectionHeader as="h4" size="xs" title="會記下這些轉帳" class="mb-2" />
          <SettleRoundTransferList
            :transfers="closeRecorded"
            :currency="closeTarget.currency"
            :names="memberMap"
            :pot-id="potId"
            tone="recorded"
          />
        </section>

        <ul class="space-y-2 pt-1">
          <li v-if="closeTarget.item_count" class="flex items-start gap-2">
            <Icon name="lucide:stamp" size="0.9375rem" class="mt-0.5 shrink-0" />
            <span>
              <span class="tnum">{{ closeTarget.item_count }}</span> 筆明細會被標記成
              「已列入第 <span class="tnum">{{ closeTarget.seq }}</span> 次結算」。
              下次結算就從還沒標記的那些開始 —— 那是<strong class="font-medium text-foreground">顯示用的標記</strong>,
              不是「這一筆已結清」。
            </span>
          </li>
          <li v-if="closeRecorded.length" class="flex items-start gap-2">
            <Icon name="lucide:coins" size="0.9375rem" class="mt-0.5 shrink-0" />
            <span>
              轉帳合計
              <span class="tnum font-medium text-foreground">
                {{ formatMoney(closeRecordedTotal, closeTarget.currency) }}
              </span>。
              金額是把整趟到現在的帳一起抵銷後的結果,不是某幾筆明細的加總。
            </span>
          </li>
          <!--
            這裡刻意**不列公費的腿**。它們的意思是「結束時退還多少 / 還要補多少」,
            是總覽頁的動作 —— 出現在「這一步會寫下什麼」的清單裡,
            只會讓人以為按下結算會動到信封裡的現金。
          -->
          <li class="flex items-start gap-2">
            <Icon name="lucide:undo-2" size="0.9375rem" class="mt-0.5 shrink-0" />
            <span>按錯了可以在「結算歷史」撤銷,這一輪記下的轉帳會刪掉<template
              v-if="closeTarget.item_count"
            >、明細會回到還沒結算</template>。</span>
          </li>
        </ul>

        <UiAppField
          v-model="closeLabel"
          class="text-foreground"
          label="這次結算的標記(選填)"
          placeholder="例:第一晚對帳"
          hint="會顯示在結算歷史上,之後比較好認是哪一次。"
          :disabled="closing"
        />
      </template>
    </UiConfirmSheet>

    <!-- ───────── 撤銷結算的確認 ───────── -->
    <UiConfirmSheet
      v-model:open="revertOpen"
      :title="revertTarget ? `撤銷第 ${revertTarget.seq} 次結算?` : '撤銷這次結算?'"
      confirm-label="撤銷這次結算"
      confirm-icon="lucide:undo-2"
      :loading="reverting"
      :error="revertError"
      @close="revertError = null"
      @confirm="confirmRevert"
    >
      <template v-if="revertTarget">
        <div class="rounded-xl bg-muted px-3.5 py-3">
          <p class="font-medium text-foreground">
            【{{ CURRENCY_LABEL[revertTarget.currency] ?? revertTarget.currency }}】第
            <span class="tnum">{{ revertTarget.seq }}</span> 次結算
          </p>
          <p class="mt-1 text-xs">
            <span class="tnum">{{ revertTarget.item_count }}</span> 筆明細
            · <span class="tnum">{{ revertTarget.transfer_count }}</span> 筆轉帳<template
              v-if="revertTarget.transfer_count"
            > · 合計
              <span class="tnum">
                {{ formatMoney(revertTarget.transfer_total_minor, revertTarget.currency) }}
              </span>
            </template>
          </p>
        </div>

        <ul class="space-y-2">
          <li class="flex items-start gap-2">
            <Icon name="lucide:trash-2" size="0.9375rem" class="mt-0.5 shrink-0" />
            <!-- 沒有轉帳的回合(只蓋章)不要寫「0 筆會被刪除」,那句話沒有意義 -->
            <span v-if="revertTarget.transfer_count">
              這一輪記下的 <span class="tnum">{{ revertTarget.transfer_count }}</span> 筆轉帳會被
              <strong class="font-medium text-foreground">刪除</strong>,結算金額立刻重算。
            </span>
            <span v-else>
              這一輪沒有記下任何轉帳(當時算下來沒有人要付錢),所以沒有款項會被刪除。
            </span>
          </li>
          <li v-if="revertTarget.item_count" class="flex items-start gap-2">
            <Icon name="lucide:rotate-ccw" size="0.9375rem" class="mt-0.5 shrink-0" />
            <span>
              <span class="tnum">{{ revertTarget.item_count }}</span> 筆明細會回到
              <strong class="font-medium text-foreground">還沒結算</strong>,
              下次結算又會出現在「本次要結算」裡。
            </span>
          </li>
          <li class="flex items-start gap-2">
            <Icon name="lucide:shield-check" size="0.9375rem" class="mt-0.5 shrink-0" />
            <span>
              你自己按「標記已還款」記的還款、以及投入 / 退還{{ potName }}的紀錄
              <strong class="font-medium text-foreground">不會</strong>被動到 ——
              那些是真的發生過的付款。
            </span>
          </li>
        </ul>

        <p class="text-xs">
          這一列會留在歷史裡並標成「已撤銷」,帳上看得出這裡曾經結算過又撤銷。
        </p>
      </template>
    </UiConfirmSheet>
  </div>
</template>
