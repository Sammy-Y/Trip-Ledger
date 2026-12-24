/**
 * 預約的輸入驗證。POST 與 PATCH 共用一份。
 *
 * 為什麼要嚴格:到期查詢是 datetime(opens_at_utc, '-' || remind_before_min || ' minutes'),
 * 任一邊是 SQLite 看不懂的值,結果就是 NULL —— 201 照回、卡片照顯示,
 * 而提醒永遠不會發,沒有任何地方報錯。所以壞值要在寫入時就擋下來。
 */
import type { ReservationStatus } from '../../shared/types';

export type ReservationInput = Partial<{
  name: string;
  url: string | null;
  opens_at_utc: string | null;
  booked_for_utc: string | null;
  booking_name: string | null;
  party_size: number | null;
  remind_before_min: number;
  status: ReservationStatus;
  note: string | null;
}>;

/** 最多提前 7 天。 */
const MAX_REMIND_MIN = 7 * 24 * 60;

const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})([T ])(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|([+-])(\d{2}):?(\d{2}))?$/;

/**
 * 轉成 YYYY-MM-DDTHH:MM:SSZ;看不懂就回 null。
 *
 * 沒寫時區的一律當 UTC(匯入腳本就是送 'YYYY-MM-DD HH:MM:SS')。
 * 不能用 Date.parse:它會把那種字串當本地時間,而且會把 2/30 默默進位成 3/2。
 */
export function toUtcIso(value: string): string | null {
  const m = value.match(TIME_RE);
  if (!m) return null;
  const [, y, mo, d, , h, mi, sec = '0', fraction, zone, sign, oh = '0', om = '0'] = m;
  // 小數秒只在帶時區的完整 ISO 裡接受
  if (fraction && !zone) return null;
  if (+h! > 23 || +mi! > 59 || +sec > 59 || +oh > 23 || +om > 59) return null;
  const date = new Date(0);
  date.setUTCFullYear(+y!, +mo! - 1, +d!);
  if (date.getUTCMonth() !== +mo! - 1 || date.getUTCDate() !== +d!) return null;
  const offset = (sign === '-' ? -1 : 1) * (+oh * 60 + +om);
  date.setUTCHours(+h!, +mi! - offset, +sec, 0);
  const iso = date.toISOString();
  return /^\d{4}-/.test(iso) ? `${iso.slice(0, 19)}Z` : null;
}

const bad = (statusMessage: string) => createError({ statusCode: 400, statusMessage });

function time(value: unknown, label: string): string | null {
  if (value === null) return null;
  const iso = typeof value === 'string' ? toUtcIso(value) : null;
  if (!iso) throw bad(`${label}格式不對,請用 2026-10-01T03:00:00Z 這樣的時間`);
  return iso;
}

function text(value: unknown, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw bad(`${label}必須是文字`);
  return value;
}

/** 只回傳 body 裡有出現的欄位(PATCH 靠這個分辨「不要動」和「清成 NULL」)。 */
export function parseReservationInput(body: unknown): ReservationInput {
  if (body == null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) throw bad('請求內容必須是物件');
  const b = body as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(b, key) && b[key] !== undefined;
  const out: ReservationInput = {};

  if (has('name')) {
    if (typeof b.name !== 'string' || !b.name.trim()) throw bad('店名不能是空的');
    out.name = b.name.trim();
  }
  if (has('status')) {
    if (!['pending', 'booked', 'cancelled'].includes(b.status as string)) {
      throw bad('status 只能是 pending / booked / cancelled');
    }
    out.status = b.status as ReservationStatus;
  }
  if (has('party_size')) {
    const n = b.party_size === null ? null : Number(b.party_size);
    if (n !== null && (!Number.isInteger(n) || n < 1)) throw bad('人數必須是大於 0 的整數');
    out.party_size = n;
  }
  if (has('remind_before_min')) {
    // Number(null)、Number('') 都是 0,要先看型別
    const v = b.remind_before_min;
    const n = typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v)) ? Number(v) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > MAX_REMIND_MIN) {
      throw bad(`提醒時間必須是 0 到 ${MAX_REMIND_MIN} 之間的整數(分鐘)`);
    }
    out.remind_before_min = n;
  }
  if (has('opens_at_utc')) out.opens_at_utc = time(b.opens_at_utc, '開放時間');
  if (has('booked_for_utc')) out.booked_for_utc = time(b.booked_for_utc, '訂位時間');
  if (has('url')) out.url = text(b.url, '網址');
  if (has('note')) out.note = text(b.note, '備註');
  if (has('booking_name')) out.booking_name = text(b.booking_name, '訂位名字');
  return out;
}

