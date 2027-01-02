<script setup lang="ts">
import type { SettlementRound } from '~~/shared/types';
import { CURRENCY_LABEL } from '~~/shared/money';
import { transferText } from '~/lib/transfer-text';

/**
 * 結算歷史裡的一列。自動註冊名稱是 <SettleRoundHistoryCard>。
 *
 * 存在的理由只有一個:**幾個月後有人問「這 1,850 是什麼」,要答得出來。**
 * 所以展開後三塊一起給:
 *   當時記下的轉帳(結果)· 當時列入的明細(依據)· 當時的淨額快照(算式)
 *
 * ⚠️ nets 是**快照**不是即時重算。之後有人補登支出、改名字、刪帳,
 * 重算會得到不同數字 —— 但當時就是照這份付的錢,所以畫面上要標明它是快照。
 *
 * 資料抓取與撤銷都不在這裡:detail 由頁面用 useAsyncData 抓好傳進來,
 * 撤銷只 emit 事件。寫入集中在頁面一處才不會有兩個地方各自送出。
 */

/** 付款 / 分攤的一條 */
interface Line {
  member_id: string;
  amount_minor: number;
}

interface DetailItem {
  id: string;
  description: string;
  amount_minor: number;
  spent_at: string;
  note?: string | null;
  payers: Line[];
  shares: Line[];
}

/** settlements 這一列的原始形狀(snake_case,和 API 一致) */
interface DetailTransfer {
  id: string;
  from_member: string;
  to_member: string;
  currency: string;
  amount_minor: number;
  settled_at: string;
}

interface RoundDetail {
  id: string;
  currency: string;
  seq: number;
  label: string | null;
  note: string | null;
  created_at: string;
  reverted_at: string | null;
  items: DetailItem[];
  nets: Array<{ memberId: string; netMinor: number }>;
  transfers: DetailTransfer[];
}

const props = withDefaults(defineProps<{
  round: SettlementRound;
  /** member_id -> 名字。由 useTrip 的 memberMap 傳進來 */
  names: Map<string, string>;
  potId?: string | null;
  expanded?: boolean;
  /** GET /rounds/:id 的結果。收起來的時候是 null */
  detail?: RoundDetail | null;
  loading?: boolean;
  /** 已經是可顯示的中文訊息(useApi 保證) */
  error?: string | null;
  /** 這一輪正在撤銷 */
  reverting?: boolean;
  /** 別的地方正在寫入 → 鎖住動作 */
  disabled?: boolean;
}>(), {
  potId: null,
  expanded: false,
  detail: null,
  loading: false,
  error: null,
  reverting: false,
  disabled: false,
});

const emit = defineEmits<{
  toggle: [];
  /** 使用者按下撤銷。確認面板與 DELETE 由頁面負責 */
  revert: [];
}>();

function nameOf(id: string): string {
  return props.names.get(id) ?? '未知成員';
}

const label = computed(() => CURRENCY_LABEL[props.round.currency] ?? props.round.currency);
const reverted = computed(() => !!props.round.reverted_at);

/**
 * created_at 來自 SQLite 的 datetime('now'),長這樣:'2026-09-07 15:41:19'(UTC 但沒有 Z)。
 * 直接 new Date() 在部分瀏覽器會當成當地時間,差 8 小時 —— 沒有時區標記就自己補 Z。
 */
