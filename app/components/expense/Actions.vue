<script setup lang="ts">
/**
 * 一筆支出的動作列。自動註冊名稱是 <ExpenseActions>。
 * 手機放在面板的 footer,電腦版固定在右欄明細卡的底部。
 */
defineProps<{
  /** 已列入結算:server 不收修改和刪除(409),入口就不畫;原因寫在明細裡 */
  locked: boolean;
}>();

defineEmits<{ edit: []; delete: []; duplicate: [] }>();
</script>

<template>
  <div class="flex w-full min-w-0 flex-wrap items-center gap-2">
    <!-- 複製是新增一筆,已結算的支出也能用,所以不受鎖限制 -->
    <UiAppButton variant="outline" icon="lucide:copy" class="flex-auto max-[359px]:px-2.5" @click="$emit('duplicate')">
      複製一筆
    </UiAppButton>
    <template v-if="!locked">
      <UiAppButton variant="plain-destructive" icon="lucide:trash-2" class="max-[359px]:px-2.5" @click="$emit('delete')">
        刪除
      </UiAppButton>
      <UiAppButton icon="lucide:pencil" class="flex-auto max-[359px]:px-2.5" @click="$emit('edit')">
        編輯
      </UiAppButton>
    </template>
  </div>
</template>
