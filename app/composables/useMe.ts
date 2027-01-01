import type { ComputedRef, MaybeRefOrGetter, Ref } from 'vue';
import type { Member } from '~~/shared/types';
import { putMe, resolveMe, sanitizeMeStore, shouldAskMe, type MeEntry, type MeStore } from '~/lib/me';

const STORE_KEY = 'trip-ledger:me';

const useMeStore = createGlobalState((): Ref<MeStore> => {
  try {
    return useLocalStorage<MeStore>(STORE_KEY, [], {
      // localStorage 整個不能用時退化成純記憶體,畫面照常
      onError: () => {},
      serializer: {
        read: (value: string) => {
          try {
            return sanitizeMeStore(JSON.parse(value));
          } catch {
            return [];
          }
        },
        write: (value: MeStore) => JSON.stringify(value),
      },
    });
  } catch {
    return ref<MeStore>([]);
  }
});

/**
 * 這台手機上「我是哪一位」,逐旅程。
 *
 * @param tripId 要傳 trip.id,不是網址那一段(同一趟可能用 id 或 share_token 進來)
 * @param people 這趟的成員名單;公費會被忽略
 */
export function useMe(
  tripId: MaybeRefOrGetter<string | null | undefined>,
  people: MaybeRefOrGetter<Member[]>,
): {
  me: ComputedRef<Member | null>;
  meId: ComputedRef<string | null>;
  shouldAsk: ComputedRef<boolean>;
  choose: (memberId: string) => void;
  skip: () => void;
} {
  const store = useMeStore();
  const entry = computed<MeEntry | null>(() =>
    store.value.find((r) => r.tripId === toValue(tripId)) ?? null);

  const me = computed<Member | null>(() => resolveMe(toValue(people), entry.value));
  const meId = computed<string | null>(() => me.value?.id ?? null);
  // 不知道是哪一趟就不問:問了也存不起來
  const shouldAsk = computed<boolean>(() => !!toValue(tripId) && shouldAskMe(toValue(people), entry.value));

  function save(memberId: string | null, skipped: boolean): void {
    const id = toValue(tripId);
    if (!id) return;
    store.value = putMe(store.value, { tripId: id, memberId, skipped });
  }

  return {
    me,
    meId,
    shouldAsk,
    choose: (memberId: string) => save(memberId, false),
    skip: () => save(null, true),
  };
}
