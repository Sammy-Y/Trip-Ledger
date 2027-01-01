import { db } from '../../../utils/cf';
import { parseReservationInput } from '../../../utils/reservation-input';
import { requireTrip, uid } from '../../../utils/trip';

export default defineEventHandler(async (event) => {
  const dbh = db(event);
  const trip = await requireTrip(event, dbh);
  const b = parseReservationInput(await readBody(event));
  if (!b.name) throw createError({ statusCode: 400, statusMessage: '請填店名 / 項目' });

  const status = b.status ?? (b.booked_for_utc ? 'booked' : 'pending');

  const id = uid();
  await dbh.prepare(
    `INSERT INTO reservations
       (id, trip_id, name, url, opens_at_utc, booked_for_utc, booking_name, party_size,
        remind_before_min, status, note)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(
    id, trip.id, b.name, b.url ?? null,
    b.opens_at_utc ?? null, b.booked_for_utc ?? null,
    b.booking_name ?? null, b.party_size ?? null,
    b.remind_before_min ?? 10, status, b.note ?? null,
  ).run();

  setResponseStatus(event, 201);
  return { id, status };
});
