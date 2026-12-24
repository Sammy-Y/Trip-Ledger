/**
 * 推播提醒的單元測試:真的 schema.sql(node:sqlite 假扮 D1)+ 假的推播服務(換掉 fetch)。
 *
 *   node --experimental-strip-types test/reminders.test.ts
 */
import { group, check, eq, summary } from './_harness.ts';
import { openD1 } from './_d1.ts';

const reminders = await import('../server/utils/reminders.ts');
const { runReminders } = reminders;

// ── VAPID:產一把真的 P-256,簽章那段跑的是正式的程式碼 ─────────
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const vapid = {
  privateJwk: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
  publicKey: Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url'),
  subject: 'mailto:test@example.com',
};

// ── 假的推播服務:每個 endpoint 可指定回幾號,或直接丟例外 ────
let replies: Record<string, number | 'throw'> = {};
let calls: string[] = [];
let lastInit: RequestInit | undefined;
globalThis.fetch = (async (url: any, init?: RequestInit) => {
  calls.push(String(url));
  lastInit = init;
  const r = replies[String(url)] ?? 201;
  if (r === 'throw') throw new TypeError('fetch failed');
  return new Response(null, { status: r });
}) as typeof fetch;

const sqlTime = (ms: number) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const now = () => sqlTime(Date.now());
const MIN = 60_000;

function fixture() {
  const { d1, raw } = openD1();
  replies = {}; calls = []; lastInit = undefined;
  const trip = (id: string) => raw.prepare(
    `INSERT INTO trips (id, name, share_token) VALUES (?,?,?)`).run(id, id, `tok-${id}`);
  const res = (id: string, tripId: string, opensInMin = 5, note: string | null = null) => raw.prepare(
    `INSERT INTO reservations (id, trip_id, name, opens_at_utc, note) VALUES (?,?,?,?,?)`,
  ).run(id, tripId, `店-${id}`, iso(Date.now() + opensInMin * MIN), note);
  const sub = (id: string, tripId: string, endpoint: string) => raw.prepare(
    `INSERT INTO push_subscriptions (id, trip_id, endpoint, p256dh, auth) VALUES (?,?,?,'p','a')`,
  ).run(id, tripId, endpoint);
  const reminded = (id: string) =>
    (raw.prepare(`SELECT reminded_at FROM reservations WHERE id = ?`).get(id) as any).reminded_at !== null;
  const subCount = () => (raw.prepare(`SELECT COUNT(*) AS n FROM push_subscriptions`).get() as any).n;
  return { d1, raw, trip, res, sub, reminded, subCount };
}

const A = 'https://push.example.com/a';
const B = 'https://push.example.com/b';

/** 舊版會整個丟出例外;測試要能繼續往下跑,把它記成一筆失敗就好。 */
async function run(d1: D1Database, cfg = vapid) {
  try { return await runReminders(d1, cfg, now()) as any; }
  catch (e) { check('runReminders 不該丟例外', false, String(e)); return { due: -1, sent: -1, pruned: -1 }; }
}

group('[隔離] 壞掉的 endpoint / fetch 例外不影響別台、別趟');
{
  const f = fixture();
  f.trip('t1'); f.trip('t2'); f.res('r1', 't1'); f.res('r2', 't2');
  f.sub('s0', 't1', 'not-a-url'); f.sub('s1', 't1', A); f.sub('s2', 't2', B);
  const out = await run(f.d1);
  eq('兩台好的都送到', out.sent, 2);
  check('不是網址的舊資料被清掉', f.subCount() === 2, String(f.subCount()));
  check('兩趟都標記已提醒', f.reminded('r1') && f.reminded('r2'));
  check('每次發送都帶逾時訊號', !!lastInit?.signal);
}
{
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1'); f.sub('s1', 't1', A); f.sub('s2', 't1', B);
  replies[A] = 'throw';
  const out = await run(f.d1);
  eq('fetch 丟例外,另一台照送', out.sent, 1);
  check('還沒到開放時間、有一台沒送到 → 不標記', !f.reminded('r1'));
  calls = []; replies = {};
  await run(f.d1);
  eq('下一輪只重試沒送到的那台', calls, [A]);
  check('都送到了才標記', f.reminded('r1'));
}

