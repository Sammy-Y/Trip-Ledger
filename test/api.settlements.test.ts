/**
 * 「取消已還款」的 API 整合測試:GET / DELETE settlements。
 * 打真實 dev server + 真實本機 D1,不 mock。
 *
 *   pnpm dev            # 另一個終端
 *   node --experimental-strip-types test/api.settlements.test.ts [base]
 *
 * 盯的是三件事:取消之後欠款回得來;回合寫的轉帳與公費金流碰不到;
 * 別趟旅程與沒有權限的人一律 404。
 */
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { group, check, eq, summary } from './_harness.ts';
import { loginFixture } from './_session.ts';

const BASE = process.argv[2] || process.env.BASE_URL || '';

async function findBase(): Promise<string | null> {
  const cands = BASE ? [BASE] : ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:3002'];
  for (const b of cands) {
    try {
      const r = await fetch(`${b}/api/trips/__probe__`, { signal: AbortSignal.timeout(3000) });
      if (r.status === 404 || r.ok) return b;
    } catch { /* 試下一個 */ }
  }
  return null;
}

const base = await findBase();
if (!base) {
  console.log('\n⚠ 找不到執行中的 dev server。請先 `pnpm dev`,再重跑這支測試。');
  process.exit(2);
}
console.log(`dev server: ${base}`);

type J = Record<string, any>;
const session = await loginFixture(base, 'settlements');
const { get, post, del } = session;

/** 回合寫的列在任何 API 都拿不到 id,只能直接讀本機 D1(挑法同 api.pot.test.ts)。 */
function d1All<T = J>(sql: string, ...args: string[]): T[] {
  const dir = fileURLToPath(new URL('../.wrangler/state/v3/d1/miniflare-D1DatabaseObject/', import.meta.url));
  const file = readdirSync(dir)
    .filter((n) => n.endsWith('.sqlite') && n !== 'metadata.sqlite')
    .map((n) => ({ n, at: statSync(dir + n).mtimeMs }))
    .sort((a, b) => b.at - a.at)[0]!.n;
  const dbh = new DatabaseSync(dir + file, { readOnly: true });
  try { return dbh.prepare(sql).all(...args) as T[]; }
  finally { dbh.close(); }
}
const rowExists = (id: string) => d1All(`SELECT id FROM settlements WHERE id = ?`, id).length === 1;

type Ctx = { T: string; tripId: string; id: Record<string, string> };

