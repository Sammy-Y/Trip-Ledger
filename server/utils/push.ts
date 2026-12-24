/**
 * Web Push(VAPID)。
 *
 * 刻意送「不帶 payload」的空推播:有 payload 就得實作 aes128gcm 加密,
 * 空推播只需要 VAPID 簽章。Service Worker 收到後自己回打 API 取內容 ——
 * 少掉一整套加密程式碼,行程細節也不會經過第三方推播服務。
 */
export type VapidConfig = { privateJwk: string; publicKey: string; subject: string };

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function vapidJwt(cfg: VapidConfig, audience: string): Promise<string> {
  const enc = new TextEncoder();
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = {
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: cfg.subject || 'mailto:admin@example.com',
  };
  const input = `${b64url(enc.encode(JSON.stringify(header)))}.${b64url(enc.encode(JSON.stringify(payload)))}`;

  const key = await crypto.subtle.importKey(
    'jwk', JSON.parse(cfg.privateJwk),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(input));
  return `${input}.${b64url(sig)}`;
}

/**
 * 這個網址是不是可以放心讓伺服器去打的推播端點。
 *
 * endpoint 是 client 送來的字串,而伺服器會帶著 VAPID JWT 對它發 POST ——
 * 不擋的話任何拿到分享連結的人都能叫伺服器打內網。真正的推播服務一定是
 * 公開網域的 https,所以 IP 字面值、localhost、內網慣用的尾碼一律不收。
 * (URL 解析器會把 2130706433、0x7f.1 這類寫法正規化成點分十進位,一起擋掉。)
 */
export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.replace(/\.+$/, '');
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) return false;
  // 沒有點的主機名(localhost、router…)只在內網解析得到
  if (!host.includes('.')) return false;
  return !/\.(localhost|local|internal|lan|home\.arpa)$/.test(host);
}

/** 單次發送的上限。推播服務卡住不能讓整輪 cron 跟著卡住。 */
const PUSH_TIMEOUT_MS = 10_000;

/**
 * 回傳 'sent' | 'gone'(訂閱失效,呼叫端應刪除)| 'error'。
 * 不丟例外:一台裝置的問題不能中斷其他裝置。
 */
export async function sendEmptyPush(cfg: VapidConfig, endpoint: string): Promise<'sent' | 'gone' | 'error'> {
  if (!cfg.privateJwk || !cfg.publicKey) return 'error';
  try {
    const jwt = await vapidJwt(cfg, new URL(endpoint).origin);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        TTL: '3600',
        Authorization: `vapid t=${jwt}, k=${cfg.publicKey}`,
        'Content-Length': '0',
      },
      // 不跟轉址:否則通過上面檢查的網址可以再把我們導去別的地方
      redirect: 'manual',
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
    if (res.status === 404 || res.status === 410) return 'gone';
    return res.ok ? 'sent' : 'error';
  } catch (e) {
    console.warn('[push] 發送失敗', String(e));
    return 'error';
  }
}
