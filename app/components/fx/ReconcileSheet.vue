<script setup lang="ts">
/**
 * 盤點:數一數手上的現金,和 app 算的對起來。自動註冊名稱是 <FxReconcileSheet>。issue #8
 *
 * 只有「手上比較少」會記帳(補一筆個人現金支出,不影響誰欠誰)。
 * 方向判斷與送出的內容在 ~/lib/reconcile。
 *
 * app 算的數字在打開時抄一份(book),之後只由送出前的重抓來更新 ——
 * 父層背景重抓時畫面上的數字不會自己跳掉。
 */
import type { Balance } from '~~/shared/types';
import { CURRENCY_LABEL, EXPONENT, formatMoney } from '~~/shared/money';
import { todayLocal } from '~/lib/date';
import {
  UNRECORDED_CATEGORY, buildUnrecordedExpense, findWalletRow, parseActual, reconcile,
} from '~/lib/reconcile';

const props = defineProps<{
  tripId: string;
  memberId: string;
  name: string;
  isMe: boolean;
  currency: string;
  /** app 算出來的剩餘(最小單位) */
  bookMinor: number;
}>();

const open = defineModel<boolean>('open', { default: false });

const emit = defineEmits<{
  /** 記下了一筆支出,父層要重抓 */
  saved: [];
  /** 關閉時才發:父層手上的數字可能舊了,要重抓 */
  stale: [];
  /** 手上比較多,要去記換匯 */
  exchange: [];
}>();

const api = useApi();
const toast = useToast();

const amount = ref<number | null>(null);
const book = ref(0);
const saving = ref(false);
const errorMessage = ref('');
/** 'changed' = 數字剛更新過;'missing' = 這塊錢包不見了 */
const notice = ref<'' | 'changed' | 'missing'>('');

/**
 * 父層的數字可能舊了。等面板關了才通知:父層重抓萬一失敗會換成錯誤畫面,
 * 開著的面板和剛輸入的金額會跟著不見。
 */
let parentStale = false;

// immediate:父層可能是在「要打開」的那一刻才掛載這個元件
watch(open, (isOpen) => {
  if (!isOpen) {
    if (parentStale) emit('stale');
    parentStale = false;
    return;
  }
  amount.value = null;
  book.value = props.bookMinor;
  errorMessage.value = '';
  notice.value = '';
}, { immediate: true });

const currencyName = computed(() => CURRENCY_LABEL[props.currency] ?? props.currency);
const who = computed(() => (props.isMe ? '你' : props.name));
const title = computed(() => (props.isMe
  ? `盤點你的${currencyName.value}`
  : `盤點 ${props.name} 的${currencyName.value}`));

const wholeOnly = computed(() => (EXPONENT[props.currency] ?? 2) === 0);

const parsed = computed(() => parseActual(amount.value, props.currency));
const parseError = computed(() => (parsed.value.ok ? null : parsed.value.reason));
const result = computed(() => (parsed.value.ok
  ? { actual: parsed.value.minor, ...reconcile(book.value, parsed.value.minor) }
  : null));

const money = (minor: number) => formatMoney(minor, props.currency);

async function record() {
  const r = result.value;
  if (saving.value || r?.direction !== 'short') return;
  saving.value = true;
  errorMessage.value = '';
  notice.value = '';
  const trip = `/api/trips/${encodeURIComponent(props.tripId)}`;
  try {
    // 先核對:差多少是用 book 算的,它舊了的話記下去剩餘就不等於手上的錢。
    // 上一次送出逾時但其實寫進去了,也是在這裡擋下重複記帳。
    const fresh = await api.get<Balance>(`${trip}/balance`);
    const row = findWalletRow(fresh.wallets, props.memberId, props.currency);
    if (!row || row.remainingMinor !== book.value) {
      if (row) book.value = row.remainingMinor;
      notice.value = row ? 'changed' : 'missing';
      parentStale = true;
      return;
    }
    // 逾時的話不知道有沒有寫進去,先當成有
    parentStale = true;
    await api.post(`${trip}/expenses`, buildUnrecordedExpense({
      memberId: props.memberId,
      currency: props.currency,
      diffMinor: r.diffMinor,
      spentAt: todayLocal(),
    }));
    parentStale = false;
    open.value = false;
    emit('saved');
    toast.success(`記下了「${UNRECORDED_CATEGORY}」${money(r.diffMinor)},${props.isMe ? '' : `${props.name} 的`}現金現在剩 ${money(r.actual)}`);
  }
  catch (e) {
    if (isAbortError(e)) return;
    errorMessage.value = api.errorMessage(e);
  }
  finally {
    saving.value = false;
  }
}
</script>

