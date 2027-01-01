/**
 * app/lib 純函式的單元測試:日期、佔位說明、剩下的平分、結算確認框的快照。
 */
import { toLocalDate, todayLocal, yesterdayLocal } from '../app/lib/date.ts';
import { placeholderDescription, isPlaceholderDescription } from '../app/lib/expense.ts';
import { splitRemainderEqually } from '../app/lib/split.ts';
import { recordedTransfers, roundFingerprint } from '../app/lib/confirm-snapshot.ts';
import { toMinor } from '../shared/money.ts';
import { group, check, eq, summary } from './_harness.ts';

// ═══════════════════════════════════════════════════════════════
group('[日期] 裝置時區的曆日');

process.env.TZ = 'Asia/Taipei';
eq('清晨仍是當地的今天(UTC 是前一天)', todayLocal(new Date(2026, 2, 8, 0, 30)), '2026-03-08');
eq('補零', toLocalDate(new Date(2026, 0, 5, 12)), '2026-01-05');
eq('昨天:一般跨日', yesterdayLocal(new Date(2026, 2, 8, 0, 0)), '2026-03-07');
eq('昨天:跨月', yesterdayLocal(new Date(2026, 4, 1, 9)), '2026-04-30');
eq('昨天:閏年的 3/1', yesterdayLocal(new Date(2028, 2, 1, 9)), '2028-02-29');
eq('昨天:跨年', yesterdayLocal(new Date(2027, 0, 1, 0, 5)), '2026-12-31');
{
  const now = new Date(2026, 2, 8, 0, 0);
  const before = now.getTime();
  yesterdayLocal(now);
  eq('不改傳進來的 Date', now.getTime(), before);
}
// 2026-03-08 紐約切日光節約,那天只有 23 小時:減 24 小時會跳到 3/7
process.env.TZ = 'America/New_York';
eq('昨天:日光節約隔天清晨', yesterdayLocal(new Date(2026, 2, 9, 0, 30)), '2026-03-08');
process.env.TZ = 'Asia/Taipei';

// ═══════════════════════════════════════════════════════════════
group('[佔位說明]');
{
  const at = new Date(2026, 2, 8, 9, 5);
  eq('有分類用分類名', placeholderDescription('餐飲', at), '餐飲');
  eq('分類前後空白去掉', placeholderDescription(' 交通 ', at), '交通');
  eq('沒分類用時間', placeholderDescription('', at), '未命名 09:05');
  eq('全空白的分類等於沒有', placeholderDescription('   ', at), '未命名 09:05');
  eq('午夜是 00:00', placeholderDescription('', new Date(2026, 2, 8, 0, 0)), '未命名 00:00');
  check('認得自己補的', isPlaceholderDescription(placeholderDescription('', at)));
  check('分類名不算', !isPlaceholderDescription('餐飲'));
  check('使用者寫的「未命名」不算', !isPlaceholderDescription('未命名'));
  check('後面多了字不算', !isPlaceholderDescription('未命名 09:05 拉麵'));
  check('不是時間不算', !isPlaceholderDescription('未命名 99:99'));
}