async function mkTrip(label: string, pot?: string): Promise<Ctx> {
  const r = await post('/api/trips', {
    name: `${label} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    base_currency: 'TWD', members: ['民', '喧'], ...(pot ? { pot } : {}),
  });
  eq(`建立旅程(${label})→ 201`, r.status, 201);
  const info = await get(`/api/trips/${r.json.share_token}`);
  const id: Record<string, string> = {};
  for (const m of (info.json.members ?? []) as J[]) id[m.name] = m.id;
  return { T: r.json.share_token, tripId: r.json.id, id };
}

/** 民墊一筆日幣、兩人均分 → 喧欠民一半。 */
async function dinner(c: Ctx, amount: number) {
  const r = await post(`/api/trips/${c.T}/expenses`, {
    kind: 'shared', payment_method: 'cash', spent_at: '2026-03-08', currency: 'JPY',
    description: '晚餐', amount,
    payers: [{ member_id: c.id['民'] }],
    split: { mode: 'equal', members: [c.id['民'], c.id['喧']] },
  });
  eq(`民墊 ¥${amount} → 201`, r.status, 201);
}
const repay = (c: Ctx, amount: number) => post(`/api/trips/${c.T}/settlements`, {
  from_member: c.id['喧'], to_member: c.id['民'], currency: 'JPY', amount_minor: amount,
});
const list = async (c: Ctx) => {
  const r = await get(`/api/trips/${c.T}/settlements`);
  return { status: r.status, rows: (r.json.settlements ?? []) as J[] };
};
const balance = async (c: Ctx) => (await get(`/api/trips/${c.T}/balance`)).json;
const transfers = async (c: Ctx) =>
  (((await balance(c)).by_currency?.JPY?.recorded ?? []) as J[])
    .map((t) => [t.from, t.to, t.amountMinor]);
const remove = (c: Ctx, id: string) => del(`/api/trips/${c.T}/settlements/${id}`);

// ═══════════════════════════════════════════════════════════════
group('[1] 列出與取消');
{
  const c = await mkTrip('S1');
  const none = await list(c);
  eq('沒有還款 → 200 空清單', `${none.status} ${none.rows.length}`, '200 0');

  await dinner(c, 3000);
  const before = await balance(c);
  const a = await repay(c, 500);
  const b = await repay(c, 1000);
  eq('兩筆還款 → 201', [a.status, b.status], [201, 201]);
  eq('還清之後沒有待轉帳', await transfers(c), []);

  const l = await list(c);
  eq('新的排前面', l.rows.map((r) => r.id), [b.json.id, a.json.id]);
  eq('欄位', Object.keys(l.rows[0]!).sort(),
    ['amount_minor', 'currency', 'from_member', 'id', 'note', 'settled_at', 'to_member']);
  eq('內容', [l.rows[1]!.from_member, l.rows[1]!.to_member, l.rows[1]!.currency, l.rows[1]!.amount_minor],
    [c.id['喧'], c.id['民'], 'JPY', 500]);

  const d = await remove(c, a.json.id);
  eq('取消 ¥500 → 200 { ok: true }', [d.status, d.json], [200, { ok: true }]);
  eq('欠款回來 ¥500', await transfers(c), [[c.id['喧'], c.id['民'], 500]]);
  eq('再取消 ¥1,000 → 200', (await remove(c, b.json.id)).status, 200);
  const after = await balance(c);
  eq('balance 恢復到還款前', after.by_currency, before.by_currency);
  eq('清單空了', (await list(c)).rows.length, 0);

  eq('重複刪除 → 404', (await remove(c, a.json.id)).status, 404);
  eq('不存在的 id → 404', (await remove(c, 'nope-nope')).status, 404);
}

// ═══════════════════════════════════════════════════════════════
group('[2] 結算回合寫的轉帳:不列出、刪不掉');
{
  const c = await mkTrip('S2');
  await dinner(c, 3000);
  const round = await post(`/api/trips/${c.T}/rounds`, { currency: 'JPY' });
  eq('關回合 → 201', round.status, 201);
  const written = d1All<{ id: string }>(`SELECT id FROM settlements WHERE round_id = ?`, round.json.id);
  eq('回合寫了一筆', written.length, 1);
  eq('不在清單裡', (await list(c)).rows.length, 0);
  eq('刪它 → 404', (await remove(c, written[0]!.id)).status, 404);
  check('那一列還在', rowExists(written[0]!.id));
}

// ═══════════════════════════════════════════════════════════════
group('[3] 公費金流:不列出、刪不掉');
{
  const c = await mkTrip('S3', '公費');
  const moveIn = await post(`/api/trips/${c.T}/pot/moves`, {
    direction: 'in', currency: 'JPY', entries: [{ member_id: c.id['民'], amount_minor: 5000 }],
  });
  eq('投入公費 → 201', moveIn.status, 201);
  eq('公費退還 → 201', (await post(`/api/trips/${c.T}/pot/moves`, {
    direction: 'out', currency: 'JPY', entries: [{ member_id: c.id['民'], amount_minor: 1000 }],
  })).status, 201);
  // /settlements 也寫得出公費金流,一樣不算人對人還款
  eq('從 settlements 投入公費 → 201', (await post(`/api/trips/${c.T}/settlements`, {
    from_member: c.id['喧'], to_member: c.id['公費'], currency: 'JPY', amount_minor: 2000,
  })).status, 201);

  eq('清單是空的', (await list(c)).rows.length, 0);
  const moves = ((await get(`/api/trips/${c.T}/pot/moves`)).json.moves ?? []) as J[];
  eq('公費清單有三筆', moves.length, 3);
  const codes = [];
  for (const m of moves) codes.push((await remove(c, m.id)).status);
  eq('三筆都刪不掉 → 404', codes, [404, 404, 404]);
  eq('三列都還在', moves.filter((m) => rowExists(m.id)).length, 3);
}

// ═══════════════════════════════════════════════════════════════
group('[4] 跨旅程與權限');
{
  const a = await mkTrip('S4a');
  const b = await mkTrip('S4b');
  await dinner(a, 3000);
  const r = await repay(a, 1500);
  eq('A 趟還款 → 201', r.status, 201);

  eq('用 B 趟的網址刪 A 的 id → 404', (await remove(b, r.json.id)).status, 404);
  eq('B 趟清單看不到', (await list(b)).rows.length, 0);

  const stranger = await loginFixture(base, 'settlements-stranger');
  // 用 trip id 而不是 share_token:持有 token 本身就是權限
  eq('別的帳號列出 → 404', (await stranger.get(`/api/trips/${a.tripId}/settlements`)).status, 404);
  eq('別的帳號刪除 → 404',
    (await stranger.del(`/api/trips/${a.tripId}/settlements/${r.json.id}`)).status, 404);
  const anon = await fetch(`${base}/api/trips/${a.tripId}/settlements/${r.json.id}`, { method: 'DELETE' });
  eq('沒有 session 刪除 → 404', anon.status, 404);
  check('那一列還在', rowExists(r.json.id));
}

// ═══════════════════════════════════════════════════════════════
group('[5] 還款之後又關了一輪,再取消那筆還款');
{
  const c = await mkTrip('S5');
  await dinner(c, 3000);
  const manual = await repay(c, 500);
  const round = await post(`/api/trips/${c.T}/rounds`, { currency: 'JPY' });
  eq('關回合 → 201', round.status, 201);
  eq('回合只寫剩下的 ¥1,000', round.json.recorded.map((t: J) => t.amountMinor), [1000]);

  eq('取消手動那筆 → 200', (await remove(c, manual.json.id)).status, 200);
  eq('只有沒付的 ¥500 回來', await transfers(c), [[c.id['喧'], c.id['民'], 500]]);
  eq('回合寫的那筆沒動',
    d1All(`SELECT amount_minor FROM settlements WHERE round_id = ?`, round.json.id), [{ amount_minor: 1000 }]);

  const again = await post(`/api/trips/${c.T}/rounds`, { currency: 'JPY' });
  eq('沒有新明細也能再結一輪', [again.status, again.json.item_count], [201, 0]);
  eq('結完又歸零', await transfers(c), []);

  eq('撤銷第一輪 → 200', (await del(`/api/trips/${c.T}/rounds/${round.json.id}`)).status, 200);
  eq('欠的是第一輪那 ¥1,000', await transfers(c), [[c.id['喧'], c.id['民'], 1000]]);
}

process.exit(summary() ? 1 : 0);
