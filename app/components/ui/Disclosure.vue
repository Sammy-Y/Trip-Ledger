<script setup lang="ts">
/**
 * 可收合區塊。自動註冊名稱是 <UiDisclosure>。
 *
 * 「整條可點、右邊一個箭頭」的收合全部走這裡,aria-expanded / aria-controls 由 Reka 處理。
 *
 *   <UiDisclosure v-model:open="showAdvanced" title="進階:自訂匯率">…</UiDisclosure>
 *
 *   <UiDisclosure :open="movesOpen" @update:open="toggleMoves">
 *     <template #trigger><Icon name="lucide:receipt-text" /> 金流紀錄</template>
 *     <template #meta>3 筆</template>
 *     …
 *   </UiDisclosure>
 *
 * 收起來的內容預設**不掛載**(和原本的 v-if 一樣);
 * 裡面有要保留的狀態(原本用 v-show 的地方)才加 keep-mounted。
 * trigger / meta slot 是放在 <button> 裡的,不要塞可以互動的東西。
 */
withDefaults(defineProps<{
  title?: string;
  /** 標題下面的一行小字 */
  summary?: string;
  /** 原本按鈕外面包著 <h3> / <h4> 的地方用這個保住標題層級 */
  as?: 'div' | 'h2' | 'h3' | 'h4' | 'h5';
  keepMounted?: boolean;
  disabled?: boolean;
  /** 加在觸發按鈕上(放在卡片裡時通常要自己給 px-4) */
  triggerClass?: string;
  /** 加在內容外層 */
  contentClass?: string;
}>(), {
  title: undefined,
  summary: undefined,
  as: 'div',
  keepMounted: false,
  disabled: false,
  triggerClass: undefined,
  contentClass: undefined,
});

const open = defineModel<boolean>('open', { default: false });
</script>

<template>
  <ScCollapsible
    :open="open"
    :disabled="disabled"
    :unmount-on-hide="!keepMounted"
    class="min-w-0"
    @update:open="(value: boolean) => (open = value)"
  >
    <component :is="as">
      <ScCollapsibleTrigger
        :class="[
          'group/disclosure flex w-full items-center gap-2 rounded-lg py-1.5 text-left outline-none',
          'focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50',
          triggerClass,
        ]"
      >
        <span class="flex min-w-0 flex-1 items-center gap-2">
          <slot name="trigger">
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium">{{ title }}</span>
              <span v-if="summary" class="block truncate text-xs font-normal text-muted-foreground">{{ summary }}</span>
            </span>
          </slot>
        </span>
        <span v-if="$slots.meta" class="flex shrink-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
          <slot name="meta" />
        </span>
        <Icon
          name="lucide:chevron-down"
          size="1rem"
          class="shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/disclosure:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </ScCollapsibleTrigger>
    </component>

    <!-- 外層不給任何 class:keep-mounted 收起來時它靠 hidden 屬性隱藏,display / padding 會蓋掉 -->
    <ScCollapsibleContent>
      <div :class="contentClass">
        <slot />
      </div>
    </ScCollapsibleContent>
  </ScCollapsible>
</template>
