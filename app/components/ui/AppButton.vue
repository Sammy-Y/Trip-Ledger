<script setup lang="ts">
/**
 * 按鈕。自動註冊名稱是 <UiAppButton>(元件放在 components/ui/ 底下,Nuxt 會加路徑前綴)。
 * 外觀來自 ScButton,這層只加「這個 App 的行為」:
 *
 * - loading 時自己變成 disabled,不會被連點兩次送出兩筆
 * - 給了 to 就渲染成 <NuxtLink>(EmptyState 裡的「去記一筆」這種需求)
 * - 沒有 default slot 時會變成正方形的 icon 按鈕
 * - 任何尺寸的點擊範圍都至少 44px
 *
 *   <UiAppButton icon="lucide:plus" @click="add">新增</UiAppButton>
 *   <UiAppButton variant="ghost" size="sm" :to="`/t/${id}/settle`">看結算</UiAppButton>
 *
 * 列內的小文字動作(改、全選、清除、收合)一律 variant="plain" size="sm",刪除用 plain-destructive;
 * 只有圖示的列內動作(例如補差額)用 variant="outline" size="sm" + icon + aria-label。
 */
import type { ButtonVariants } from '@/components/shadcn/button';
import { cn } from '@/lib/utils';

defineOptions({ inheritAttrs: false });

type Variant = 'primary' | 'ghost' | 'outline' | 'secondary' | 'destructive' | 'link' | 'plain' | 'plain-destructive';
type Size = 'sm' | 'md' | 'lg';

const props = withDefaults(defineProps<{
  /**
   * primary = 實心主色(頁面主要動作,一張卡片只放一顆);ghost / secondary = 淡底的次要動作;
   * outline = 只有框線;destructive = 紅色;link = 文字連結;plain = 全透明;
   * plain-destructive = 全透明的紅字(列表每一列的刪除,實心紅太重)
   */
  variant?: Variant;
  /** sm 看起來小一號,點擊範圍仍是 44px */
  size?: Size;
  /** true 時顯示轉圈並鎖住點擊 */
  loading?: boolean;
  disabled?: boolean;
  /** lucide 圖示名,例如 'lucide:plus'。loading 時會被轉圈取代 */
  icon?: string;
  /** 撐滿寬度。手機上的主要動作幾乎都要 block */
  block?: boolean;
  /** 表單裡要送出就設 'submit' */
  type?: 'button' | 'submit' | 'reset';
  /** 有值就渲染成連結(內部路由用相對路徑) */
  to?: string;
  /** 只有圖示、沒有文字時務必給,不然讀螢幕的人不知道這顆是什麼 */
  ariaLabel?: string;
}>(), {
  variant: 'primary',
  size: 'md',
  loading: false,
  disabled: false,
  icon: undefined,
  block: false,
  type: 'button',
  to: undefined,
  ariaLabel: undefined,
});

const slots = useSlots();

/** loading 也算不能按 */
const isInert = computed(() => props.disabled || props.loading);
/** 沒有文字內容 -> 正方形圖示按鈕 */
const iconOnly = computed(() => !slots.default);

/** 這裡的名字是「這個 App 怎麼稱呼」,右邊是 ScButton 的名字 */
const VARIANT: Record<Variant, NonNullable<ButtonVariants['variant']>> = {
  primary: 'default',
  ghost: 'secondary',
  secondary: 'secondary',
  outline: 'outline',
  destructive: 'destructive',
  link: 'link',
  plain: 'ghost',
  'plain-destructive': 'ghost',
};

const scSize = computed<ButtonVariants['size']>(() => {
  if (iconOnly.value) return ({ sm: 'icon-sm', md: 'icon', lg: 'icon-lg' } as const)[props.size];
  return ({ sm: 'sm', md: 'default', lg: 'lg' } as const)[props.size];
});

const TEXT_SIZE: Record<Size, string> = { sm: 'text-sm', md: 'text-[0.9375rem]', lg: 'text-base' };

// NuxtLink 要用 resolveComponent 才能當 as 傳下去
const NuxtLinkComponent = resolveComponent('NuxtLink');
</script>

<template>
  <!--
    class 自己接、交給 cn() 合併:呼叫端傳的 px-3 / text-xs 要蓋得掉預設值,
    單純讓 Vue 把兩串 class 接在一起的話,誰贏要看 CSS 產生順序。
  -->
  <ScButton
    v-bind="{ ...$attrs, class: undefined }"
    :as="to ? NuxtLinkComponent : 'button'"
    :to="to || undefined"
    :type="to ? undefined : type"
    :disabled="to ? undefined : isInert"
    :aria-disabled="isInert || undefined"
    :aria-busy="loading || undefined"
    :aria-label="ariaLabel"
    :variant="VARIANT[variant]"
    :size="scSize"
    :class="cn(
      'active:scale-[0.98] cursor-pointer',
      // ScButton 預設 shrink-0;同一列放兩顆 block 按鈕時要能一起縮,不然會撐破
      !iconOnly && 'shrink',
      TEXT_SIZE[size],
      variant === 'plain-destructive' && 'text-debit hover:bg-debit/10 hover:text-debit',
      block && 'w-full',
      // NuxtLink 沒有 disabled 屬性,自己補上視覺與擋點擊
      to && isInert && 'opacity-50 pointer-events-none',
      $attrs.class as string,
    )"
  >
    <Icon
      v-if="loading"
      name="lucide:loader-circle"
      class="shrink-0 animate-spin"
      :size="iconOnly ? '1.25rem' : '1.125rem'"
    />
    <Icon
      v-else-if="icon"
      :name="icon"
      class="shrink-0"
      :size="iconOnly ? '1.25rem' : '1.125rem'"
    />
    <span v-if="!iconOnly" class="truncate"><slot /></span>
  </ScButton>
</template>
