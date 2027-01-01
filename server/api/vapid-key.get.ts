/**
 * VAPID 公鑰 —— 瀏覽器訂閱推播時要用(applicationServerKey)。
 *
 * 公鑰本來就是公開的,所以不需要登入;私鑰(vapidPrivateJwk)絕不能從這裡出去。
 * 沒設定就回空字串,前端會顯示「伺服器還沒設定推播金鑰」。
 */
export default defineEventHandler((event) => {
  const key = useRuntimeConfig(event).vapidPublicKey;
  return { publicKey: typeof key === 'string' ? key : '' };
});
