<script setup lang="ts">
import type { RoundPreviewBlock } from '~~/shared/types';
import { CURRENCY_LABEL } from '~~/shared/money';

/**
 * 「本次要結算」面板。自動註冊名稱是 <SettleRoundPanel>。
 *
 * 一個幣別一塊(一個回合只結一個幣別,日幣台幣永不相加),由上到下就是使用者的動線:
 *   ① 明細   今晚要結的是哪幾筆(還沒列入任何回合的支出)
 *   ② 結果   A → B ¥N,按下結算會真的記下來的那些
 *   ③ 動作   結算這一輪(後面還有一次確認)
 *
 * ⚠️ 這裡**刻意沒有「公費的部分」那一段**(以前是③)。淨額的語意已經改成不含
 * 投入 / 退還,公費的腿只剩「大家還欠信封多少」的意思,而那件事真人的淨額本身
 * 就講完了;在「按下去會寫下什麼」的面板裡再畫一次,會讓人以為結算會動到
 * 公費的現金。公費的投入 / 退還 / 剩餘一律歸「總覽」——
 * 完整推導見 pages/t/[trip]/settle.vue 檔頭。
 *
 * ══ 這個面板最容易被誤解的一件事 ═══════════════════════════════
 *
 * **①的範圍和②的範圍刻意不同。**
 *   ① = 還沒列入任何回合的支出
 *   ② = 整趟到現在的淨額結果(有公費的話,也含公費付掉的那些共同花費)
 * 只把未結的子集拿來算會重複要錢(完整理由見 server/utils/ledger.ts:
 * settlement 這一列沒有欄位指向它清掉的是哪一筆債)。
 * 所以文案必須明講這件事 —— 不然使用者會拿①的金額去驗②,發現對不起來就不信任這個 App。
 *
 * 另外,**「結算」是單階段的**:關閉回合等於宣告那些錢已經付了,沒有「之後再標記已付」。
 * 所以按鈕旁邊要先講清楚,真正的宣告留給頁面的確認面板。
 */
const props = withDefaults(defineProps<{
  block: RoundPreviewBlock;
  /** member_id -> 名字。由 useTrip 的 memberMap 傳進來 */
  names: Map<string, string>;
  /** 公費的 member_id;這趟沒設公費時是 null */
  potId?: string | null;
  /** 公費成員的名字(使用者可能取名「共同基金」而不是「公費」) */
  potName?: string;
  /** 這個幣別正在送出結算 */
  closing?: boolean;
  /** 別的地方正在寫入(結算 / 撤銷 / 標記還款)→ 鎖住,避免同時關兩輪 */
  disabled?: boolean;
}>(), {
  potId: null,
  potName: '公費',
  closing: false,
  disabled: false,
});

const emit = defineEmits<{
  /** 使用者按下「結算這一輪」。確認面板與 POST 由頁面負責 —— 寫入集中在一處 */
  close: [];
}>();

const label = computed(() => CURRENCY_LABEL[props.block.currency] ?? props.block.currency);

const items = computed(() => props.block.items ?? []);
/** item_count 由 server 算,和 items.length 應該一致;以 server 的為準 */
const itemCount = computed(() => props.block.item_count ?? items.value.length);
// block.deferred(任一端是公費的腿)刻意不讀 —— 理由見檔頭那段 ⚠️
const recorded = computed(() => props.block.recorded ?? []);

/** 沒有新明細、也沒有待轉帳 —— server 這時會回 409,所以按鈕要先鎖起來 */
const nothingToDo = computed(() => itemCount.value === 0 && recorded.value.length === 0);
const blocked = computed(() => props.block.blocked_reason ?? null);
const canClose = computed(() => !blocked.value && !nothingToDo.value);

/**
 * 明細預設收起:那一長串是對帳時才要看的。
 * 被擋住時例外 —— 是哪一筆有問題只標在明細裡,收著的話使用者找不到。
 */
const detailOpen = ref(!!props.block.blocked_reason);
watch(blocked, (reason) => { if (reason) detailOpen.value = true; });

/**
 * 有明細但算下來沒有人要轉帳(例如每個人都剛好付了自己那份,
 * 或剩下的債都是對公費的)。這種情況結算仍然有意義 —— 它把明細蓋章、
 * 讓下一輪從乾淨的地方開始 —— 但按鈕文案不能讓人以為有錢要轉。
 */
const stampOnly = computed(() => itemCount.value > 0 && recorded.value.length === 0);
</script>

