/**
 * 發 toast 的唯一入口。畫面上的 <UiAppToaster> 掛在 layouts/default.vue。
 *
 *   const toast = useToast();
 *   toast.success('已記下這筆花費');
 *   toast.error(api.errorMessage(e));
 *
 * 適合用在「做完了」這種看一眼就好的回饋。要留在畫面上讓人照著處理的事用 <UiNotice>。
 *
 * ⚠️ 面板(UiAppSheet)開著的時候,toast 在它**底下**(z 40 < 50),使用者看不到。
 * 面板裡發生的錯誤要在面板裡用 <UiNotice tone="debit"> 顯示,不要丟 toast。
 *
 * layout: false 的頁面(登入頁)沒有 toaster。
 */
import { toast, type ExternalToast } from 'vue-sonner';

/** 同 vue-sonner:description、duration、id、action… */
export type ToastOptions = ExternalToast;

/** 毫秒。錯誤訊息通常比較長、而且要照著做,留久一點 */
const DURATION = { success: 2600, info: 2600, warn: 4500, error: 6000 } as const;

const api = {
  success: (message: string, opts?: ToastOptions) =>
    toast.success(message, { duration: DURATION.success, ...opts }),
  error: (message: string, opts?: ToastOptions) =>
    toast.error(message, { duration: DURATION.error, ...opts }),
  warn: (message: string, opts?: ToastOptions) =>
    toast.warning(message, { duration: DURATION.warn, ...opts }),
  info: (message: string, opts?: ToastOptions) =>
    toast.info(message, { duration: DURATION.info, ...opts }),
};

export function useToast() {
  return api;
}
