import { syncRates, type FxConfig } from './fx';
import { purgeExpiredSessions } from './auth';

/**
 * 每日例行工作:抓匯率 + 清過期 session。cron task 與 admin/sync-rates 共用 ——
 * 清除只寫在其中一邊的話,線上(走 binding 的 task)就永遠不會清。
 *
 * 兩件事互不牽連:匯率抓失敗或丟例外照樣清;清除失敗只記 log,
 * purged_sessions 回 null,匯率的結果(或錯誤)原樣往外傳。
 */
export async function dailyMaintenance(dbh: D1Database, cfg: FxConfig, sync = syncRates) {
  let purged: number | null = null;
  const purge = async () => {
    try {
      purged = await purgeExpiredSessions(dbh);
    } catch (e) {
      console.error('[maintenance] 清除過期 session 失敗', e);
    }
  };

  let rates: Awaited<ReturnType<typeof syncRates>>;
  try {
    rates = await sync(dbh, cfg);
  } finally {
    await purge();
  }
  return { ...rates, purged_sessions: purged as number | null };
}
