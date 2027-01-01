<script setup lang="ts">
/**
 * 總覽 —— 一頁看完這趟的全貌。
 *
 * 電腦版(xl):一排四個重點數字(總花費、公費、我的現金、還沒結清),下面三欄
 *   左  每人這趟花費、這樣轉就結清了
 *   中  最近的支出
 *   右  公費、我的錢包、接下來的行程與預約
 * 手機版:總花費大卡、三格可點的數字、分頁(每人花費 / 公費 / 錢包),
 *   目的是 375×667 不捲動就看得到總花費、三個數字和分頁。
 * 兩種版面是同一份 DOM,用 CSS 換排列 —— 面板和請求才不會有兩份。
 *
 * 逐幣別分開這件事在這頁同樣不能妥協:日幣和台幣不相加。
 * 只有「換算本位幣」那一欄是估算的參考值,而且必須標明。
 */
import type { Balance, Expense, Kind } from '~~/shared/types';
import { CURRENCY_LABEL, exchangeRate, formatMoney, formatRate, fromMinor, toMinor } from '~~/shared/money';
import { useMediaQuery } from '@vueuse/core';
import { recordedTransfers } from '~/lib/confirm-snapshot';

const tripId = useTripId();
const api = useApi();
const { trip, members, pot, people, memberName } = useTrip(tripId);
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
    // 行程卡的請求在 <OverviewUpcoming> 裡;旅伴剛加的訂位也要按得出來
    refreshNuxtData(`upcoming:${tripId.value}`),
  ]);
}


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

// ── 幣別順序 ────────────────────────────────────────────────
/** 花得最多筆的幣別排前面(就是旅途中手上在用的那個),同數量時本位幣優先 */
const currencyRank = computed(() => new Map(
  [...totals.value].sort((a, b) => b.count - a.count).map((t, i) => [t.currency, i]),
));
const byUsage = (a: string, b: string) =>
  (currencyRank.value.get(a) ?? 99) - (currencyRank.value.get(b) ?? 99) || byBaseFirst(a, b);

/** 重點數字只放一個幣別:有錢的那個優先,其他寫在副行 */
function primaryFirst<T extends { currency: string; remainingMinor: number }>(rows: T[]): T[] {
  const weight = (r: T) => (r.remainingMinor > 0 ? 0 : r.remainingMinor < 0 ? 1 : 2);
  return [...rows].sort((a, b) => weight(a) - weight(b) || byUsage(a.currency, b.currency));
}

/** 重點數字的格式:整數金額不拖 .00,超支的負號放在幣別符號前面 */
const short = (minor: number, currency: string) =>
  `${minor < 0 ? '-' : ''}${formatMoney(Math.abs(minor), currency).replace(/\.00$/, '')}`;

/** 估算值的大字不帶角分 —— 那兩位是假的精確度 */
const roundUnit = (minor: number, currency: string) => toMinor(Math.round(fromMinor(minor, currency)), currency);

const totalSub = computed(() => totals.value
  .map(t => short(t.sharedMinor + t.personalMinor, t.currency)).join(' ＋ '));

// ── 公費 / 我的現金 / 還沒結清 ───────────────────────────────
const potRows = computed(() => primaryFirst(potInfo.value?.by_currency ?? []));

const potSub = computed(() => {
  const [main, ...others] = potRows.value;
  if (!main) return '大家還沒投入';
  const used = main.contributedMinor > 0
    ? ` · 用掉 ${Math.round((main.spentMinor / main.contributedMinor) * 100)}%` : '';
  const rest = others.map(r => short(r.remainingMinor, r.currency)).join('、');
  return `投入 ${short(main.contributedMinor, main.currency)}${used}${rest ? ` · 另有 ${rest}` : ''}`;
});

const { me, meId, shouldAsk } = useMe(() => trip.value?.id, people);
const myRows = computed(() => primaryFirst(
  wallets.value.find(w => w.memberId === meId.value)?.by_currency ?? []));

