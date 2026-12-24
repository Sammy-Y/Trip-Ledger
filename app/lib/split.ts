// 相對路徑加 .ts:這個檔案要能被 node --experimental-strip-types 的測試直接 import。
import { splitEqually } from '../../shared/split.ts';

/**
 * 「剩下的平分」:總額 − 已填合計,平分給還沒填(null / undefined)的人。
 *
 * 填 0 是「他不用出」,不是沒填,不會被分到。
 * 已填合計算的是 amounts 的每一格(和 previewShares 一致),不只 memberIds 裡的人。
 * 剩餘比人數少時(1 日圓三個人分)有人會分到 0,合計仍然守恆。
 *
 * @returns 只含被分到的人,單位是最小單位;剩餘 <= 0 或沒有人可分時回 null
 */
export function splitRemainderEqually(input: {
  amountMinor: number;
  amounts: Record<string, number | null>;
  memberIds: string[];
  toMinor: (v: number) => number;
}): Record<string, number> | null {
  const { amountMinor, amounts, memberIds, toMinor } = input;
  const filled = Object.values(amounts).reduce<number>((s, v) => (v == null ? s : s + toMinor(v)), 0);
  const remaining = amountMinor - filled;
  const empty = [...new Set(memberIds)].filter((id) => amounts[id] == null);
  if (!(remaining > 0) || !empty.length) return null;
  return Object.fromEntries(splitEqually(remaining, empty));
}
