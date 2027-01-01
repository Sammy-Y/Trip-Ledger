<script setup lang="ts">
/**
 * 投入 / 退還公費的面板。自動註冊名稱是 <PotMoveSheet>。
 * 父層用 ref 呼叫 show('in' | 'out') 打開;寫入成功後 emit saved。
 */
import type { PotSummary } from '~~/shared/types';
import { CURRENCY_LABEL, EXPONENT, formatMoney, fromMinor, toMinor } from '~~/shared/money';
import { splitEqually } from '~~/shared/split';

const props = defineProps<{
  tripId: string;
  potInfo: PotSummary | null;
}>();
const emit = defineEmits<{ saved: [] }>();

const api = useApi();
const { trip, pot, people, memberName } = useTrip(() => props.tripId);
// 用 trip.id 而不是網址那一段:同一趟可能從 id 或 share_token 進來
const { defaults: entryDefaults } = useEntryDefaults(() => trip.value?.id);

// ── 投入 / 退還公費 ──────────────────────────────────────────
/**
 * 「投入公費」在資料上就是一筆 settlement:某人 → 公費。
 * 用 settlements 而不是新開一張表是刻意的 —— 那就是「錢從 A 移到 B」,
 * 和還款是同一件事,結算引擎已經正確處理了它對淨額的影響。
 *
 * ── UI 的關鍵決定:勾人,金額只填一次 ──────────────────────
 *
 * 投入公費**天生是集體行為**:「今天大家說好各拿 5,000 出來」是一個決定,
 * 不是 N 個決定。所以介面是「勾選誰參與 + 填一次金額」,
 * 而不是每個人開一次對話框填一次(兩個人就要開兩次,四個人四次)。
 *
 * 但資料模型仍然是逐人一筆金額 —— 因為「每人一樣」是常見情況而不是規則
 * (有人先墊多一點、有人身上剛好沒零錢)。所以留一個「自訂金額」的開關,
 * 打開後可以逐人微調。常見情況一次搞定,例外情況也表達得出來。
 */
const open = ref(false);
const potDirection = ref<'in' | 'out'>('in');
const potCurrency = ref('JPY');
/** 共用金額(人類單位)。切到自訂金額時當成各人的預設值。 */
const potAmount = ref<number | null>(null);
/** 勾選的成員 id */
const potPicked = ref<string[]>([]);
/** 打開後可以逐人微調 */
const potPerPerson = ref(false);
/** 成員 id -> 人類單位金額(只有 potPerPerson 時才用) */
const potAmounts = ref<Record<string, number | null>>({});
const potSaving = ref(false);
const potError = ref('');

const CURRENCIES = ['JPY', 'TWD'];

/** 輸入框的 step。日幣沒有輔幣,給 0.01 會讓瀏覽器允許打出 0.5 圓這種不存在的金額。 */
function stepFor(currency: string): string {
  return (EXPONENT[currency] ?? 2) === 0 ? '1' : '0.01';
}
const potStep = computed(() => stepFor(potCurrency.value));
function toMinorPot(v: number | null | undefined): number {
  if (v == null || !Number.isFinite(v)) return 0;
  return toMinor(v, potCurrency.value);
}

/** 面板裡的方向切換。沒有任何金流時沒有東西可退,和外面那顆「退還」同一個條件。 */
const directionOptions = computed(() => [
  { value: 'in' as const, label: '投入' },
  { value: 'out' as const, label: '退還', disabled: !props.potInfo?.by_currency.length },
]);
watch(potDirection, () => { potError.value = ''; });

function openPotSheet(direction: 'in' | 'out') {
  potDirection.value = direction;
  // 帶上次記帳用的幣別;這個 sheet 沒有的幣別就維持 JPY
  const last = entryDefaults.value.currency;
  potCurrency.value = last && CURRENCIES.includes(last) ? last : 'JPY';
  potAmount.value = null;
  // 預設全選 —— 投入公費幾乎都是全體一起,少數不參與的再取消勾選比較快
  potPicked.value = people.value.map(m => m.id);
  potPerPerson.value = false;
  potAmounts.value = {};
  potError.value = '';
  open.value = true;
}

const potPickedSet = computed(() => new Set(potPicked.value));
const isPicked = (id: string) => potPickedSet.value.has(id);

function togglePicked(id: string) {
  potPicked.value = isPicked(id)
    ? potPicked.value.filter(x => x !== id)
    : [...potPicked.value, id];
}
function pickAll() { potPicked.value = people.value.map(m => m.id); }
function pickNone() { potPicked.value = []; }

