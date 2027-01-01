/**
 * app/lib/reconcile.ts 的單元測試:盤點的輸入判讀、差額方向、補記的 payload。
 */
import {
  UNRECORDED_CATEGORY, parseActual, reconcile, buildUnrecordedExpense, findWalletRow,
} from '../app/lib/reconcile.ts';
import { toMinor } from '../shared/money.ts';
import { group, check, eq, summary } from './_harness.ts';

// ═══════════════════════════════════════════════════════════════
group('[輸入的實際金額]');
{
  const minorOf = (v: number, c: string) => {
    const r = parseActual(v, c);
    return r.ok ? r.minor : r.reason;
  };
  const rejected = (v: number, c: string) => {
    const r = parseActual(v, c);
    return !r.ok && typeof r.reason === 'string' && r.reason.length > 0;
  };

  eq('沒填(null)不罵人', parseActual(null, 'JPY'), { ok: false, reason: null });
  eq('沒填(undefined)', parseActual(undefined, 'JPY'), { ok: false, reason: null });
  eq('NaN 等於沒填', parseActual(Number.NaN, 'JPY'), { ok: false, reason: null });
  eq('0 是合法的', parseActual(0, 'JPY'), { ok: true, minor: 0 });
  check('-0 收成 0', Object.is(minorOf(-0, 'TWD'), 0));
  check('負數擋下', rejected(-1, 'JPY'));
  check('日幣有小數擋下', rejected(100.5, 'JPY'));
  eq('日幣整數', minorOf(6800, 'JPY'), 6800);
  eq('台幣兩位小數', minorOf(1234.56, 'TWD'), 123456);
  eq('0.29 不被浮點誤差誤判', minorOf(0.29, 'TWD'), 29);
  eq('大金額的兩位小數', minorOf(98765432.1, 'TWD'), 9876543210);
  eq('相加出來的 0.1 + 0.2', minorOf(0.1 + 0.2, 'TWD'), 30);
  check('台幣三位小數擋下', rejected(1.005, 'TWD'));
  check('比分還細一點點也擋', rejected(100.001, 'TWD'));
  check('超過 safe integer 擋下', rejected(1e16, 'JPY'));
  check('乘上 100 才超過的也擋', rejected(1e14, 'TWD'));
  check('Infinity 擋下', rejected(Number.POSITIVE_INFINITY, 'JPY'));
}

// ═══════════════════════════════════════════════════════════════
group('[差額與方向]');
{
  eq('實際比較少', reconcile(8800, 8000), { direction: 'short', diffMinor: 800 });
  eq('實際比較多', reconcile(8000, 8800), { direction: 'over', diffMinor: 800 });
  eq('對得上', reconcile(8800, 8800), { direction: 'match', diffMinor: 0 });
  eq('實際 0', reconcile(8800, 0), { direction: 'short', diffMinor: 8800 });
  eq('帳面為負、實際 0', reconcile(-3000, 0), { direction: 'over', diffMinor: 3000 });
  eq('帳面為負、實際有錢', reconcile(-3000, 1000), { direction: 'over', diffMinor: 4000 });
  eq('兩邊都是 0', reconcile(0, 0), { direction: 'match', diffMinor: 0 });

  for (const [book, actual] of [[8800, 0], [15000, 6800], [123456, 29]] as const) {
    eq(`守恆:${book} − 差額 === ${actual}`, book - reconcile(book, actual).diffMinor, actual);
  }
}

// ═══════════════════════════════════════════════════════════════
group('[補記的支出]');
{
  const base = { memberId: 'm1', currency: 'JPY', diffMinor: 800, spentAt: '2026-03-08' };
  eq('個人、現金、固定分類、全額算給自己', buildUnrecordedExpense(base), {
    kind: 'personal',
    description: UNRECORDED_CATEGORY,
    category: UNRECORDED_CATEGORY,
    currency: 'JPY',
    amount: 800,
    payment_method: 'cash',
    spent_at: '2026-03-08',
    payers: [{ member_id: 'm1' }],
    split: { mode: 'exact', amounts: { m1: 800 } },
  });

  const twd = buildUnrecordedExpense({ ...base, currency: 'TWD', diffMinor: 29 });
  eq('台幣送人類單位', [twd.amount, twd.split.amounts.m1], [0.29, 0.29]);
  eq('server 轉回最小單位不走樣', toMinor(twd.amount, 'TWD'), 29);

  for (const diffMinor of [0, -1, 1.5, Number.NaN]) {
    let threw = false;
    try { buildUnrecordedExpense({ ...base, diffMinor }); } catch { threw = true; }
    check(`diffMinor ${diffMinor} 直接丟錯`, threw);
  }
}

// ═══════════════════════════════════════════════════════════════
group('[找錢包]');
{
  const row = {
    currency: 'JPY', exchangedInMinor: 5000, costs: [], cashSpentMinor: 0,
    potContributedMinor: 0, repaidOutMinor: 0, receivedInMinor: 0,
    exchangedOutMinor: 0, remainingMinor: 5000,
  };
  const wallets = [{ memberId: 'm1', name: '民', by_currency: [row] }];

  eq('找得到', findWalletRow(wallets, 'm1', 'JPY')?.remainingMinor, 5000);
  eq('沒有這個人', findWalletRow(wallets, 'm2', 'JPY'), null);
  eq('沒有這個幣別', findWalletRow(wallets, 'm1', 'TWD'), null);
  eq('空陣列', findWalletRow([], 'm1', 'JPY'), null);
  eq('null', findWalletRow(null, 'm1', 'JPY'), null);
  eq('undefined', findWalletRow(undefined, 'm1', 'JPY'), null);
}

process.exit(summary() > 0 ? 1 : 0);
