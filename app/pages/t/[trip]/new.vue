<script setup lang="ts">
import type { Balance } from '~~/shared/types';
import { toMinor } from '~~/shared/money';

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
 * 幣別 → 公費剩餘(最小單位)。null = 不知道。
 * 只在進頁時抓一次(整趟帳本重算不便宜),之後在本地扣掉自己剛記的那筆。
 */
const potRemaining = ref<Record<string, number> | null>(null);
let potFetched = false;
watch(pot, async (value) => {
  if (!value || potFetched) return;
  potFetched = true;
  try {
    const balance = await api.get<Balance>(`/api/trips/${encodeURIComponent(tripId.value)}/balance`);
    if (balance.pot) {
      potRemaining.value = Object.fromEntries(balance.pot.by_currency.map((r) => [r.currency, r.remainingMinor]));
    }
  }
  catch {
    // 只是提示用的數字,拿不到就不顯示,不影響記帳
  }
}, { immediate: true });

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

async function onSubmit(payload: Record<string, unknown>) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await api.post<{ id: string }>(
      `/api/trips/${encodeURIComponent(tripId.value)}/expenses`, payload);
    savedCount.value += 1;
    rememberExpense(payload, members.value);
    spendFromPot(payload);
    const what = String(payload.description ?? '').trim();
    toast.success(what ? `已記下「${what}」` : '已記下');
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
  <div class="mx-auto w-full max-w-2xl">
    <div class="mb-4 flex items-baseline gap-2">
      <UiSectionHeader as="h1" title="記一筆" />
      <span v-if="savedCount" class="shrink-0 text-xs text-muted-foreground">
        這一輪已記 <span class="tnum font-semibold">{{ savedCount }}</span> 筆
      </span>
    </div>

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