function parseDbTime(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const t = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const iso = /([Zz]|[+-]\d{2}:?\d{2})$/.test(t) ? t : `${t}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function timeText(raw: string | null | undefined): string {
  const d = parseDbTime(raw);
  if (!d) return '';
  return d.toLocaleString('zh-TW', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

const createdText = computed(() => timeText(props.round.created_at));
const revertedText = computed(() => timeText(props.round.reverted_at));

/** 轉帳清單的欄位是 snake_case,轉成 <SettleRoundTransferList> 吃的形狀 */
const transferRows = computed(() => (props.detail?.transfers ?? []).map((t) => ({
  from: t.from_member,
  to: t.to_member,
  amountMinor: t.amount_minor,
})));

interface NetRow {
  key: string;
  name: string;
  minor: number;
  isPot: boolean;
}

/** 應收多的排前面,和結算頁「每個人現在的狀況」同一個順序 */
const netRows = computed<NetRow[]>(() => [...(props.detail?.nets ?? [])]
  .sort((a, b) => b.netMinor - a.netMinor)
  .map((n, i) => ({
    key: `${n.memberId}:${i}`,
    name: nameOf(n.memberId),
    minor: n.netMinor,
    isPot: !!props.potId && n.memberId === props.potId,
  })));

// ── 複製 / 分享當時的轉帳清單 ─────────────────────────────────
const toast = useToast();
const { copyText, canShare, shareText } = useShareText();

function listText(): string {
  const d = parseDbTime(props.round.created_at);
  const day = d ? `(${d.getMonth() + 1}/${d.getDate()})` : '';
  return transferText({
    currency: props.round.currency,
    heading: `【${label.value}】第 ${props.round.seq} 次結算${day}`,
    transfers: transferRows.value,
    nameOf,
  });
}

async function copyList(): Promise<void> {
  if (await copyText(listText())) toast.success('已複製轉帳清單');
  else toast.error('沒辦法複製,請截圖或手動抄下來');
}

async function shareList(): Promise<void> {
  if (await shareText({ text: listText() }) === 'failed') toast.error('沒辦法分享,請改用「複製清單」');
}
</script>

<template>
  <ScCard as="article" class="overflow-hidden">
    <!-- ── 標頭:整條可點,展開當時的明細 ── -->
    <UiDisclosure
      as="h3"
      :open="expanded"
      trigger-class="min-h-14 px-3.5 py-3 hover:bg-muted focus-visible:ring-inset"
      content-class="space-y-4 border-t p-3.5"
      @update:open="emit('toggle')"
    >
      <template #trigger>
        <span class="min-w-0 flex-1">
          <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span class="text-sm font-semibold">
              【{{ label }}】第 <span class="tnum">{{ round.seq }}</span> 次結算
            </span>
            <ScBadge v-if="reverted" as="span" variant="warn">已撤銷</ScBadge>
            <ScBadge v-if="round.label" as="span" variant="neutral" class="max-w-full shrink">
              <span class="truncate">{{ round.label }}</span>
            </ScBadge>
          </span>
          <span class="mt-1 block text-xs leading-relaxed font-normal text-muted-foreground">
            <span class="tnum inline-block">{{ createdText }}</span>
            · <span class="inline-block"><span class="tnum">{{ round.item_count }}</span> 筆明細</span>
            · <span class="inline-block"><span class="tnum">{{ round.transfer_count }}</span> 筆轉帳</span>
          </span>
          <!-- 很窄的手機:金額放右邊會把標題擠成好幾行,改放在下面 -->
          <span
            v-if="round.transfer_count"
            class="mt-0.5 hidden text-xs font-normal text-muted-foreground max-[23rem]:block"
          >
            轉帳合計
            <UiMoney :minor="round.transfer_total_minor" :currency="round.currency" class="text-foreground" />
          </span>
        </span>
      </template>

      <!-- 只蓋章、沒有轉帳的回合不要顯示「轉帳合計 ¥0」—— 那看起來像資料壞了 -->
      <template #meta>
        <span class="text-right max-[23rem]:hidden">
          <template v-if="round.transfer_count">
            <UiMoney :minor="round.transfer_total_minor" :currency="round.currency" class="text-foreground" />
            <span class="block leading-none">轉帳合計</span>
          </template>
          <span v-else>無轉帳</span>
        </span>
      </template>

      <!-- ── 展開:當時的結果 / 依據 / 算式 ── -->
      <UiLoadingBlock v-if="loading && !detail" :rows="3" variant="plain" label="正在載入這次結算的明細" />

      <UiNotice v-else-if="error" variant="inline" tone="debit" icon="lucide:cloud-alert">
        {{ error }}
      </UiNotice>

      <template v-else-if="detail">
        <!-- 撤銷過的要第一句就講清楚,不然下面空的清單會讓人以為資料壞了 -->
        <UiNotice v-if="reverted" tone="warn" icon="lucide:undo-2">
          這次結算已於 <span class="tnum">{{ revertedText }}</span> 撤銷 ——
          當時記下的轉帳已經刪掉,明細也回到「還沒結算」,所以下面看到的清單是空的。
          這一列刻意留著,帳上看得出這裡曾經結算過又撤銷。
        </UiNotice>

        <UiNotice v-if="detail.note" variant="inline" icon="lucide:message-square-text">
          <span class="whitespace-pre-wrap">{{ detail.note }}</span>
        </UiNotice>

        <!-- ① 結果:當時記下的轉帳 -->
        <section>
          <UiSectionHeader
            as="h4"
            size="xs"
            icon="lucide:arrow-left-right"
            title="當時記下的轉帳"
            :count="transferRows.length ? `${transferRows.length} 筆` : undefined"
          />
          <template v-if="transferRows.length">
            <SettleRoundTransferList
              :transfers="transferRows"
              :currency="detail.currency"
              :names="names"
              :pot-id="potId"
              tone="deferred"
              class="mt-2"
            />
            <div class="mt-2 flex flex-wrap gap-2">
              <UiAppButton variant="outline" size="sm" icon="lucide:copy" @click="copyList">
                複製清單
              </UiAppButton>
              <UiAppButton v-if="canShare" variant="outline" size="sm" icon="lucide:share-2" @click="shareList">
                分享
              </UiAppButton>
            </div>
          </template>
          <p v-else class="mt-2 text-xs leading-relaxed text-muted-foreground">
            <template v-if="reverted">已隨撤銷刪除。</template>
            <template v-else>
              這一輪沒有轉帳 —— 當時算下來沒有人需要付錢給別人,只是把明細蓋上章。
            </template>
          </p>
        </section>

        <!-- ② 依據:當時列入的明細 -->
        <section class="border-t pt-3.5">
          <UiSectionHeader
            as="h4"
            size="xs"
            icon="lucide:receipt-text"
            title="當時列入的明細"
            :count="detail.items.length ? `${detail.items.length} 筆` : undefined"
          />
          <SettleRoundItemList
            v-if="detail.items.length"
            :items="detail.items"
            :currency="detail.currency"
            :names="names"
            :pot-id="potId"
            class="mt-2"
          />
          <p v-else class="mt-2 text-xs leading-relaxed text-muted-foreground">
            <template v-if="reverted">明細已回到「還沒結算」,所以不再掛在這一輪上。</template>
            <template v-else>這一輪沒有列入任何新明細。</template>
          </p>
        </section>

        <!-- ③ 算式:當時的淨額快照 -->
        <section v-if="netRows.length" class="border-t pt-3.5">
          <UiSectionHeader as="h4" size="xs" icon="lucide:calculator" title="當時的淨額快照" />
          <ul class="mt-1 divide-y">
            <UiStatRow v-for="n in netRows" :key="n.key" as="li" class="min-h-9">
              <template #label>
                <span class="truncate text-foreground">{{ n.name }}</span>
                <ScBadge v-if="n.isPot" variant="neutral">公費</ScBadge>
              </template>
              <UiMoney :minor="n.minor" :currency="detail.currency" signed size="sm" />
            </UiStatRow>
          </ul>
          <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
            這是結算當下存下來的<strong class="font-medium text-foreground">快照</strong>,含公費、加起來必為 0。
            之後補登支出或改名字都不會動到它 —— 當時就是照這份數字付的錢。
            綠 + = 應收、紅 − = 應付。
          </p>
        </section>

        <!-- ── 撤銷 ── -->
        <div v-if="!reverted" class="border-t pt-3.5">
          <UiAppButton
            variant="outline"
            icon="lucide:undo-2"
            :loading="reverting"
            :disabled="disabled"
            @click="emit('revert')"
          >
            撤銷這次結算
          </UiAppButton>
          <!-- 裡面夾著數字 span,這段不能是 flex,否則換行會斷成三欄 -->
          <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
            <template v-if="transferRows.length">
              撤銷會刪掉上面那 <span class="tnum">{{ transferRows.length }}</span> 筆轉帳<template
                v-if="detail.items.length"
              >,並把 <span class="tnum">{{ detail.items.length }}</span> 筆明細退回「還沒結算」</template>。
            </template>
            <template v-else>
              這一輪沒有轉帳可刪,撤銷只會把
              <span class="tnum">{{ detail.items.length }}</span> 筆明細退回「還沒結算」。
            </template>
            你自己按「標記已還款」記的還款、以及投入公費的紀錄都不會被動到。
          </p>
        </div>
      </template>
    </UiDisclosure>
  </ScCard>
</template>
