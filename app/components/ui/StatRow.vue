<script setup lang="ts">
/**
 * 「標籤 / 人名 + 金額」的一列。自動註冊名稱是 <UiStatRow>。
 *
 *   <UiStatRow label="小計"><UiMoney :minor="sum" currency="JPY" /></UiStatRow>
 *   <UiStatRow strong label="合計"><UiMoney :minor="total" currency="JPY" /></UiStatRow>
 *   <UiStatRow as="li">
 *     <template #label><UiPersonAvatar :name="name" size="sm" /><span class="truncate">{{ name }}</span></template>
 *     <UiMoney :minor="net" currency="JPY" signed />
 *   </UiStatRow>
 *   <UiStatRow layout="stack" label="手上還有">…</UiStatRow>   上小標籤、下金額
 *
 * 分隔線交給外層的 divide-y;灰底合計區直接在外層包 rounded-xl bg-muted px-3 py-2.5。
 * dl / dt / dd 的結構保留語意標籤,只套同樣的 class。
 */
withDefaults(defineProps<{
  label?: string;
  layout?: 'row' | 'stack';
  /** 合計列 */
  strong?: boolean;
  as?: 'div' | 'li';
}>(), {
  label: undefined,
  layout: 'row',
  strong: false,
  as: 'div',
});
</script>

<template>
  <component
    :is="as"
    class="flex min-w-0"
    :class="layout === 'row' ? 'items-center justify-between gap-3 py-1' : 'flex-col gap-0.5'"
  >
    <div
      class="flex min-w-0 items-center gap-2"
      :class="[
        layout === 'stack' ? 'text-xs' : 'text-sm',
        strong ? 'font-semibold text-foreground' : 'text-muted-foreground',
      ]"
    >
      <slot name="label">
        <span class="truncate">{{ label }}</span>
      </slot>
    </div>
    <div class="tnum shrink-0" :class="[layout === 'row' && 'text-right', strong && 'font-semibold']">
      <slot />
    </div>
  </component>
</template>
