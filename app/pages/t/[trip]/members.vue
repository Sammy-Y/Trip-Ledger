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

/** 名單上標「我」用;存的 key 是 trip.id,不是網址那一段 */
const { meId } = useMe(() => trip.value?.id, () => people.value);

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

const SHARE_STEPS = ['把連結貼到旅行的群組', '旅伴點開,選自己是哪一位', '各自把付掉的那筆記下來'];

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
  <div class="flex flex-1 flex-col gap-3 md:gap-5">
    <UiPageHeader title="成員" :back="`/t/${tripId}/more`" />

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

    <UiPanel v-else-if="firstLoad">
      <UiLoadingBlock :rows="3" variant="plain" :amount="false" label="成員載入中" />
    </UiPanel>

    <!-- xl 三欄:名單 / 公費與「你是誰」/ 分享。lg 兩欄時分享橫跨整排 -->
    <div v-else class="grid flex-1 grid-cols-1 items-stretch gap-3 md:gap-5 lg:grid-cols-2 xl:grid-cols-3">
      <div class="flex min-w-0 flex-col">
        <UiPanel title="成員名單" grow>
          <template v-if="people.length" #meta>
            <span class="tnum">{{ people.length }}</span> 位
          </template>

          <!-- 名單窄的時候(320 手機、1280 三欄)縮頭像和字、收掉間距,長名字兩行就放得下 -->
          <ul v-if="members.length" class="@container divide-y">
            <li v-for="m in members" :key="m.id" class="flex min-h-15 items-center gap-1 py-2 @max-[18rem]:gap-0">
              <!-- 320 寬改名時把頭像讓給輸入框 -->
              <UiPersonAvatar
                :name="m.name" :pot="!!m.is_pot" size="lg" class="mr-2 @max-[18rem]:mr-1.5 @max-[18rem]:size-8 @max-[16rem]:size-6"
                :class="editingId === m.id && 'max-[359px]:hidden'"
              />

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

              <!-- 一般顯示:名字不截斷。「我」接在名字後面,不會自己多佔一行 -->
              <template v-else>
                <span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                  <span class="min-w-0 text-[0.9375rem] leading-snug font-medium break-words @max-[18rem]:text-sm">
                    {{ m.name }}<ScBadge v-if="m.id === meId" variant="neutral" class="ml-1.5 align-middle">我</ScBadge>
                  </span>
                  <span v-if="m.is_pot" class="text-xs text-muted-foreground">共用的錢</span>
                </span>
                <UiAppButton
                  variant="plain" size="sm" icon="lucide:pencil" class="shrink-0"
                  :aria-label="`重新命名 ${m.name}`" :title="`重新命名 ${m.name}`"
                  @click="startEdit(m)"
                />
                <UiAppButton
                  variant="plain-destructive" size="sm" icon="lucide:trash-2" class="shrink-0 @max-[18rem]:-mr-3"
                  :aria-label="`刪除 ${m.name}`" :title="`刪除 ${m.name}`"
                  @click="askDelete(m)"
                />
              </template>
            </li>
          </ul>

          <p v-else class="py-2 text-sm text-muted-foreground">
            還沒有成員,先加一個吧。
          </p>

          <form class="flex gap-2" @submit.prevent="addMember">
            <ScInput v-model="newName" class="min-w-0 flex-1" placeholder="成員名字" aria-label="成員名字" />
            <UiAppButton type="submit" icon="lucide:plus" class="shrink-0" :loading="adding" :disabled="!newName.trim()">
              加一位成員
            </UiAppButton>
          </form>

          <UiNotice v-if="errorMessage" variant="inline" tone="debit">
            {{ errorMessage }}
          </UiNotice>
          <p class="text-xs leading-relaxed text-muted-foreground">
            已經有支出、還款或換匯紀錄的成員不能刪除 —— 那會讓分攤金額對不上、結算算錯。
            名字打錯的話用改名就好,改了之後所有既有紀錄都會跟著顯示新名字。
          </p>
        </UiPanel>
      </div>

      <div class="flex min-w-0 flex-col gap-3 md:gap-5">
        <!-- ── 公費 ── 只有一個人時沒有「你是誰」那張卡,改由這張撐到底 -->
        <UiPanel title="公費" :grow="people.length < 2">
          <p class="text-sm leading-relaxed text-muted-foreground">
            出國常見的做法:大家先各拿一筆錢出來放公費,吃飯、門票直接從公費付,
            不用每筆都分帳。記帳時在「誰付的錢」點「公費」,就會自動由全體成員均分,
            剩多少、誰出了多少都在「總覽」看得到。
          </p>

          <div v-if="pot" class="flex items-center gap-2 rounded-xl bg-muted px-3 py-2">
            <Icon name="lucide:check" size="1rem" class="shrink-0" />
            <span class="min-w-0 flex-1 text-sm break-words">
              已設定:<span class="font-medium">{{ pot.name }}</span>
            </span>
            <UiAppButton variant="outline" size="sm" class="shrink-0" :to="`/t/${tripId}/overview`">
              看收支
            </UiAppButton>
          </div>

          <form v-else class="flex gap-2" @submit.prevent="addPot">
            <ScInput v-model="potName" class="min-w-0 flex-1" placeholder="公費" aria-label="公費名稱" />
            <UiAppButton type="submit" variant="outline" icon="lucide:plus" class="shrink-0" :loading="addingPot">
              建立公費
            </UiAppButton>
          </form>
          <p v-if="!pot" class="text-xs leading-relaxed text-muted-foreground">
            一趟旅程一個公費。它會出現在成員名單裡(標成「共用的錢」),但不會被算進任何分攤。
          </p>
          <UiNotice v-else-if="!people.length" variant="inline" tone="warn">
            目前只有公費、沒有其他成員 —— 先加人,公費的支出才有人可以分攤。
          </UiNotice>
          <p v-else class="text-xs leading-relaxed text-muted-foreground max-xl:hidden">
            公費不是一個人,不會被算進任何分攤。
          </p>
        </UiPanel>

        <UiPanel v-if="people.length >= 2" title="這台手機上你是誰" grow>
          <FxWhoAmISwitch card :trip-id="tripId" :people="people" />
          <!-- 手機不放:按「換一位」開的面板裡有同一句 -->
          <p class="text-xs leading-relaxed text-muted-foreground max-md:hidden">
            只記在這台手機上,用來直接告訴你手上還剩多少。換一支手機要再選一次。
          </p>
        </UiPanel>
      </div>

      <div class="flex min-w-0 flex-col lg:col-span-2 xl:col-span-1">
        <!-- 這是這個產品降低協作門檻的核心設計,文案要把它講出來 -->
        <UiPanel v-if="shareUrl" title="分享給旅伴" grow>
          <p class="text-sm leading-relaxed text-muted-foreground">
            把這個連結丟到 LINE 群組,朋友點開就能一起記帳 —— 不用下載 App、不用註冊。
            旅途中大家各自記自己付的那筆,回家就不用再翻聊天紀錄回想誰付了什麼。
          </p>
          <div class="flex gap-2">
            <!-- 直接用 ScInput:UiAppField 的 @focus 不會觸發 -->
            <ScInput
              :model-value="shareUrl" readonly class="min-w-0 flex-1" aria-label="分享連結"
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
          <!-- 和上面那段說的是同一件事,只在電腦版用來把右欄講得更清楚;手機不多捲這一段 -->
          <ol class="flex flex-col gap-2.5 border-t pt-3 text-sm max-xl:hidden">
            <li v-for="(step, i) in SHARE_STEPS" :key="step" class="flex items-start gap-2.5">
              <span class="tnum grid size-5 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary">{{ i + 1 }}</span>
              <span class="min-w-0">{{ step }}</span>
            </li>
          </ol>
        </UiPanel>

        <!--
          拿不到 share_token 的情況有兩種,訊息要分開講,
          否則使用者會以為是壞掉了。
        -->
        <UiPanel v-else-if="orphan" title="分享給旅伴" grow>
          <p class="text-sm leading-relaxed text-muted-foreground">
            這趟旅程還沒有擁有者。
            <NuxtLink to="/" class="font-medium text-foreground underline underline-offset-4">回到旅程列表認領</NuxtLink>
            之後就能拿到分享連結。
          </p>
        </UiPanel>

        <UiPanel v-else-if="!isOwner" title="分享給旅伴" grow>
          <p class="text-sm leading-relaxed text-muted-foreground">
            分享連結只有旅程的擁有者拿得到。你可以請對方再分享一次給新的旅伴。
          </p>
        </UiPanel>
      </div>
    </div>

    <UiConfirmSheet
      v-model:open="confirmOpen" title="刪除成員" confirm-label="刪除" destructive
      :loading="deleting" :error="deleteError"
      @confirm="confirmDelete"
    >
      <p>要把「{{ target?.name }}」從這趟旅程移除嗎?</p>
    </UiConfirmSheet>
  </div>
</template>
