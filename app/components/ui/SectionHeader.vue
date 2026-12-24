<script setup lang="ts">
/**
 * 區塊 / 頁面標題。自動註冊名稱是 <UiSectionHeader>。
 *
 * 用字級分層取代一層層的框:h1 是整頁的大標,h2 是區塊,h3 是區塊裡的小節。
 *
 *   <UiSectionHeader as="h1" title="結算" description="誰要給誰多少" />
 *   <UiSectionHeader title="換匯紀錄">
 *     <template #action><UiAppButton size="sm">新增</UiAppButton></template>
 *   </UiSectionHeader>
 */
withDefaults(defineProps<{
  title: string;
  description?: string;
  as?: 'h1' | 'h2' | 'h3';
}>(), {
  description: undefined,
  as: 'h2',
});

const TITLE_CLASS = {
  h1: 'text-2xl leading-tight font-semibold tracking-tight',
  h2: 'text-base leading-snug font-semibold',
  h3: 'text-sm leading-snug font-semibold',
} as const;
</script>

<template>
  <div class="flex min-w-0 gap-3" :class="description ? 'items-start' : 'items-center'">
    <div class="min-w-0 flex-1">
      <component :is="as" class="break-words" :class="TITLE_CLASS[as]">{{ title }}</component>
      <p
        v-if="description"
        class="leading-relaxed break-words text-muted-foreground"
        :class="as === 'h1' ? 'mt-1 text-sm' : 'mt-0.5 text-xs'"
      >{{ description }}</p>
    </div>
    <div v-if="$slots.action" class="flex shrink-0 items-center gap-2">
      <slot name="action" />
    </div>
  </div>
</template>
