<script setup lang="ts">
/**
 * 錢包 —— 「我手上還剩多少現金」。自動註冊名稱是 <FxWalletSection>。issue #6 / #8
 *
 * 「我」(見 useMe)的錢包排最前面並直接攤開,其他人每人收成一行。
 * 還沒選「我」時最上面先問(<FxWhoAmICard>)。換匯紀錄開在面板裡(v-model:list-open)。
 * 每人每幣別一塊 <FxWalletBlock>:「還剩」加一行算式。
 * 自己花和投入公費刻意分開列:投入公費的錢確實離手了,但那不是「我花的」(它會回到公費)。
 * 對不上時從「盤點」進 <FxReconcileSheet>。
 *
 * ── 為什麼整區包成一個元件 ──────────────────────────────────────
 *
 * 這一區自己就有清單、表單、刪除確認幾塊狀態。
 * 塞進 overview.vue 的話那頁的 script 會有兩套互不相干的 CRUD 狀態機並排
 * (公費金流一套、換匯一套),而它們的變數名字只差一兩個字 ——
 * 那是「改到錯的那一套」最好的溫床。
 *
 * 父層只需要:給 wallets、給人名單、聽 changed 去重抓 balance。
 */
import type { FxExchange, Member, WalletSummary } from '~~/shared/types';
import { CURRENCY_LABEL, exchangeRate, formatMoney, formatRate } from '~~/shared/money';
import { createReusableTemplate, useTimeoutFn } from '@vueuse/core';
import { findWalletRow } from '~/lib/reconcile';

const props = defineProps<{
  tripId: string;
  /** balance.wallets。完全沒有換匯紀錄時是空陣列 */
  wallets: WalletSummary[];
  /** 真正的「人」(不含公費)。公費不能換匯,見 server 端 exchanges.post.ts */
  people: Member[];
  baseCurrency: string;
  /** 公費的名字,用在「投入公費」那一列的標籤。沒設公費時是 null */
  potName: string | null;
}>();

const emit = defineEmits<{
  /** 換匯紀錄或盤點有變動 —— 父層要重抓 balance,錢包的數字會變 */
  changed: [];
}>();

const api = useApi();
const basePath = computed(() => `/api/trips/${encodeURIComponent(props.tripId)}/fx/exchanges`);

// ── 「我是誰」與錢包的排列 ──────────────────────────────────
// 存的 key 是 trip.id,而 props.tripId 是網址那一段(可能是 share_token)
const { trip } = useTrip(() => props.tripId);
const { meId, shouldAsk, choose, skip: skipMe } = useMe(() => trip.value?.id, () => props.people);
const toast = useToast();

/** 選完卡片就不見了,所以要回一聲「記住了」 */
function chooseMe(id: string): void {
  choose(id);
  toast.success('記住了');
}

const myWallet = computed(() => props.wallets.find(w => w.memberId === meId.value) ?? null);
const otherWallets = computed(() => props.wallets.filter(w => w.memberId !== meId.value));
/** 收起來時也要看得出有人的錢包是負的 */
const overdrawnOthers = computed(() => otherWallets.value
  .filter(w => w.by_currency.some(c => c.remainingMinor < 0)).length);
const [DefineOthers, OtherList] = createReusableTemplate();

const whoSwitch = useTemplateRef('whoSwitch');
// 首頁上面那格「我的現金」在略過選擇之後,要能直接叫出面板
defineExpose({ askWho: () => whoSwitch.value?.show() });

// ── 換匯紀錄清單 ────────────────────────────────────────────
/** null = 還沒抓過 / 抓失敗(再展開一次會重抓);[] = 抓到了但沒有紀錄 */
const list = ref<FxExchange[] | null>(null);
/** 由父層控制:「更多 → 換匯紀錄」要能直接打開 */
const listOpen = defineModel<boolean>('listOpen', { default: false });
const listLoading = ref(false);
const listError = ref('');

async function loadList() {
  listLoading.value = true;
  listError.value = '';
  try {
    const r = await api.get<{ exchanges: FxExchange[] }>(basePath.value);
    list.value = r?.exchanges ?? [];
  }
  catch (e) {
    if (isAbortError(e)) return;
    listError.value = api.errorMessage(e);
    list.value = null;
  }
  finally {
    listLoading.value = false;
  }
}

