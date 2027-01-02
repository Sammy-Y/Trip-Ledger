<script setup lang="ts">
/**
 * 一整列的勾選 / 開關。自動註冊名稱是 <UiToggleRow>。
 *
 * 取代各頁手刻的「按鈕 + 假勾勾方塊」。裡面是真的 checkbox / switch,
 * 讀螢幕的人聽得到狀態;控件加文字整塊都可以點。
 *
 *   <UiToggleRow v-model="notify" label="開放前提醒我" description="開放前 10 分鐘通知" />
 *
 *   <UiToggleRow :model-value="isJoined(m.id)" :label="m.name" @update:model-value="toggleJoined(m.id)">
 *     <template #trailing><UiMoney :minor="preview[m.id]" :currency="currency" size="sm" /></template>
 *   </UiToggleRow>
 *
 * trailing 放在 <label> **外面**:那裡的金額、輸入框、按鈕點了不會切換勾選。
 * 反過來,default slot 是 label 的一部分,不要放可以互動的東西。
 */
withDefaults(defineProps<{
  /** 主要文字(也是無障礙名稱)。要放比較複雜的內容改用 default slot */
  label?: string;
  description?: string;
  /** switch = 開關(靠右);checkbox = 勾選框(靠左) */
  control?: 'checkbox' | 'switch';
  disabled?: boolean;
}>(), {
  label: undefined,
  description: undefined,
  control: 'checkbox',
  disabled: false,
});

const model = defineModel<boolean>({ default: false });

const id = useId();
const labelId = `${id}-label`;
const descriptionId = `${id}-description`;

/** Checkbox 的型別多一個 'indeterminate',這裡用不到 */
function set(value: boolean | 'indeterminate'): void {
  model.value = value === true;
}
</script>

<template>
  <!-- data-state 給呼叫端做整列的樣式(例如 data-[state=checked]:bg-muted) -->
  <div
    data-slot="toggle-row"
    :data-state="model ? 'checked' : 'unchecked'"
    class="flex min-h-12 min-w-0 items-center gap-2"
  >
    <label
      :for="id"
      class="flex min-h-12 min-w-0 flex-1 items-center gap-3 self-stretch py-1.5"
      :class="disabled ? 'cursor-not-allowed' : 'cursor-pointer'"
    >
      <!--
        aria-labelledby 一定要給:Reka 看到 <label for> 會自己把整個 label 的文字
        (連同說明)塞成 aria-label,名稱會變得又臭又長。
      -->
      <ScCheckbox
        v-if="control === 'checkbox'"
        :id="id"
        :model-value="model"
        :disabled="disabled"
        :aria-labelledby="labelId"
        :aria-describedby="description ? descriptionId : undefined"
        @update:model-value="set"
      />
      <span class="min-w-0 flex-1" :class="disabled && 'opacity-50'">
        <span :id="labelId" class="block truncate text-[0.9375rem] leading-snug">
          <slot>{{ label }}</slot>
        </span>
        <span
          v-if="description"
          :id="descriptionId"
          class="mt-0.5 block text-xs leading-relaxed text-muted-foreground"
        >{{ description }}</span>
      </span>
      <ScSwitch
        v-if="control === 'switch'"
        :id="id"
        :model-value="model"
        :disabled="disabled"
        :aria-labelledby="labelId"
        :aria-describedby="description ? descriptionId : undefined"
        @update:model-value="set"
      />
    </label>

    <div v-if="$slots.trailing" class="flex shrink-0 items-center gap-1.5">
      <slot name="trailing" />
    </div>
  </div>
</template>
