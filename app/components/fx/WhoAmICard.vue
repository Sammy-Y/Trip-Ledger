<script setup lang="ts">
/**
 * 「你是哪一位?」—— 首頁的行內卡片。自動註冊名稱是 <FxWhoAmICard>。
 *
 * 刻意不是彈窗:只是來看帳的人不該被擋住,可以直接略過不理。
 * 純展示,記住選擇是父層(useMe)的事。
 */
import type { Member } from '~~/shared/types';

const props = defineProps<{
  /** 真正的「人」(不含公費) */
  people: Member[];
}>();

const emit = defineEmits<{
  choose: [id: string];
  skip: [];
}>();

const options = computed(() => props.people.map((m) => ({ value: m.id, label: m.name })));
</script>

<template>
  <ScCard as="section" class="p-4 md:px-5.5 md:py-5">
    <UiSectionHeader title="你是哪一位?" description="這台手機記住你是誰,才能直接告訴你手上還剩多少。之後可以在「成員」頁改。" />
    <UiQuickChips class="mt-3" aria-label="選擇你是哪一位" :options="options" selected="" @pick="(id) => emit('choose', id)" />
    <div class="mt-1 -mb-2 flex justify-end">
      <UiAppButton variant="plain" size="sm" class="text-muted-foreground" @click="emit('skip')">
        先不選
      </UiAppButton>
    </div>
  </ScCard>
</template>