// 只在打開時抓 —— 多數人進總覽是要看剩餘,不是看逐筆紀錄
watch(listOpen, (isOpen) => {
  if (isOpen && list.value == null && !listLoading.value) void loadList();
}, { immediate: true });

const memberName = (id: string) =>
  props.people.find(m => m.id === id)?.name ?? '未知成員';

/** 這一列的有效匯率。單筆的匯率就是「付出 ÷ 換到」,和加權平均同一個定義。 */
const rateOf = (e: FxExchange) =>
  exchangeRate(e.amount_minor, e.currency, e.cost_minor, e.cost_currency);

/** exchanged_at 是 'YYYY-MM-DD',直接切出月/日 —— 不用 Date,免掉時區偏移。 */
function dayText(raw: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw ?? '');
  return m ? `${m[2]}/${m[3]}` : (raw ?? '');
}

// ── 新增 / 編輯 ─────────────────────────────────────────────
const sheetOpen = ref(false);
/** null = 新增;有值 = 改那一列 */
const editing = ref<FxExchange | null>(null);

/** 換匯面板新增時先帶好的人與幣別;只有從盤點過來才有值 */
const preset = ref<{ memberId: string; currency: string } | null>(null);

function openCreate() {
  exchangeAfterClose.stop();
  editing.value = null;
  preset.value = null;
  sheetOpen.value = true;
}
function openEdit(e: FxExchange) {
  exchangeAfterClose.stop();
  editing.value = e;
  preset.value = null;
  sheetOpen.value = true;
}

// ── 盤點 ────────────────────────────────────────────────────
/** 關閉後不清掉:面板滑下去的途中還要有內容可畫 */
const target = ref<{ memberId: string; name: string; currency: string; bookMinor: number } | null>(null);
const reconcileOpen = ref(false);
/** 重抓後那塊錢包可能不見了,退回打開當下的數字 */
const targetBook = computed(() => {
  const t = target.value;
  if (!t) return 0;
  return findWalletRow(props.wallets, t.memberId, t.currency)?.remainingMinor ?? t.bookMinor;
});

function openReconcile(w: WalletSummary, currency: string, bookMinor: number) {
  exchangeAfterClose.stop();
  target.value = { memberId: w.memberId, name: w.name, currency, bookMinor };
  reconcileOpen.value = true;
}

// 等盤點面板離場完再開換匯:同時開的話,前者收尾時把焦點還給「盤點」鈕,會搶走新面板的焦點
const exchangeAfterClose = useTimeoutFn(() => {
  const t = target.value;
  if (!t) return;
  editing.value = null;
  preset.value = { memberId: t.memberId, currency: t.currency };
  sheetOpen.value = true;
}, 300, { immediate: false });

function goExchange() {
  reconcileOpen.value = false;
  exchangeAfterClose.start();
}

async function onSaved() {
  // 父層重抓 balance(錢包的數字),這裡重抓清單。
  emit('changed');
  // 清單已經打開過就一起更新;沒打開過的話,第一次記完直接打開 ——
  // 剛記的那一筆看得到,才知道自己記進去了(而且「改 / 刪」的入口只在那裡)。
  // 一樣等換匯面板離場完,不然焦點會被它收尾時搶走。
  // 面板本來就開著(載入失敗時從面板裡記的)要直接重抓:listOpen 沒有變化,watch 不會觸發。
  if (list.value == null && !listOpen.value) listAfterClose.start();
  else await loadList();
}
const listAfterClose = useTimeoutFn(() => { listOpen.value = true; }, 300, { immediate: false });

// ── 刪除 ────────────────────────────────────────────────────
const deleteTarget = ref<FxExchange | null>(null);
const deleting = ref(false);
const deleteError = ref('');

