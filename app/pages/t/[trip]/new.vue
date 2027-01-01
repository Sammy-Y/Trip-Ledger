<script lang="ts">
/**
 * 最後一次記帳的序號:背景查回來的剩餘,只有最新那一筆的還算數。
 * 放在元件外面,離開這頁再回來記下一筆,舊的回應一樣作廢。
 */
let latestSave = 0;
</script>

<script setup lang="ts">
import { toast as sonner } from 'vue-sonner';
import type { Balance } from '~~/shared/types';
import { toMinor } from '~~/shared/money';
import { cashLeftText, cashPayerOf } from '~/lib/cash-left';
import { findWalletRow } from '~/lib/reconcile';

/**
 * 記一筆支出。表單本體在 ExpenseForm,這頁只負責取資料與送出。
 *
 * ── 記完不離開這一頁 ────────────────────────────────────────
 *
 * 以前送出成功會顯示一張「已記下」的卡片,1.4 秒後自動跳回支出列表。
 * 那對「記一筆」是對的,對真實的使用方式是錯的:結完帳站在店門口的人
 * 通常一次要記好幾筆(晚餐、飲料、隔壁買的伴手禮),而每記一筆就被踢回
 * 列表頁、再點一次「記一筆」、幣別和付款人又回到預設值 —— 光是重新選
 * 那幾個欄位就比打金額還久。
 *
 * 所以現在:送出成功 → 留在這頁、清掉「這一筆是什麼」、保留「現在在什麼
 * 情境記帳」(幣別、日期、付款人、分攤…見 ExpenseForm.startNextEntry),
 * 游標回到金額欄。幣別、付款方式、付款人這幾樣離開頁面也記得
 * (useEntryDefaults,存在這台手機)。
 *
 * 確認訊息是**浮起來一下就消失的 toast**(useToast),不是卡片。試過卡片版本
 * (帶邊框、匯率、「看支出列表」連結固定在表單上方)—— 那東西太重了:
 * 它把整張表單往下推,而且一直留在畫面上,連續記三筆就看三次同一塊東西。
 * 使用者要的只是「有沒有存進去」這一個訊號,那用一句話兩秒鐘就夠。
 *
 * 匯率沒有因此消失 —— 它在支出明細裡(ExpenseDetail 的「換算匯率」那節),
 * 那裡才是回頭稽核的地方;記帳當下沒有人在核匯率。
 * 「記了幾筆」留在標題旁邊,那是 toast 消失之後唯一還看得到的證據。
 *
 * 單一付款人的現金支出,另外在背景查記完之後的剩餘,查到且那則 toast 還在
 * 就補一句上去。不等它:「已記下」不能因為這個數字而變慢。
 */
const route = useRoute();
const tripId = computed(() => String(route.params.trip ?? ''));
const { trip, members, people, pot, fxDefaults, pending, error, refresh } = useTrip(tripId);
const api = useApi();
const toast = useToast();
const { defaults, categoryChips, recentGroups, rememberExpense } = useEntryDefaults(() => trip.value?.id);
const { meId } = useMe(() => trip.value?.id, people);

/**
 * 付款人預設:上次的付款人還在名單裡就照舊,否則用「我」。
 * ExpenseForm 掛載當下就同步讀這包,所以用 computed 而不是事後回填。
 */
const formDefaults = computed(() => {
  const d = defaults.value;
  if (people.value.some((m) => m.id === d.payerId) || !meId.value) return d;
  return { ...d, payerId: meId.value };
});

// 單欄時這頁底部還黏著「記下這筆」,toast 要再往上讓,連續記帳時才不會點到它。
// 只對手機有效:md 以上的位置寫死在 UiAppToaster,768–1023 寬還是會短暫蓋到
const isLarge = useMediaQuery('(min-width: 64rem)');
useHead({ htmlAttrs: { style: computed(() => (isLarge.value ? '' : '--toast-clear: 4.75rem')) } });

const submitting = ref(false);
const errorMessage = ref<string | null>(null);

/** 這一輪連續記了幾筆。toast 消失之後,這是唯一還看得到的「有記進去」的證據。 */
const savedCount = ref(0);

/** 濾掉已不存在的成員;濾完變空的或等於全員的不必列 */
const groupChips = computed<string[][]>(() => {
  const ids = new Set(members.value.filter((m) => !m.is_pot).map((m) => m.id));
  return recentGroups.value
    .map((g) => g.filter((id) => ids.has(id)))
    .filter((g) => g.length > 0 && g.length < ids.size);
});

/**
 * 公費剩餘與我的現金都從 balance 取。
 * key 刻意不和總覽、結算共用:換頁時新頁先掛載、舊頁後卸載,同一個 key 還有人用就不會重抓,
 * 旅伴剛記的帳會讓總覽停在舊餘額(支出清單卻是新的)。
 * 記完一筆會重抓;公費另外先在本地扣掉,重抓回來之前數字就是對的。
 */
const balanceState = useAsyncData<Balance | null>(
  () => `entry-balance:${tripId.value}`,
  () => api.get<Balance>(`/api/trips/${encodeURIComponent(tripId.value)}/balance`),
  { default: () => null, deep: false, dedupe: 'defer' },
);

/** 幣別 → 公費剩餘(最小單位)。null = 不知道。拿不到只是不顯示,不影響記帳 */
const potRemaining = ref<Record<string, number> | null>(null);
watch(balanceState.data, (balance) => {
  if (balance?.pot) {
    potRemaining.value = Object.fromEntries(balance.pot.by_currency.map((r) => [r.currency, r.remainingMinor]));
  }
}, { immediate: true });

