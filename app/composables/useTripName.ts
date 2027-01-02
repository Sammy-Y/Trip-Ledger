/**
 * 畫面上要顯示的旅程名稱(外框側邊欄與手機版頁首共用)。
 * useTrip 以 tripId 當 key,多處呼叫只打一次 API。
 */
export function useTripName() {
  const tripId = useTripId();
  const { trip, pending } = useTrip(tripId);

  const tripName = computed(() => trip.value?.name?.trim() || '');
  /** 名稱還在路上時顯示骨架,不要讓標頭空一下再跳出文字 */
  const tripLoading = computed(() => pending.value && !tripName.value);
  /** 載不到名稱時用替代標題:至少讓使用者看得出自己在哪趟旅程 */
  const displayName = computed(() =>
    tripName.value || (tripId.value ? `旅程 ${tripId.value.slice(0, 6)}` : '旅遊記帳'));

  return { tripName, tripLoading, displayName };
}