/**
 * 刪掉這一筆之後,哪幾塊錢包會變成多少。
 *
 * 「確定刪除?」沒有告訴使用者他會失去什麼,而剩餘正是他唯一在乎的那個數字
 * (同 overview.vue 的公費刪除確認)。而且這裡有**兩邊**:
 * 換到的那個幣別會少,付出的那個幣別(如果他也有那塊錢包)會多回來。
 *
 * 最後一筆的情況要特別講:那塊錢包會整個消失,而不是「剩餘變成 0」——
 * 錢包只在「他換到過這個幣別」時才存在(見 server/utils/wallet.ts)。
 */
const deleteImpact = computed(() => {
  const e = deleteTarget.value;
  if (!e) return [];
  const rows: Array<{
    key: string; currency: string; from: number; to: number; vanishes: boolean;
  }> = [];
  const walletOf = (currency: string) => props.wallets
    .find(w => w.memberId === e.member_id)?.by_currency
    .find(c => c.currency === currency) ?? null;

  const got = walletOf(e.currency);
  if (got) {
    // 這塊錢包只剩這一筆換入的話,刪掉之後它就不存在了(不是剩餘變 0)
    const others = (list.value ?? []).filter(
      x => x.id !== e.id && x.member_id === e.member_id && x.currency === e.currency);
    rows.push({
      key: 'got',
      currency: e.currency,
      from: got.remainingMinor,
      to: got.remainingMinor - e.amount_minor,
      vanishes: others.length === 0,
    });
  }
  const paid = walletOf(e.cost_currency);
  if (paid) {
    rows.push({
      key: 'paid',
      currency: e.cost_currency,
      from: paid.remainingMinor,
      to: paid.remainingMinor + e.cost_minor,
      vanishes: false,
    });
  }
  return rows;
});

function askDelete(e: FxExchange) {
  deleteTarget.value = e;
  deleteError.value = '';
}

