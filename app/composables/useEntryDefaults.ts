import type { ComputedRef, MaybeRefOrGetter, Ref } from 'vue';
import type { Member } from '~~/shared/types';

/** 這台手機的記帳情境。null = 還沒記過。 */
export interface EntryDefaults {
  payerId: string | null;
  currency: string | null;
  paymentMethod: 'cash' | 'card' | null;
}

interface Stored extends EntryDefaults {
  /** 最近用的排前面 */
  categories: Array<{ name: string; count: number }>;
  /** 最近用過的分攤子集,新的在前;成員 id 排序過 */
  groups: string[][];
}

const STORE_KEY = 'trip-ledger:entry-defaults';
const TRIPS_MAX = 20;
const CATEGORIES_MAX = 30;
const CHIPS_MAX = 6;
const GROUPS_MAX = 3;
const BASE_CATEGORIES = ['餐飲', '交通', '購物', '住宿', '門票'];

const empty = (): Stored => ({ payerId: null, currency: null, paymentMethod: null, categories: [], groups: [] });
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** localStorage 讀回來的東西一律洗過,壞掉的部分當成沒資料(同 useRecentTrips)。 */
function sanitizeEntry(raw: unknown): Stored {
  if (!isObject(raw)) return empty();
  const categories = (Array.isArray(raw.categories) ? raw.categories : [])
    .filter((c): c is { name: string; count: number } =>
      isObject(c) && !!str(c.name) && typeof c.count === 'number' && Number.isFinite(c.count))
    .map((c) => ({ name: c.name, count: c.count }))
    .slice(0, CATEGORIES_MAX);
  const groups = (Array.isArray(raw.groups) ? raw.groups : [])
    .filter((g): g is string[] => Array.isArray(g) && g.length > 0 && g.every((id) => !!str(id)))
    .slice(0, GROUPS_MAX);
  return {
    payerId: str(raw.payerId),
    currency: str(raw.currency),
    paymentMethod: raw.paymentMethod === 'cash' || raw.paymentMethod === 'card' ? raw.paymentMethod : null,
    categories,
    groups,
  };
}

/** 陣列而不是物件:順序就是新舊,超過上限時丟最舊的。 */
type Store = Array<{ tripId: string; entry: Stored }>;

function sanitize(raw: unknown): Store {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is { tripId: string; entry: unknown } => isObject(r) && !!str(r.tripId))
    .map((r) => ({ tripId: r.tripId, entry: sanitizeEntry(r.entry) }))
    .slice(0, TRIPS_MAX);
}

const useEntryStore = createGlobalState((): Ref<Store> => {
  try {
    return useLocalStorage<Store>(STORE_KEY, [], {
      // localStorage 整個不能用時退化成純記憶體,畫面照常
      onError: () => {},
      serializer: {
        read: (value: string) => {
          try {
            return sanitize(JSON.parse(value));
          } catch {
            return [];
          }
        },
        write: (value: Store) => JSON.stringify(value),
      },
    });
  } catch {
    return ref<Store>([]);
  }
});

/**
 * @param tripId 要傳 trip.id,不是網址那一段(同一趟可能用 id 或 share_token 進來)
 */
export function useEntryDefaults(tripId: MaybeRefOrGetter<string | null | undefined>): {
  defaults: ComputedRef<EntryDefaults>;
  categoryChips: ComputedRef<string[]>;
  recentGroups: ComputedRef<string[][]>;
  rememberExpense: (payload: Record<string, unknown>, members: Member[]) => void;
} {
  const store = useEntryStore();
  const current = computed<Stored>(() =>
    store.value.find((r) => r.tripId === toValue(tripId))?.entry ?? empty());

  const defaults = computed<EntryDefaults>(() => ({
    payerId: current.value.payerId,
    currency: current.value.currency,
    paymentMethod: current.value.paymentMethod,
  }));

  const categoryChips = computed<string[]>(() => {
    // sort 是穩定的:次數相同時最近用的在前
    const used = [...current.value.categories].sort((a, b) => b.count - a.count).map((c) => c.name);
    return [...new Set([...used, ...BASE_CATEGORIES])].slice(0, CHIPS_MAX);
  });

  /** 成員可能已經不在了,用的人要自己濾掉。 */
  const recentGroups = computed<string[][]>(() => current.value.groups.map((g) => [...g]));

  /** 送出成功後呼叫;payload 是 ExpenseForm 送出的那包。 */
  function rememberExpense(payload: Record<string, unknown>, members: Member[]): void {
    const id = toValue(tripId);
    if (!id) return;
    const prev = current.value;
    const next: Stored = {
      ...prev,
      currency: str(payload.currency) ?? prev.currency,
      paymentMethod: payload.payment_method === 'cash' || payload.payment_method === 'card'
        ? payload.payment_method : prev.paymentMethod,
    };

    // 只數 payload.category。說明是拿分類名補的也不另外算一次。
    const category = typeof payload.category === 'string' ? payload.category.trim() : '';
    if (category) {
      const count = (prev.categories.find((c) => c.name === category)?.count ?? 0) + 1;
      next.categories = [{ name: category, count }, ...prev.categories.filter((c) => c.name !== category)]
        .slice(0, CATEGORIES_MAX);
    }

    const people = new Set(members.filter((m) => !m.is_pot).map((m) => m.id));
    const payers = (Array.isArray(payload.payers) ? payload.payers : []) as Array<{ member_id: string }>;
    if (payers.length === 1 && people.has(payers[0]!.member_id)) next.payerId = payers[0]!.member_id;

    const split = payload.split as { mode?: string; members?: string[] } | undefined;
    const potPaid = payers.some((p) => members.some((m) => m.is_pot && m.id === p.member_id));
    if (payload.kind === 'shared' && split?.mode === 'equal' && !potPaid) {
      const group = [...new Set(split.members ?? [])].filter((m) => people.has(m)).sort();
      if (group.length >= 1 && group.length < people.size) {
        const key = group.join('\n');
        next.groups = [group, ...prev.groups.filter((g) => [...g].sort().join('\n') !== key)]
          .slice(0, GROUPS_MAX);
      }
    }

    store.value = [{ tripId: id, entry: next }, ...store.value.filter((r) => r.tripId !== id)]
      .slice(0, TRIPS_MAX);
  }

  return { defaults, categoryChips, recentGroups, rememberExpense };
}
