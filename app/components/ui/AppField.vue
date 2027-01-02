<script setup lang="ts" generic="T extends string | number | null">
/**
 * 表單欄位。自動註冊名稱是 <UiAppField>。
 *
 * label + 控件 + 提示 / 錯誤 一次包好,所有表單長得一樣。
 * 支援 v-model:
 *   <UiAppField v-model="desc" label="項目" placeholder="例:一蘭拉麵" />
 *   <UiAppField v-model="amount" label="金額" type="number" :step="0.01" hint="日幣直接填 13244" />
 *   <UiAppField v-model="currency" label="幣別" type="select" :options="currencyOptions" />
 *
 * type="number" 會 emit number(空白時 emit null),不會 emit 字串,
 * 所以拿去算合計不用再 Number() 一次。
 *
 * type="select" / "date" / "time" 分別是 UiAppSelect / UiDatePicker /
 * UiTimePicker(不用原生控件);值的格式和原生的一樣。
 */
import { parseAmount } from '@/components/shadcn/input/number';
import { cn } from '@/lib/utils';
const props = withDefaults(defineProps<{
  /** 欄位標籤。不給就不顯示 label(例如放在 table 裡) */
  label?: string;
  type?: 'text' | 'number' | 'date' | 'time' | 'select' | 'textarea' | 'email' | 'password';
  placeholder?: string;
  /** 說明文字,顯示在欄位下方。有 error 時會被 error 蓋掉 */
  hint?: string;
  /** 錯誤訊息。有值時邊框變紅並顯示訊息 */
  error?: string | null;
  /** type="select" 用的選項 */
  options?: Array<{ value: string | number; label: string }>;
  /** select 還沒選(值對不上任何選項)時,框裡顯示的字。它不是清單裡的選項 */
  placeholderOption?: string;
  required?: boolean;
  disabled?: boolean;
  readonly?: boolean;
  /** 手機鍵盤類型。type="number" 預設 'decimal' */
  inputmode?: 'text' | 'decimal' | 'numeric' | 'tel' | 'email' | 'search' | 'url' | 'none';
  step?: number | string;
  min?: number | string;
  max?: number | string;
  /** textarea 行數 */
  rows?: number;
  autocomplete?: string;
  autofocus?: boolean;
  /** 金額類欄位設 true:文字靠右 + 等寬數字,欄位不會跳動 */
  numeric?: boolean;
  /** date / time 專用:面板裡顯示「清除」 */
  clearable?: boolean;
  /** 沒有可見 label 時給讀螢幕的名稱(會落在控件本身) */
  ariaLabel?: string;
}>(), {
  label: undefined,
  type: 'text',
  placeholder: undefined,
  hint: undefined,
  error: null,
  options: undefined,
  placeholderOption: undefined,
  required: false,
  disabled: false,
  readonly: false,
  inputmode: undefined,
  step: undefined,
  min: undefined,
  max: undefined,
  rows: 3,
  autocomplete: undefined,
  autofocus: false,
  numeric: false,
  clearable: false,
  ariaLabel: undefined,
});

/**
 * v-model。型別跟著父層的變數走(泛型),所以 typecheck 不會噪。
 * type="number" 請把父層宣告成 `number | null`(清空欄位時會寫入 null)。
 */
const model = defineModel<T>({ required: true });

const fieldId = useId();
const describedById = computed(() => `${fieldId}-desc`);
const labelId = computed(() => `${fieldId}-label`);
const describedBy = computed(() => (props.error || props.hint ? describedById.value : undefined));

/** 數字欄位在手機上要跳出數字鍵盤 */
const resolvedInputmode = computed(
  () => props.inputmode
    ?? (props.type === 'number' ? 'decimal' : undefined)
    // email 鍵盤有 @ 和 .com,登入表單少按好幾下
    ?? (props.type === 'email' ? 'email' : undefined),
);

/** 金額欄位靠右 + 等寬 */
const alignClass = computed(() => (props.numeric || props.type === 'number' ? 'text-right tnum' : ''));

/** ScInput / ScTextarea 送出來的一律是框裡的字串 */
function onText(value: string | number) {
  // 空字串 -> null(而不是 0),表單才能區分「還沒填」和「填了 0」
  model.value = (props.type === 'number' ? parseAmount(value) : value) as T;
}

/** 三個自製控件要的字串值;null 當成沒填(原生控件本來也是這樣) */
const stringModel = computed<string>({
  get: () => String(model.value ?? ''),
  set: (v) => {
    model.value = v as T;
  },
});

