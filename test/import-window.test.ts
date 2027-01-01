/**
 * import-excel 的分批窗口:第一批 + 它印出的各批,每一列恰好匯一次。
 *
 *   node --experimental-strip-types test/import-window.test.ts
 */
import { group, check, eq, summary } from './_harness.ts';
// @ts-ignore —— .mjs 腳本沒有型別宣告
import { importWindow } from '../scripts/import-window.mjs';

const trip = { tripStart: '2026-03-08', tripEnd: '2026-03-13' };
type W = { from?: string; until?: string };
const win = (w: W) => importWindow({ from: w.from ?? null, until: w.until ?? null, ...trip });

const rows: Array<[string | null, string?]> = [
  [null, 'pre'], [null, 'wrap'],
  ...['08', '09', '10', '11', '12', '13'].map((d): [string] => [`2026-03-${d}`]),
];
const days = ['06', '07', '08', '09', '10', '11', '12', '13', '14', '15'].map((d) => `2026-03-${d}`);

group('[規則] pre 跟第一天走,wrap 跟最後一天走');
eq('不限:全部都匯', rows.filter(([d, s]) => !win({}).includes(d, s)).length, 0);
eq('不限:沒有剩下的批次', win({}).rest, []);
eq('--from 之前印 --until', win({ from: '2026-03-10' }).rest, [{ until: '2026-03-09' }]);
eq('--until 之後印 --from', win({ until: '2026-03-09' }).rest, [{ from: '2026-03-10' }]);
eq('兩個都給就印兩條', win({ from: '2026-03-10', until: '2026-03-11' }).rest,
  [{ until: '2026-03-09' }, { from: '2026-03-12' }]);
eq('--from 就是第一天:前面沒有東西', win({ from: '2026-03-08' }).rest, []);
eq('整個在旅程之後的窗口不含 wrap', win({ from: '2026-03-14' }).includes(null, 'wrap'), false);
eq('整個在旅程之前的窗口不含 pre', win({ until: '2026-03-07' }).includes(null, 'pre'), false);

group('[分批] 第一批 + 印出的各批 = 每一列恰好一次(所有 from/until 組合)');
const bad: string[] = [];
let combos = 0;
for (const from of [undefined, ...days]) {
  for (const until of [undefined, ...days]) {
    if (from && until && from > until) continue;
    combos++;
    const first: W = { from, until };
    const batches = [win(first), ...(win(first).rest as W[]).map(win)];
    for (const [date, stage] of rows) {
      const n = batches.filter((b) => b.includes(date, stage)).length;
      if (n !== 1) bad.push(`from=${from} until=${until} ${date ?? stage} 匯了 ${n} 次`);
    }
  }
}
check(`${combos} 種窗口都不重不漏`, bad.length === 0, bad.slice(0, 3).join(' ;; '));

group('[輸入] 會讓兩批重疊的參數直接拒絕');
for (const w of [{ from: '2026-03-12', until: '2026-03-09' }, { from: '3/10' }, { until: '2026-02-30' }]) {
  let threw = false;
  try { win(w); } catch { threw = true; }
  check(`拒絕 ${JSON.stringify(w)}`, threw);
}

process.exit(summary() > 0 ? 1 : 0);
