/**
 * 「我是誰」的純邏輯:儲存格式、清洗、對回成員名單。儲存本身在 useMe。
 */
import type { Member } from '~~/shared/types';

export interface MeEntry {
  tripId: string;
  memberId: string | null;
  /** 看過「你是哪一位?」但不想選 */
  skipped: boolean;
}

/** 陣列而不是物件:順序就是新舊,超過上限時丟最舊的。 */
export type MeStore = MeEntry[];

export const ME_TRIPS_MAX = 50;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** localStorage 讀回來的東西一律洗過,壞掉的部分當成沒資料。 */
export function sanitizeMeStore(raw: unknown): MeStore {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: MeStore = [];
  for (const r of raw) {
    if (!isObject(r) || typeof r.tripId !== 'string' || !r.tripId || seen.has(r.tripId)) continue;
    seen.add(r.tripId);
    out.push({
      tripId: r.tripId,
      memberId: typeof r.memberId === 'string' && r.memberId ? r.memberId : null,
      skipped: r.skipped === true,
    });
  }
  return out.slice(0, ME_TRIPS_MAX);
}

/** 把那趟移到最前面。回傳新陣列。 */
export function putMe(store: MeStore, entry: MeEntry): MeStore {
  return [entry, ...store.filter((r) => r.tripId !== entry.tripId)].slice(0, ME_TRIPS_MAX);
}

/** 只有一個人就是他,不看存的值;多人時存的人還在名單裡才算。公費不是人。 */
export function resolveMe(people: Member[], entry: MeEntry | null | undefined): Member | null {
  const real = people.filter((m) => !m.is_pot);
  if (real.length === 1) return real[0]!;
  return real.find((m) => m.id === entry?.memberId) ?? null;
}

/** 名單還沒載入(空的)不問;存的成員已經離開名單等於沒選,要再問。 */
export function shouldAskMe(people: Member[], entry: MeEntry | null | undefined): boolean {
  return people.filter((m) => !m.is_pot).length >= 2 && !resolveMe(people, entry) && !entry?.skipped;
}