<template>
  <ScCard as="section" class="overflow-hidden" :aria-label="`${label}本次要結算`">
    <header class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pt-4 md:px-5.5 md:pt-5">
      <h3 class="text-base leading-snug font-bold">本次要結算({{ label }})</h3>
      <!-- 沒東西可結的時候不要宣告「會是第 N 次」—— 那一輪根本不會發生 -->
      <ScBadge v-if="!nothingToDo" variant="neutral" class="tnum">第 {{ block.seq }} 次</ScBadge>
    </header>

    <div class="space-y-3 px-4 pt-3 pb-4 md:px-5.5 md:pb-5">
      <!-- ── 被擋住:寧可不結也不要寫入錯的金額 ── -->
      <UiNotice v-if="blocked" tone="warn" icon="lucide:shield-alert">
        {{ blocked }}
      </UiNotice>

      <!-- ── 完全沒事可做 ── -->
      <UiEmptyState
        v-if="nothingToDo"
        dense
        icon="lucide:coffee"
        title="這個幣別目前沒有要結算的東西"
        :description="`沒有還沒列入結算的${label}明細,也沒有人需要轉帳。再記一筆共同花費,這裡就會出現下一輪。`"
      />

      <template v-if="!nothingToDo">
        <!-- ═════ ① 明細 ═════ -->
        <section>
          <!-- keep-mounted:收起來只是藏,不重建那一長串 -->
          <UiDisclosure v-if="itemCount" v-model:open="detailOpen" as="h4" keep-mounted content-class="pt-2">
            <template #trigger>
              <Icon name="lucide:receipt-text" size="0.8125rem" class="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="text-xs font-semibold text-muted-foreground">要列入的明細</span>
              <ScBadge as="span" variant="neutral" class="tnum">{{ itemCount }} 筆</ScBadge>
            </template>
            <template #meta>{{ detailOpen ? '收起明細' : '展開明細' }}</template>

            <SettleRoundItemList
              :items="items"
              :currency="block.currency"
              :names="names"
              :pot-id="potId"
            />
          </UiDisclosure>

          <template v-else>
            <UiSectionHeader as="h4" size="xs" icon="lucide:receipt-text" title="要列入的明細" :count="`${itemCount} 筆`" />
            <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
              這個幣別沒有新的明細 —— 下面的轉帳是之前結算後還沒還完的部分。
            </p>
          </template>
        </section>

        <!-- ═════ ② 結果 ═════ -->
        <section class="border-t pt-3">
          <UiSectionHeader
            as="h4"
            size="xs"
            icon="lucide:arrow-left-right"
            title="結算結果"
            :count="recorded.length ? `${recorded.length} 筆轉帳` : undefined"
          />

          <template v-if="recorded.length">
            <SettleRoundTransferList
              :transfers="recorded"
              :currency="block.currency"
              :names="names"
              :pot-id="potId"
              tone="recorded"
              compact
              class="mt-2"
            />
            <!-- 一定要講:使用者會拿明細的金額來驗。完整理由在頁面的「關於這些數字」 -->
            <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
              金額是把<strong class="font-medium text-foreground">整趟到現在</strong>的帳一起抵銷的結果,不是上面那幾筆明細的加總。
            </p>
          </template>

          <p v-else-if="stampOnly" class="mt-2 text-xs leading-relaxed text-muted-foreground">
            算下來沒有人需要轉帳給別人。結算仍然有意義:它會把上面
            <span class="tnum">{{ itemCount }}</span> 筆標記成「已列入第
            <span class="tnum">{{ block.seq }}</span> 次結算」,下一輪就從還沒標記的地方開始。
          </p>
        </section>
      </template>

      <!-- ═════ ③ 動作 ═════ -->
      <div v-if="!nothingToDo" class="border-t pt-3">
        <UiAppButton
          block
          icon="lucide:stamp"
          :loading="closing"
          :disabled="disabled || !canClose"
          @click="emit('close')"
        >
          結算這一輪(第 {{ block.seq }} 次)
        </UiAppButton>

        <p class="mt-2 text-center text-xs leading-relaxed text-muted-foreground">
          <template v-if="blocked">先把上面的問題修好才能結算。</template>
          <!-- 取消過還款之後可以只有轉帳、沒有新明細 -->
          <template v-else-if="!itemCount">
            按下去會記下上面 <span class="tnum">{{ recorded.length }}</span> 筆轉帳。下一步會再確認一次。
          </template>
          <template v-else>
            按下去會把
            <span class="tnum">{{ itemCount }}</span> 筆明細標記成「已列入第
            <span class="tnum">{{ block.seq }}</span> 次結算」<template
              v-if="recorded.length"
            >,並記下上面 <span class="tnum">{{ recorded.length }}</span> 筆轉帳</template>。下一步會再確認一次。
          </template>
        </p>
      </div>
    </div>
  </ScCard>
</template>
