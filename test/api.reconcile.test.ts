/**
 * 盤點校正的 API 整合測試。打真實 dev server + 真實本機 D1,不 mock。
 *
 *   pnpm dev              # 另一個終端
 *   pnpm test:reconcile
 *
 * 守的事:盤點補記用的是 app/lib/reconcile.ts 產生的 payload(和畫面同一份),
 * 記完之後帳面剩餘 = 輸入的實際金額,而且誰欠誰、公費、結算一個字都不變。
 */
import { group, check, eq, summary } from './_harness.ts';
import { loginFixture } from './_session.ts';
import {
  UNRECORDED_CATEGORY, parseActual, reconcile, buildUnrecordedExpense, findWalletRow,
} from '../app/lib/reconcile.ts';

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
const session = await loginFixture(base, 'reconcile');
const req = session.req;
const get = (p: string) => req('GET', p);
const post = (p: string, b?: unknown) => req('POST', p, b);

await post('/api/admin/sync-rates');

// ═══════════════════════════════════════════════════════════════
// 共用小工具
// ═══════════════════════════════════════════════════════════════
type Ctx = { T: string; tripId: string; id: Record<string, string> };

async function mkTrip(label: string, members: string[], pot?: string, baseCurrency = 'TWD'): Promise<Ctx> {
  const r = await post('/api/trips', {
    name: `${label} ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    base_currency: baseCurrency, members, ...(pot ? { pot } : {}),
  });
  eq(`建立旅程(${label})→ 201`, r.status, 201);
  const info = await get(`/api/trips/${r.json.share_token}`);
  const id: Record<string, string> = {};
  for (const m of (info.json.members ?? []) as J[]) id[m.name] = m.id;
  return { T: r.json.share_token, tripId: r.json.id, id };
}

const yen = (T: string, body: J) => post(`/api/trips/${T}/expenses`, {
  kind: 'shared', payment_method: 'cash', spent_at: '2026-03-08', currency: 'JPY', ...body,
});

const exchange = (T: string, body: J) => post(`/api/trips/${T}/fx/exchanges`, {
  currency: 'JPY', cost_currency: 'TWD', exchanged_at: '2026-03-01', ...body,
});

const balance = async (T: string) => (await get(`/api/trips/${T}/balance`)).json;

const rowOf = async (T: string, memberId: string, currency = 'JPY') =>
  findWalletRow((await balance(T)).wallets, memberId, currency);

/** 盤點不該動到的數字。per_member 不比:個人花費本來就算進 personalBase。 */
const ledgerFingerprint = (bal: J) => JSON.stringify({
  base_currency: bal.base_currency,
  by_currency: bal.by_currency,
  pot: bal.pot,
});

/** 結算的指紋 —— 預覽的淨額、轉帳、明細,以及回合列表。 */
async function settleFingerprint(T: string) {
  const [preview, rounds] = await Promise.all([
    get(`/api/trips/${T}/rounds/preview`),
    get(`/api/trips/${T}/rounds`),
  ]);
  eq('結算預覽與回合列表讀得到', [preview.status, rounds.status], [200, 200]);
  return JSON.stringify({ preview: preview.json, rounds: rounds.json });
}

/**
 * 走一次畫面上的盤點流程:讀帳面 → 判讀輸入 → 少了才補記。
 * 回傳方向、差額,以及有記帳時那筆支出的 id。
 */
async function count(T: string, memberId: string, actual: number, currency = 'JPY') {
  const book = await rowOf(T, memberId, currency);
  const parsed = parseActual(actual, currency);
  if (!book || !parsed.ok) throw new Error(`盤點前置條件不成立:${JSON.stringify({ book, parsed })}`);
  const result = reconcile(book.remainingMinor, parsed.minor);
  let id: string | null = null;
  if (result.direction === 'short') {
    const r = await post(`/api/trips/${T}/expenses`, buildUnrecordedExpense({
      memberId, currency, diffMinor: result.diffMinor, spentAt: '2026-03-09',
    }));
    eq(`盤點補記 ${currency} ${result.diffMinor} → 201`, r.status, 201);
    id = r.json.id ?? null;
  }
  return { ...result, id, actualMinor: parsed.minor };
}

// ═══════════════════════════════════════════════════════════════
group('[a] 盤點少了:帳面等於實際,誰欠誰 / 公費 / 結算一字不變');
// ═══════════════════════════════════════════════════════════════
{
  const c = await mkTrip('R1 盤點', ['民', '喧'], '公費');
  const mine = c.id['民']!;
  const other = c.id['喧']!;

  eq('民換 ¥15,000 → 201',
    (await exchange(c.T, { member_id: mine, amount_minor: 15000, cost_minor: 310000 })).status, 201);
  eq('喧換 ¥20,000 → 201',
    (await exchange(c.T, { member_id: other, amount_minor: 20000, cost_minor: 416000 })).status, 201);
  eq('兩人各投入公費 ¥5,000 → 201', (await post(`/api/trips/${c.T}/pot/moves`, {
    direction: 'in', currency: 'JPY',
    entries: [{ member_id: mine, amount_minor: 5000 }, { member_id: other, amount_minor: 5000 }],
  })).status, 201);
  eq('民墊晚餐 ¥4,200 → 201', (await yen(c.T, {
    description: '晚餐', amount: 4200,
    payers: [{ member_id: mine }], split: { mode: 'equal', members: [mine, other] },
  })).status, 201);
  eq('公費付門票 ¥3,000 → 201', (await yen(c.T, {
    description: '門票', amount: 3000,
    payers: [{ member_id: c.id['公費'] }], split: { mode: 'equal', members: [mine, other] },
  })).status, 201);
  eq('結算一次 → 201',
    (await post(`/api/trips/${c.T}/rounds`, { currency: 'JPY', label: '第一晚' })).status, 201);
  // 回合之後再記一筆,讓預覽裡有未結明細
  eq('喧墊計程車 ¥1,000 → 201', (await yen(c.T, {
    description: '計程車', amount: 1000,
    payers: [{ member_id: other }], split: { mode: 'equal', members: [mine, other] },
  })).status, 201);

  const beforeLedger = ledgerFingerprint(await balance(c.T));
  const beforeSettle = await settleFingerprint(c.T);
  const beforeOther = await rowOf(c.T, other);
  const beforeMine = (await rowOf(c.T, mine))!;

  const actual = beforeMine.remainingMinor - 1234;
  const done = await count(c.T, mine, actual);
  eq('方向是少了 ¥1,234', [done.direction, done.diffMinor], ['short', 1234]);

  const after = (await rowOf(c.T, mine))!;
  eq('帳面剩餘 === 輸入的實際金額', after.remainingMinor, actual);
  eq('差額全部算在現金支出', after.cashSpentMinor, beforeMine.cashSpentMinor + 1234);
  eq('by_currency / pot 一字不變', ledgerFingerprint(await balance(c.T)), beforeLedger);
  eq('結算預覽與回合列表一字不變', await settleFingerprint(c.T), beforeSettle);

  // ── [c] 記下的那一筆長什麼樣 ──
  const list = await get(`/api/trips/${c.T}/expenses?kind=personal`);
  const made = ((list.json ?? []) as unknown as J[]).find((e) => e.id === done.id);
  check('[c] 在個人支出裡找得到', !!made);
  eq('[c] 個人 / 現金 / 分類與說明',
    [made?.kind, made?.payment_method, made?.category, made?.description],
    ['personal', 'cash', UNRECORDED_CATEGORY, UNRECORDED_CATEGORY]);
  eq('[c] 幣別、金額、日期', [made?.currency, made?.amount_minor, made?.spent_at],
    ['JPY', 1234, '2026-03-09']);
  eq('[c] 只有那位成員付', made?.payers, [{ member_id: mine, amount_minor: 1234 }]);
  eq('[c] 只有那位成員分攤', made?.shares, [{ member_id: mine, amount_minor: 1234 }]);

  // ── [e] 別人的錢包 ──
  eq('[e] 喧的錢包不受影響', await rowOf(c.T, other), beforeOther);
}

// ═══════════════════════════════════════════════════════════════
group('[b] 帳面為負、盤點到 0、連續盤點');
// ═══════════════════════════════════════════════════════════════
{
  const c = await mkTrip('R2 邊界', ['民']);
  const mine = c.id['民']!;

  eq('換 ¥5,000 → 201',
    (await exchange(c.T, { member_id: mine, amount_minor: 5000, cost_minor: 105000 })).status, 201);
  eq('付現 ¥8,000 → 201', (await yen(c.T, {
    description: '住宿', amount: 8000,
    payers: [{ member_id: mine }], split: { mode: 'equal', members: [mine] },
  })).status, 201);
  eq('帳面是負的', (await rowOf(c.T, mine))!.remainingMinor, -3000);

  const over = await count(c.T, mine, 1000);
  eq('帳面為負時實際一定比較多,不記支出',
    [over.direction, over.diffMinor, over.id], ['over', 4000, null]);

  eq('補記提款 ¥10,000 → 201',
    (await exchange(c.T, { member_id: mine, amount_minor: 10000, cost_minor: 210000 })).status, 201);
  eq('帳面回到 7,000', (await rowOf(c.T, mine))!.remainingMinor, 7000);

  eq('第一次盤點', (await count(c.T, mine, 6500)).diffMinor, 500);
  eq('帳面 6,500', (await rowOf(c.T, mine))!.remainingMinor, 6500);
  eq('第二次盤點', (await count(c.T, mine, 2000)).diffMinor, 4500);
  eq('帳面 2,000', (await rowOf(c.T, mine))!.remainingMinor, 2000);
  eq('同一個數字再盤一次是對得上', (await count(c.T, mine, 2000)).direction, 'match');

  eq('盤點到 0', (await count(c.T, mine, 0)).diffMinor, 2000);
  eq('帳面 0(錢包還在,不是消失)', (await rowOf(c.T, mine))?.remainingMinor, 0);
}

// ═══════════════════════════════════════════════════════════════
group('[d] 本位幣 JPY、台幣錢包:兩位小數');
// ═══════════════════════════════════════════════════════════════
{
  const c = await mkTrip('R3 日圓本位', ['民'], undefined, 'JPY');
  const mine = c.id['民']!;

  eq('用日圓換 NT$1,000 → 201', (await exchange(c.T, {
    member_id: mine, currency: 'TWD', amount_minor: 100000, cost_currency: 'JPY', cost_minor: 4700,
  })).status, 201);

  const first = await count(c.T, mine, 567.89, 'TWD');
  eq('少了 NT$432.11', [first.direction, first.diffMinor], ['short', 43211]);
  eq('帳面 NT$567.89', (await rowOf(c.T, mine, 'TWD'))!.remainingMinor, 56789);

  await count(c.T, mine, 0.29, 'TWD');
  eq('帳面 NT$0.29', (await rowOf(c.T, mine, 'TWD'))!.remainingMinor, 29);
}

process.exit(summary() > 0 ? 1 : 0);
