<script setup lang="ts">
/**
 * 成員頭像:名字的第一個字。自動註冊名稱是 <UiPersonAvatar>。
 *
 * 轉帳、餘額、支出列都要同一顆圓圈,集中在這裡才不會各長各的。
 *
 *   <UiPersonAvatar :name="fromName" tone="debit" />
 *   <UiPersonAvatar :name="potName" pot size="sm" />
 *
 * 整顆是 aria-hidden:旁邊一定有印出全名,讀兩次只是噪音。
 */
const props = withDefaults(defineProps<{
  name: string;
  /** 只在金錢語意上用顏色:credit = 應收、debit = 應付 */
  tone?: 'neutral' | 'credit' | 'debit';
  size?: 'sm' | 'md' | 'lg';
  /** 公費不是人,改用小豬圖示 */
  pot?: boolean;
}>(), {
  tone: 'neutral',
  size: 'md',
  pot: false,
});

/** 用展開運算子取第一個「字」,emoji / 罕用字才不會被切成半個 */
const initial = computed(() => [...props.name.trim()][0] ?? '?');

const SIZE_CLASS = { sm: 'size-7 text-xs', md: 'size-8 text-[0.8125rem]', lg: 'size-9 text-sm' } as const;
const ICON_SIZE = { sm: '0.875rem', md: '1rem', lg: '1.125rem' } as const;
const TONE_CLASS = {
  neutral: 'bg-primary-soft text-primary-soft-foreground',
  credit: 'bg-credit-soft text-credit',
  debit: 'bg-debit-soft text-debit',
} as const;
</script>

<template>
  <ScAvatar :class="SIZE_CLASS[size]" aria-hidden="true">
    <ScAvatarFallback :class="['leading-none font-semibold', TONE_CLASS[tone]]">
      <Icon v-if="pot" name="lucide:piggy-bank" :size="ICON_SIZE[size]" />
      <template v-else>{{ initial }}</template>
    </ScAvatarFallback>
  </ScAvatar>
</template>
