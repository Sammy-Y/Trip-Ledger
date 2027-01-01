/**
 * app/lib/me.ts 的單元測試:「我是誰」的儲存清洗與判斷。
 */
import { ME_TRIPS_MAX, putMe, resolveMe, sanitizeMeStore, shouldAskMe, type MeEntry } from '../app/lib/me.ts';
import { group, check, eq, summary } from './_harness.ts';

const a = { id: 'a', name: '阿明', is_pot: 0 };
const b = { id: 'b', name: '小美', is_pot: 0 };
const pot = { id: 'p', name: '公費', is_pot: 1 };
const entry = (memberId: string | null, skipped = false, tripId = 't1'): MeEntry => ({ tripId, memberId, skipped });

// ═══════════════════════════════════════════════════════════════
group('[清洗] 壞掉的 localStorage 內容');
{
  for (const raw of [null, undefined, 0, 'x', true, {}, { tripId: 't1' }]) {
    eq(`不是陣列:${JSON.stringify(raw)}`, sanitizeMeStore(raw), []);
  }
  eq('壞掉的列丟掉', sanitizeMeStore([null, 1, 'x', [], {}, { tripId: '' }, { tripId: 5 }, entry('a')]), [entry('a')]);
  eq('壞掉的欄位當成沒資料',
    sanitizeMeStore([{ tripId: 't1', memberId: 7, skipped: 'yes' }, { tripId: 't2', memberId: '' }]),
    [entry(null), entry(null, false, 't2')]);
  eq('多餘欄位不帶走', sanitizeMeStore([{ ...entry('a'), junk: 1 }]), [entry('a')]);
  eq('同一趟只留第一筆', sanitizeMeStore([entry('a'), entry('b')]), [entry('a')]);
  const many = Array.from({ length: ME_TRIPS_MAX + 5 }, (_, i) => entry('a', false, `t${i}`));
  eq('讀回來也受上限', sanitizeMeStore(many).length, 50);
}

// ═══════════════════════════════════════════════════════════════
group('[寫入] putMe');
{
  const store = [entry('a', false, 't1'), entry('b', false, 't2')];
  const before = JSON.stringify(store);
  eq('移到最前面並取代', putMe(store, entry('a', false, 't2')), [entry('a', false, 't2'), entry('a', false, 't1')]);
  eq('不改傳進來的陣列', JSON.stringify(store), before);

  const full = Array.from({ length: ME_TRIPS_MAX }, (_, i) => entry('a', false, `t${i}`));
  const next = putMe(full, entry('b', false, 'new'));
  eq('上限 50 趟', next.length, 50);
  eq('新的在最前面', next[0]!.tripId, 'new');
  check('丟掉最舊的', !next.some((r) => r.tripId === 't49'));
  check('次舊的還在', next.some((r) => r.tripId === 't48'));
}

// ═══════════════════════════════════════════════════════════════
group('[我是誰] resolveMe / shouldAskMe');
{
  eq('只有一個人:直接是他', resolveMe([a], null), a);
  eq('只有一個人:不看存的值', resolveMe([a], entry('b')), a);
  eq('公費不算人數', resolveMe([a, pot], null), a);
  check('只有一個人不問', !shouldAskMe([a, pot], null));

  eq('多人沒選', resolveMe([a, b], null), null);
  check('多人沒選要問', shouldAskMe([a, b], null));
  eq('多人選過', resolveMe([a, b], entry('b')), b);
  check('選過不問', !shouldAskMe([a, b], entry('b')));
  eq('存的是公費不算', resolveMe([a, b, pot], entry('p')), null);
  check('存的是公費要再問', shouldAskMe([a, b, pot], entry('p')));

  eq('成員離開了當成沒選', resolveMe([a, b], entry('gone')), null);
  check('成員離開了要再問', shouldAskMe([a, b], entry('gone')));
  check('離開但略過過就不問', !shouldAskMe([a, b], entry('gone', true)));

  eq('名單沒載入', resolveMe([], entry('a')), null);
  check('名單沒載入不問', !shouldAskMe([], null));
  check('只有公費不問', !shouldAskMe([pot], null));

  check('略過就不問', !shouldAskMe([a, b], entry(null, true)));
  const skipped = putMe([], entry(null, true));
  const chosen = putMe(skipped, entry('a'));
  eq('略過後再選:清掉略過', chosen, [entry('a')]);
  eq('略過後再選:認得我', resolveMe([a, b], chosen[0]), a);
}

process.exit(summary() ? 1 : 0);
