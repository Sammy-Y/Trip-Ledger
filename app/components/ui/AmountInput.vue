<script setup lang="ts">
/**
 * 列內的小數字欄(分攤金額、墊款金額、手續費 %)。自動註冊名稱是 <UiAmountInput>。
 * 和 UiAppField type="number" 的差別:沒有 label / 說明,外框裡可以放單位。
 *
 *   <UiAmountInput v-model="amount" prefix="¥" :step="1" min="0"
 *                  :aria-label="`${name} 分攤多少`" />
 *   <UiAmountInput v-model="markup" suffix="%" step="0.1" class="w-24"
 *                  aria-label="手續費百分比" @input="touched = true" />
 *
 * 值是 number | null:**空白(或打到一半)是 null,0 就是 0**。
 * 寬度用 class 控制;其他屬性與事件(@input、@blur、name…)都落在真正的 <input> 上。
 * 只有使用者打字才會 emit;父層改值才會改框裡的字。
 */
import { parseAmount } from '@/components/shadcn/input/number';
import { cn } from '@/lib/utils';

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<{
  /** 框內左側,例如幣別符號 */
  prefix?: string;
  /** 框內右側,例如 % */
  suffix?: string;
  step?: number | string;
  min?: number | string;
  max?: number | string;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  /** 列內沒有可見的 label,一定要給 */
  ariaLabel?: string;
  inputmode?: 'decimal' | 'numeric';
}>(), {
  prefix: undefined,
  suffix: undefined,
  step: undefined,
  min: undefined,
  max: undefined,
  placeholder: undefined,
  disabled: false,
  invalid: false,
  id: undefined,
  ariaLabel: undefined,
  inputmode: 'decimal',
});

const model = defineModel<number | null>({ required: true });

const input = useTemplateRef<{ focus: () => void }>('input');
defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <!-- 根是 <label>:點到單位或邊緣也會進到輸入框,整格 44px 都是點擊範圍 -->
  <label
    :class="cn(
      'flex h-11 w-28 shrink-0 cursor-text items-center gap-1 rounded-xl border border-input bg-card px-2 transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50',
      invalid && 'border-destructive ring-destructive/20',
      // 停用時不畫框:它只是在顯示別處決定的數字
      disabled && 'cursor-not-allowed border-transparent bg-transparent',
      $attrs.class as string,
    )"
    :style="$attrs.style as string"
  >
    <span v-if="prefix" class="shrink-0 text-xs text-muted-foreground">{{ prefix }}</span>
    <ScInput
      v-bind="{ ...$attrs, class: undefined, style: undefined }"
      :id="id"
      ref="input"
      type="number"
      :model-value="model"
      :inputmode="inputmode"
      :step="step"
      :min="min"
      :max="max"
      :placeholder="placeholder"
      :disabled="disabled"
      :aria-label="ariaLabel"
      :aria-invalid="invalid || undefined"
      class="tnum h-full flex-1 rounded-none border-0 bg-transparent p-0 text-right focus-visible:ring-0 disabled:text-muted-foreground disabled:opacity-100"
      @update:model-value="model = parseAmount($event)"
    />
    <span v-if="suffix" class="shrink-0 text-xs text-muted-foreground">{{ suffix }}</span>
  </label>
</template>
