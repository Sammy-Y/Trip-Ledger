<script setup lang="ts">
import { formatMoney } from '~~/shared/money';

/**
 * 「A → B ¥N」一整排。自動註冊名稱是 <SettleRoundTransferList>。
 *
 * 這是結算的**結果**:看完明細之後,使用者要的就是一句「誰拿多少給誰」。
 * 所以金額用大字、方向用箭頭,不需要任何解讀。
 *
 * tone 決定這一排的視覺層級,差別是**這些錢還沒付 / 已經成為紀錄**:
 *
 *   recorded  墨色框、大字金額。「按下結算就會寫成 settlements 的那幾筆」—— 這才是結果。
 *   deferred  灰底、金額小一號。唯讀、已成定局的紀錄(結算歷史裡「當時記下的轉帳」)。
 *
 * 這個元件刻意連 slot 都不吃:它永遠只是顯示,沒有任何路徑能讓某一列
 * 長出寫入按鈕 —— 寫入一律由頁面負責,才不會有兩個地方各自送出。
 *
 * ⚠️ 結算頁**不顯示任何一端是公費的腿**(以前那些走 tone="deferred")。
 * 那幾條的意思是「旅程結束時退還多少 / 還要補多少」,是總覽頁的動作;
 * 畫在轉帳清單裡會讓人以為現在就該把信封清空,而那筆錢明天還要用。
 * 理由見 pages/t/[trip]/settle.vue 檔頭。
 */
interface TransferInput {
  from: string;
  to: string;
  /** 最小單位整數。原封不動用後端給的數字,不要先除以 100 */
  amountMinor: number;
}

const props = withDefaults(defineProps<{
  transfers: TransferInput[];
  currency: string;
  /** member_id -> 名字。由 useTrip 的 memberMap 傳進來 */
  names: Map<string, string>;
  /** 'recorded' = 還沒付、按下結算會寫進帳(框起來);'deferred' = 已成定局的紀錄(灰) */
  tone?: 'recorded' | 'deferred';
  /** 公費的 member_id,用來在列上標出哪一端是公費 */
  potId?: string | null;
  /** 兩筆以上才有意義的合計列。單筆時金額已經在列上了 */
  showTotal?: boolean;
  /** 窄欄用:不放頭像、金額小一號,一筆盡量一行 */
  compact?: boolean;
}>(), {
  tone: 'recorded',
  potId: null,
  showTotal: true,
  compact: false,
});

function nameOf(id: string): string {
  return props.names.get(id) ?? '未知成員';
}
const isDeferred = computed(() => props.tone === 'deferred');

interface Row {
  key: string;
  fromName: string;
  toName: string;
  fromIsPot: boolean;
  toIsPot: boolean;
  minor: number;
  /** 給讀螢幕的人一句完整的話,而不是散落的三個欄位 */
  label: string;
}

const rows = computed<Row[]>(() => props.transfers.map((t, i) => {
  const fromName = nameOf(t.from);
  const toName = nameOf(t.to);
  return {
    key: `${t.from}:${t.to}:${i}`,
    fromName,
    toName,
    fromIsPot: !!props.potId && t.from === props.potId,
    toIsPot: !!props.potId && t.to === props.potId,
    minor: t.amountMinor,
    label: `${fromName} 給 ${toName} ${formatMoney(t.amountMinor, props.currency)}`,
  };
}));

const total = computed(() => props.transfers.reduce((s, t) => s + t.amountMinor, 0));
const withTotal = computed(() => props.showTotal && rows.value.length > 1);
</script>

<template>
  <div>
    <ul class="divide-y rounded-xl border" :class="isDeferred ? 'bg-muted' : 'border-foreground/25'">
      <li
        v-for="row in rows"
        :key="row.key"
        :class="compact ? 'min-h-11' : 'min-h-12'"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
        :aria-label="row.label"
      >
        <!--
          誰 → 誰。付款方在左、收款方在右,和每人淨額的顏色語意一致。
          兩邊各自是一組:放不下時收款方整組換行,太長的名字自己折行,
          短名字不會被一起壓縮。
        -->
        <div class="flex min-w-0 flex-auto flex-wrap items-center gap-x-1.5 gap-y-1">
          <div class="flex min-w-0 items-center gap-1.5">
            <UiPersonAvatar v-if="!compact" :name="row.fromName" :pot="row.fromIsPot" :tone="row.fromIsPot ? 'neutral' : 'debit'" size="sm" />
            <span class="min-w-0 text-sm font-medium break-words">{{ row.fromName }}</span>
          </div>

          <div class="flex min-w-0 items-center gap-1.5">
            <Icon
              name="lucide:arrow-right"
              size="0.9375rem"
              class="shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <UiPersonAvatar v-if="!compact" :name="row.toName" :pot="row.toIsPot" :tone="row.toIsPot ? 'neutral' : 'credit'" size="sm" />
            <span class="min-w-0 text-sm font-medium break-words">{{ row.toName }}</span>
          </div>
        </div>

        <UiMoney
          :minor="row.minor"
          :currency="currency"
          :size="isDeferred || compact ? 'md' : 'lg'"
          class="ml-auto shrink-0"
        />
      </li>
    </ul>

    <p v-if="withTotal" class="mt-2 flex items-baseline justify-between gap-2 px-3 text-muted-foreground">
      <span class="text-xs">合計 <span class="tnum">{{ rows.length }}</span> 筆</span>
      <UiMoney :minor="total" :currency="currency" size="sm" />
    </p>
  </div>
</template>
