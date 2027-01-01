<script setup lang="ts">
import type { RoundPreviewBlock } from '~~/shared/types';

/**
 * 轉帳清單卡片底下的「結算這一輪」。自動註冊名稱是 <SettleRoundAction>。
 *
 * 只有兩樣東西:要列入哪幾筆明細(可展開),和那顆按鈕。
 * ⚠️ **這裡不列轉帳** —— 清單就在同一張卡的上面,全頁只有一份。
 * 按下去會寫下什麼,由頁面的確認面板照 preview.recorded 逐筆列出並重抓核對。
 * 公費的腿(block.deferred)刻意不讀:公費的投入 / 退還一律歸「總覽」,
 * 完整推導見 pages/t/[trip]/settle.vue 檔頭。
 *
 * **「結算」是單階段的**:關閉回合等於宣告那些錢已經付了,沒有「之後再標記已付」。
 */
const props = withDefaults(defineProps<{
  block: RoundPreviewBlock;
  /** member_id -> 名字。由 useTrip 的 memberMap 傳進來 */
  names: Map<string, string>;
  /** 上面的清單有沒有「標記已還款」可按(沒有淨額區塊的幣別只能看) */
  markable?: boolean;
  /** 公費的 member_id;這趟沒設公費時是 null */
  potId?: string | null;
  /** 這個幣別正在送出結算 */
  closing?: boolean;
  /** 資料是舊的,或別的地方正在寫入 → 鎖住,避免同時關兩輪 */
  disabled?: boolean;
}>(), {
  potId: null,
  markable: true,
  closing: false,
  disabled: false,
});

const emit = defineEmits<{
  /** 使用者按下「結算這一輪」。確認面板與 POST 由頁面負責 —— 寫入集中在一處 */
  close: [];
}>();

const items = computed(() => props.block.items ?? []);
/** item_count 由 server 算,和 items.length 應該一致;以 server 的為準 */
const itemCount = computed(() => props.block.item_count ?? items.value.length);
const recordedCount = computed(() => props.block.recorded?.length ?? 0);

/** 沒有新明細、也沒有待轉帳 —— server 這時會回 409,所以不給按鈕 */
const nothingToDo = computed(() => itemCount.value === 0 && recordedCount.value === 0);
const blocked = computed(() => props.block.blocked_reason ?? null);

/**
 * 明細預設收起:那一長串是對帳時才要看的。
 * 被擋住時例外 —— 是哪一筆有問題只標在明細裡,收著的話使用者找不到。
 */
const detailOpen = ref(!!props.block.blocked_reason);
watch(blocked, (reason) => { if (reason) detailOpen.value = true; });
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2">
    <!-- ── 被擋住:寧可不結也不要寫入錯的金額 ── -->
    <UiNotice v-if="blocked" tone="warn" icon="lucide:shield-alert">
      {{ blocked }}
    </UiNotice>

    <p v-if="nothingToDo" class="text-sm leading-relaxed text-muted-foreground">
      沒有新的明細,這一輪不用結算。
    </p>

    <template v-else>
      <!-- keep-mounted:收起來只是藏,不重建那一長串 -->
      <UiDisclosure v-if="itemCount" v-model:open="detailOpen" as="h3" keep-mounted trigger-class="min-h-11" content-class="space-y-2 pt-1">
        <template #trigger>
          <Icon name="lucide:receipt-text" size="1rem" class="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span class="text-sm font-semibold">要列入的明細 <span class="tnum">{{ itemCount }}</span> 筆</span>
        </template>

        <!-- 使用者會拿明細的金額來驗清單,要在這裡講 -->
        <p v-if="recordedCount" class="text-xs leading-relaxed text-muted-foreground">
          轉帳金額是整趟的帳一起抵銷的結果,不是這幾筆的加總。
        </p>
        <SettleRoundItemList
          :items="items"
          :currency="block.currency"
          :names="names"
          :pot-id="potId"
        />
      </UiDisclosure>

      <UiAppButton
        block
        icon="lucide:stamp"
        :loading="closing"
        :disabled="disabled || !!blocked"
        @click="emit('close')"
      >
        結算這一輪(第 {{ block.seq }} 次)
      </UiAppButton>

      <!-- 整張卡唯一的一句說明,按情況換 -->
      <p class="text-center text-xs leading-relaxed text-muted-foreground">
        <template v-if="blocked">先把上面的問題修好才能結算。</template>
        <template v-else-if="!recordedCount">
          沒有人需要轉帳,結算只會把明細標記成「已列入第 <span class="tnum">{{ block.seq }}</span> 次結算」。
        </template>
        <!-- 取消過還款之後可以只有轉帳、沒有新明細 -->
        <template v-else-if="!itemCount">
          沒有新明細(是之前結算後還沒還完的),結算會把整份清單記成已付款。
        </template>
        <template v-else-if="markable">
          「標記已還款」只記一個人先還的那筆;結算是整份清單記成已付款,明細一起蓋章。
        </template>
        <template v-else>
          結算會把整份清單記成已付款,明細一起蓋章。
        </template>
      </p>
    </template>
  </div>
</template>