/**
 * 切到逐人模式時,把共用金額帶進每個人 —— 從零開始填太慢。
 *
 * 刻意做成一個明確的函式,而不是 watch(potPerPerson):下面的「平分」也要打開
 * 這個開關,但它自己已經把每個人的金額算好了。watch 是延後才跑的,
 * 會在平分寫完之後才把共用金額蓋回去,平分的結果就這樣無聲消失。
 */
function seedPerPersonFromShared() {
  const next: Record<string, number | null> = {};
  for (const m of people.value) next[m.id] = potAmount.value;
  potAmounts.value = next;
}
function togglePerPerson() {
  if (!potPerPerson.value) seedPerPersonFromShared();
  potPerPerson.value = !potPerPerson.value;
}

/**
 * 兩個金額欄位**互斥**:勾了「自訂金額」就只認下面每個人的欄位,
 * 沒勾就只認上面那個共用的。畫面上停用的那一個一定不參與計算。
 *
 * 舊版在逐人模式下會 fallback 回共用金額(還沒個別改過的人跟著上面走)。
 * 拿掉的理由:那讓一個**畫面上已經停用**的欄位繼續在背後決定金額 ——
 * 使用者看到的和送出去的不是同一件事,而「為什麼這個人是 5,000」
 * 在畫面上完全找不到出處。
 *
 * 舊註解擔心的是「先打開開關、共用欄位還是空的」會變成一個算不出總額
 * 又不解釋的死畫面。現在那條路徑是這樣講清楚的:
 *  1. 上面的欄位真的 disabled 並在 hint 說明金額改到下面填(不是壞掉);
 *  2. 下面每個人的欄位在逐人模式下是唯一可以打字的地方,而且長得像可輸入的;
 *  3. 全部都空的時候,問題區直接說「金額欄位換到下面了,請逐人填」,
 *     而不是列出一長串名字的「還沒填金額」。
 */
function amountOf(id: string): number | null {
  if (!potPerPerson.value) return potAmount.value;
  return potAmounts.value[id] ?? null;
}
function setAmountOf(id: string, v: number | null) {
  potAmounts.value = { ...potAmounts.value, [id]: v };
}

// ── 退還:平分剩餘 ───────────────────────────────────────────
/** 目前幣別的公費剩餘 —— 「平分」要分的就是這個數字。 */
const potRemainingMinor = computed(() => remainingOf(potCurrency.value));

/** 不能平分的原因。有值就 disabled,而且要把原因講出來。 */
const splitBlockedReason = computed<string>(() => {
  const label = CURRENCY_LABEL[potCurrency.value] ?? potCurrency.value;
  if (potRemainingMinor.value < 0) return `${label}的公費是超支的,沒有現金可以退還。`;
  if (potRemainingMinor.value === 0) return `${label}的公費剩餘是 0,沒有東西可以分。`;
  if (!potPicked.value.length) return '先勾選要退給誰,才知道這筆要分給幾個人。';
  return '';
});

/**
 * 把剩餘平分給勾選的人。旅程結束把剩下的現金分回去,最常見的就是這個動作。
 *
 * 一定要用 shared/split.ts 的 splitEqually():它用最大餘數法,保證
 * sum(每個人) **精確等於**剩餘。自己寫除法的話 JP¥67,885 分給 2 個人會變成
 * 33,942 × 2 = 67,884,少的那 1 圓會永遠卡在公費裡,剩餘再也歸不了零。
 *
 * 順手打開「自訂金額」—— 有餘數時每個人的數字本來就不一樣(33,943 / 33,942),
 * 一個共用欄位表達不出來。
 */
function splitRemainingEqually() {
  if (splitBlockedReason.value) return;
  const shares = splitEqually(potRemainingMinor.value, potPicked.value);
  const next: Record<string, number | null> = {};
  // 沒勾的人要清成 null,否則上一次平分的殘值會在重新勾選他之後突然冒出來
  for (const m of people.value) next[m.id] = null;
  for (const [id, minor] of shares) next[id] = fromMinor(minor, potCurrency.value);
  potAmounts.value = next;
  potPerPerson.value = true;

  /*
    分不到錢的人要取消勾選,不能留著一個 0。
    剩餘比人數還少的時候會走到這裡(JP¥1 分給 3 個人 = 1 / 0 / 0),
    而勾選的語意是「這個人會拿到錢」—— 留著 0 的話那兩個人既在名單上、
    金額又是 0,potMissing 會把他們當成「還沒填金額」,於是畫面一邊顯示著 0、
    一邊說你沒填,而且「記下來」是鎖住的,使用者完全不知道該做什麼。
    (退還 0 元本來就不該寫成一筆金流,server 端也會擋。)
  */
  potPicked.value = potPicked.value.filter(id => (shares.get(id) ?? 0) > 0);
}

