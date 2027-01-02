<script setup lang="ts">
import { formatMoney } from '~~/shared/money';

/**
 * 一次結算的「明細清單」。自動註冊名稱是 <SettleRoundItemList>。
 *
 * 這個元件就是使用者要的那份東西:**第一晚結算時,把那天每一筆花費攤開來看**——
 * 誰付的、誰分攤多少、每天小計多少。不是 debug dump,所以:
 *   · 按消費日分組,每天一個標頭 + 當天小計(對帳是按「天」在對的)
 *   · 每一筆都同時看得到「付款人」和「分攤的人」—— 這是兩組不同的人,
 *     只顯示金額的話沒有人敢拿這個數字去跟朋友要錢
 *   · 付款合計 / 分攤合計和支出金額對不上時**當場講出來**。
 *     preview 的 blocked_reason 只會說「有 N 筆對不上」,是哪幾筆要在這裡指出來。
 *
 * ⚠️ 這份清單的範圍是「還沒列入任何結算回合的支出」,而轉帳金額的範圍是
 * 整趟到現在的淨額 —— 兩個範圍刻意不同(理由見 server/utils/ledger.ts)。
 * 所以文案絕對不要暗示「這份清單的金額 = 那些轉帳」,那是不同的東西。
 *
 * 刻意只吃 names(Map)而不自己打 API:轉 id → 名字是 useTrip 的責任,
 * 這樣結算前的明細和結算歷史可以共用同一個元件。
 */

/** 付款 / 分攤的一條。shared/types 的 Expense 直接餵進來就相容。 */
interface Line {
  member_id: string;
  amount_minor: number;
}

interface Item {
  id: string;
  description: string;
  /** 最小單位整數。JPY exponent 0、TWD 2,一律交給 <UiMoney> 印 */
  amount_minor: number;
  /** 'YYYY-MM-DD' 消費日,分組就是靠這個 */
  spent_at: string;
  note?: string | null;
  payers: Line[];
  shares: Line[];
}

const props = withDefaults(defineProps<{
  items: Item[];
  /** 這份清單的幣別。一個回合只結一個幣別,所以整份都是同一個 */
  currency: string;
  /** member_id -> 名字。由 useTrip 的 memberMap 傳進來 */
  names: Map<string, string>;
  /** 公費的 member_id。公費出現在付款人裡時要標出來,不然使用者會找不到那筆錢去哪了 */
  potId?: string | null;
}>(), {
  potId: null,
});

function nameOf(id: string): string {
  return props.names.get(id) ?? '未知成員';
}

// ── 日期標頭 ──────────────────────────────────────────────────
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];

