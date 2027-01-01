import type { Balance, RoundPreviewBlock, Transfer } from '~~/shared/types';

/** 結算頁兩個「會寫錢」的確認框用:判斷框裡的內容和最新的帳還一不一樣。 */

/**
 * 可以真的記下來的轉帳(兩端都是真人)。
 * server 的 balance 直接給 recorded;舊版沒有這個欄位時用 potId 自己濾,
 * 不要退回「全部都能按」。
 */
export function recordedTransfers(
  bucket: Balance['by_currency'][string] | undefined,
  potId: string | null,
): Transfer[] {
  return bucket?.recorded
    ?? (bucket?.transfers ?? []).filter(t => !potId || (t.from !== potId && t.to !== potId));
}

/** 一個回合確認框的內容指紋:逐筆比轉帳(不是只比總額),加上筆數、第幾次、擋下的原因。 */
export function roundFingerprint(block: RoundPreviewBlock): string {
  return JSON.stringify([
    block.seq,
    block.item_count,
    block.blocked_reason,
    (block.recorded ?? []).map(t => `${t.from}>${t.to}:${t.amountMinor}`).sort(),
  ]);
}
