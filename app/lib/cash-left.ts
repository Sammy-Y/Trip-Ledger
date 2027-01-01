/**
 * 記完現金支出後,toast 上那句「現金還剩多少」。issue #8
 */
// 相對路徑加 .ts:這個檔案要能被 node --experimental-strip-types 的測試直接 import。
import { formatMoney } from '../../shared/money.ts';
import type { WalletCurrency } from '~~/shared/types';

/**
 * 這筆支出動到了誰手上的現金。
 * 不是現金、或多人合付(一句話講不完誰剩多少)就回 null。
 */
export function cashPayerOf(payload: Record<string, unknown>): string | null {
  if (payload.payment_method !== 'cash') return null;
  const payers = payload.payers as Array<{ member_id: string }> | undefined;
  return payers?.length === 1 ? payers[0]!.member_id : null;
}

export function cashLeftText(input: {
  row: WalletCurrency;
  name: string;
  isMe: boolean;
}): { text: string; negative: boolean } {
  const { row, name, isMe } = input;
  const who = isMe ? '' : `${name}的`;
  const left = row.remainingMinor;
  if (left >= 0) {
    return { text: `${who}現金還剩 ${formatMoney(left, row.currency)}`, negative: false };
  }
  // 負號放在幣別符號前面,和 <UiMoney> 一致(formatMoney 直接吃負數會印成 JP¥-500)。
  // \u2060 讓負號和金額不會被拆成兩行 —— 拆開的話第二行看起來像正的
  return {
    text: `${who}現金變成 -\u2060${formatMoney(-left, row.currency)} 了,可能有換匯或提款還沒記`,
    negative: true,
  };
}
