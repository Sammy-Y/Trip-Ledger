<script setup lang="ts">
/**
 * 成員管理 + 分享連結。
 *
 * 「刪除」刻意只開放給沒有帳(支出、還款、換匯)的成員 —— server 會擋(見 members/[id].delete.ts):
 * expense_payers / expense_shares 對 members 是 ON DELETE CASCADE,
 * 有帳的人被刪掉會讓分攤金額無聲對不上,結算從此算錯而且沒有錯誤訊息。
 * 所以「打錯字」用改名解決,刪除只留給「這個人根本不該在名單裡」。
 */
import type { Member } from '~~/shared/types';

const route = useRoute();
const tripId = computed(() => String(route.params.trip ?? ''));
const {
  trip, members, pot, people, pending, error: loadError, refresh, shareUrl, isOwner, orphan,
} = useTrip(tripId);
const api = useApi();
const toast = useToast();
const { copyText } = useShareText();

/** 旅程還沒到手:有沒有公費、能不能分享都還不知道,不能先畫出來 */
const firstLoad = computed(() => pending.value && !trip.value);

const errorMessage = ref<string | null>(null);

// ── 新增 ────────────────────────────────────────────────────
const newName = ref('');
const adding = ref(false);

async function addMember() {
  const name = newName.value.trim();
  if (!name || adding.value) return;
  adding.value = true;
  errorMessage.value = null;
  try {
    await api.post(`/api/trips/${encodeURIComponent(tripId.value)}/members`, { name });
    newName.value = '';
    await refresh();
  } catch (e) {
    errorMessage.value = api.errorMessage(e);
  } finally {
    adding.value = false;
  }
}

// ── 建立公費 ────────────────────────────────────────────────
const potName = ref('公費');
const addingPot = ref(false);

async function addPot() {
  const name = potName.value.trim() || '公費';
  if (addingPot.value) return;
  addingPot.value = true;
  errorMessage.value = null;
  try {
    await api.post(`/api/trips/${encodeURIComponent(tripId.value)}/members`, { name, is_pot: true });
    await refresh();
  } catch (e) {
    errorMessage.value = api.errorMessage(e);
  } finally {
    addingPot.value = false;
  }
}

// ── 編輯名稱 ────────────────────────────────────────────────
const editingId = ref<string | null>(null);
const editName = ref('');
const savingId = ref<string | null>(null);

function startEdit(m: Member) {
  editingId.value = m.id;
  editName.value = m.name;
  errorMessage.value = null;
}
function cancelEdit() {
  editingId.value = null;
  editName.value = '';
}

async function saveEdit(m: Member) {
  const name = editName.value.trim();
  if (!name || savingId.value) return;
  if (name === m.name) return cancelEdit();
  savingId.value = m.id;
  errorMessage.value = null;
  try {
    await api.patch(`/api/trips/${encodeURIComponent(tripId.value)}/members/${encodeURIComponent(m.id)}`, { name });
    cancelEdit();
    await refresh();
  } catch (e) {
    errorMessage.value = api.errorMessage(e);
  } finally {
    savingId.value = null;
  }
}

// ── 刪除 ────────────────────────────────────────────────────
const target = ref<Member | null>(null);
const confirmOpen = ref(false);
const deleting = ref(false);
const deleteError = ref('');

function askDelete(m: Member) {
  target.value = m;
  deleteError.value = '';
  confirmOpen.value = true;
}

async function confirmDelete() {
  const m = target.value;
  if (!m || deleting.value) return;
  deleting.value = true;
  deleteError.value = '';
  try {
    await api.del(`/api/trips/${encodeURIComponent(tripId.value)}/members/${encodeURIComponent(m.id)}`);
    confirmOpen.value = false;
    target.value = null;
    await refresh();
  } catch (e) {
    // 有帳的成員 server 會回 409,訊息裡already說明了原因,直接顯示在對話框裡
    deleteError.value = api.errorMessage(e);
  } finally {
    deleting.value = false;
  }
}