group('[重試] 暫時性錯誤');
{
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1'); f.sub('s1', 't1', A);
  replies[A] = 503;
  await run(f.d1);
  check('503 → 不標記', !f.reminded('r1'));
  replies = {}; calls = [];
  const out = await run(f.d1);
  eq('下一輪重試成功', [calls, out.sent], [[A], 1]);
  check('成功後標記', f.reminded('r1'));
}
{
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1', -1); f.sub('s1', 't1', A); f.sub('s2', 't1', B);
  replies[B] = 500;
  await run(f.d1);
  check('開放時間已過且至少一台送到 → 標記,不再一直重試', f.reminded('r1'));
}
{
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1', -1); f.sub('s1', 't1', A);
  replies[A] = 500;
  await run(f.d1);
  check('開放時間已過但一台都沒送到 → 繼續重試', !f.reminded('r1'));
}

group('[失效訂閱] 404 / 410');
{
  const f = fixture();
  f.trip('t1'); f.trip('t2'); f.res('r1', 't1');
  f.sub('s1', 't1', A); f.sub('s1b', 't2', A); f.sub('s2', 't1', B);
  replies[A] = 410;
  const out = await run(f.d1);
  eq('pruned', out.pruned, 1);
  eq('同一個 endpoint 在每一趟的列都清掉', f.subCount(), 1);
  check('剩下的都送到 → 標記', f.reminded('r1'));
}

group('[沒有訂閱者 / 沒有 VAPID]');
{
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1');
  await run(f.d1);
  check('沒有任何訂閱者 → 標記', f.reminded('r1'));
}
{
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1'); f.sub('s1', 't1', A);
  await run(f.d1, { privateJwk: '', publicKey: '', subject: '' });
  check('沒設 VAPID → 不標記', !f.reminded('r1'));
  eq('沒設 VAPID → 不發送', calls, []);
}

group('[合併] 一台裝置一輪只推一次');
{
  const f = fixture();
  f.trip('t1'); f.trip('t2');
  f.res('r1', 't1', 4, '記得帶卡'); f.res('r2', 't1', 6); f.res('r3', 't2', 8);
  f.sub('s1', 't1', A); f.sub('s2', 't2', A);
  await run(f.d1);
  eq('同一個 endpoint 訂兩趟、三筆同時到期 → 只推一次', calls, [A]);
  check('三筆都標記', f.reminded('r1') && f.reminded('r2') && f.reminded('r3'));

  const takeNotices = (reminders as any).takeNotices;
  check('有 takeNotices', typeof takeNotices === 'function');
  if (takeNotices) {
    const got = await takeNotices(f.d1, A);
    eq('內容就是決定要發的那幾筆', got.map((n: any) => [n.reservation_id, n.trip_id, n.name, n.note]), [
      ['r1', 't1', '店-r1', '記得帶卡'], ['r2', 't1', '店-r2', null], ['r3', 't2', '店-r3', null],
    ]);
    eq('欄位不含 share_token 之類的東西', Object.keys(got[0]).sort(),
      ['name', 'note', 'opens_at_utc', 'reservation_id', 'trip_id']);
    eq('再取一次:回最近一批(SW 一定要顯示點什麼)', (await takeNotices(f.d1, A)).length, 3);
    eq('不認得的 endpoint → 空陣列', await takeNotices(f.d1, B), []);

    // 之後又到期一筆 → 只回新的那筆
    f.res('r4', 't1');
    await run(f.d1);
    eq('只回還沒顯示過的', (await takeNotices(f.d1, A)).map((n: any) => n.reservation_id), ['r4']);

    // 超過 TTL 的舊通知不混進新的
    f.raw.exec(`UPDATE push_notices SET shown_at = NULL, created_at = datetime('now','-2 hours')
                WHERE reservation_id = 'r1'`);
    f.res('r5', 't1');
    await run(f.d1);
    eq('超過 65 分鐘的不回', (await takeNotices(f.d1, A)).map((n: any) => n.reservation_id), ['r5']);
  }
}

