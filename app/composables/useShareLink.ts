/**
 * 分享這趟旅程的連結(總覽標題列與「更多」頁共用)。
 *
 * shareHref 是 null 代表拿不到分享金鑰(不是擁有者),呼叫端就不要顯示入口。
 */
export function useShareLink() {
  const route = useRoute();
  const tripId = useTripId();
  const { shareUrl } = useTrip(tripId);
  const { copyText } = useShareText();
  const toast = useToast();

  /**
   * 分享用的網址。
   *
   * ⚠️ 不能直接用 window.location.href。從旅程列表點進來時網址是
   * /t/<trip-id>/...,而 trip id 對沒有權限的人是無效的 —— 複製那個給朋友,
   * 對方只會看到「找不到這個旅程」。一定要把識別碼換成 share_token,
   * 同時保留目前所在的子頁面(旅伴點進來會落在同一個畫面)。
   * 「更多」只是選單,從那裡分享就給旅程首頁。
   */
  const shareHref = computed<string | null>(() => {
    if (!shareUrl.value) return null;
    const suffix = route.path.replace(`/t/${tripId.value}`, '').replace(/\/+$/, '');
    return `${shareUrl.value}${suffix === '/more' ? '' : suffix}`;
  });

  async function copyShareLink(): Promise<void> {
    const url = shareHref.value;
    if (!url) return;
    if (await copyText(url)) toast.success('已複製連結');
    // 網址列上的不一定是分享用的那個,失敗時要把正確的網址印出來讓人手動複製
    else toast.error('複製失敗,請手動複製這個網址', { description: url, duration: 15000 });
  }

  return { shareHref, copyShareLink };
}
