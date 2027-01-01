<script setup lang="ts">
/**
 * 一排常用值的膠囊快捷鍵。自動註冊名稱是 <UiQuickChips>。
 *
 * 用在「幫另一個欄位填值」的地方:**點已選的那顆也要有反應**,
 * 每次點擊都 emit pick,要取消還是重新套用由父層決定。
 * 「幾個裡必有其一」的單選請用 <UiSegmented>(它點已選的不會 emit)。
 *
 *   <UiQuickChips aria-label="常用分類" :options="options" :selected="category"
 *     @pick="(v) => (category = category === v ? '' : v)" />
 */
withDefaults(defineProps<{
  options: ReadonlyArray<{ value: string; label: string }>;
  /** 目前的值;對不到任何選項就全部不選 */
  selected: string;
  /** 整組的無障礙名稱 */
  ariaLabel?: string;
}>(), {
  ariaLabel: undefined,
});

const emit = defineEmits<{
  pick: [value: string];
}>();
</script>

<template>
  <div class="flex flex-wrap gap-2" role="group" :aria-label="ariaLabel">
    <UiAppButton
      v-for="o in options"
      :key="o.value"
      size="sm"
      class="max-w-full rounded-full"
      :variant="selected === o.value ? 'primary' : 'outline'"
      :aria-pressed="selected === o.value"
      @click="emit('pick', o.value)"
    >
      {{ o.label }}
    </UiAppButton>
  </div>
</template>
