import type { H3Event } from 'h3';
import { timingSafeEqual } from './auth';

/**
 * 管理端點(/api/admin/*)的密鑰檢查。
 *
 * 沒設密鑰時**預設拒絕**:cron 走 D1 binding、用不到密鑰,忘了設的話
 * 沒有任何東西會壞,端點卻對全世界開著。只有本機開發放行。
 *
 * 判斷寫成純函式(isDev 由呼叫端傳入 import.meta.dev),node 裡才測得到。
 * configured 是 unknown:runtimeConfig 會把全數字的環境變數轉成 number。
 */
export function taskSecretProblem(
  configured: unknown,
  provided: string | undefined,
  isDev: boolean,
): { statusCode: number; statusMessage: string } | null {
  const secret = String(configured ?? '');
  if (!secret) {
    return isDev ? null : {
      statusCode: 503,
      statusMessage: '尚未設定管理密鑰,請先設定 NUXT_TASK_SECRET(wrangler secret put NUXT_TASK_SECRET)',
    };
  }
  return timingSafeEqual(provided ?? '', secret)
    ? null
    : { statusCode: 401, statusMessage: 'bad task secret' };
}

export function requireTaskSecret(event: H3Event, configured: unknown, isDev: boolean): void {
  const problem = taskSecretProblem(configured, getHeader(event, 'x-task-secret'), isDev);
  if (problem) throw createError(problem);
}