// ── 分享連結 ────────────────────────────────────────────────
// ⚠️ shareUrl 來自 useTrip(用 share_token 組),**不要**用 tripId 自己拼。
// 從旅程列表點進來時 tripId 是 trip id,而 trip id 對沒有權限的人是無效的 ——
// 拿它當分享連結,朋友點開只會看到「找不到這個旅程」。
const copied = ref(false);

async function copyLink() {
  if (!shareUrl.value) return;
  if (await copyText(shareUrl.value)) {
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } else {
    toast.error('複製失敗,請手動選取網址複製');
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-2xl space-y-5">
    <UiSectionHeader as="h1" title="成員" />

    <!-- 載不到和「沒有成員」是兩回事;下面的公費、分享在載入失敗時說的話也都不成立 -->
    <UiEmptyState
      v-if="loadError && !members.length"
      icon="lucide:triangle-alert"
      title="旅程載入失敗"
      :description="loadError"
    >
      <UiAppButton variant="primary" icon="lucide:refresh-cw" :loading="pending" @click="refresh()">
        重新載入
      </UiAppButton>
    </UiEmptyState>

    <div v-else-if="firstLoad" class="rounded-2xl border bg-card p-4">
      <UiLoadingBlock :rows="3" variant="plain" :amount="false" label="成員載入中" />
    </div>

    <template v-else>
      <div class="rounded-2xl border bg-card p-4">
        <ul v-if="members.length" class="divide-y">
          <li v-for="m in members" :key="m.id" class="flex items-center gap-2 py-2.5">
            <UiPersonAvatar :name="m.name" :pot="!!m.is_pot" size="lg" class="mr-1" />

            <!-- 編輯中 -->
            <template v-if="editingId === m.id">
              <ScInput
                v-model="editName"
                class="min-w-0 flex-1"
                :aria-label="`${m.name} 的新名字`"
                @keydown.enter.prevent="saveEdit(m)"
                @keydown.esc="cancelEdit"
              />
              <UiAppButton
                size="sm" icon="lucide:check" class="shrink-0" aria-label="儲存"
                :loading="savingId === m.id" :disabled="!editName.trim()"
                @click="saveEdit(m)"
              />
              <UiAppButton variant="outline" size="sm" icon="lucide:x" class="shrink-0" aria-label="取消" @click="cancelEdit" />
            </template>

            <!-- 一般顯示 -->
            <template v-else>
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium">{{ m.name }}</span>
                <span v-if="m.is_pot" class="block text-xs text-muted-foreground">
                  公費 · 不參與分攤
                </span>
              </span>
              <UiAppButton
                variant="outline" size="sm" icon="lucide:pencil" class="shrink-0"
                :aria-label="`重新命名 ${m.name}`" :title="`重新命名 ${m.name}`"
                @click="startEdit(m)"
              />
              <UiAppButton
                variant="plain-destructive" size="sm" icon="lucide:trash-2" class="shrink-0"
                :aria-label="`刪除 ${m.name}`" :title="`刪除 ${m.name}`"
                @click="askDelete(m)"
              />
            </template>
          </li>
        </ul>

        <p v-else class="py-2 text-sm text-muted-foreground">
          還沒有成員,先加一個吧。
        </p>

        <form class="mt-3 flex gap-2" @submit.prevent="addMember">
          <ScInput v-model="newName" class="flex-1" placeholder="成員名字" aria-label="成員名字" />
          <UiAppButton type="submit" icon="lucide:plus" class="shrink-0" :loading="adding" :disabled="!newName.trim()">
            新增
          </UiAppButton>
        </form>

        <UiNotice v-if="errorMessage" variant="inline" tone="debit" class="mt-2">
          {{ errorMessage }}
        </UiNotice>
        <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
          已經有支出、還款或換匯紀錄的成員不能刪除 —— 那會讓分攤金額對不上、結算算錯。
          名字打錯的話用改名就好,改了之後所有既有紀錄都會跟著顯示新名字。
        </p>
      </div>

      <!-- ── 公費 ── -->
      <div class="space-y-3 rounded-2xl border bg-card p-4">
        <div>
          <UiSectionHeader title="公費" icon="lucide:piggy-bank" />
          <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
            出國常見的做法:大家先各拿一筆錢出來放公費,吃飯、門票直接從公費付,
            不用每筆都分帳。記帳時勾「這筆從公費付」就會自動由全體成員均分,
            剩多少、誰出了多少都在「總覽」看得到。
          </p>
        </div>

        <div v-if="pot" class="flex items-center gap-2 rounded-xl bg-muted px-3 py-2">
          <Icon name="lucide:check" size="16" class="shrink-0" />
          <span class="min-w-0 flex-1 text-sm break-words">
            已設定:<span class="font-medium">{{ pot.name }}</span>
          </span>
          <UiAppButton variant="outline" size="sm" class="shrink-0" :to="`/t/${tripId}/overview`">
            看收支
          </UiAppButton>
        </div>

        <form v-else class="flex gap-2" @submit.prevent="addPot">
          <ScInput v-model="potName" class="flex-1" placeholder="公費" aria-label="公費名稱" />
          <UiAppButton type="submit" variant="outline" icon="lucide:plus" class="shrink-0" :loading="addingPot">
            建立公費
          </UiAppButton>
        </form>
        <p v-if="!pot" class="text-xs text-muted-foreground">
          一趟旅程一個公費。它會出現在成員名單裡(標成公費),但不會被算進任何分攤。
        </p>
        <UiNotice v-else-if="!people.length" variant="inline" tone="warn">
          目前只有公費、沒有其他成員 —— 先加人,公費的支出才有人可以分攤。
        </UiNotice>
      </div>

      <!-- 這是這個產品降低協作門檻的核心設計,文案要把它講出來 -->
      <div v-if="shareUrl" class="space-y-3 rounded-2xl border bg-card p-4">
        <div>
          <UiSectionHeader title="分享給旅伴" />
          <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
            把這個連結丟到 LINE 群組,朋友點開就能一起記帳 —— 不用下載 App、不用註冊。
            旅途中大家各自記自己付的那筆,回家就不用再翻聊天紀錄回想誰付了什麼。
          </p>
        </div>
        <div class="flex gap-2">
          <!-- 直接用 ScInput:UiAppField 的 @focus 不會觸發 -->
          <ScInput
            :model-value="shareUrl" readonly class="flex-1" aria-label="分享連結"
            @focus="(e: FocusEvent) => (e.target as HTMLInputElement).select()"
          />
          <UiAppButton
            variant="outline" class="shrink-0"
            :icon="copied ? 'lucide:check' : 'lucide:copy'"
            @click="copyLink"
          >
            {{ copied ? '已複製' : '複製' }}
          </UiAppButton>
        </div>
      </div>

      <!--
        拿不到 share_token 的情況有兩種,訊息要分開講,
        否則使用者會以為是壞掉了。
      -->
      <div v-else-if="orphan" class="rounded-2xl border bg-card p-4 text-sm">
        <UiSectionHeader title="分享給旅伴" />
        <p class="mt-1 text-muted-foreground">
          這趟旅程還沒有擁有者。
          <NuxtLink to="/" class="font-medium text-foreground underline underline-offset-4">回到旅程列表認領</NuxtLink>
          之後就能拿到分享連結。
        </p>
      </div>

      <div v-else-if="!isOwner" class="rounded-2xl border bg-card p-4 text-sm">
        <UiSectionHeader title="分享給旅伴" />
        <p class="mt-1 text-muted-foreground">
          分享連結只有旅程的擁有者拿得到。你可以請對方再分享一次給新的旅伴。
        </p>
      </div>
    </template>

    <UiConfirmSheet
      v-model:open="confirmOpen" title="刪除成員" confirm-label="刪除" destructive
      :loading="deleting" :error="deleteError"
      @confirm="confirmDelete"
    >
      <p>要把「{{ target?.name }}」從這趟旅程移除嗎?</p>
    </UiConfirmSheet>
  </div>
</template>