const mySub = computed(() => {
  const [main, ...others] = myRows.value;
  if (!people.value.length) return '先去「成員」加人';
  if (!me.value) return '選了才知道是誰的錢包';
  if (!main) return '記下換了多少,就算得出剩多少';
  const paid = main.costs.length === 1 ? main.costs[0]! : null;
  const rate = paid
    ? exchangeRate(main.exchangedInMinor, main.currency, paid.amountMinor, paid.currency) : null;
  const rest = others.map(r => short(r.remainingMinor, r.currency)).join('、');
  return `換了 ${short(main.exchangedInMinor, main.currency)}${rate == null ? '' : ` · 平均 ${formatRate(rate)}`}`
    + (rest ? ` · 另有 ${rest}` : '');
});

/** 結清建議只看兩端都是真人的轉帳,和結算頁同一套 */
const transferGroups = computed(() => Object.entries(balance.value?.by_currency ?? {})
  .map(([currency, bucket]) => ({
    currency,
    transfers: [...recordedTransfers(bucket, pot.value?.id ?? null)]
      .sort((a, b) => b.amountMinor - a.amountMinor),
  }))
  .filter(g => g.transfers.length)
  .sort((a, b) => byUsage(a.currency, b.currency)));
const transferCount = computed(() => transferGroups.value.reduce((s, g) => s + g.transfers.length, 0));
const transferSub = computed(() => {
  if (!transferCount.value) return hasExpenses.value ? '沒有人需要轉帳' : '還沒有帳可以結';
  return transferGroups.value
    .map(g => `${CURRENCY_LABEL[g.currency] ?? g.currency} ${g.transfers.length} 筆`).join(' · ');
});

// ── 最近的支出 ──────────────────────────────────────────────
const allExpenses = computed(() => [...(sharedTrack.data.value ?? []), ...(personalTrack.data.value ?? [])]);
const recent = computed(() => [...allExpenses.value]
  .sort((a, b) => b.spent_at.localeCompare(a.spent_at) || b.created_at.localeCompare(a.created_at))
  .slice(0, 12));

// ── 手機分頁 ────────────────────────────────────────────────
const route = useRoute();
const router = useRouter();
const isMobile = useMediaQuery('(max-width: 767px)');

const TABS = [
  { value: 'people', label: '每人花費' },
  { value: 'pot', label: '公費' },
  { value: 'wallet', label: '錢包' },
] as const;

/** 網址是唯一的狀態:?tab=pot|wallet,舊的 #wallet 連結等同錢包分頁 */
const tab = computed<string>({
  get: () => {
    const q = route.query.tab;
    if (q === 'pot' || q === 'wallet' || q === 'people') return q;
    return route.hash === '#wallet' ? 'wallet' : 'people';
  },
  // replace:切分頁不該在瀏覽紀錄留一長串
  set: (value) => {
    const { tab: _tab, ...query } = route.query;
    void router.replace({ query: value === 'people' ? query : { ...query, tab: value } });
  },
});

/** 分頁語意只在手機上存在;電腦版三塊同時看得到,不能掛 tabpanel */
const panelAttrs = (value: string) => isMobile.value
  ? { id: `overview-panel-${value}`, role: 'tabpanel', 'aria-labelledby': `overview-tab-${value}` }
  : {};

/** ?list=exchanges(「更多 → 換匯紀錄」)直接打開換匯紀錄面板 */
const exchangesOpen = computed<boolean>({
  get: () => route.query.list === 'exchanges',
  set: (value) => {
    const { list: _list, ...query } = route.query;
    void router.replace({ query: value ? { ...query, list: 'exchanges' } : query, hash: route.hash });
  },
});

// ── 公費的兩個面板 ──────────────────────────────────────────
const moveSheet = useTemplateRef('moveSheet');
const logSheet = useTemplateRef('logSheet');
const logOpen = ref(false);

async function onPotSaved() {
  await refreshAll();
  logSheet.value?.invalidate();
}

