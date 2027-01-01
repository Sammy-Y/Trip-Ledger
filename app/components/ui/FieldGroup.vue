<script setup lang="ts">
/**
 * 「一組控制項」的標題(Segmented、多個欄位、一排勾選)。自動註冊名稱是 <UiFieldGroup>。
 * 單一輸入框用 UiAppField 的 label,不要用這個。
 *
 *   <UiFieldGroup label="付款方式"><UiSegmented … /></UiFieldGroup>
 *   <UiFieldGroup label="成員" hint="至少選一位">
 *     <template #action><UiAppButton variant="plain" size="sm">全選</UiAppButton></template>
 *     …
 *   </UiFieldGroup>
 */
const props = withDefaults(defineProps<{
  label: string;
  hint?: string;
  /** 有值時蓋掉 hint */
  error?: string | null;
}>(), {
  hint: undefined,
  error: null,
});

const id = useId();
const labelId = `${id}-label`;
const descId = `${id}-desc`;
const describedBy = computed(() => (props.error || props.hint ? descId : undefined));
</script>

<template>
  <div role="group" class="w-full" :aria-labelledby="labelId" :aria-describedby="describedBy">
    <div class="mb-1.5 flex items-center justify-between gap-3">
      <span :id="labelId" class="min-w-0 text-sm leading-5 font-medium text-muted-foreground">{{ label }}</span>
      <div v-if="$slots.action" class="flex shrink-0 items-center gap-1">
        <slot name="action" />
      </div>
    </div>

    <slot />

    <p v-if="error" :id="descId" class="mt-1.5 flex items-start gap-1 text-xs text-debit">
      <Icon name="lucide:circle-alert" size="0.875rem" class="mt-px shrink-0" />
      <span>{{ error }}</span>
    </p>
    <p v-else-if="hint" :id="descId" class="mt-1.5 text-xs text-muted-foreground">
      {{ hint }}
    </p>
  </div>
</template>
