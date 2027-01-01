<script setup lang="ts">
/**
 * 篩選與排序的四個下拉。自動註冊名稱是 <ExpenseFilters>。
 * 電腦版放在左欄,手機放在「篩選」面板裡;狀態都在列表頁。
 */
type Option = { value: string; label: string };

defineProps<{
  dates: Option[];
  payers: Option[];
  categories: Option[];
  sorts: Option[];
}>();

const date = defineModel<string>('date', { required: true });
const payer = defineModel<string>('payer', { required: true });
const category = defineModel<string>('category', { required: true });
const sort = defineModel<string>('sort', { required: true });
</script>

<template>
  <div class="grid grid-cols-2 gap-2">
    <UiAppSelect v-model="date" aria-label="依日期篩選" :options="[{ value: '', label: '所有日期' }, ...dates]" />
    <UiAppSelect v-model="payer" aria-label="依付款人篩選" :options="[{ value: '', label: '所有付款人' }, ...payers]" />
    <UiAppSelect v-model="category" aria-label="依分類篩選" :options="[{ value: '', label: '所有分類' }, ...categories]" />
    <UiAppSelect v-model="sort" aria-label="排序方式" :options="sorts" />
  </div>
</template>