/**
 * 部分更新一筆預約;這趟沒有這筆就回 false。
 *
 * ── SQL 寫法的取捨 ────────────────────────────────────────────
 * 專案規定 SQL 必須是完全靜態的字串,不准動態拼 SET 子句
 * (見 test/sql-safety.test.ts)。但部分更新有三種語意要分清楚:
 *   欄位沒出現在 body  → 不要動
 *   欄位 = null        → 清成 NULL(例如取消訂位時間)
 *   欄位 = 值          → 寫入
 *
 * COALESCE(?, col) 分不出前兩者(都當成「不要動」),
 * 所以每個欄位配一個「有沒有出現」的旗標,用
 *   CASE WHEN ?flag = 1 THEN ?value ELSE col END
 * 表達。SQL 仍然是完全靜態的,語意也完整。
 */
export async function patchReservation(
  dbh: D1Database, tripId: string, id: string, b: ReservationInput,
): Promise<boolean> {
  const existing = await dbh.prepare(
    `SELECT opens_at_utc, remind_before_min FROM reservations WHERE trip_id = ? AND id = ?`,
  ).bind(tripId, id).first<{ opens_at_utc: string | null; remind_before_min: number }>();
  if (!existing) return false;

  const has = (key: keyof ReservationInput) => (b[key] !== undefined ? 1 : 0);

  // 提醒時間真的變了才算「要重新提醒」。舊資料可能是別的時間格式,比的是時刻不是字串。
  const oldOpens = existing.opens_at_utc && (toUtcIso(existing.opens_at_utc) ?? existing.opens_at_utc);
  const rescheduled = (b.opens_at_utc !== undefined && b.opens_at_utc !== oldOpens)
    || (b.remind_before_min !== undefined && b.remind_before_min !== existing.remind_before_min);

  const update = dbh.prepare(
    `UPDATE reservations SET
       name              = CASE WHEN ?3  = 1 THEN ?4  ELSE name              END,
       url               = CASE WHEN ?5  = 1 THEN ?6  ELSE url               END,
       opens_at_utc      = CASE WHEN ?7  = 1 THEN ?8  ELSE opens_at_utc      END,
       booked_for_utc    = CASE WHEN ?9  = 1 THEN ?10 ELSE booked_for_utc    END,
       booking_name      = CASE WHEN ?11 = 1 THEN ?12 ELSE booking_name      END,
       party_size        = CASE WHEN ?13 = 1 THEN ?14 ELSE party_size        END,
       remind_before_min = CASE WHEN ?15 = 1 THEN ?16 ELSE remind_before_min END,
       status            = CASE WHEN ?17 = 1 THEN ?18 ELSE status            END,
       note              = CASE WHEN ?19 = 1 THEN ?20 ELSE note              END,
       reminded_at       = CASE WHEN ?21 = 1 THEN NULL ELSE reminded_at      END
     WHERE trip_id = ?1 AND id = ?2`,
  ).bind(
    tripId, id,
    has('name'), b.name ?? null,
    has('url'), b.url ?? null,
    has('opens_at_utc'), b.opens_at_utc ?? null,
    has('booked_for_utc'), b.booked_for_utc ?? null,
    has('booking_name'), b.booking_name?.trim() || null,
    has('party_size'), b.party_size ?? null,
    has('remind_before_min'), b.remind_before_min ?? null,
    has('status'), b.status ?? null,
    has('note'), b.note?.trim() || null,
    rescheduled ? 1 : 0,
  );
  // 改期的話連送達紀錄一起清掉,否則收過舊提醒的裝置會被當成已經送過
  await dbh.batch(rescheduled
    ? [update, dbh.prepare(`DELETE FROM push_notices WHERE reservation_id = ?`).bind(id)]
    : [update]);
  return true;
}
