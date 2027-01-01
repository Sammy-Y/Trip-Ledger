<script setup lang="ts">
/**
 * 重點數字格裡的金額,超支轉紅。自動註冊名稱是 <OverviewAmount>。
 *
 * UiStatTile 的 value 不能單獨上紅字,只好走 slot;這裡照它的寫法把幣別符號和數字拆成兩段、
 * 中間允許換行 —— 整串 nowrap 的話,320 寬的七位數會被無聲切掉,看起來像另一個數字。
 */
const props = defineProps<{ text: string }>();

const parts = computed(() => props.text.match(/^([^\d]*)(\d.*)$/)?.slice(1).filter(Boolean) ?? [props.text]);
</script>

<template>
  <span :class="text.startsWith('-') && 'text-debit'">
    <template v-for="(part, i) in parts" :key="i">
      <wbr v-if="i"><span class="inline-block whitespace-nowrap">{{ part }}</span>
    </template>
  </span>
</template>