async function confirmDelete() {
  const e = deleteTarget.value;
  if (!e || deleting.value) return;
  deleting.value = true;
  deleteError.value = '';
  try {
    await api.del(`${basePath.value}/${encodeURIComponent(e.id)}`);
    deleteTarget.value = null;
    emit('changed');
    await loadList();
  }
  catch (err) {
    deleteError.value = api.errorMessage(err);
  }
  finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-3 md:gap-5">
    <FxWhoAmICard v-if="shouldAsk" :people="people" @choose="chooseMe" @skip="skipMe" />

    <UiPanel :title="meId || !wallets.length ? '我的錢包' : '錢包'">
      <template v-if="people.length && wallets.length" #action>
        <UiAppButton variant="link" size="sm" class="px-0 max-md:hidden" @click="openCreate">記一筆換匯</UiAppButton>
      </template>

      <!--
        還沒有任何換匯紀錄。入口一定要在這裡 ——
        沒有入口的話這個功能等於不存在(同「還沒有設公費」那張卡的做法)。
      -->
      <p v-if="!wallets.length" class="text-sm leading-relaxed text-muted-foreground">
        還沒有任何換匯紀錄。把出發前在台灣換的每一筆記下來(換到多少、匯率或付出多少),
        這裡就會算出實際成本的加權平均匯率,以及旅途中最想知道的那一個數字:
        <strong class="text-foreground">手上還剩多少現金</strong>。
      </p>
      <p v-else-if="meId && !myWallet" class="text-sm leading-relaxed text-muted-foreground">
        你還沒有換匯紀錄。記下換了多少,這裡就算得出手上還剩多少。
      </p>

      <!-- 「我」的錢包:排最前面、直接攤開 -->
      <template v-if="myWallet">
        <FxWalletBlock
          v-for="(row, i) in myWallet.by_currency" :key="row.currency"
          :row="row"
          :name="myWallet.name"
          :pot-name="potName"
          @reconcile="openReconcile(myWallet, row.currency, row.remainingMinor)"
        >
          <!-- 「換匯紀錄」和最後一塊的「盤點」排同一行 -->
          <template v-if="i === myWallet.by_currency.length - 1" #actions>
            <UiAppButton variant="link" size="sm" class="px-0" @click="listOpen = true">換匯紀錄</UiAppButton>
          </template>
        </FxWalletBlock>
      </template>

      <!-- 其他人:一人一行,展開才看得到內容 -->
      <DefineOthers>
        <div class="flex flex-col gap-2">
          <UiDisclosure
            v-for="w in otherWallets" :key="w.memberId"
            as="h3"
            trigger-class="min-h-11 rounded-xl border px-3"
          >
            <template #trigger>
              <UiPersonAvatar :name="w.name" size="sm" />
              <span class="min-w-0 truncate text-sm font-semibold">{{ w.name }}</span>
            </template>
            <!-- 幣別上下疊:並排的話 320px 上名字會被擠到看不見 -->
            <template #meta>
              <span class="flex flex-col items-end">
                <UiMoney
                  v-for="row in w.by_currency" :key="row.currency"
                  :minor="row.remainingMinor"
                  :currency="row.currency"
                  :class="row.remainingMinor < 0 ? 'text-debit' : 'text-foreground'"
                />
              </span>
            </template>

            <FxWalletBlock
              v-for="row in w.by_currency" :key="row.currency"
              class="px-3 pt-2"
              :row="row"
              :name="w.name"
              :pot-name="potName"
              @reconcile="openReconcile(w, row.currency, row.remainingMinor)"
            />
          </UiDisclosure>
        </div>
      </DefineOthers>
      <template v-if="otherWallets.length">
        <!-- 有「我」時整批收成一個開關,卡片才不會隨人數長高;還沒選的話這些就是主要內容 -->
        <UiDisclosure v-if="meId" trigger-class="min-h-11" content-class="pt-1">
          <template #trigger>
            <span class="min-w-0 text-sm break-words">其他人的錢包({{ otherWallets.length }} 人)</span>
          </template>
          <template v-if="overdrawnOthers" #meta>
            <span class="text-debit">{{ overdrawnOthers }} 人透支</span>
          </template>
          <OtherList />
        </UiDisclosure>
        <OtherList v-else />
      </template>

      <!-- 電腦版的「記一筆換匯」在卡片右上角,這一排有東西才畫 -->
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2" :class="myWallet && 'md:hidden'">
        <UiAppButton v-if="wallets.length && !myWallet" variant="link" size="sm" class="px-0" @click="listOpen = true">
          換匯紀錄
        </UiAppButton>
        <UiAppButton
          variant="outline" icon="lucide:plus"
          :class="wallets.length && 'ml-auto md:hidden'"
          :disabled="!people.length"
          @click="openCreate"
        >
          記一筆換匯
        </UiAppButton>
      </div>
      <UiNotice v-if="!people.length" variant="inline" tone="warn">
        這趟還沒有成員(公費不算),先去「成員」頁加人 —— 換匯一定是某個人去換的。
      </UiNotice>
      <FxWhoAmISwitch v-if="!shouldAsk" ref="whoSwitch" class="-my-1 -ml-2.5" :trip-id="tripId" :people="people" />
    </UiPanel>

    <!-- ── 逐筆換匯紀錄:加總沒辦法指認「是哪一天那一筆」,改錯 / 刪掉一律從這裡進去 ── -->
    <UiAppSheet v-model:open="listOpen" title="換匯紀錄">
      <div class="overflow-hidden rounded-xl border">
        <p class="border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          逐筆列出,新的在最上面。這張紀錄不影響任何結算 —— 改或刪都不會動到誰欠誰。
        </p>

        <UiLoadingBlock v-if="listLoading && list == null" :rows="3" variant="plain" class="p-3" />

        <div v-else-if="listError" class="p-3">
          <UiNotice tone="debit">
            {{ listError }}
            <template #action>
              <UiAppButton variant="outline" size="sm" :loading="listLoading" @click="loadList">
                再試一次
              </UiAppButton>
            </template>
          </UiNotice>
        </div>

        <p v-else-if="!list?.length" class="p-3 text-sm leading-relaxed text-muted-foreground">
          還沒有任何換匯紀錄。
        </p>

        <ul v-else class="divide-y">
          <li v-for="e in list" :key="e.id" class="px-3 pt-2.5 pb-1">
            <div class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ memberName(e.member_id) }}</span>
              <UiMoney :minor="e.amount_minor" :currency="e.currency" />
            </div>

            <div class="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span class="tnum shrink-0">{{ dayText(e.exchanged_at) }}</span>
              <span class="tnum shrink-0">{{ formatMoney(e.cost_minor, e.cost_currency) }}</span>
              <span class="tnum shrink-0">@ {{ formatRate(rateOf(e)) }}</span>
              <span v-if="e.note" class="min-w-0 truncate">{{ e.note }}</span>
              <!-- 兩顆動作綁成一組:窄版換行時要一起換,不能「刪除」自己掉到下一行 -->
              <span class="-mr-2 ml-auto flex shrink-0 items-center">
                <UiAppButton variant="plain" size="sm" icon="lucide:pencil" @click="openEdit(e)">
                  改
                </UiAppButton>
                <UiAppButton variant="plain-destructive" size="sm" icon="lucide:trash-2" @click="askDelete(e)">
                  刪除
                </UiAppButton>
              </span>
            </div>
          </li>
        </ul>
      </div>
      <template #footer>
        <UiAppButton variant="outline" block icon="lucide:plus" :disabled="!people.length" @click="openCreate">
          記一筆換匯
        </UiAppButton>
      </template>
    </UiAppSheet>

    <FxExchangeSheet
      v-model:open="sheetOpen"
      :trip-id="tripId"
      :people="people"
      :base-currency="baseCurrency"
      :editing="editing"
      :preset="preset"
      @saved="onSaved"
    />

    <FxReconcileSheet
      v-if="target"
      v-model:open="reconcileOpen"
      :trip-id="tripId"
      :member-id="target.memberId"
      :name="target.name"
      :is-me="target.memberId === meId"
      :currency="target.currency"
      :book-minor="targetBook"
      @saved="emit('changed')"
      @stale="emit('changed')"
      @exchange="goExchange"
    />

    <!--
      ── 刪除確認 ──
      文案要說出後果:哪幾塊錢包的剩餘會從多少變成多少。
      只問「確定刪除?」等於要使用者自己心算,而那正是他刪這筆的原因。
    -->
    <UiConfirmSheet
      :open="!!deleteTarget"
      title="刪掉這筆換匯?"
      confirm-label="刪除"
      destructive
      :loading="deleting"
      :error="deleteError"
      @update:open="(v) => !v && (deleteTarget = null)"
      @confirm="confirmDelete"
    >
      <template v-if="deleteTarget">
        <div class="rounded-xl bg-muted px-3 py-2.5">
          <div class="flex items-center gap-2 text-foreground">
            <span class="min-w-0 flex-1 truncate">{{ memberName(deleteTarget.member_id) }}</span>
            <UiMoney :minor="deleteTarget.amount_minor" :currency="deleteTarget.currency" />
          </div>
          <p class="tnum mt-1 text-xs">
            {{ dayText(deleteTarget.exchanged_at) }}
            <span class="mx-1">·</span>
            {{ formatMoney(deleteTarget.cost_minor, deleteTarget.cost_currency) }}
            <span class="mx-1">·</span>
            @ {{ formatRate(rateOf(deleteTarget)) }}
          </p>
        </div>

        <ul v-if="deleteImpact.length" class="space-y-1.5 text-foreground">
          <li v-for="imp in deleteImpact" :key="imp.key">
            <template v-if="imp.vanishes">
              這是{{ memberName(deleteTarget.member_id) }}唯一一筆換到{{ CURRENCY_LABEL[imp.currency] ?? imp.currency }}的紀錄
              —— 刪掉之後那塊錢包會整個消失(他沒換過那個幣別,就沒有「還剩多少」可言)。
            </template>
            <template v-else>
              {{ CURRENCY_LABEL[imp.currency] ?? imp.currency }}的剩餘會從
              <span class="tnum font-semibold">{{ formatMoney(imp.from, imp.currency) }}</span>
              變成
              <span class="tnum font-semibold">{{ formatMoney(imp.to, imp.currency) }}</span>。
            </template>
          </li>
        </ul>

        <p>
          這筆會從歷史裡整個消失,無法復原。
          <strong class="text-foreground">誰欠誰、結算回合都不會受影響</strong> ——
          換匯紀錄不參與任何計價。
        </p>
      </template>
    </UiConfirmSheet>
  </div>
</template>