// ═══════════════════════════════════════════════════════════════
group('[剩下的平分]');
{
  const jpy = (v: number) => toMinor(v, 'JPY');
  const twd = (v: number) => toMinor(v, 'TWD');
  const sum = (o: Record<string, number> | null) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
  const run = (amountMinor: number, amounts: Record<string, number | null>, memberIds: string[], f = jpy) =>
    splitRemainderEqually({ amountMinor, amounts, memberIds, toMinor: f });

  eq('一人點 800,其餘兩人平分', run(3000, { a: 800, b: null }, ['a', 'b', 'c']), { b: 1100, c: 1100 });

  const odd = run(1000, {}, ['c', 'a', 'b']);
  eq('除不盡:餘數照 id 順序給', odd, { a: 334, b: 333, c: 333 });
  eq('除不盡也守恆', sum(odd), 1000);

  eq('填 0 的人不算沒填', run(900, { a: 0 }, ['a', 'b', 'c']), { b: 450, c: 450 });
  eq('null 和沒有這個 key 一樣', run(900, { a: null }, ['a', 'b']), { a: 450, b: 450 });
  eq('全部填了(含 0)→ null', run(900, { a: 0, b: 500 }, ['a', 'b']), null);
  eq('剛好分完 → null', run(900, { a: 900 }, ['a', 'b']), null);
  eq('超過總額 → null', run(900, { a: 1000 }, ['a', 'b']), null);
  eq('沒有人可分 → null', run(900, {}, []), null);
  eq('金額是 0 → null', run(0, {}, ['a']), null);

  eq('不在名單裡的已填金額也要扣', run(1000, { x: 400 }, ['a', 'b']), { a: 300, b: 300 });
  eq('重複的 id 只分一次', run(100, {}, ['a', 'a', 'b']), { a: 50, b: 50 });
  eq('剩 1 日圓三個人分:有人是 0,合計不變', run(1, {}, ['a', 'b', 'c']), { a: 1, b: 0, c: 0 });

  const t = run(twd(100), { a: 33.33 }, ['a', 'b', 'c'], twd);
  eq('TWD 兩位小數', t, { b: 3334, c: 3333 });
  eq('TWD 守恆', sum(t) + twd(33.33), twd(100));
  eq('TWD 浮點誤差不生錢(0.1 + 0.2)', run(twd(1), { a: 0.1, b: 0.2 }, ['a', 'b', 'c'], twd), { c: 70 });
}

// ═══════════════════════════════════════════════════════════════
group('[確認框快照] 可以記下來的轉帳');
{
  type Bucket = NonNullable<Parameters<typeof recordedTransfers>[0]>;
  const ab = { from: 'a', to: 'b', amountMinor: 100 };
  const toPot = { from: 'a', to: 'pot', amountMinor: 200 };
  const fromPot = { from: 'pot', to: 'b', amountMinor: 300 };
  const transfers = [ab, toPot, fromPot];
  const bucket = (o: object) => o as Bucket;

  const cd = { from: 'c', to: 'd', amountMinor: 5 };
  eq('有 recorded 直接用它', recordedTransfers(bucket({ transfers, recorded: [cd] }), 'pot'), [cd]);
  eq('recorded 是空的也照用,不退回 transfers', recordedTransfers(bucket({ transfers, recorded: [] }), 'pot'), []);
  eq('沒有 recorded:濾掉任一端是公費的', recordedTransfers(bucket({ transfers }), 'pot'), [ab]);
  eq('potId 是 null:全部保留', recordedTransfers(bucket({ transfers }), null), transfers);
  eq('bucket 是 undefined', recordedTransfers(undefined, 'pot'), []);
}

// ═══════════════════════════════════════════════════════════════
group('[確認框快照] 回合內容指紋');
{
  type Block = Parameters<typeof roundFingerprint>[0];
  const ab = { from: 'a', to: 'b', amountMinor: 100 };
  const cb = { from: 'c', to: 'b', amountMinor: 200 };
  const fp = (o: object = {}) =>
    roundFingerprint({ seq: 1, item_count: 3, blocked_reason: null, recorded: [ab, cb], ...o } as unknown as Block);
  const base = fp();

  eq('同樣內容指紋相同', fp(), base);
  eq('對轉帳順序不敏感', fp({ recorded: [cb, ab] }), base);
  check('總額相同但分法不同 → 指紋不同',
    fp({ recorded: [{ ...ab, amountMinor: 150 }, { ...cb, amountMinor: 150 }] }) !== base);
  check('金額相同但換人付 → 指紋不同', fp({ recorded: [{ ...ab, from: 'd' }, cb] }) !== base);
  check('seq 改變 → 指紋不同', fp({ seq: 2 }) !== base);
  check('item_count 改變 → 指紋不同', fp({ item_count: 4 }) !== base);
  check('blocked_reason 改變 → 指紋不同', fp({ blocked_reason: 'x' }) !== base);
  eq('recorded 缺漏不丟例外,等同空的', fp({ recorded: undefined }), fp({ recorded: [] }));
}

process.exit(summary() ? 1 : 0);