// ── 從首頁跳到錢包(#wallet)──────────────────────────────────
/**
 * 錢包區在資料回來之後才存在,路由器內建的 hash 捲動那時多半已經找不到目標。
 * 所以自己補捲一次。三個請求都要等:上面的卡片晚一步長出來會把錢包往下推。
 * 資料已有快取時路由器也會捲,兩邊目標相同,不會打架。
 */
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
      // 手機上捲到分頁列:分頁和錢包要一起看得到
      const target = isMobile.value ? document.getElementById('overview-tabs') ?? el : el;
      target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    });
  }, { immediate: true, flush: 'post' });
});
function goWallet() {
  tab.value = 'wallet';
  void nextTick(() => walletAnchor.value?.scrollIntoView({ block: 'nearest' }));
}

// 型別寫明:它出現在自己所屬元件的 template 裡,讓 TS 自己推會繞成一圈
const walletSection = useTemplateRef<{ askWho: () => void }>('walletSection');

/** 「我的現金」那格點下去做什麼;電腦版已經選好「我」時沒有動作 */
const myTileAction = computed<{ to?: string; onClick?: () => void }>(() => {
  if (!people.value.length) return { to: `/t/${tripId.value}/members` };
  // 按過「先不選」之後卡片不在了,直接開面板,不然點了像沒反應
  if (!me.value) return { onClick: (): void => (shouldAsk.value ? goWallet() : walletSection.value?.askWho()) };
  return isMobile.value ? { onClick: goWallet } : {};
});
</script>