// ── 退還:誰只要拿多少,其餘平分 ───────────────────────────────
/**
 * 「某幾個人先拿固定金額,剩下的平分給其他人」。
 *
 * 為什麼需要這個:投入常常是不均等的(有人多拿一點出來、有人身上剛好沒零錢),
 * 而退還要怎麼分是**幾個人談出來的結果** —— 某人先走、某人說零頭不用找。
 *
 * ⚠️ 不要寫成「沒有一條算得出來的規則」,那句話是錯的:
 * 公費付的支出仍然記著每個人的分攤,所以「他投入的 − 他從公費用掉的」
 * 算得出來,而且那是唯一能讓每個人完全扣平的分法。
 * 這個專案刻意不用它(信封的錢是共有的,花掉不追究是誰用的 —— 那正是
 * 公費存在的意義),代價是投入不均時有人會默默佔便宜。取捨寫在 README。
 * 系統不替使用者假設,但要讓他表達得出談好的結果。
 *
 * 用法:在逐人欄位填好「已經談好的那幾個人」,其他勾選的人留空,按這顆。
 * 空著的那幾個人就均分掉剩下的。
 *
 * 和上面的 splitRemainingEqually() 是兩顆不同的按鈕,不是同一個的變形:
 * 那顆會**覆寫**每個人的金額(全部重新平分),這顆刻意只動留空的人 ——
 * 已經填好的數字是使用者談出來的結果,按錯一顆就得重談一次。
 */
/** 扣掉已經填好的之後,還剩多少可以分。 */
const restToSplitMinor = computed(() => {
  const filled = potPicked.value.reduce((sum, id) => sum + Math.max(0, toMinorPot(amountOf(id))), 0);
  return potRemainingMinor.value - filled;
});
/** 要分給誰 —— 勾了但還沒填金額的人。 */
const restReceivers = computed(() =>
  potPicked.value.filter(id => toMinorPot(amountOf(id)) <= 0));

/** 不能按「其餘平分」的原因。有值就 disabled,而且要把原因講出來。 */
const splitRestBlockedReason = computed<string>(() => {
  const label = CURRENCY_LABEL[potCurrency.value] ?? potCurrency.value;
  // 剩餘 ≤ 0 的理由和「平分剩餘」完全一樣,不要寫第二份說法。
  if (potRemainingMinor.value <= 0) return splitBlockedReason.value;
  if (!potPicked.value.length) return '先勾選要退給誰。';
  if (!potPerPerson.value) return '先打開「自訂金額」,把已經談好的那幾個人填上去。';
  if (!restReceivers.value.length) return '每個勾選的人都填了金額,沒有人需要分剩下的。';
  if (restToSplitMinor.value < 0) {
    return `已經填掉的金額比${label}剩餘還多 ${formatMoney(-restToSplitMinor.value, potCurrency.value)},`
      + '先把上面的數字改小。';
  }
  if (restToSplitMinor.value === 0) return '剩餘已經被填掉的金額分完了,沒有東西可以再分。';
  return '';
});

function splitRestEqually() {
  if (splitRestBlockedReason.value) return;
  // 一律走 splitEqually:最大餘數法,保證加起來精確等於要分的金額。
  const shares = splitEqually(restToSplitMinor.value, restReceivers.value);
  const next = { ...potAmounts.value };
  for (const [id, minor] of shares) next[id] = fromMinor(minor, potCurrency.value);
  potAmounts.value = next;
  // 分不到錢的人取消勾選,理由同 splitRemainingEqually()。
  potPicked.value = potPicked.value.filter(
    id => !restReceivers.value.includes(id) || (shares.get(id) ?? 0) > 0);
}

/** 送給 API 的 entries。只含勾選、且金額 > 0 的人。 */
const potEntries = computed(() =>
  potPicked.value
    .map(id => ({ member_id: id, amount_minor: toMinorPot(amountOf(id)) }))
    .filter(e => e.amount_minor > 0));

const potTotalMinor = computed(() => potEntries.value.reduce((s, e) => s + e.amount_minor, 0));

