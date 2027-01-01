<script lang="ts">
export interface SegmentedOption<T extends string | number = string | number> {
  value: T;
  label: string;
  /** lucide 圖示名,放在文字左邊 */
  icon?: string;
  /** 第二行的小字說明(例如「要分攤」) */
  description?: string;
  /** 文字右邊的小圓標(例如筆數) */
  badge?: string | number;
  disabled?: boolean;
}
</script>

<script setup lang="ts" generic="T extends string | number">
/**
 * 單選切換。自動註冊名稱是 <UiSegmented>。
 *
 * 「幾個裡挑一個」的控件全部走這裡,頁面不要再各自手刻 .seg / .chip。
 *   segment(預設) 等寬的一條軌道,選中的那格白底浮起、主色粗體字
 *                 加 emphasis 則整格填主色(共同 / 個人這種一定要看清楚的切換)
 *   chips          會換行的膠囊;v-model 可以不等於任何選項(例如快捷日期),那就全部不選
 *
 *   <UiSegmented v-model="paymentMethod" aria-label="付款方式"
 *     :options="[{ value: 'cash', label: '現金', icon: 'lucide:banknote' },
 *                { value: 'card', label: '刷卡', icon: 'lucide:credit-card' }]" />
 *
 * 再點一次已選的那格**不會取消、也不會 emit** —— 這裡的選擇永遠是「必有其一」。
 * 方向鍵只移動焦點,空白鍵 / Enter 才選取。
 */
const props = withDefaults(defineProps<{
  options: readonly SegmentedOption<T>[];
  /** 整組的無障礙名稱 */
  ariaLabel?: string;
  variant?: 'segment' | 'chips';
  /** segment 選中的那格改成整格主色實心 */
  emphasis?: boolean;
  disabled?: boolean;
}>(), {
  ariaLabel: undefined,
  variant: 'segment',
  emphasis: false,
  disabled: false,
});

const model = defineModel<T>({ required: true });

/** 對不到任何選項時給 null,Reka 才知道「沒有作用中的項目」、Tab 鍵從第一個進來 */
const selected = computed(() =>
  props.options.some((o) => o.value === model.value) ? model.value : null);

/**
 * Reka 的單選群組在點到已選項目時會丟出 undefined(= 取消選取),這裡直接吃掉。
 * 用「回頭查選項」的方式取值,數字型的 value 才會原樣是數字。
 */
function pick(value: unknown): void {
  const hit = props.options.find((o) => o.value === value);
  if (hit && hit.value !== model.value) model.value = hit.value;
}

const ROOT_CLASS = {
  // grid 的 auto-cols 讓每格等寬,就算外層把整組縮成 w-auto 也一樣
  segment: 'grid w-full grid-flow-col auto-cols-[minmax(0,1fr)] items-stretch bg-muted p-0.5',
  chips: 'flex w-full flex-wrap',
} as const;

const ITEM_CLASS = {
  segment: 'w-full min-w-11 rounded-lg px-1 text-muted-foreground hover:bg-card/60',
  chips: 'w-auto max-w-full min-w-11 rounded-full border border-input bg-card px-3.5 text-foreground data-[state=on]:border-primary',
} as const;

/** 蓋掉 ScToggle 預設的「選中 = 實心主色」 */
const RAISED_CLASS = 'data-[state=on]:bg-card data-[state=on]:font-bold data-[state=on]:text-primary data-[state=on]:shadow-sm data-[state=on]:hover:bg-card data-[state=on]:hover:text-primary';
</script>

<template>
  <ScToggleGroup
    type="single"
    :model-value="selected"
    :disabled="disabled"
    :spacing="variant === 'chips' ? 2 : 1"
    :aria-label="ariaLabel"
    :class="['min-w-0', ROOT_CLASS[variant]]"
    @update:model-value="pick"
  >
    <ScToggleGroupItem
      v-for="o in options"
      :key="o.value"
      :value="o.value"
      :disabled="o.disabled"
      :class="[
        'group/seg h-auto min-h-11 shrink flex-col gap-0 py-1 whitespace-normal',
        ITEM_CLASS[variant],
        variant === 'segment' && !emphasis && RAISED_CLASS,
      ]"
    >
      <!-- segment 每格很窄(四格 + 圖示 + 圓標時),讓圖示和圓標換行,文字才不會被擠到消失 -->
      <span
        class="flex max-w-full min-w-0 items-center justify-center gap-x-1.5"
        :class="variant === 'segment' && 'flex-wrap'"
      >
        <Icon v-if="o.icon" :name="o.icon" size="1rem" class="shrink-0" aria-hidden="true" />
        <!-- chips 多半是人名,一行截斷;segment 的字是固定選項,寧可折成兩行也不要看不全 -->
        <span
          class="min-w-0 text-center leading-tight"
          :class="variant === 'chips' ? 'truncate' : 'line-clamp-2 break-words'"
        >{{ o.label }}</span>
        <span
          v-if="o.badge !== undefined && o.badge !== ''"
          class="tnum shrink-0 rounded-full bg-foreground/8 px-1.5 text-[0.6875rem] leading-5 group-data-[state=off]/seg:text-foreground"
          :class="variant === 'segment' && !emphasis
            ? 'group-data-[state=on]/seg:bg-primary-soft'
            : 'group-data-[state=on]/seg:bg-primary-foreground/10'"
        >{{ o.badge }}</span>
      </span>
      <span
        v-if="o.description"
        class="line-clamp-2 max-w-full text-center text-[0.6875rem] leading-tight font-normal"
        :class="(variant !== 'segment' || emphasis) && 'group-data-[state=on]/seg:opacity-90'"
      >{{ o.description }}</span>
    </ScToggleGroupItem>
  </ScToggleGroup>
</template>