<template>
  <div class="flex flex-1 flex-col gap-3 md:gap-5">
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
      <!-- ── 重點數字 ── 手機:總花費一整排,下面三格 -->
      <div class="grid grid-cols-3 gap-2 md:grid-cols-2 md:gap-5 xl:grid-cols-4">
        <UiStatTile
          class="col-span-3 md:col-span-1"
          tone="primary" label="這趟總花費(估算)"
          :value="short(roundUnit(tripTotalBase, baseCurrency), baseCurrency)"
        >
          <template #sub>
            {{ totalSub || '還沒有花費' }}
            <span v-if="unconvertedCount" class="block">有 {{ unconvertedCount }} 筆沒有匯率,沒算進來</span>
          </template>
        </UiStatTile>

        <!-- 公費:手機點了切到公費分頁;沒設公費時給「設公費」入口 -->
        <UiStatTile
          v-if="!pot"
          :compact="isMobile" :label="isMobile ? '公費' : '公費還剩'"
          :to="`/t/${tripId}/members`"
        >
          <span class="text-primary">設公費</span>
          <template v-if="!isMobile" #sub>大家先湊一筆錢一起花</template>
        </UiStatTile>
        <UiStatTile
          v-else
          :compact="isMobile" :label="isMobile ? '公費還剩' : `${pot.name}還剩`"
          :tone="potRows[0] && potRows[0].remainingMinor < 0 ? 'default' : 'credit'"
          v-bind="isMobile ? { onClick: () => (tab = 'pot') } : {}"
        >
          <OverviewAmount v-if="potRows[0]" :text="short(potRows[0].remainingMinor, potRows[0].currency)" />
          <span v-else class="text-foreground">還沒投入</span>
          <template v-if="!isMobile" #sub>{{ potSub }}</template>
        </UiStatTile>

        <UiStatTile
          :compact="isMobile" :label="isMobile ? '我還剩' : '我的現金還剩'"
          v-bind="myTileAction"
        >
          <span v-if="!me" class="text-primary" :class="!isMobile && 'text-xl'">
            {{ people.length ? (isMobile ? '選我是誰' : '選一下你是誰') : '—' }}
          </span>
          <OverviewAmount v-else-if="myRows[0]" :text="short(myRows[0].remainingMinor, myRows[0].currency)" />
          <span v-else class="text-muted-foreground" :class="!isMobile && 'text-xl'">還沒換匯</span>
          <template v-if="!isMobile" #sub>{{ mySub }}</template>
        </UiStatTile>

        <UiStatTile
          :compact="isMobile" label="還沒結清"
          :tone="transferCount ? 'warn' : 'credit'"
          :to="`/t/${tripId}/settle`"
        >
          {{ transferCount ? `${transferCount} 筆${isMobile ? '' : '轉帳'}` : hasExpenses ? '都結清了' : '沒有帳' }}
          <template v-if="!isMobile" #sub>{{ transferSub }}</template>
        </UiStatTile>
      </div>

      <OverviewTabs id="overview-tabs" v-model="tab" :tabs="TABS" class="scroll-mt-24 md:hidden" />

      <!--
        三欄。手機上欄的外框用 contents 拆掉,讓「選中的分頁」排到最前面,
        行程排在它後面;中欄和轉帳清單手機不放(各有自己的頁)。
      -->
      <div class="flex flex-col gap-3 md:grid md:flex-1 md:grid-cols-1 md:items-stretch md:gap-5 lg:grid-cols-2 xl:grid-cols-3">
        <div class="flex min-w-0 flex-col gap-3 max-md:contents md:gap-5">
          <div v-bind="panelAttrs('people')" class="flex min-w-0 flex-col" :class="tab !== 'people' && 'max-md:hidden'">
            <OverviewPeople
              :trip-id="tripId" :members="memberStats" :nets="netsByMember" :totals="totals"
              :base-currency="baseCurrency" :total-base="tripTotalBase" :unconverted-count="unconvertedCount"
            />
          </div>
          <OverviewTransfers
            class="max-md:hidden"
            :trip-id="tripId" :groups="transferGroups" :member-name="memberName" :has-expenses="hasExpenses"
          />
        </div>

        <div class="flex min-w-0 flex-col max-md:hidden lg:order-last lg:col-span-2 xl:order-none xl:col-span-1">
          <OverviewRecent :trip-id="tripId" :items="recent" :total="allExpenses.length" />
        </div>

        <div class="flex min-w-0 flex-col gap-3 max-md:contents md:gap-5">
          <div v-bind="panelAttrs('pot')" class="flex min-w-0 flex-col" :class="tab !== 'pot' && 'max-md:hidden'">
            <PotPanel
              :trip-id="tripId" :pot="pot" :pot-info="potInfo" :currencies="potRows"
              :people="people" :member-name="memberName"
              @deposit="moveSheet?.show('in')" @refund="moveSheet?.show('out')" @log="logOpen = true"
            />
          </div>
          <!-- scroll-margin 讓錨點停在手機 sticky 標頭下面 -->
          <div
            id="wallet" ref="walletAnchor" class="flex min-w-0 scroll-mt-24 flex-col md:scroll-mt-4"
            :class="tab !== 'wallet' && 'max-md:hidden'"
          >
            <div v-bind="panelAttrs('wallet')" class="flex min-w-0 flex-col">
              <FxWalletSection
                ref="walletSection"
                v-model:list-open="exchangesOpen"
                :trip-id="tripId"
                :wallets="wallets"
                :people="people"
                :base-currency="baseCurrency"
                :pot-name="pot?.name ?? null"
                @changed="refreshAll"
              />
            </div>
          </div>
          <OverviewUpcoming class="max-md:order-1" :trip-id="tripId" />
        </div>
      </div>

      <p v-if="balance?.disclaimer" class="px-1 text-xs leading-relaxed text-muted-foreground">
        {{ balance.disclaimer }}<br>
        {{ balance.rate_attribution }}
      </p>
    </template>

    <PotMoveSheet ref="moveSheet" :trip-id="tripId" :pot-info="potInfo" @saved="onPotSaved" />
    <PotLogSheet ref="logSheet" v-model:open="logOpen" :trip-id="tripId" :pot-info="potInfo" :refresh="refreshAll" />
  </div>
</template>