/** 勾了人但金額沒填 —— 要講出來,不然使用者會以為按鈕壞了 */
const potMissing = computed(() =>
  potPicked.value.filter(id => toMinorPot(amountOf(id)) <= 0));

const potProblems = computed<string[]>(() => {
  const out: string[] = [];
  if (!potPicked.value.length) out.push('請至少勾選一個人');
  // 「先打開逐人開關、共用欄位還是空的」就是這條路徑。列出每一個人的名字
  // 在這裡沒有幫助 —— 要講的是「可以打字的欄位換到下面去了」。
  else if (potPerPerson.value && potMissing.value.length === potPicked.value.length) {
    out.push('已改成逐人填金額 —— 上面的共用欄位停用了,請在下面每個人自己的欄位填。');
  }
  else if (potMissing.value.length) {
    const names = potMissing.value.map(id => memberName(id)).join('、');
    out.push(`還沒填金額:${names}`);
  }
  return out;
});

const potCanSubmit = computed(() =>
  !!pot.value && potProblems.value.length === 0 && potEntries.value.length > 0 && !potSaving.value);

async function submitPot() {
  if (!potCanSubmit.value) return;
  potSaving.value = true;
  potError.value = '';
  try {
    // 一次寫完(server 用 dbh.batch)—— 不會出現「三個人裡寫進兩個」的半套狀態
    await api.post(`/api/trips/${encodeURIComponent(props.tripId)}/pot/moves`, {
      direction: potDirection.value,
      currency: potCurrency.value,
      entries: potEntries.value,
    });
    open.value = false;
    // 父層重抓 balance,金流紀錄已經抓過的話也一起更新
    emit('saved');
  } catch (e) {
    potError.value = api.errorMessage(e);
  } finally {
    potSaving.value = false;
  }
}

/** 某幣別現在的公費剩餘。那個幣別還沒有任何金流時就是 0。 */
function remainingOf(currency: string): number {
  return props.potInfo?.by_currency.find(r => r.currency === currency)?.remainingMinor ?? 0;
}

defineExpose({ show: openPotSheet });
</script>

<template>
<UiAppSheet
  v-model:open="open"
  :title="potDirection === 'in' ? `投入${pot?.name ?? '公費'}` : `${pot?.name ?? '公費'}退還`"
  :dismissible="!potSaving"