/** 重抓中的現金是上一筆之前的數字,寧可先不顯示 */
const myCash = computed(() => {
  if (!meId.value || balanceState.status.value !== 'success') return null;
  const wallet = balanceState.data.value?.wallets.find((w) => w.memberId === meId.value);
  if (!wallet) return null;
  return {
    memberId: meId.value,
    left: Object.fromEntries(wallet.by_currency.map((r) => [r.currency, r.remainingMinor])),
  };
});

function spendFromPot(payload: Record<string, unknown>): void {
  const potId = pot.value?.id;
  const paid = (payload.payers as Array<{ member_id: string; amount?: number }>)
    .find((p) => p.member_id === potId);
  if (!paid || !potRemaining.value) return;
  const currency = String(payload.currency);
  // 沒帶金額 = 單一付款人付全額
  const minor = toMinor(Number(paid.amount ?? payload.amount), currency);
  potRemaining.value = { ...potRemaining.value, [currency]: (potRemaining.value[currency] ?? 0) - minor };
}

const form = useTemplateRef<{ startNextEntry: () => void }>('form');

/** 負數那句要照著處理,停久一點(毫秒,同 useToast 的 warn) */
const NEGATIVE_MS = 4500;

/** 跳「已記下」;付的是現金的話,剩餘查到了再補在同一則上。 */
function announceSaved(payload: Record<string, unknown>, refreshed: Promise<unknown>): void {
  const seq = ++latestSave;
  const what = String(payload.description ?? '').trim();
  const title = what ? `已記下「${what}」` : '已記下';
  // 已關掉的 id 再呼叫一次,vue-sonner 會生一則新的出來,所以要自己記
  let closed = false;
  const markClosed = () => { closed = true; };
  const id = toast.success(title, { onAutoClose: markClosed, onDismiss: markClosed });

  const payerId = cashPayerOf(payload);
  if (!payerId) return;
  const currency = String(payload.currency);
  const name = members.value.find((m) => m.id === payerId)?.name ?? '';
  const isMe = payerId === meId.value;

  // 重抓失敗時 data 是 null,找不到列就維持原本那則
  refreshed
    .then(() => {
      if (closed || seq !== latestSave) return;
      const row = findWalletRow(balanceState.data.value?.wallets, payerId, currency);
      if (!row) return;
      const { text, negative } = cashLeftText({ row, name, isMe });
      // 更新會讓 sonner 的倒數從頭算,所以一般情況不用另外處理
      if (!negative) {
        toast.success(title, { id, description: text });
        return;
      }
      // 但它沿用建立時的秒數,更新時給的 duration 不算數:要停久一點只能自己收
      toast.warn(title, { id, description: text, duration: Infinity });
      setTimeout(() => sonner.dismiss(id), NEGATIVE_MS);
    });
}

async function onSubmit(payload: Record<string, unknown>) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await api.post<{ id: string }>(
      `/api/trips/${encodeURIComponent(tripId.value)}/expenses`, payload);
    savedCount.value += 1;
    rememberExpense(payload, members.value);
    spendFromPot(payload);
    // 'cancel':記帳前就在路上的那次回來的是舊數字,不能沿用
    announceSaved(payload, balanceState.refresh({ dedupe: 'cancel' }));
    form.value?.startNextEntry();
  }
  catch (e) {
    errorMessage.value = (e as Error).message;
  }
  finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-2xl flex-1 flex-col lg:max-w-none">
    <UiPageHeader title="記一筆" class="mb-2 md:mb-5">
      <template #action>
        <span v-if="savedCount" class="text-xs text-muted-foreground">
          <span class="max-sm:hidden">這一輪</span>已記 <span class="tnum font-semibold">{{ savedCount }}</span> 筆
        </span>
        <!-- 共同 / 個人由表單搬進來 -->
        <div id="entry-kind" class="empty:hidden" />
      </template>
    </UiPageHeader>

    <UiLoadingBlock v-if="pending && !members.length" :rows="6" />

    <!-- 載不到和「沒有成員」是兩回事:說成後者,使用者會以為資料不見了 -->
    <UiEmptyState
      v-else-if="error && !members.length"
      icon="lucide:triangle-alert"
      title="旅程載入失敗"
      :description="error"
    >
      <UiAppButton variant="primary" icon="lucide:refresh-cw" @click="refresh()">
        重新載入
      </UiAppButton>
    </UiEmptyState>

    <UiEmptyState
      v-else-if="!members.length"
      icon="lucide:users"
      title="還沒有成員"
      description="要先有成員才能記帳 —— 系統得知道誰付的錢、誰要分攤。"
    >
      <UiAppButton variant="primary" icon="lucide:user-plus" @click="navigateTo(`/t/${tripId}/members`)">
        去新增成員
      </UiAppButton>
    </UiEmptyState>

    <ExpenseForm
      v-else
      ref="form"
      layout="page"
      kind-target="#entry-kind"
      :my-cash="myCash"
      :members="members"
      :base-currency="trip?.base_currency ?? 'TWD'"
      :fx-defaults="fxDefaults"
      :defaults="formDefaults"
      :categories="categoryChips"
      :recent-groups="groupChips"
      :pot-remaining="potRemaining"
      :submitting="submitting"
      :error-message="errorMessage"
      @submit="onSubmit"
    />
  </div>
</template>
