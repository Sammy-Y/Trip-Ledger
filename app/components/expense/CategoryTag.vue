<script setup lang="ts">
/**
 * 分類標籤。自動註冊名稱是 <ExpenseCategoryTag>。
 *
 *   <ExpenseCategoryTag :category="expense.category" />                  方塊單字(列首)
 *   <ExpenseCategoryTag :category="expense.category" size="sm" />        小一號的方塊
 *   <ExpenseCategoryTag :category="expense.category" variant="chip" />   膠囊全名
 */
import { categoryStyle } from '~/lib/category';

const props = withDefaults(defineProps<{
  category?: string | null;
  variant?: 'tile' | 'chip';
  /** 只影響 tile */
  size?: 'sm' | 'md';
}>(), {
  category: null,
  variant: 'tile',
  size: 'md',
});

const style = computed(() => categoryStyle(props.category));
</script>

<template>
  <span
    v-if="variant === 'tile'"
    class="grid shrink-0 place-items-center rounded-[0.625rem] leading-none font-bold"
    :class="[style.tone, size === 'sm' ? 'size-7 text-xs' : 'size-9 text-[0.8125rem]']"
    role="img"
    :aria-label="`分類:${style.name}`"
    :title="style.name"
  >{{ style.char }}</span>
  <span
    v-else
    class="inline-flex max-w-full min-w-0 items-center rounded-full px-2 py-0.5 text-xs leading-snug font-medium"
    :class="style.tone"
    :title="style.name"
  ><span class="truncate">{{ style.name }}</span></span>
</template>
