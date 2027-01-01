import { db } from '../../utils/cf';
import { takeNotices } from '../../utils/reminders';

/**
 * Service Worker 收到空推播後回打這支取要顯示的內容(見 server/utils/push.ts)。
 *
 * 不驗旅程權限:endpoint 只有那台裝置(和推播服務)知道,本身就是憑證,
 * 而能拿到的只有「它自己訂閱的提醒」。用 POST 是為了不讓它出現在網址與 log 裡。
 */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ endpoint?: unknown }>(event);
  const endpoint = body?.endpoint;
  if (typeof endpoint !== 'string' || !endpoint) return { notices: [] };
  return { notices: await takeNotices(db(event), endpoint) };
});