/** 'YYYY-MM-DD' 要用當地時間組 Date。直接 new Date(字串) 會被當成 UTC 而差一天。 */
function parseDay(raw: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 和支出列表同一套標頭文案(今天 / 昨天 / 9/5 週六),兩頁對照時不會覺得是兩個產品 */
function dayLabel(raw: string): string {
  const d = parseDay(raw);
  if (!d) return raw || '未填日期';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((today.getTime() - d.getTime()) / 86_400_000);
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  if (diffDays === 0) return `今天 · ${md}`;
  if (diffDays === 1) return `昨天 · ${md}`;
  const year = d.getFullYear() === now.getFullYear() ? '' : `${d.getFullYear()}/`;
  return `${year}${md} 週${WEEKDAY[d.getDay()]}`;
}

// ── 資料整理 ──────────────────────────────────────────────────
interface Chip {
  key: string;
  name: string;
  minor: number;
  /** 公費 —— 畫面上要標記,它不是人 */
  isPot: boolean;
}

function toChips(list: Line[] | undefined, prefix: string): Chip[] {
  return (list ?? [])
    .map((l, i) => ({
      key: `${prefix}:${l.member_id}:${i}`,
      name: nameOf(l.member_id),
      minor: l.amount_minor,
      isPot: !!props.potId && l.member_id === props.potId,
    }))
    // 金額大的排前面:誰墊得最多、誰分最多是使用者第一眼要找的
    .sort((a, b) => b.minor - a.minor || a.name.localeCompare(b.name));
}

interface Row {
  id: string;
  description: string;
  minor: number;
  note: string | null;
  payers: Chip[];
  shares: Chip[];
  /** 單一付款人而且就是全額 —— 最常見的情況,只寫名字就夠,不必再標金額 */
  singlePayer: boolean;
  /** 付款合計 − 支出金額。不為 0 就是這筆有問題 */
  payerDiff: number;
  /** 分攤合計 − 支出金額 */
  shareDiff: number;
}

interface DayGroup {
  date: string;
  label: string;
  rows: Row[];
  /** 當天小計。整份清單同一個幣別,所以這個加總是有意義的 */
  subtotal: number;
}

const groups = computed<DayGroup[]>(() => {
  // server 已經 ORDER BY spent_at ASC,但自己再排一次才不會因為
  // 上游改順序就冒出兩個同一天的標頭。同一天內維持原順序(記錄先後)。
  const sorted = [...props.items].sort((a, b) => (a.spent_at ?? '').localeCompare(b.spent_at ?? ''));

  const out: DayGroup[] = [];
  for (const item of sorted) {
    const payers = toChips(item.payers, `p:${item.id}`);
    const shares = toChips(item.shares, `s:${item.id}`);
    const paid = payers.reduce((s, c) => s + c.minor, 0);
    const owed = shares.reduce((s, c) => s + c.minor, 0);

    const row: Row = {
      id: item.id,
      description: item.description || '未填說明',
      minor: item.amount_minor,
      note: item.note ?? null,
      payers,
      shares,
      singlePayer: payers.length === 1 && paid === item.amount_minor,
      payerDiff: paid - item.amount_minor,
      shareDiff: owed - item.amount_minor,
    };

    const last = out[out.length - 1];
    if (last && last.date === item.spent_at) {
      last.rows.push(row);
      last.subtotal += row.minor;
    }
    else {
      out.push({ date: item.spent_at, label: dayLabel(item.spent_at), rows: [row], subtotal: row.minor });
    }
  }
  return out;
});

const total = computed(() => props.items.reduce((s, i) => s + i.amount_minor, 0));
/** 只有一天的話就不必再重複一次總計 —— 當天小計已經是那個數字 */
const showTotal = computed(() => groups.value.length > 1);
</script>

<template>
  <div class="space-y-3.5">
    <section v-for="g in groups" :key="g.date">
      <!-- 日期標頭 + 當天小計 -->
      <h5 class="flex items-center gap-2 rounded-lg bg-muted px-2.5 py-1.5">
        <span class="text-xs font-semibold">{{ g.label }}</span>
        <ScBadge as="span" variant="neutral" class="tnum">{{ g.rows.length }} 筆</ScBadge>
        <UiMoney :minor="g.subtotal" :currency="currency" size="sm" class="ml-auto" />
      </h5>

      <ul class="divide-y">
        <li v-for="row in g.rows" :key="row.id" class="space-y-1.5 px-0.5 py-3">
          <!-- 項目 + 金額 -->
          <div class="flex items-baseline gap-3">
            <p class="min-w-0 flex-1 text-sm leading-snug font-medium break-words">{{ row.description }}</p>
            <UiMoney :minor="row.minor" :currency="currency" class="shrink-0" />
          </div>

          <!-- 誰付的錢 -->
          <p class="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
            <Icon name="lucide:wallet" size="0.75rem" class="mt-1 shrink-0" aria-hidden="true" />
            <span class="w-14 shrink-0">誰付的</span>
            <span class="flex min-w-0 flex-wrap gap-1">
              <template v-if="row.payers.length">
                <ScBadge
                  v-for="c in row.payers"
                  :key="c.key"
                  as="span"
                  variant="neutral"
                  class="max-w-full shrink flex-wrap rounded-lg whitespace-normal"
                >
                  <Icon v-if="c.isPot" name="lucide:piggy-bank" aria-hidden="true" />
                  <span class="min-w-0 wrap-anywhere">{{ c.name }}</span>
                  <!-- 單一付款人且付全額:金額就是上面那個,不必再寫 -->
                  <span v-if="!row.singlePayer" class="tnum font-normal text-muted-foreground">{{ formatMoney(c.minor, currency) }}</span>
                </ScBadge>
              </template>
              <ScBadge v-else as="span" variant="warn">沒有記錄付款人</ScBadge>
            </span>
          </p>

          <!-- 誰欠多少(分攤)。和付款人是兩組不同的人,所以分兩行列 -->
          <p class="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
            <Icon name="lucide:users" size="0.75rem" class="mt-1 shrink-0" aria-hidden="true" />
            <span class="w-14 shrink-0">誰要分攤</span>
            <span class="flex min-w-0 flex-wrap gap-1">
              <ScBadge
                v-for="c in row.shares"
                :key="c.key"
                as="span"
                variant="neutral"
                class="max-w-full shrink flex-wrap rounded-lg whitespace-normal"
              >
                <Icon v-if="c.isPot" name="lucide:piggy-bank" aria-hidden="true" />
                <span class="min-w-0 wrap-anywhere">{{ c.name }}</span>
                <span class="tnum font-normal text-muted-foreground">{{ formatMoney(c.minor, currency) }}</span>
              </ScBadge>
              <ScBadge v-if="!row.shares.length" as="span" variant="warn">沒有分攤紀錄</ScBadge>
            </span>
          </p>

          <UiNotice v-if="row.note" variant="inline" icon="lucide:message-square-text">
            <span class="whitespace-pre-wrap">{{ row.note }}</span>
          </UiNotice>

          <!--
            對不上就當場指名。blocked_reason 只會說「有 N 筆對不上」,
            使用者需要知道是哪一筆才修得動。
          -->
          <UiNotice v-if="row.payerDiff !== 0" variant="inline" tone="warn">
            付款合計比支出金額{{ row.payerDiff > 0 ? '多' : '少' }}
            <span class="tnum">{{ formatMoney(Math.abs(row.payerDiff), currency) }}</span>
            —— 這筆會擋住結算。
          </UiNotice>
          <UiNotice v-if="row.shareDiff !== 0" variant="inline" tone="warn">
            分攤合計比支出金額{{ row.shareDiff > 0 ? '多' : '少' }}
            <span class="tnum">{{ formatMoney(Math.abs(row.shareDiff), currency) }}</span>
            —— 這筆會擋住結算。
          </UiNotice>
        </li>
      </ul>
    </section>

    <!-- 跨兩天以上才顯示總計:只有一天的時候那個數字已經在日期標頭上了 -->
    <div v-if="showTotal" class="rounded-xl bg-muted px-3 py-1.5">
      <UiStatRow strong>
        <template #label>
          <span>明細合計</span>
          <ScBadge variant="neutral" class="tnum">{{ items.length }} 筆</ScBadge>
        </template>
        <UiMoney :minor="total" :currency="currency" />
      </UiStatRow>
    </div>
  </div>
</template>
