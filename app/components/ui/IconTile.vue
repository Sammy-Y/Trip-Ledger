<script setup lang="ts">
/**
 * 圓角色塊裡放一個圖示(純裝飾,aria-hidden)。自動註冊名稱是 <UiIconTile>。
 *
 *   <UiIconTile icon="lucide:piggy-bank" />
 *   <UiIconTile icon="lucide:check" tone="credit" size="lg" />
 *
 * 顏色只給金額 / 狀態語意;公費、分類這些用 neutral。
 */
withDefaults(defineProps<{
  icon: string;
  /** 36 / 44 / 56px */
  size?: 'sm' | 'md' | 'lg';
  tone?: 'neutral' | 'credit' | 'warn' | 'debit';
}>(), {
  size: 'md',
  tone: 'neutral',
});

const SIZE_CLASS = { sm: 'size-9', md: 'size-11', lg: 'size-14' } as const;
const ICON_SIZE = { sm: '18', md: '20', lg: '24' } as const;
const TONE_CLASS = {
  neutral: 'bg-foreground/8 text-foreground',
  credit: 'bg-credit/10 text-credit',
  warn: 'bg-warn/10 text-warn',
  debit: 'bg-debit/10 text-debit',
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
