/**
 * 複製與系統分享。
 *
 * 不叫 useClipboard:@vueuse/nuxt 已經 auto-import 了同名函式。
 */
export type ShareResult = 'shared' | 'cancelled' | 'failed';

/** navigator.clipboard 只在 HTTPS / localhost 可用,失敗就走 execCommand 後路 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function legacyCopy(text: string): boolean {
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.top = '0';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    el.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function useShareText() {
  const canShare = readonly(ref(typeof navigator !== 'undefined' && typeof navigator.share === 'function'));

  async function copyText(text: string): Promise<boolean> {
    return (await writeClipboard(text)) || legacyCopy(text);
  }

  /** 要直接在點擊事件裡呼叫:先 await 別的東西,瀏覽器會拒絕開分享面板。 */
  async function shareText(data: { title?: string; text?: string; url?: string }): Promise<ShareResult> {
    if (!canShare.value) return 'failed';
    try {
      await navigator.share(data);
      return 'shared';
    } catch (e) {
      // 使用者自己關掉分享面板,不是失敗
      return (e as Error | undefined)?.name === 'AbortError' ? 'cancelled' : 'failed';
    }
  }

  return { copyText, canShare, shareText };
}
