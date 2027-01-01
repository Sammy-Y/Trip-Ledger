<script setup lang="ts">
/**
 * 公費的逐筆金流:看、改金額、刪除。自動註冊名稱是 <PotLogSheet>。
 */
import type { PotSummary } from '~~/shared/types';
import { CURRENCY_LABEL, EXPONENT, formatMoney, fromMinor, toMinor } from '~~/shared/money';

const props = defineProps<{
  tripId: string;
  potInfo: PotSummary | null;
  /** 改 / 刪之後重抓整頁的數字。用函式而不是事件:轉圈要等它跑完 */
  refresh: () => Promise<void>;
}>();
const open = defineModel<boolean>('open', { default: false });

const api = useApi();
const { pot, memberName } = useTrip(() => props.tripId);

/** 輸入框的 step。日幣沒有輔幣,給 0.01 會讓瀏覽器允許打出 0.5 圓這種不存在的金額。 */
function stepFor(currency: string): string {
  return (EXPONENT[currency] ?? 2) === 0 ? '1' : '0.01';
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

/** null = 還沒抓過 / 抓失敗(再展開一次會重抓);[] = 抓到了但沒有紀錄 */
const moves = ref<PotMove[] | null>(null);
const movesLoading = ref(false);
const movesError = ref('');

async function loadMoves() {
  movesLoading.value = true;
  movesError.value = '';
  try {
    const r = await api.get<{ moves: PotMove[] }>(
      `/api/trips/${encodeURIComponent(props.tripId)}/pot/moves`);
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
  return props.potInfo?.by_currency.find(r => r.currency === currency)?.remainingMinor ?? 0;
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
      `/api/trips/${encodeURIComponent(props.tripId)}/pot/moves/${encodeURIComponent(m.id)}`,
      { amount_minor: editMinor.value });
    editingId.value = null;
    editAmount.value = null;
    // 兩邊都要重抓:列表是這一筆的新金額,balance 是上面那塊的剩餘
    await Promise.all([loadMoves(), props.refresh()]);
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
      `/api/trips/${encodeURIComponent(props.tripId)}/pot/moves/${encodeURIComponent(m.id)}`);
    deleteTarget.value = null;
    if (editingId.value === m.id) cancelEdit();
    await Promise.all([loadMoves(), props.refresh()]);
  }
  catch (e) {
    deleteError.value = api.errorMessage(e);
  }
  finally {
    deletingMove.value = false;
  }
}

// 只在打開時抓 —— 這頁進來就抓的話,多數人根本不會打開這一區
watch(open, (isOpen) => {
  cancelEdit();
  if (isOpen && moves.value == null && !movesLoading.value) void loadMoves();
}, { immediate: true });

/** 投入 / 退還寫完之後:抓過的清單要重抓,不然剛記的那幾筆不在裡面,看起來像沒寫進去 */
function invalidate() {
  if (moves.value != null) void loadMoves();
}
defineExpose({ invalidate });
</script>

<template>
  <UiAppSheet v-model:open="open" :title="`${pot?.name ?? '公費'}金流紀錄`" :dismissible="!moveSaving">
    <div class="overflow-hidden rounded-xl border">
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
</template>
