<script setup lang="ts">
/**
 * 「這台手機上你是 民 · 不是你?」—— 改「我是誰」的入口。自動註冊名稱是 <FxWhoAmISwitch>。
 *
 * 錢包區和成員頁都放:錢包區要有換匯紀錄才看得到,
 * 還沒記過換匯的旅程選錯人時,得有別的地方改得掉。
 * 只有一個人的旅程沒有東西可選,什麼都不畫。
 * card:成員頁自己一張卡時用,名字整個印出來(不截斷)+ 一顆框線按鈕。
 */
import type { Member } from '~~/shared/types';

const props = defineProps<{
  tripId: string;
  /** 真正的「人」(不含公費) */
  people: Member[];
  card?: boolean;
}>();

// 存的 key 是 trip.id,而 props.tripId 是網址那一段(可能是 share_token)
const { trip } = useTrip(() => props.tripId);
const { me, meId, choose } = useMe(() => trip.value?.id, () => props.people);

const open = ref(false);
defineExpose({ show: () => { open.value = true; } });
const options = computed(() => props.people.map(m => ({ value: m.id, label: m.name })));

function pick(id: string) {
  choose(id);
  open.value = false;
}
</script>

<template>
  <div v-if="people.length >= 2">
    <div v-if="card" class="flex flex-wrap items-center gap-3">
      <div class="flex min-w-0 flex-1 basis-40 items-center gap-3">
        <UiPersonAvatar v-if="me" :name="me.name" size="lg" />
        <span class="min-w-0 font-medium break-words">{{ me ? me.name : '還沒選' }}</span>
      </div>
      <UiAppButton variant="outline" size="sm" class="shrink-0" @click="open = true">
        {{ me ? '換一位' : '選一下' }}
      </UiAppButton>
    </div>

    <UiAppButton
      v-else
      variant="plain" size="sm"
      class="max-w-full text-xs text-muted-foreground"
      @click="open = true"
    >
      <span v-if="me" class="flex min-w-0">
        <span class="shrink-0">這台手機上你是&nbsp;</span>
        <span class="min-w-0 truncate">{{ me.name }}</span>
        <span class="shrink-0">&nbsp;· 不是你?</span>
      </span>
      <template v-else>你是哪一位?</template>
    </UiAppButton>

    <UiAppSheet v-model:open="open" title="你是哪一位?">
      <p class="mb-3 text-sm leading-relaxed text-muted-foreground">
        只記在這台手機上,用來直接告訴你手上還剩多少。
      </p>
      <UiQuickChips aria-label="成員" :options="options" :selected="meId ?? ''" @pick="pick" />
    </UiAppSheet>
  </div>
</template>
