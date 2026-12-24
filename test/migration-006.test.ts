/**
 * migrations/006:push_subscriptions 改成 UNIQUE(trip_id, endpoint)。
 *
 *   node --experimental-strip-types test/migration-006.test.ts
 *
 * raw.exec 和 wrangler --file 一樣:逐句執行,第一個錯就停。
 */
import { readFileSync } from 'node:fs';
import { group, check, eq, summary } from './_harness.ts';
import { openD1, schemaSql } from './_d1.ts';

const migration = readFileSync(new URL('../migrations/006-push-multi-trip.sql', import.meta.url), 'utf8');

// 006 之前的樣子:沒有 push_notices,endpoint 全域唯一
const OLD_PUSH = `CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`;
const oldSchema = schemaSql()
  .replace(/CREATE TABLE IF NOT EXISTS push_subscriptions[\s\S]*?\n\);/, OLD_PUSH)
  .replace(/CREATE TABLE IF NOT EXISTS push_notices[\s\S]*?\n\);/, '');

type Raw = ReturnType<typeof openD1>['raw'];
const seed = (raw: Raw) => raw.exec(`
  INSERT INTO trips (id, name, share_token) VALUES ('t1','京都','k1'), ('t2','東京','k2');
  INSERT INTO reservations (id, trip_id, name) VALUES ('r1','t1','空蟬亭');
  INSERT INTO push_subscriptions (id, trip_id, endpoint, p256dh, auth, created_at)
    VALUES ('s1','t1','https://push.example.com/a','p','a','2026-01-02 03:04:05');`);

/** 回傳錯誤訊息;成功是空字串。 */
const apply = (raw: Raw, sql: string) => {
  try { raw.exec(sql); return ''; } catch (e) { return String((e as Error).message); }
};
const second = (raw: Raw, trip: string) => apply(raw,
  `INSERT INTO push_subscriptions (id, trip_id, endpoint, p256dh, auth)
   VALUES ('s-${trip}','${trip}','https://push.example.com/a','p','a')`);
const rows = (raw: Raw, sql: string) => raw.prepare(sql).all().map((r) => ({ ...(r as object) }));

function verify(raw: Raw) {
  eq('舊訂閱原封不動', rows(raw, `SELECT * FROM push_subscriptions WHERE id = 's1'`), [{
    id: 's1', trip_id: 't1', endpoint: 'https://push.example.com/a', p256dh: 'p', auth: 'a',
    created_at: '2026-01-02 03:04:05',
  }]);
  eq('同一個 endpoint 可以訂第二趟', second(raw, 't2'), '');
  check('同一趟不能重複', second(raw, 't1').includes('UNIQUE'));
  eq('外鍵完整', rows(raw, 'PRAGMA foreign_key_check'), []);
  check('重跑在第一句就停(migrate.mjs 認得的訊息)', apply(raw, migration).includes('already exists'));
  eq('重跑沒有動到資料', rows(raw, 'SELECT id FROM push_subscriptions ORDER BY id'), [{ id: 's-t2' }, { id: 's1' }]);
  raw.exec(`INSERT INTO push_notices (subscription_id, reservation_id, created_at) VALUES ('s1','r1','x')`);
  raw.exec(`DELETE FROM push_subscriptions WHERE id = 's1'`);
  eq('訂閱刪掉,通知跟著刪', rows(raw, 'SELECT * FROM push_notices'), []);
}

group('[舊資料庫] 套用 006');
{
  const { raw } = openD1(oldSchema);
  seed(raw);
  check('套用前:第二趟會撞 UNIQUE', second(raw, 't2').includes('UNIQUE'));
  eq('套用成功', apply(raw, migration), '');
  verify(raw);
}

group('[舊資料庫] 先跑過 db:init 才 migrate');
{
  const { raw } = openD1(oldSchema);
  seed(raw);
  raw.exec(schemaSql());
  eq('照樣套用', apply(raw, migration), '');
  verify(raw);
}

group('[全新資料庫] schema.sql 建好後再跑');
{
  const { raw } = openD1();
  seed(raw);
  raw.exec(`INSERT INTO push_notices (subscription_id, reservation_id, created_at) VALUES ('s1','r1','x')`);
  eq('套用成功', apply(raw, migration), '');
  eq('既有的通知紀錄還在', rows(raw, 'SELECT subscription_id, reservation_id FROM push_notices'),
    [{ subscription_id: 's1', reservation_id: 'r1' }]);
  raw.exec('DELETE FROM push_notices');
  verify(raw);
}

process.exit(summary() > 0 ? 1 : 0);
