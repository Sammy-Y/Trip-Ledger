<script setup lang="ts">
/**
 * 圓角色塊裡放一個圖示(純裝飾,aria-hidden)。自動註冊名稱是 <UiIconTile>。
 *
 *   <UiIconTile icon="lucide:piggy-bank" />
 *   <UiIconTile icon="lucide:check" tone="credit" size="lg" />
 *
 * 綠紅橘只給金額 / 狀態語意;公費這類用 neutral(主色淡底)。
 */
withDefaults(defineProps<{
  icon: string;
  /** 2.25 / 2.75 / 3.5rem */
  size?: 'sm' | 'md' | 'lg';
  tone?: 'neutral' | 'credit' | 'warn' | 'debit';
}>(), {
  size: 'md',
  tone: 'neutral',
});

const SIZE_CLASS = { sm: 'size-9', md: 'size-11', lg: 'size-14' } as const;
const ICON_SIZE = { sm: '1.125rem', md: '1.25rem', lg: '1.5rem' } as const;
const TONE_CLASS = {
  neutral: 'bg-primary-soft text-primary-soft-foreground',
  credit: 'bg-credit-soft text-credit',
  warn: 'bg-warn-soft text-warn',
  debit: 'bg-debit-soft text-debit',
} as const;
</script>

<template>
  <span
    class="grid shrink-0 place-items-center rounded-xl"
    :class="[SIZE_CLASS[size], TONE_CLASS[tone]]"
    aria-hidden="true"
  >
    <Icon :name="icon" :size="ICON_SIZE[size]" />
  </span>
</template>
