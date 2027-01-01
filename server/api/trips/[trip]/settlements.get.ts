import { db } from '../../../utils/cf';
import { requireTrip } from '../../../utils/trip';

/**
 * 列出手動記的人對人還款(「標記已還款」那些),新的排前面。
 *
 * 只列取消得掉的,條件和 settlements/[id].delete.ts 的 WHERE 一樣:
 *   - source = 'manual' 且沒有 round_id —— 回合寫的轉帳要靠撤銷回合處理
 *   - 兩端都不是公費 —— 投入 / 退還走 pot/moves(那裡有剩餘不可為負的檢查)
 *
 * settled_at 只到秒,所以第二個排序鍵用 rowid(寫入順序),理由同 pot/moves.get.ts。
 */
export default defineEventHandler(async (event) => {
  const dbh = db(event);
  const trip = await requireTrip(event, dbh);

  const rows = await dbh.prepare(
    `SELECT s.id, s.from_member, s.to_member, s.currency, s.amount_minor, s.settled_at, s.note
     FROM settlements s
     WHERE s.trip_id = ? AND s.source = 'manual' AND s.round_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM members m
         WHERE m.is_pot = 1 AND m.id IN (s.from_member, s.to_member)
       )
     ORDER BY s.settled_at DESC, s.rowid DESC`,
  ).bind(trip.id).all<{
    id: string; from_member: string; to_member: string;
    currency: string; amount_minor: number; settled_at: string; note: string | null;
  }>();

  return { settlements: rows.results ?? [] };
});
