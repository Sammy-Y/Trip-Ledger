/**
 * 每日例行工作(匯率 + 清 session)與管理密鑰檢查。
 *
 *   node --experimental-strip-types test/maintenance.test.ts
 */
import { group, check, eq, summary } from './_harness.ts';
import { openD1 } from './_d1.ts';

const { dailyMaintenance } = await import('../server/utils/maintenance.ts');
const { taskSecretProblem } = await import('../server/utils/task-secret.ts');

const cfg = { base: 'TWD', sourceUrl: 'http://invalid.test' };
function seeded() {
  const { d1, raw } = openD1();
  raw.prepare('INSERT INTO sessions (id, expires_at) VALUES (?,?)').run('old', '2000-01-01T00:00:00.000Z');
  raw.prepare('INSERT INTO sessions (id, expires_at) VALUES (?,?)').run('new', '2999-01-01T00:00:00.000Z');
  const ids = () => raw.prepare('SELECT id FROM sessions ORDER BY id').all().map((r: any) => r.id);
  return { d1, ids };
}
const sync = (impl: () => Promise<unknown>) => impl as any;

group('[維運] 匯率成功、失敗、丟例外,過期 session 都要清');
{
  const { d1, ids } = seeded();
  const r = await dailyMaintenance(d1, cfg, sync(async () => ({ ok: true, n: 3 })));
  eq('回傳匯率結果加上 purged_sessions', r, { ok: true, n: 3, purged_sessions: 1 });
  eq('只清掉過期的', ids(), ['new']);
}
{
  const { d1, ids } = seeded();
  const r = await dailyMaintenance(d1, cfg, sync(async () => ({ ok: false, error: 'HTTP 500' })));
  eq('匯率回報失敗:結果原樣', r, { ok: false, error: 'HTTP 500', purged_sessions: 1 });
  eq('照樣清', ids(), ['new']);
}
{
  const { d1, ids } = seeded();
  let message = '';
  try {
    await dailyMaintenance(d1, cfg, sync(async () => { throw new Error('fetch 掛了'); }));
  } catch (e) { message = (e as Error).message; }
  eq('匯率丟例外:原樣往外丟', message, 'fetch 掛了');
  eq('照樣清', ids(), ['new']);
}

group('[維運] 清除失敗不能蓋掉匯率結果');
const broken = { prepare() { throw new Error('D1 壞了'); } } as unknown as D1Database;
const logged = console.error;
console.error = () => {};
eq('匯率結果保住,purged_sessions 是 null',
  await dailyMaintenance(broken, cfg, sync(async () => ({ ok: true }))),
  { ok: true, purged_sessions: null });
let kept = '';
try {
  await dailyMaintenance(broken, cfg, sync(async () => { throw new Error('匯率錯誤'); }));
} catch (e) { kept = (e as Error).message; }
eq('兩邊都失敗:丟的是匯率那個錯', kept, '匯率錯誤');
console.error = logged;

group('[密鑰] 有設就比對,沒設只放行本機開發');
eq('正確 → 放行', taskSecretProblem('s3cret', 's3cret', false), null);
eq('錯的 → 401', taskSecretProblem('s3cret', 's3creT', false)?.statusCode, 401);
eq('沒帶 → 401', taskSecretProblem('s3cret', undefined, false)?.statusCode, 401);
eq('開發模式有設密鑰一樣要比對', taskSecretProblem('s3cret', 'x', true)?.statusCode, 401);
eq('全數字密鑰(runtimeConfig 會轉成 number)', taskSecretProblem(12345, '12345', false), null);
eq('沒設 + 本機開發 → 放行', taskSecretProblem('', undefined, true), null);
const closed = taskSecretProblem('', 'anything', false);
eq('沒設 + 線上 → 503', closed?.statusCode, 503);
check('訊息說得出要設 NUXT_TASK_SECRET', !!closed?.statusMessage.includes('NUXT_TASK_SECRET'));
eq('undefined 也當沒設', taskSecretProblem(undefined, undefined, false)?.statusCode, 503);

process.exit(summary() > 0 ? 1 : 0);
