import { db } from '../../../../utils/cf';
import { requireTrip } from '../../../../utils/trip';

/**
 * 取消一筆手動記的人對人還款(按錯「標記已還款」)。
 *
 * 只能刪 settlements.get.ts 列得出來的那種列。條件直接寫進 DELETE 的 WHERE,
 * 刪不到一律 404(不存在、別趟、回合寫的、公費金流都不分開講)。
 *
 * ── 還款之後又關了一輪結算,還能刪嗎 ──────────────────────
 *
 * 可以,不擋。淨額是整趟重算的(utils/ledger.ts),不看結算章:
 *
 *   B 欠 A 1,500 → 手動記 B→A 500 → 關回合(回合寫 B→A 1,000)
 *   → 刪掉手動那筆 → B 欠 A 500,正好是沒有真的付的那一筆
 *
 * 每筆 settlement 都是對稱的兩腿,拿掉任何一筆淨額仍然零和;回合寫的列、
 * 支出的章、淨額快照都不動(快照記的是「當時照什麼數字付」)。
 * 重新出現的欠款下次預覽就看得到,沒有新明細也能再關一輪;之後撤銷舊回合
 * 也只刪它自己寫的列。所以也不需要像公費金流那樣在 SQL 裡加前提。
 */
export default defineEventHandler(async (event) => {
  const dbh = db(event);
  const trip = await requireTrip(event, dbh);
  const id = getRouterParam(event, 'id');
  if (!id) throw createError({ statusCode: 400, statusMessage: 'id required' });

  const res = await dbh.prepare(
    `DELETE FROM settlements
     WHERE id = ?1 AND trip_id = ?2 AND source = 'manual' AND round_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM members m
         WHERE m.is_pot = 1 AND m.id IN (settlements.from_member, settlements.to_member)
       )`,
  ).bind(id, trip.id).run();

  if (!res.meta?.changes) {
    throw createError({ statusCode: 404, statusMessage: '找不到這筆還款紀錄' });
  }

  return { ok: true };
});
