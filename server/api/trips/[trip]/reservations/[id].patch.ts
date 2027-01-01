import { db } from '../../../../utils/cf';
import { parseReservationInput, patchReservation } from '../../../../utils/reservation-input';
import { requireTrip } from '../../../../utils/trip';
import type { Reservation } from '../../../../../shared/types';

/**
 * 更新一筆預約 —— 打勾「我訂到了」、改訂位時間、補訂位名字。
 *
 * 為什麼需要這支:原本只有 POST,所以「訂到了」這件事沒辦法記,
 * 卡片上連按鈕都不敢放(見 ReservationCard 原本的註解)。
 * 而「訂到的時間要改」更是常態 —— 1/1 沒位子改訂 1/3,
 * 不該逼使用者刪掉重建(那會連提醒紀錄一起弄掉)。
 *
 * 部分更新的 SQL 與「改期要重新提醒」在 utils/reservation-input.ts 的 patchReservation。
 */
export default defineEventHandler(async (event) => {
  const dbh = db(event);
  const trip = await requireTrip(event, dbh);
  const id = getRouterParam(event, 'id');
  if (!id) throw createError({ statusCode: 400, statusMessage: '缺少預約 id' });

  const b = parseReservationInput(await readBody(event));

  if (!await patchReservation(dbh, trip.id, id, b)) {
    throw createError({ statusCode: 404, statusMessage: '找不到這筆預約' });
  }

  const row = await dbh.prepare(
    `SELECT id, name, url, opens_at_utc, booked_for_utc, booking_name, party_size,
            remind_before_min, reminded_at, status, note
     FROM reservations WHERE trip_id = ? AND id = ?`,
  ).bind(trip.id, id).first<Reservation>();

  return row;
});
