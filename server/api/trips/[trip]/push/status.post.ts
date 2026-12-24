import { db } from '../../../../utils/cf';
import { requireTrip } from '../../../../utils/trip';

/**
 * 這台裝置有沒有訂閱「這一趟」的提醒。
 *
 * 瀏覽器只知道自己有沒有 PushSubscription,不知道綁在哪幾趟。
 * 用 POST:endpoint 等同憑證,不該出現在網址與 log 裡。
 */
export default defineEventHandler(async (event) => {
  const dbh = db(event);
  const trip = await requireTrip(event, dbh);
  const body = await readBody<{ endpoint?: unknown }>(event);
  if (typeof body?.endpoint !== 'string' || !body.endpoint) {
    throw createError({ statusCode: 400, statusMessage: '缺少推播端點' });
  }
  const row = await dbh.prepare(
    `SELECT 1 AS ok FROM push_subscriptions WHERE trip_id = ? AND endpoint = ?`,
  ).bind(trip.id, body.endpoint).first<{ ok: number }>();
  return { subscribed: !!row };
});
