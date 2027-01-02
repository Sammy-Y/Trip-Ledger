<script setup lang="ts">
/**
 * 頁面內的提示框(警告、錯誤、說明)。自動註冊名稱是 <UiNotice>。
 *
 * toast 一下就消失;**需要使用者讀完、或要照著做的事**用這個,留在它發生的地方。
 * 面板(UiAppSheet)裡的錯誤一定用這個 —— toast 會被面板蓋住。
 *
 *   <UiNotice tone="warn" :items="problems" />
 *   <UiNotice v-if="errorMessage" tone="debit">{{ errorMessage }}</UiNotice>
 *   <UiNotice title="分享給旅伴">
 *     分享連結只有旅程的擁有者拿得到。
 *     <template #action><UiAppButton size="sm" variant="outline">知道了</UiAppButton></template>
 *   </UiNotice>
 *
 * variant="inline":不加框的「小圖示 + 一兩行小字」,用在卡片或列的裡面(框裡不再套框)。
 *
 *   <UiNotice variant="inline" tone="warn">金額和分帳加總對不上</UiNotice>
 *
 * role="alert" 會打斷讀螢幕的人,所以只有 tone="debit" 或明確給 alert 時才加。
 */
type Tone = 'debit' | 'warn' | 'credit' | 'neutral';

const props = withDefaults(defineProps<{
  tone?: Tone;
  /** box = 有框有底(預設);inline = 無框的小字行內提示 */
  variant?: 'box' | 'inline';
  /** lucide 圖示名。不給就依 tone 決定;給 false 不顯示 */
  icon?: string | false;
  title?: string;
  /** 一條一條列出來(例如表單送不出去的原因)。超過一條會加項目符號 */
  items?: string[];
  /** 讓非 debit 的提示也用 role="alert" 播報 */
  alert?: boolean;
}>(), {
  tone: 'neutral',
  variant: 'box',
  icon: undefined,
  title: undefined,
  items: () => [],
  alert: false,
});

const TONES = {
  neutral: { variant: 'default', icon: 'lucide:info' },
  debit: { variant: 'debit', icon: 'lucide:circle-alert' },
  warn: { variant: 'warn', icon: 'lucide:triangle-alert' },
  credit: { variant: 'credit', icon: 'lucide:circle-check' },
} as const;

const INLINE_CLASS = {
  neutral: 'text-muted-foreground',
  debit: 'text-debit',
  warn: 'text-warn',
  credit: 'text-credit',
} as const;

const iconName = computed(() => (
  props.icon === false ? null : props.icon || TONES[props.tone].icon
));

/** 有色調的整塊同色;中性色有標題時內文退成次要色 */
const bodyClass = computed(() => {
  if (props.tone !== 'neutral') return 'text-current';
  return props.title ? 'text-muted-foreground' : 'text-foreground';
});
</script>

<template>
  <div
    v-if="variant === 'inline'"
    :role="tone === 'debit' || alert ? 'alert' : undefined"
    class="flex items-start gap-1.5 text-xs leading-relaxed"
    :class="INLINE_CLASS[tone]"
  >
    <Icon v-if="iconName" :name="iconName" size="0.875rem" class="mt-0.5 shrink-0" aria-hidden="true" />
    <div class="min-w-0 flex-1 break-words">
      <p v-if="title" class="font-semibold">{{ title }}</p>
      <slot />
      <ul v-if="items.length" :class="{ 'list-disc pl-4': items.length > 1 }">
        <li v-for="item in items" :key="item">
          {{ item }}
        </li>
      </ul>
      <div v-if="$slots.action" class="flex flex-wrap items-center gap-2 pt-1.5 text-foreground">
        <slot name="action" />
      </div>
    </div>
  </div>

  <!-- ScAlert 預設帶 role="alert",這裡明確覆蓋(undefined = 不加) -->
  <ScAlert
    v-else
    :variant="TONES[tone].variant"
    :role="tone === 'debit' || alert ? 'alert' : undefined"
    class="flex items-start gap-2.5 px-3.5 py-3"
  >
    <Icon v-if="iconName" :name="iconName" size="1rem" class="mt-0.5 shrink-0" aria-hidden="true" />

    <div class="min-w-0 flex-1 space-y-1">
      <ScAlertTitle v-if="title" class="line-clamp-none leading-5 break-words">
        {{ title }}
      </ScAlertTitle>

      <ScAlertDescription
        v-if="$slots.default || items.length"
        class="leading-relaxed break-words"
        :class="bodyClass"
      >
        <slot />
        <ul v-if="items.length" class="space-y-1" :class="{ 'list-disc pl-4': items.length > 1 }">
          <li v-for="item in items" :key="item">
            {{ item }}
          </li>
        </ul>
      </ScAlertDescription>

      <div v-if="$slots.action" class="flex flex-wrap items-center gap-2 pt-1.5 text-foreground">
        <slot name="action" />
      </div>
    </div>
  </ScAlert>
</template>
