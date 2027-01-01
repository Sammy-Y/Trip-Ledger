<script setup lang="ts">
/**
 * 一格重點數字。自動註冊名稱是 <UiStatTile>。
 *
 *   <UiStatTile label="這趟總花費(估算)" tone="primary" value="NT$35,816">
 *     <template #sub>JP¥163,374 ＋ NT$2,000.50</template>
 *   </UiStatTile>
 *   <UiStatTile label="還沒結清" tone="warn" :to="`/t/${id}/settle`">6 筆轉帳</UiStatTile>
 *   <UiStatTile compact label="公費剩" tone="credit" value="JP¥73,040"
 *     :selected="tab === 'pot'" @click="tab = 'pot'" />
 *
 * 給 to 是連結、綁 @click 是按鈕,都沒有就是一塊 <div>。
 *
 * 數字放不下時:金額用 value 傳(幣別符號和數字之間可以換行),還放不下再自動縮小字級。
 * 放 slot 的話只放純文字,自帶字級的元件(UiMoney)縮不了。
 */
const props = withDefaults(defineProps<{
  label: string;
  /** 格式化好的金額字串;也可以改用預設 slot */
  value?: string;
  tone?: 'default' | 'primary' | 'credit' | 'warn';
  to?: string;
  /** 手機三格並排用的小號 */
  compact?: boolean;
  /** 當分頁切換用時,標出目前選中的那格 */
  selected?: boolean;
}>(), {
  value: undefined,
  tone: 'default',
  to: undefined,
  compact: false,
  selected: undefined,
});

const NuxtLinkComponent = resolveComponent('NuxtLink');

/** 「JP¥1,234,567」拆成符號和數字兩段,中間允許換行 */
const parts = computed(() => props.value?.match(/^([^\d]*)(\d.*)$/)?.slice(1).filter(Boolean)
  ?? (props.value ? [props.value] : []));

const TONE_CLASS = {
  default: 'bg-card',
  primary: 'border-primary bg-primary text-primary-foreground',
  credit: 'bg-card',
  warn: 'border-warn/30 bg-[color-mix(in_srgb,var(--warn)_8%,var(--card))] text-warn',
} as const;
const MUTED_CLASS = {
  default: 'text-muted-foreground',
  primary: 'opacity-90',
  credit: 'text-muted-foreground',
  warn: '',
} as const;

// ── 數字自動縮小 ────────────────────────────────────────────
/** 再小就比標籤還難讀。七位數帶小數的金額,呼叫端應該先去掉小數 */
const MIN_REM = 0.75;
const box = ref<HTMLElement>();

/** 先還原成 class 給的字級,超出寬度才按比例縮 */
function fit(): void {
  const el = box.value;
  if (!el) return;
  el.style.fontSize = '';
  const { clientWidth, scrollWidth } = el;
  if (clientWidth && scrollWidth > clientWidth) {
    const base = Number.parseFloat(getComputedStyle(el).fontSize);
    const min = MIN_REM * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    el.style.fontSize = `${Math.max(min, Math.floor((base * clientWidth * 10) / scrollWidth) / 10)}px`;
  }
}

useResizeObserver(box, fit);
useMutationObserver(box, fit, { childList: true, characterData: true, subtree: true });
// 字型晚到會改變字寬,但不會觸發上面兩個
onMounted(() => document.fonts?.ready.then(fit));
</script>

<template>
  <component
    :is="to ? NuxtLinkComponent : $attrs.onClick ? 'button' : 'div'"
    :to="to"
    :type="!to && $attrs.onClick ? 'button' : undefined"
    :aria-pressed="!to && $attrs.onClick ? selected : undefined"
    class="flex min-h-11 min-w-0 flex-col items-stretch justify-start rounded-2xl border text-left outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
    :class="[
      TONE_CLASS[tone],
      compact ? 'gap-1 px-2 py-3' : 'gap-1.5 p-4 md:px-5 md:py-4.5',
      (to || $attrs.onClick) && 'cursor-pointer transition active:scale-[0.98] motion-reduce:transition-none',
      selected && 'border-primary ring-1 ring-primary',
    ]"
  >
    <span class="block leading-snug break-words" :class="[MUTED_CLASS[tone], compact ? 'text-xs' : 'text-[0.8125rem]']">
      {{ label }}
    </span>
    <span
      ref="box"
      class="tnum block min-w-0 overflow-hidden leading-tight font-bold break-keep"
      :class="[compact ? 'text-lg' : 'text-2xl md:text-[1.75rem]', tone === 'credit' && 'text-credit']"
    >
      <slot>
        <template v-for="(part, i) in parts" :key="i">
          <wbr v-if="i"><span class="inline-block whitespace-nowrap">{{ part }}</span>
        </template>
      </slot>
    </span>
    <span v-if="$slots.sub" class="tnum block text-xs leading-snug break-words" :class="MUTED_CLASS[tone]">
      <slot name="sub" />
    </span>
  </component>
</template>
