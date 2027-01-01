<script setup lang="ts">
/**
 * toast 的顯示區。自動註冊名稱是 <UiAppToaster>,整個 App 只掛一次(layouts/default.vue)。
 * 要發訊息請用 useToast(),不要直接碰 vue-sonner。
 *
 *   <UiAppToaster :tab-bar="inTrip" />
 *
 * 樣式:白卡 + 細框 + 小色塊圖示(顏色只給成功 / 錯誤 / 警告)。
 * 層級 40:在分頁列之上、面板之下。
 */
import type { ToasterProps } from 'vue-sonner';

withDefaults(defineProps<{
  /** 畫面底部有手機分頁列時設 true,toast 要停在它上面 */
  tabBar?: boolean;
}>(), {
  tabBar: false,
});

/*
 * vue-sonner 的樣式沒有放在 @layer 裡,會壓過 Tailwind 的 utility,
 * 所以它自己有設的屬性(字級)要加 !。
 */
const TOAST_OPTIONS: ToasterProps['toastOptions'] = {
  closeButtonAriaLabel: '關閉',
  classes: {
    // sonner 只在掛載時量高度,後來補上第二行的 toast 展開時會被壓回一行
    toast: 'text-sm! data-[expanded=true]:h-auto!',
    success: '[&_[data-icon]]:text-credit',
    error: '[&_[data-icon]]:text-debit',
    warning: '[&_[data-icon]]:text-warn',
    info: '[&_[data-icon]]:text-muted-foreground',
  },
};

/*
 * vue-sonner 在 600px 以下用 mobileOffset,而且會自己再加 safe-area;
 * 600px 以上用 offset,不會加。分頁列則是到 md(768px)才消失 ——
 * 所以兩個值分開算,斷點由下面的 class 決定。
 *
 * 手機上 4.5rem 是閃開支出列表的「記一筆」FAB(間距 0.875rem + 高 48px + 空隙),
 * 不然 toast 整塊蓋在上面、吃掉點擊。
 */
const OFFSET = { bottom: 'var(--toast-bottom)' };
const MOBILE_OFFSET = { bottom: 'var(--toast-bottom-mobile)' };
</script>

<template>
  <ScToaster
    position="bottom-center"
    theme="light"
    container-aria-label="通知"
    :offset="OFFSET"
    :mobile-offset="MOBILE_OFFSET"
    :toast-options="TOAST_OPTIONS"
    :class="tabBar
      ? '[--toast-bottom:calc(56px+var(--safe-b)+4.5rem)] [--toast-bottom-mobile:calc(56px+4.5rem)] md:[--toast-bottom:1.5rem]'
      : '[--toast-bottom:1.5rem] [--toast-bottom-mobile:1rem]'"
  />
</template>
