/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import type { PushNotice } from '../../shared/types';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: any };

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

/**
 * 推播刻意不帶 payload(見 server/utils/push.ts),
 * 所以這裡收到 push 後自己回打 API 取要顯示的內容。
 * 好處:不用實作 aes128gcm 加密,行程細節也不經過第三方推播服務。
 *
 * 用這台裝置的 endpoint 去問,拿到的就是伺服器「決定要發的那幾筆」(可能跨旅程),
 * 不用在裝置上另外記是哪一趟。
 */
self.addEventListener('push', (event: PushEvent) => {
  event.waitUntil((async () => {
    const notices = await fetchNotices();
    const show = (title: string, body: string, tag: string, url: string) =>
      self.registration.showNotification(title, {
        body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        tag,
        // 帶著網址,notificationclick 才知道要開哪裡
        data: { url },
      });

    // 收到 push 一定要顯示點什麼,取不到內容就用預設文案
    if (!notices.length) return show('訂位即將開放', '點開看哪一家', 'reservation', '/');

    // 每一筆各一則:同時到期的兩家店不能互相蓋掉。點了直接開到那趟旅程的「行程與預約」頁。
    await Promise.all(notices.map((n) => show(
      `${n.name} 即將開放訂位`,
      n.note || '準備搶位',
      `reservation-${n.reservation_id}`,
      `/t/${n.trip_id}/plan`,
    )));
  })());
});

async function fetchNotices(): Promise<PushNotice[]> {
  try {
    const subscription = await self.registration.pushManager.getSubscription();
    if (!subscription) return [];
    const res = await fetch('/api/push/notices', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { notices?: PushNotice[] };
    return data.notices ?? [];
  } catch {
    return [];
  }
}

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string } | undefined)?.url ?? '/';
  event.waitUntil((async () => {
    // 已經開著的分頁優先聚焦,不要每次都開新視窗
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of clients) {
      if (c.url.includes(url)) return c.focus();
    }
    await self.clients.openWindow(url);
  })());
});
