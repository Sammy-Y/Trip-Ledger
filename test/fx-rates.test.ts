/**
 * rateOn(直接 / 交叉匯率)與 backfillMissingRates。跑的是真的 schema.sql(見 _d1.ts)。
 *   node --experimental-strip-types test/fx-rates.test.ts
 */
import { group, check, eq, summary } from './_harness.ts';
import { openD1 } from './_d1.ts';

const { rateOn, backfillMissingRates } = await import('../server/utils/fx.ts');

function setup() {
  const { d1, raw } = openD1();
  // 只有 TWD / JPY 是內建的;USD 拿來測兩條腿,XXX 是永遠解不掉的幣別
  raw.exec(`INSERT INTO currencies (code, exponent, label) VALUES ('USD', 2, '美金'), ('XXX', 2, '無匯率')`);
  const rate = (date: string, base: string, cur: string, r: number) => raw.prepare(
    `INSERT INTO fx_rates (rate_date, base, currency, rate, source) VALUES (?,?,?,?,'src')`,
  ).run(date, base, cur, r);
  return { d1, raw, rate };
}

group('[直接匯率] 行為照舊');
{
  const { d1, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  rate('2026-03-05', 'TWD', 'JPY', 0.25);
  eq('當日或之前最近', await rateOn(d1, 'TWD', 'JPY', '2026-03-04'),
    { rate: 0.2, date: '2026-03-01', source: 'src', approximate: false });
  eq('比最早還早 → fallback', await rateOn(d1, 'TWD', 'JPY', '2026-02-01'),
    { rate: 0.2, date: '2026-03-01', source: 'src (fallback:earliest)', approximate: true });
  eq('同幣別 identity', (await rateOn(d1, 'JPY', 'JPY', '2026-03-04'))?.rate, 1);
  eq('完全沒有 → null', await rateOn(d1, 'TWD', 'USD', '2026-03-04'), null);
}

group('[交叉匯率] 本位幣不是 pivot');
{
  const { d1, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  rate('2026-03-05', 'TWD', 'JPY', 0.25);
  eq('JPY 本位記 TWD = 1 / rate_TWD(JPY)', await rateOn(d1, 'JPY', 'TWD', '2026-03-04'),
    { rate: 5, date: '2026-03-01', source: 'src (cross:TWD)', approximate: false });
  eq('比最早還早 → 仍帶 fallback 字樣', await rateOn(d1, 'JPY', 'TWD', '2026-02-01'),
    { rate: 5, date: '2026-03-01', source: 'src (cross:TWD) (fallback:earliest)', approximate: true });
  eq('沒有任何一腿 → null', await rateOn(d1, 'JPY', 'USD', '2026-03-04'), null);
}
{
  const { d1, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  rate('2026-03-01', 'TWD', 'USD', 30);
  rate('2026-03-02', 'TWD', 'USD', 32);   // 這天沒有 JPY,不能拿來和 3/1 的 JPY 湊
  rate('2026-03-03', 'TWD', 'JPY', 0.25); // 這天沒有 USD
  eq('兩條腿取同一天(3/1),不混用', await rateOn(d1, 'JPY', 'USD', '2026-03-04'),
    { rate: 150, date: '2026-03-01', source: 'src (cross:TWD)', approximate: false });
  eq('比共同日還早 → 最早的共同日', (await rateOn(d1, 'JPY', 'USD', '2026-01-01'))?.approximate, true);
  eq('pivot 可指定', (await rateOn(d1, 'JPY', 'USD', '2026-03-04', 'EUR')), null);
}
{
  const { d1, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  rate('2026-03-02', 'TWD', 'USD', 30);
  eq('兩腿從來沒有同一天 → null', await rateOn(d1, 'JPY', 'USD', '2026-03-04'), null);
}
{
  const { d1, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  rate('2026-03-03', 'JPY', 'TWD', 4.9);
  eq('有直接匯率(就算只能 fallback)就不推導',
    (await rateOn(d1, 'JPY', 'TWD', '2026-03-02'))?.rate, 4.9);
}

group('[backfill] 解不掉的列不能佔住 LIMIT 500 的窗口');
{
  const { d1, raw, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  raw.exec(`INSERT INTO trips (id, name, base_currency, share_token) VALUES ('t','t','TWD','a'), ('j','j','JPY','b')`);
  const ins = raw.prepare(
    `INSERT INTO expenses (id, trip_id, kind, description, currency, amount_minor, spent_at, created_at, fx_rate)
     VALUES (?,?,'shared','x',?,100,'2026-03-08',?,?)`);
  for (let i = 0; i < 520; i++) ins.run(`bad${i}`, 't', 'XXX', '2020-01-01 00:00:00', null);
  ins.run('direct', 't', 'JPY', '2026-03-08 00:00:00', null);
  ins.run('cross', 'j', 'TWD', '2026-03-08 00:00:00', null);
  ins.run('identity', 'j', 'JPY', '2026-03-08 00:00:00', null);
  ins.run('kept', 't', 'JPY', '2026-03-08 00:00:00', 0.111);

  eq('解得掉的都補上,unresolved = 仍沒有匯率的筆數',
    await backfillMissingRates(d1), { updated: 3, unresolved: 520 });
  const get = (id: string) => (raw.prepare('SELECT fx_rate FROM expenses WHERE id = ?').get(id) as any).fx_rate;
  eq('直接匯率', get('direct'), 0.2);
  eq('交叉匯率', get('cross'), 5);
  eq('本位幣', get('identity'), 1);
  eq('既有匯率不改寫', get('kept'), 0.111);
  eq('再跑一次', await backfillMissingRates(d1), { updated: 0, unresolved: 520 });
}
group('[backfill] 兩條腿的列(JPY 本位記 USD)');
{
  const { d1, raw, rate } = setup();
  raw.exec(`INSERT INTO currencies (code, exponent, label) VALUES ('EUR', 2, '歐元')`);
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  rate('2026-03-01', 'TWD', 'USD', 30);
  rate('2026-03-02', 'TWD', 'EUR', 34);   // EUR 和 JPY 從來沒有同一天
  raw.exec(`INSERT INTO trips (id, name, base_currency, share_token) VALUES ('j','j','JPY','b')`);
  const ins = raw.prepare(
    `INSERT INTO expenses (id, trip_id, kind, description, currency, amount_minor, spent_at)
     VALUES (?,'j','shared','x',?,100,'2026-03-08')`);
  ins.run('usd', 'USD');
  ins.run('eur', 'EUR');
  eq('同日才補', await backfillMissingRates(d1), { updated: 1, unresolved: 1 });
  const get = (id: string) => (raw.prepare('SELECT fx_rate FROM expenses WHERE id = ?').get(id) as any).fx_rate;
  eq('rate(USD)/rate(JPY)', get('usd'), 150);
  eq('沒有共同日 → 仍是 NULL', get('eur'), null);
}

group('[backfill] 讀出之後、寫入之前被改過的列不能蓋掉');
{
  const { d1, raw, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  raw.exec(`INSERT INTO trips (id, name, base_currency, share_token) VALUES ('t','t','TWD','a')`);
  const ins = raw.prepare(
    `INSERT INTO expenses (id, trip_id, kind, description, currency, amount_minor, spent_at)
     VALUES (?,'t','shared','x','JPY',100,'2026-03-08')`);
  for (const id of ['rated', 'currency', 'date', 'untouched']) ins.run(id);
  const batch = d1.batch.bind(d1);
  (d1 as any).batch = (stmts: any) => {
    // 模擬同時間的 PATCH
    raw.exec(`UPDATE expenses SET currency = 'USD', fx_rate = 30 WHERE id = 'rated'`);
    raw.exec(`UPDATE expenses SET currency = 'USD' WHERE id = 'currency'`);
    raw.exec(`UPDATE expenses SET spent_at = '2026-02-01' WHERE id = 'date'`);
    return batch(stmts);
  };
  eq('updated 只算真的寫進去的', await backfillMissingRates(d1), { updated: 1, unresolved: 2 });
  const get = (id: string) => (raw.prepare('SELECT fx_rate FROM expenses WHERE id = ?').get(id) as any).fx_rate;
  eq('已有匯率的不蓋掉', get('rated'), 30);
  eq('改了幣別的不寫', get('currency'), null);
  eq('改了日期的不寫', get('date'), null);
  eq('沒動的照補', get('untouched'), 0.2);
}

group('[backfill] 一次查的組合數有上限,超出的下次補');
{
  const { d1, raw, rate } = setup();
  rate('2026-03-01', 'TWD', 'JPY', 0.2);
  raw.exec(`INSERT INTO trips (id, name, base_currency, share_token) VALUES ('j','j','JPY','b')`);
  const ins = raw.prepare(
    `INSERT INTO expenses (id, trip_id, kind, description, currency, amount_minor, spent_at, created_at)
     VALUES (?,'j','shared','x','TWD',100,?,?)`);
  // 120 個不同日期,全部早於最早的匯率 → 每組都走到最多查詢的那條路
  const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
  for (let i = 0; i < 120; i++) ins.run(`d${i}`, day(i), '2026-01-01 00:00:00');
  // 同一天不同時間,排在最後面:和第一組同一個 key,不佔新的名額
  ins.run('same-day', `${day(0)}T23:59`, '2026-01-02 00:00:00');

  const prepare = d1.prepare.bind(d1);
  let queries = 0;
  (d1 as any).prepare = (sql: string) => {
    const count = (o: any): any => ({
      ...o,
      bind: (...a: any[]) => count(o.bind(...a)),
      all: () => { queries++; return o.all(); },
      first: () => { queries++; return o.first(); },
    });
    return count(prepare(sql)); // UPDATE 走 batch,整批另算一次,不在這裡數
  };
  eq('一次做 100 組', await backfillMissingRates(d1), { updated: 101, unresolved: 20 });
  check(`查詢數 ${queries} 不超過 4 × 100 + 撈列與計數`, queries <= 402);
  eq('下次補完', await backfillMissingRates(d1), { updated: 20, unresolved: 0 });
}
check('跑完', true);

process.exit(summary() > 0 ? 1 : 0);
