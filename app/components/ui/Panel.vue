<script setup lang="ts">
/**
 * 一張卡片區塊。自動註冊名稱是 <UiPanel>。
 *
 *   <UiPanel title="每人這趟花費" grow>
 *     <template #meta>折合台幣(估算)</template>
 *     …
 *   </UiPanel>
 *   <UiPanel title="最近的支出">
 *     <template #action><UiAppButton variant="link" size="sm" :to="…">看全部</UiAppButton></template>
 *     …
 *   </UiPanel>
 *
 * 內容直接是 <section>(flex 直欄、gap-3)的子元素,所以裡面也能用 flex-1 撐高。
 */
withDefaults(defineProps<{
  title?: string;
  /** 標題層級 */
  as?: 'h2' | 'h3';
  /** 吃掉欄裡剩下的高度,讓各欄底部對齊 */
  grow?: boolean;
  tone?: 'default' | 'primary-soft' | 'warn';
}>(), {
  title: undefined,
  as: 'h2',
  grow: false,
  tone: 'default',
});

const TONE_CLASS = {
  default: 'bg-card',
  'primary-soft': 'border-primary/20 bg-primary-soft',
  warn: 'border-warn/30 bg-[color-mix(in_srgb,var(--warn)_8%,var(--card))]',
} as const;
</script>

<template>
  <section
    class="flex min-w-0 flex-col gap-3 rounded-2xl border p-4 md:px-5.5 md:py-5"
    :class="[TONE_CLASS[tone], grow && 'flex-1']"
  >
    <div v-if="title || $slots.meta || $slots.action" class="flex min-w-0 items-center justify-between gap-3">
      <component :is="as" v-if="title" class="min-w-0 text-base leading-snug font-bold break-words">{{ title }}</component>
      <!-- 按鈕的高度用負邊距收掉,有沒有動作的卡片標題列才一樣高 -->
      <div class="ml-auto flex shrink-0 items-center gap-2">
        <span v-if="$slots.meta" class="text-xs text-muted-foreground"><slot name="meta" /></span>
        <div v-if="$slots.action" class="-my-2 flex items-center gap-1"><slot name="action" /></div>
      </div>
    </div>
    <slot />
  </section>
</template>