/** select 的值要保留原型別(數字還是數字) */
const selectModel = computed<string | number>({
  get: () => (model.value ?? '') as string | number,
  set: (v) => {
    model.value = v as T;
  },
});

/**
 * 點 label 時:原生輸入框瀏覽器自己會聚焦;按鈕型控件則會被「按下去」
 * (直接彈出月曆),這裡改成只聚焦,和原生欄位的手感一致。
 */
function onLabelClick(event: MouseEvent) {
  if (!['select', 'date', 'time'].includes(props.type)) return;
  event.preventDefault();
  focus();
}

/**
 * 讓外面可以把游標放進來(記一筆的「再記一筆」要 focus 說明欄)。
 *
 * 走 fieldId 而不是 template ref:各種控件是互斥的 v-if 分支,ref 要掛好幾次
 * 再判斷哪個活著;而 id 本來每個分支都綁了,查一次就好。
 * `autofocus` prop 只在初次掛載有用,重複 focus 要靠這個。
 */
function focus(): void {
  if (!import.meta.client) return;
  const el = document.getElementById(fieldId);
  if (el instanceof HTMLElement) el.focus();
}
defineExpose({ focus });
</script>

<template>
  <div class="w-full">
    <ScLabel
      v-if="label"
      :id="labelId"
      :for="fieldId"
      class="mb-1.5 block leading-5 text-muted-foreground"
      @click="onLabelClick"
    >
      {{ label }}
      <span v-if="required" class="ml-0.5 text-debit">*</span>
    </ScLabel>

    <UiAppSelect
      v-if="type === 'select'"
      :id="fieldId"
      v-model="selectModel"
      :options="options"
      :placeholder="placeholderOption ?? placeholder ?? ''"
      :disabled="disabled"
      :invalid="Boolean(error)"
      :aria-label="ariaLabel"
      :aria-required="required || undefined"
      :aria-describedby="describedBy"
    />

    <UiDatePicker
      v-else-if="type === 'date'"
      :id="fieldId"
      v-model="stringModel"
      :label-id="label ? labelId : undefined"
      :aria-label="ariaLabel"
      :placeholder="placeholder"
      :disabled="disabled || readonly"
      :invalid="Boolean(error)"
      :clearable="clearable"
      :min="min === undefined ? undefined : String(min)"
      :max="max === undefined ? undefined : String(max)"
      :aria-required="required || undefined"
      :aria-describedby="describedBy"
    />

    <UiTimePicker
      v-else-if="type === 'time'"
      :id="fieldId"
      v-model="stringModel"
      :label-id="label ? labelId : undefined"
      :aria-label="ariaLabel"
      :placeholder="placeholder"
      :disabled="disabled || readonly"
      :invalid="Boolean(error)"
      :clearable="clearable"
      :aria-required="required || undefined"
      :aria-describedby="describedBy"
    />

    <ScTextarea
      v-else-if="type === 'textarea'"
      :id="fieldId"
      :model-value="stringModel"
      :rows="rows"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :required="required"
      :autofocus="autofocus"
      :aria-label="ariaLabel"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="describedBy"
      :class="cn('min-h-11 resize-y py-2.5 leading-relaxed', alignClass)"
      @update:model-value="onText"
    />

    <div v-else class="relative">
      <ScInput
        :id="fieldId"
        :type="type"
        :model-value="(model as string | number | null)"
        :placeholder="placeholder"
        :disabled="disabled"
        :readonly="readonly"
        :required="required"
        :inputmode="resolvedInputmode"
        :step="step"
        :min="min"
        :max="max"
        :autocomplete="autocomplete"
        :autofocus="autofocus"
        :aria-label="ariaLabel"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="describedBy"
        :class="cn(alignClass, $slots.suffix && 'pr-14')"
        @update:model-value="onText"
      />
      <!-- suffix slot:放幣別符號 / 單位這種東西 -->
      <div
        v-if="$slots.suffix"
        class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
      >
        <slot name="suffix" />
      </div>
    </div>

    <p
      v-if="error"
      :id="describedById"
      class="mt-1.5 flex items-start gap-1 text-xs text-debit"
    >
      <Icon name="lucide:circle-alert" size="0.875rem" class="mt-px shrink-0" />
      <span>{{ error }}</span>
    </p>
    <p
      v-else-if="hint"
      :id="describedById"
      class="mt-1.5 text-xs text-muted-foreground"
    >
      {{ hint }}
    </p>
  </div>
</template>
