import { db } from '../../../utils/cf';
import { isPushEndpoint } from '../../../utils/push';
import { requireTrip, uid } from '../../../utils/trip';

const isKey = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

export default defineEventHandler(async (event) => {
  const dbh = db(event);
  const trip = await requireTrip(event, dbh);
  const s = await readBody<{ endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }>(event);
  if (!isPushEndpoint(s?.endpoint)) {
    throw createError({ statusCode: 400, statusMessage: '推播端點必須是公開網域的 https 網址' });
  }
  const p256dh = s.keys?.p256dh, auth = s.keys?.auth;
  // 實際長度是 87 與 22 個字元,上限只是擋掉塞垃圾
  if (!isKey(p256dh, 256) || !isKey(auth, 128)) {
    throw createError({ statusCode: 400, statusMessage: '推播金鑰(p256dh / auth)不完整' });
  }
  // 一台裝置(endpoint)可以訂很多趟,所以衝突鍵是 (trip_id, endpoint)
  await dbh.prepare(
    `INSERT INTO push_subscriptions (id, trip_id, endpoint, p256dh, auth) VALUES (?,?,?,?,?)
     ON CONFLICT(trip_id, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
  ).bind(uid(), trip.id, s.endpoint, p256dh, auth).run();
  setResponseStatus(event, 201);
  return { ok: true };
});