>
  <div class="space-y-4">
    <UiSegmented
      v-model="potDirection"
      aria-label="投入或退還"
      :options="directionOptions"
      :disabled="potSaving"
    />

    <p class="text-sm leading-relaxed text-muted-foreground">
      <template v-if="potDirection === 'in'">
        大家說好各拿多少出來 —— 勾選參與的人,金額只要填一次。
      </template>
      <template v-else>
        公費退還 —— 勾選要退給誰,金額只要填一次。旅程結束把剩下的現金分回去時用。
      </template>
    </p>

    <!--
      幣別 + 共用金額。金額填一次,套用到所有勾選的人。
      打開「自訂金額」之後這個欄位會停用 —— 兩個金額欄位任何時候
      只有一個是活的,停用的那個不參與計算(見 amountOf 的說明)。
    -->
    <div class="grid grid-cols-2 items-start gap-3">
      <UiAppField
        v-model="potCurrency" label="幣別" type="select"
        :options="CURRENCIES.map(c => ({ value: c, label: `${CURRENCY_LABEL[c] ?? c} (${c})` }))"
      />
      <UiAppField
        v-model="potAmount"
        :label="potPerPerson ? '每人金額(停用中)' : '每人金額'"
        type="number" :step="potStep" inputmode="decimal" placeholder="0"
        :disabled="potPerPerson"
        :hint="potPerPerson ? '金額改到下面每個人自己的欄位填' : undefined"
      />
    </div>

    <!-- 勾選參與的人 -->
    <UiFieldGroup :label="potDirection === 'in' ? '誰拿錢出來' : '退還給誰'">
      <template #action>
        <UiAppButton variant="plain" size="sm" @click="pickAll">
          全選
        </UiAppButton>
        <UiAppButton variant="plain" size="sm" @click="pickNone">
          全不選
        </UiAppButton>
      </template>

      <div class="divide-y rounded-xl border px-3">
        <!--
          每個人的金額欄一直在,只是共用模式下停用 —— 它那時顯示的是
          上面那個共用金額(他會被記多少,不用心算)。
          欄位不隨模式消失才看得出來:開關切的是「哪一邊可以打字」。
        -->
        <UiToggleRow
          v-for="m in people" :key="m.id"
          :model-value="isPicked(m.id)"
          :label="m.name"
          @update:model-value="togglePicked(m.id)"
        >
          <template v-if="isPicked(m.id)" #trailing>
            <UiAmountInput
              class="w-24"
              :model-value="amountOf(m.id)"
              :step="potStep" min="0" placeholder="0"
              :disabled="!potPerPerson"
              :aria-label="`${m.name} 的金額`"
              @update:model-value="setAmountOf(m.id, $event)"
            />
          </template>
        </UiToggleRow>
      </div>

      <!--
        平分只在退還時出現 —— 投入是「大家說好各拿多少」,沒有一個既有的
        總額可以分;退還則相反,要分的就是公費現在剩下的現金。
      -->
      <div v-if="potDirection === 'out'" class="mt-2.5">
        <UiAppButton
          variant="outline" block icon="lucide:split"
          :disabled="!!splitBlockedReason"
          @click="splitRemainingEqually"
        >
          平分剩餘 {{ formatMoney(Math.max(potRemainingMinor, 0), potCurrency) }}
        </UiAppButton>
        <UiNotice v-if="splitBlockedReason" variant="inline" tone="warn" class="mt-1.5">
          {{ splitBlockedReason }}
        </UiNotice>
        <p v-else class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          分給勾選的 {{ potPicked.length }} 個人。除不盡的餘數會分給前面幾個人,
          所以加起來精確等於剩餘 —— 不會有 1 塊錢卡在公費裡歸不了零。
        </p>

        <!--
          第二種分法:「誰只要拿多少,其餘平分」。
          投入常常不均等,而退還怎麼分是幾個人談出來的結果
          (某人先走、某人說零頭不用找)。系統不替他假設,
          但要讓他表達得出來。(為什麼不自動算,見上面 splitRestEqually 的說明。)
        -->
        <div class="mt-2.5">
          <UiAppButton
            variant="outline" block icon="lucide:users"
            :disabled="!!splitRestBlockedReason"
            @click="splitRestEqually"
          >
            其餘平分
            <template v-if="!splitRestBlockedReason">
              {{ formatMoney(restToSplitMinor, potCurrency) }} 給 {{ restReceivers.length }} 人
            </template>
          </UiAppButton>
          <UiNotice v-if="splitRestBlockedReason" variant="inline" tone="warn" class="mt-1.5">
            {{ splitRestBlockedReason }}
          </UiNotice>
          <p v-else class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            已經談好金額的人照你填的,剩下的
            {{ formatMoney(restToSplitMinor, potCurrency) }}
            平分給還沒填的那 {{ restReceivers.length }} 個人。
            <b>已經填好的數字不會被蓋掉。</b>
          </p>
        </div>
      </div>

      <UiNotice v-if="!people.length" variant="inline" tone="warn" class="mt-2">
        這趟只有公費、沒有其他成員,先去「成員」頁加人。
      </UiNotice>
    </UiFieldGroup>

    <!-- 例外情況的逃生門:多數時候每人一樣,但不是規則 -->
    <UiToggleRow
      control="switch"
      class="rounded-xl bg-muted px-3"
      label="自訂金額"
      :description="potPerPerson
        ? '金額改由每個人自己的欄位決定,上面那個共用欄位停用中。'
        : '有人先墊多一點、或身上沒零錢的時候打開,可以逐人微調(上面填好的金額會先帶進每個人)。'"
      :model-value="potPerPerson"
      @update:model-value="togglePerPerson"
    />

    <!-- 合計。這是送出前最後一道人眼檢查。 -->
    <div v-if="potEntries.length" class="rounded-xl bg-muted px-3 py-1.5">
      <UiStatRow strong :label="`${potEntries.length} 人 · 合計${potDirection === 'in' ? '投入' : '退還'}`">
        <UiMoney :minor="potTotalMinor" :currency="potCurrency" />
      </UiStatRow>
    </div>

    <UiNotice v-if="potProblems.length" tone="warn" alert :items="potProblems" />

    <UiNotice v-if="potError" tone="debit">
      {{ potError }}
    </UiNotice>
  </div>

  <template #footer>
    <UiAppButton variant="ghost" block :disabled="potSaving" @click="open = false">
      取消
    </UiAppButton>
    <UiAppButton block :loading="potSaving" :disabled="!potCanSubmit" @click="submitPot">
      記下來
    </UiAppButton>
  </template>
</UiAppSheet>
</template>
