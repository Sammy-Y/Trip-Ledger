<script setup lang="ts">
/**
 * 區塊 / 頁面標題。自動註冊名稱是 <UiSectionHeader>。
 *
 * 用字級分層取代一層層的框:h1 是整頁的大標,h2 是區塊,h3–h5 是區塊裡的小節。
 * 標題層級(as)和外觀大小(size)分開:卡片裡的 h5 可以是 size="xs" 的小灰字。
 *
 *   <UiSectionHeader as="h1" title="結算" description="誰要給誰多少" />
 *   <UiSectionHeader title="換匯紀錄">
 *     <template #action><UiAppButton size="sm">新增</UiAppButton></template>
 *   </UiSectionHeader>
 *   <UiSectionHeader as="h5" size="xs" icon="lucide:receipt-text" title="要列入的明細" :count="`${n} 筆`" />
 */
const props = withDefaults(defineProps<{
  title: string;
  description?: string;
  as?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5';
  /** lucide 圖示名,放在標題前 */
  icon?: string;
  /** 標題後的筆數膠囊(不算在標題文字裡) */
  count?: string | number;
  /** 不給就用內文色;xs 預設 muted */
  tone?: 'default' | 'muted' | 'credit' | 'warn';
  /** 不給就依 as 推導:h1 = lg、h2 = md、h3–h5 = sm */
  size?: 'lg' | 'md' | 'sm' | 'xs';
}>(), {
  description: undefined,
  as: 'h2',
  icon: undefined,
  count: undefined,
  tone: undefined,
  size: undefined,
});

const TITLE_CLASS = {
  lg: 'text-2xl leading-tight font-semibold tracking-tight',
  md: 'text-base leading-snug font-semibold',
  sm: 'text-sm leading-snug font-semibold',
  xs: 'text-xs leading-snug font-semibold',
} as const;
const ICON_SIZE = { lg: '22', md: '16', sm: '15', xs: '13' } as const;
const TONE_CLASS = {
  default: 'text-foreground',
  muted: 'text-muted-foreground',
  credit: 'text-credit',
  warn: 'text-warn',
} as const;

const resolvedSize = computed(
  () => props.size ?? ({ h1: 'lg', h2: 'md', h3: 'sm', h4: 'sm', h5: 'sm' } as const)[props.as],
);
const toneClass = computed(() => TONE_CLASS[props.tone ?? (resolvedSize.value === 'xs' ? 'muted' : 'default')]);
</script>

<template>
  <div class="flex min-w-0 gap-3" :class="description ? 'items-start' : 'items-center'">
    <div class="min-w-0 flex-1">
      <div class="flex min-w-0 items-center gap-1.5" :class="toneClass">
        <Icon v-if="icon" :name="icon" :size="ICON_SIZE[resolvedSize]" class="shrink-0" aria-hidden="true" />
        <component :is="as" class="min-w-0 break-words" :class="TITLE_CLASS[resolvedSize]">{{ title }}</component>
        <ScBadge v-if="count !== undefined" variant="neutral" class="tnum">{{ count }}</ScBadge>
      </div>
      <p
        v-if="description"
        class="leading-relaxed break-words text-muted-foreground"
        :class="resolvedSize === 'lg' ? 'mt-1 text-sm' : 'mt-0.5 text-xs'"
      >{{ description }}</p>
    </div>
    <div v-if="$slots.action" class="flex shrink-0 items-center gap-2">
      <slot name="action" />
    </div>
  </div>
</template>
