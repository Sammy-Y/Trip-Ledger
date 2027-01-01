/**
 * 盤點校正:把「實際手上有多少」和帳面對起來。issue #8
 *
 * 只有「實際比較少」會自動記帳(補一筆個人現金支出)。實際比較多代表有換匯或
 * 收到的錢沒記 —— 那需要匯率或對象,這裡猜不出來,所以不自動生錢。
 */
// 相對路徑加 .ts:這個檔案要能被 node --experimental-strip-types 的測試直接 import。
import { EXPONENT, fromMinor } from '../../shared/money.ts';
import type { WalletCurrency, WalletSummary } from '~~/shared/types';

export const UNRECORDED_CATEGORY = '沒記到的花費';

export type ParsedActual =
  | { ok: true; minor: number }
  /** reason 是 null = 還沒填,畫面不用提示 */
  | { ok: false; reason: string | null };

/** 使用者填的「實際手上有多少」(人類單位)→ 最小單位。 */
export function parseActual(amount: number | null | undefined, currency: string): ParsedActual {
  if (amount == null || Number.isNaN(amount)) return { ok: false, reason: null };
  if (amount < 0) return { ok: false, reason: '手上的現金不會是負的,最少就是 0' };
  const exponent = EXPONENT[currency] ?? 2;
  const scaled = amount * 10 ** exponent;
  const minor = Math.round(scaled);
  if (!Number.isSafeInteger(minor)) return { ok: false, reason: '這個數字太大了,請再確認一下' };
  // 0.29 * 100 = 28.999999999999996:容許浮點誤差,但不能讓多出來的位數被默默四捨五入掉
  if (Math.abs(scaled - minor) > Math.max(1e-7, scaled * Number.EPSILON * 4)) {
    return {
      ok: false,
      reason: exponent === 0 ? '這個幣別沒有小數,請填整數' : `小數最多 ${exponent} 位`,
    };
  }
  return { ok: true, minor: minor + 0 }; // + 0:把 -0 收成 0
}

/**
 * short = 實際比帳面少(有花費沒記);over = 實際比帳面多。
 * 帳面可能是負的(提過款沒記),diffMinor 仍然是非負的差距。
 */
export function reconcile(
  bookMinor: number,
  actualMinor: number,
): { direction: 'short' | 'over' | 'match'; diffMinor: number } {
  const delta = actualMinor - bookMinor;
  return {
    direction: delta < 0 ? 'short' : delta > 0 ? 'over' : 'match',
    diffMinor: Math.abs(delta),
  };
}

/**
 * 補記「沒記到的花費」要送給 POST /expenses 的內容,形狀和表單送出的個人現金支出一樣。
 * 不送 fx_markup_pct:讓 server 套現金的預設值。
 */
export function buildUnrecordedExpense(input: {
  memberId: string;
  currency: string;
  diffMinor: number;
  spentAt: string;
}) {
  const { memberId, currency, diffMinor, spentAt } = input;
  if (!Number.isSafeInteger(diffMinor) || diffMinor <= 0) {
    throw new Error(`diffMinor 必須是正整數,收到 ${diffMinor}`);
  }
  const amount = fromMinor(diffMinor, currency);
  return {
    kind: 'personal' as const,
    description: UNRECORDED_CATEGORY,
    category: UNRECORDED_CATEGORY,
    currency,
    amount, // 人類單位,server 自己轉最小單位
    payment_method: 'cash' as const,
    spent_at: spentAt,
    payers: [{ member_id: memberId }], // 不帶 amount = 全額
    split: { mode: 'exact' as const, amounts: { [memberId]: amount } },
  };
}

/** 某人某幣別的錢包;沒有就是 null(錢包不存在,不是剩 0)。 */
export function findWalletRow(
  wallets: WalletSummary[] | null | undefined,
  memberId: string,
  currency: string,
): WalletCurrency | null {
  const wallet = wallets?.find((w) => w.memberId === memberId);
  return wallet?.by_currency.find((c) => c.currency === currency) ?? null;
}
