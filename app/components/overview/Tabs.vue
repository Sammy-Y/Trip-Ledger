<script setup lang="ts">
/**
 * 手機版總覽的三個分頁。自動註冊名稱是 <OverviewTabs>。
 *
 * 不用 UiSegmented:那是單選群組(radio),這裡切的是下面哪一塊內容,要是 tablist。
 * 方向鍵直接切換(WAI-ARIA 的 automatic activation),內容都已經在手上,沒有等待成本。
 */
const props = defineProps<{ tabs: ReadonlyArray<{ value: string; label: string }> }>();
const model = defineModel<string>({ required: true });

const root = ref<HTMLElement>();

async function move(step: number) {
  const i = props.tabs.findIndex(t => t.value === model.value);
  const next = (i + step + props.tabs.length) % props.tabs.length;
  model.value = props.tabs[next]!.value;
  await nextTick();
  root.value?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus();
}
</script>

<template>
  <div
    ref="root" role="tablist" aria-label="總覽內容"
    class="grid grid-flow-col auto-cols-[minmax(0,1fr)] gap-1 rounded-xl bg-muted p-1"
    @keydown.left.prevent="move(-1)"
    @keydown.right.prevent="move(1)"
  >
    <button
      v-for="t in tabs" :id="`overview-tab-${t.value}`" :key="t.value"
      type="button" role="tab"
      :aria-selected="model === t.value"
      :aria-controls="`overview-panel-${t.value}`"
      :tabindex="model === t.value ? 0 : -1"
      class="min-h-11 min-w-0 rounded-lg px-1 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      :class="model === t.value ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground'"
      @click="model = t.value"
    >
      {{ t.label }}
    </button>
  </div>
</template>
