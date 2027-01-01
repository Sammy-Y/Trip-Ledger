<script setup lang="ts" generic="T extends string | number | null">
/**
 * 下拉選單。自動註冊名稱是 <UiAppSelect>。取代原生 <select>。
 *
 *   <UiAppSelect v-model="currency" :options="currencyOptions" aria-label="幣別" />
 *   <UiAppSelect v-model="dayFilter" :options="dayOptions" size="sm" />
 *
 * v-model 拿到的永遠是選項原本的型別(數字還是數字)。
 *
 * 為什麼中間要轉一層 key:Reka 的 SelectItem 不准用空字串當值(空字串在它裡面
 * 代表「沒選」),但「所有日期」這種選項的值就是 ''。所以對 Reka 一律送
 * 'string:' / 'number:' 開頭的字串,出來再換回原值。
 */
import { cn } from '@/lib/utils';

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<{
  options?: Array<{ value: string | number; label: string }>;
  /** 值對不上任何選項時顯示的字 */
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  /** sm = 篩選列用的小膠囊(看起來小,點擊範圍仍是 44px) */
  size?: 'md' | 'sm';
  invalid?: boolean;
}>(), {
  options: () => [],
  placeholder: '請選擇',
  disabled: false,
  id: undefined,
  size: 'md',
  invalid: false,
});

const model = defineModel<T>({ required: true });

const keyOf = (value: string | number): string => `${typeof value}:${value}`;

/**
 * 目前選到的那一項。用 options 現算而不是靠 Reka 記住的文字 ——
 * 選項晚到(成員名單要等 API)或改名時,框裡的字才會跟著對。
 */
const selected = computed(() => props.options.find((o) => o.value === model.value));

/** 對不上就給 null(顯示 placeholder),但不回寫父層的值 */
const selectedKey = computed(() => (selected.value ? keyOf(selected.value.value) : null));

function onSelect(key: unknown) {
  const hit = props.options.find((o) => keyOf(o.value) === key);
  if (hit) model.value = hit.value as T;
}
</script>

<template>
  <ScSelect :model-value="selectedKey" :disabled="disabled" @update:model-value="onSelect">
    <ScSelectTrigger
      v-bind="{ ...$attrs, class: undefined }"
      :id="id"
      :size="size === 'sm' ? 'sm' : 'default'"
      :aria-invalid="invalid || undefined"
      :class="cn(
        'min-w-0 cursor-pointer',
        size === 'sm' ? 'max-w-full rounded-full text-sm gap-1.5' : 'w-full',
        $attrs.class as string,
      )"
    >
      <ScSelectValue :placeholder="placeholder" class="min-w-0 text-left">
        <span class="truncate" :class="!selected && 'text-muted-foreground'">
          {{ selected?.label ?? placeholder }}
        </span>
      </ScSelectValue>
    </ScSelectTrigger>

    <ScSelectContent :collision-padding="8" class="max-w-(--reka-select-content-available-width)">
      <ScSelectItem v-for="opt in options" :key="keyOf(opt.value)" :value="keyOf(opt.value)">
        {{ opt.label }}
      </ScSelectItem>
    </ScSelectContent>
  </ScSelect>
</template>