group('[隔離] 一筆預約處理失敗不影響別筆');
{
  const f = fixture();
  f.trip('t1'); f.trip('t2'); f.res('bad', 't1'); f.res('ok', 't2');
  f.sub('s1', 't1', A); f.sub('s2', 't2', B);
  const hasNotices = f.raw.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'push_notices'`).get();
  if (!hasNotices) check('有 push_notices 表', false);
  else {
    f.raw.exec(`CREATE TRIGGER boom BEFORE INSERT ON push_notices WHEN NEW.reservation_id = 'bad'
                BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    await run(f.d1);
    check('好的那筆照常送出並標記', f.reminded('ok') && calls.includes(B));
    check('失敗的那筆不標記', !f.reminded('bad'));
  }
}

group('[改期] 真的改了提醒時間才重新提醒');
{
  const { parseReservationInput, patchReservation } = await import('../server/utils/reservation-input.ts');
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1'); f.sub('s1', 't1', A);
  await run(f.d1);
  const get = () => f.raw.prepare(`SELECT * FROM reservations WHERE id = 'r1'`).get() as any;
  const notices = () => (f.raw.prepare(`SELECT COUNT(*) AS n FROM push_notices`).get() as any).n;
  const save = (body: object) => patchReservation(f.d1, 't1', 'r1', parseReservationInput(body));
  check('前提:已提醒', f.reminded('r1') && notices() === 1);

  // 舊資料的時間格式不同但是同一個時刻,不算改期
  const opens = get().opens_at_utc as string;
  f.raw.exec(`UPDATE reservations SET opens_at_utc = replace(replace(opens_at_utc,'T',' '),'Z','')`);
  await save({ opens_at_utc: opens, remind_before_min: 10, note: '改備註' });
  check('值沒變 → 不重置', f.reminded('r1') && notices() === 1);

  await save({ remind_before_min: 30 });
  check('改提前分鐘數 → 重置並清掉送達紀錄', !f.reminded('r1') && notices() === 0);
  calls = [];
  await run(f.d1);
  eq('收過舊提醒的裝置會再收到', calls, [A]);

  await save({ opens_at_utc: iso(Date.now() + 3 * MIN) });
  check('改開放時間 → 重置', !f.reminded('r1') && notices() === 0);
  eq('別趟的預約改不到', await patchReservation(f.d1, 't2', 'r1', { note: 'x' }), false);
}

group('[競態] 發送途中改期:排在後面的裝置不能用舊的到期判斷寫回紀錄');
{
  const { parseReservationInput, patchReservation } = await import('../server/utils/reservation-input.ts');
  // 兩個時間欄位各測一次;另外訂掉了也不該再推
  for (const [label, body] of [
    ['改開放時間', { opens_at_utc: iso(Date.now() + 120 * MIN) }],
    ['改提前分鐘數', { remind_before_min: 30 }],
    ['改成已訂位', { status: 'booked' }],
  ] as const) {
    const f = fixture();
    f.trip('t1'); f.res('r1', 't1'); f.sub('s1', 't1', A); f.sub('s2', 't1', B);
    const push = globalThis.fetch;
    globalThis.fetch = (async (url: any, init?: RequestInit) => {
      // 正在推第一台時,使用者改了這筆預約
      if (!calls.length) await patchReservation(f.d1, 't1', 'r1', parseReservationInput(body));
      return push(url, init);
    }) as typeof fetch;
    await run(f.d1);
    globalThis.fetch = push;
    eq(`${label} → 後面的裝置不推`, calls, [A]);
    const stale = f.raw.prepare(
      `SELECT COUNT(*) AS n FROM push_notices WHERE subscription_id = 's2'`).get() as any;
    eq(`${label} → 後面的裝置沒有留下送達紀錄`, stale.n, 0);
    check(`${label} → 不標記`, !f.reminded('r1'));
  }
}

group('[內容] 發送失敗留下的通知,預約訂掉後不能混進下一次推播');
{
  const { parseReservationInput, patchReservation } = await import('../server/utils/reservation-input.ts');
  const f = fixture();
  f.trip('t1'); f.res('r1', 't1'); f.sub('s1', 't1', A);
  replies[A] = 503;
  await run(f.d1);
  await patchReservation(f.d1, 't1', 'r1', parseReservationInput({ status: 'booked' }));
  f.res('r2', 't1'); replies = {};
  await run(f.d1);
  eq('只回這次要提醒的', (await reminders.takeNotices(f.d1, A)).map((n) => n.reservation_id), ['r2']);
}

process.exit(summary() > 0 ? 1 : 0);
