import { isPushEndpoint, sendEmptyPush, type VapidConfig } from './push';
import type { PushNotice } from '../../shared/types';

/**
 * 預約開放時間提醒 —— 你 Excel「預訂」工作表的功能化。
 * (這是我在 Funliday / Wanderlog / 各家分帳 App 都找不到的功能。)
 *
 * 設計:一個 每5分鐘 的 cron 掃 DB,而不是每家餐廳開一個 cron。
 * Cloudflare 免費方案每帳號只有 5 個 Cron Triggers,掃表只吃 1 個就能處理任意數量預約。
 * 每天 288 次呼叫,對 10 萬次/日的額度是零頭。
 *
 * 送達狀態記在 push_notices(每個「訂閱 × 預約」一列),所以:
 *   - 暫時失敗的裝置下一輪重試,已經收到的不會每 5 分鐘再收一次
 *   - 裝置收到空推播後,拿到的內容就是「決定要發的那幾筆」,不用另外猜
 * 全部搞定(或確定沒有人要收)才把預約標成 reminded_at。
 */

type Due = {
  id: string; trip_id: string; opens_at_utc: string; remind_before_min: number; opened: number;
};
type Target = { subscriptionId: string; reservation: Due };

export async function runReminders(dbh: D1Database, vapid: VapidConfig, nowIso: string) {
  // 沒設金鑰什麼都送不出去 —— 不標記,金鑰補上之後還來得及提醒
  if (!vapid.privateJwk || !vapid.publicKey) return { due: 0, sent: 0, pruned: 0, failed: 0 };

  const due = await dbh.prepare(
    `SELECT id, trip_id, opens_at_utc, remind_before_min,
            datetime(opens_at_utc) <= datetime(?) AS opened
     FROM reservations
     WHERE status = 'pending'
       AND opens_at_utc IS NOT NULL
       AND reminded_at IS NULL
       AND datetime(opens_at_utc, '-' || remind_before_min || ' minutes') <= ?
       AND datetime(opens_at_utc) >= datetime(?, '-1 day')`,
  ).bind(nowIso, nowIso, nowIso).all<Due>();

  const rows = due.results ?? [];
  let sent = 0, pruned = 0, failed = 0;

  // ① 依 endpoint 合併:一台裝置一輪只推一次,涵蓋它所有到期的預約(跨旅程也是)
  const devices = new Map<string, Target[]>();
  const readable: Due[] = [];
  for (const r of rows) {
    try {
      const subs = await dbh.prepare(
        `SELECT s.id, s.endpoint FROM push_subscriptions s
         LEFT JOIN push_notices n ON n.subscription_id = s.id AND n.reservation_id = ?
         WHERE s.trip_id = ? AND n.delivered_at IS NULL`,
      ).bind(r.id, r.trip_id).all<{ id: string; endpoint: string }>();
      for (const s of subs.results ?? []) {
        const list = devices.get(s.endpoint) ?? [];
        list.push({ subscriptionId: s.id, reservation: r });
        devices.set(s.endpoint, list);
      }
      readable.push(r);
    } catch (e) {
      console.error('[reminders] 讀訂閱失敗', r.id, String(e));
    }
  }

  // ② 逐台發送
  // 前面的裝置可能卡很久,期間預約被改期或訂掉了就不能照舊的到期判斷寫 ——
  // 那會把改期時清掉的送達紀錄補回來,這台裝置就永遠收不到新時間的提醒。所以寫入時再確認一次
  const upsert = dbh.prepare(
    `INSERT INTO push_notices (subscription_id, reservation_id, created_at, delivered_at, shown_at)
     SELECT ?, id, ?, NULL, NULL FROM reservations
     WHERE id = ? AND status = 'pending' AND reminded_at IS NULL
       AND opens_at_utc = ? AND remind_before_min = ?
     ON CONFLICT(subscription_id, reservation_id) DO UPDATE
       SET created_at = excluded.created_at, delivered_at = NULL, shown_at = NULL`,
  );
  const delivered = dbh.prepare(
    `UPDATE push_notices SET delivered_at = ? WHERE subscription_id = ? AND reservation_id = ?`,
  );
  const drop = dbh.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`);

  for (const [endpoint, targets] of devices) {
    try {
      // 端點驗證上線前存進來的垃圾,永遠送不到,當成失效訂閱清掉
      if (!isPushEndpoint(endpoint)) {
        await drop.bind(endpoint).run();
        pruned++;
        continue;
      }

      // 內容要在發送**之前**寫好:裝置可能在我們寫回結果前就來取了
      const queued: Target[] = [];
      for (const t of targets) {
        try {
          const r = t.reservation;
          const args = [t.subscriptionId, nowIso, r.id, r.opens_at_utc, r.remind_before_min];
          const wrote = await upsert.bind(...args).run();
          if (wrote.meta.changes > 0) queued.push(t);
        } catch (e) {
          console.error('[reminders] 寫入通知失敗', t.reservation.id, String(e));
        }
      }
      if (!queued.length) continue;

      const out = await sendEmptyPush(vapid, endpoint);
      if (out === 'gone') {
        // 410 Gone 就清掉,否則每 5 分鐘都在重試死訂閱
        await drop.bind(endpoint).run();
        pruned++;
      } else if (out === 'sent') {
        sent++;
        await dbh.batch(queued.map((t) => delivered.bind(nowIso, t.subscriptionId, t.reservation.id)));
      } else {
        failed++;
      }
    } catch (e) {
      failed++;
      console.error('[reminders] 裝置處理失敗', String(e));
    }
  }

  // ③ 決定哪些預約算「提醒完了」
  for (const r of readable) {
    try {
      const state = await dbh.prepare(
        `SELECT COUNT(*) AS total, COUNT(n.delivered_at) AS done FROM push_subscriptions s
         LEFT JOIN push_notices n ON n.subscription_id = s.id AND n.reservation_id = ?
         WHERE s.trip_id = ?`,
      ).bind(r.id, r.trip_id).first<{ total: number; done: number }>();
      const total = state?.total ?? 0, done = state?.done ?? 0;
      // 沒有人要收;或全部送達;或開放時間已過且至少有人收到(再重試也沒意義)
      if (total === 0 || done === total || (done > 0 && r.opened)) {
        // 比對時間欄位:發送途中使用者改了時間的話,那是一個新的提醒,不能被這輪蓋掉
        await dbh.prepare(
          `UPDATE reservations SET reminded_at = ?
           WHERE id = ? AND reminded_at IS NULL AND opens_at_utc = ? AND remind_before_min = ?`,
        ).bind(nowIso, r.id, r.opens_at_utc, r.remind_before_min).run();
      }
    } catch (e) {
      console.error('[reminders] 標記失敗', r.id, String(e));
    }
  }

  return { due: rows.length, sent, pruned, failed };
}

type NoticeRow = PushNotice & { subscription_id: string };

/**
 * Service Worker 收到空推播後來取內容。
 *
 * 回傳這台裝置還沒顯示過的通知並標成已顯示(發送失敗留下、後來已經訂掉的不算);沒有的話回最近一批 ——
 * 收到 push 一定得顯示點什麼,而同一個 tag 會靜默取代,不會多一則。
 * 65 分鐘 = push 的 TTL(3600 秒)加一點餘裕,更舊的不混進新的。
 */
export async function takeNotices(dbh: D1Database, endpoint: string): Promise<PushNotice[]> {
  let rows = (await dbh.prepare(
    `SELECT n.subscription_id, n.reservation_id, s.trip_id, r.name, r.note, r.opens_at_utc
     FROM push_notices n
     JOIN push_subscriptions s ON s.id = n.subscription_id
     JOIN reservations r ON r.id = n.reservation_id
     WHERE s.endpoint = ? AND n.shown_at IS NULL AND r.status = 'pending'
       AND datetime(n.created_at) >= datetime('now', '-65 minutes')
     ORDER BY datetime(r.opens_at_utc), r.name`,
  ).bind(endpoint).all<NoticeRow>()).results ?? [];

  if (rows.length) {
    const shown = dbh.prepare(
      `UPDATE push_notices SET shown_at = datetime('now') WHERE subscription_id = ? AND reservation_id = ?`,
    );
    await dbh.batch(rows.map((n) => shown.bind(n.subscription_id, n.reservation_id)));
  } else {
    rows = (await dbh.prepare(
      `SELECT n.subscription_id, n.reservation_id, s.trip_id, r.name, r.note, r.opens_at_utc
       FROM push_notices n
       JOIN push_subscriptions s ON s.id = n.subscription_id
       JOIN reservations r ON r.id = n.reservation_id
       WHERE s.endpoint = ?1 AND n.created_at = (
         SELECT MAX(n2.created_at) FROM push_notices n2
         JOIN push_subscriptions s2 ON s2.id = n2.subscription_id
         WHERE s2.endpoint = ?1)
       ORDER BY datetime(r.opens_at_utc), r.name`,
    ).bind(endpoint).all<NoticeRow>()).results ?? [];
  }

  return rows.map(({ subscription_id: _, ...notice }) => notice);
}