<template>
  <UiAppSheet v-model:open="open" :title="title" :dismissible="!saving">
    <div class="space-y-4">
      <UiNotice v-if="notice === 'missing'" tone="warn" alert>
        找不到這個錢包了,換匯紀錄可能剛被改過或刪掉。沒有記下任何東西。
      </UiNotice>

      <template v-else>
        <UiAppField
          v-model="amount"
          label="實際數過,手上有多少"
          type="number"
          :step="wholeOnly ? '1' : '0.01'"
          :inputmode="wholeOnly ? 'numeric' : 'decimal'"
          min="0"
          placeholder="0"
          :error="parseError"
          :disabled="saving"
        />

        <UiNotice v-if="notice === 'changed'" tone="warn" alert>
          剛剛有新的紀錄,數字更新了,請再看一次。
        </UiNotice>

        <!-- 放在輸入框下面而不是最後:小螢幕上內容會捲動,放最後會被按鈕擋住,看起來像按了沒反應 -->
        <UiNotice v-if="errorMessage" tone="debit">{{ errorMessage }}</UiNotice>

        <div class="rounded-xl bg-muted px-3 py-2">
          <UiStatRow label="app 算的">
            <UiMoney :minor="book" :currency="currency" />
          </UiStatRow>
          <template v-if="result">
            <UiStatRow :label="isMe ? '你手上' : '實際手上'">
              {{ money(result.actual) }}
            </UiStatRow>
            <UiStatRow strong :label="result.direction === 'short' ? '少了' : result.direction === 'over' ? '多了' : '差'">
              <span :class="result.direction === 'short' && 'text-debit'">{{ money(result.diffMinor) }}</span>
            </UiStatRow>
          </template>
        </div>

        <div v-if="result?.direction === 'short'" class="space-y-2 text-sm leading-relaxed">
          <p>手上比 app 算的少,代表有花費沒記到。</p>
          <div class="rounded-xl border px-3 py-2">
            <p class="text-xs font-semibold text-muted-foreground">
              會記下什麼
            </p>
            <div class="flex min-w-0">
              <span class="min-w-0 truncate">{{ who }}</span>
              <span class="shrink-0">的個人花費 · 現金</span>
            </div>
            <UiStatRow :label="`${UNRECORDED_CATEGORY} · 今天`">
              {{ money(result.diffMinor) }}
            </UiStatRow>
          </div>
          <p>
            還剩會從 <UiMoney :minor="book" :currency="currency" />
            變成 <span class="tnum font-semibold">{{ money(result.actual) }}</span>。
          </p>
          <p class="text-xs text-muted-foreground">
            這是個人花費,不影響誰欠誰。
          </p>
        </div>

        <div v-else-if="result?.direction === 'over'" class="space-y-2 text-sm leading-relaxed">
          <p>手上比 app 算的多,這裡不會記任何東西。可能是:</p>
          <ul class="list-disc space-y-1 pl-5">
            <li>有一次換匯或提款沒記</li>
            <li>有人給了{{ who }}錢</li>
            <li>有一筆其實是刷卡,卻記成現金</li>
          </ul>
        </div>

        <p v-else-if="result" class="text-sm leading-relaxed">
          對得上,沒有東西要記。
        </p>
      </template>
    </div>

    <template #footer>
      <UiAppButton
        v-if="notice === 'missing' || result?.direction === 'match'"
        block
        @click="open = false"
      >
        好
      </UiAppButton>
      <template v-else>
        <UiAppButton variant="ghost" block :disabled="saving" @click="open = false">
          取消
        </UiAppButton>
        <UiAppButton v-if="result?.direction === 'over'" block @click="emit('exchange')">
          記一筆換匯
        </UiAppButton>
        <UiAppButton
          v-else
          block
          :loading="saving"
          :disabled="result?.direction !== 'short'"
          @click="record"
        >
          記下這筆
        </UiAppButton>
      </template>
    </template>
  </UiAppSheet>
</template>
