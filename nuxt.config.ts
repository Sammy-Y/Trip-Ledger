import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  compatibilityDate: '2026-09-07',

  // SPA 而非 SSR。三個理由:
  //  1. Workers 免費版每次呼叫只有 10ms CPU,SSR 每次都要在那個預算內渲染 Vue
  //  2. 這是 PWA,要離線可用 —— SPA 的離線行為單純得多
  //  3. 私人工具,不需要 SEO
  // server routes(server/api/**)不受影響,照樣全部可用。
  ssr: false,

  // nitro-cloudflare-dev 讓 dev 模式也拿得到 D1 binding（miniflare 模擬）
  modules: ['@vite-pwa/nuxt', 'nitro-cloudflare-dev', '@nuxt/icon', '@vueuse/nuxt', 'shadcn-nuxt'],

  css: ['~/assets/css/main.css'],

  // shadcn-vue 的產生檔放在獨立目錄、用 Sc 前綴。
  // componentDir **不可以**指到 app/components/ui:這個模組會讓該目錄停止被 Nuxt 掃描,
  // 只註冊有 index.ts 的子資料夾,自己寫的 <UiAppButton> 那些會整批消失。
  shadcn: {
    prefix: 'Sc',
    componentDir: '@/components/shadcn',
  },

  // Tailwind v4 走 Vite plugin，不需要 tailwind.config.js（設定寫在 CSS 的 @theme 裡）
  vite: {
    plugins: [tailwindcss()],
  },

  nitro: {
    preset: 'cloudflare_module',
    experimental: {
      tasks: true,
      // asyncContext 是社群回報「讓 task 拿到 Cloudflare binding」的做法。
      // 官方文件未記載,所以 server/utils/cf.ts 另有 self-fetch 後路,
      // 不管這個 flag 有沒有效,cron 都能動。
      asyncContext: true,
    },
    // Nitro 會在 build 時把這些自動寫成 wrangler 的 Cron Triggers。
    // 一律 UTC:0 1 * * * = 台灣 09:00;日本 12:00 JST = 03:00 UTC。
    scheduledTasks: {
      '0 1 * * *': ['fx:sync'],
      '*/5 * * * *': ['reminders:run'],
    },
  },

  // 安全標頭。
  //
  // Referrer-Policy 是這裡最重要的一個:分享連結 /t/<share_token> 的 token
  // 就是這趟旅程的鑰匙,而預設的 referrer 政策會把完整網址送給頁面上
  // 任何一個外連目的地(訂位連結指向的餐廳網站就會在 log 裡看到你的 token)。
  //
  // noindex 則是防止搜尋引擎把某人分享到公開場合的旅程連結收錄起來。
  routeRules: {
    '/**': {
      headers: {
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      },
    },
  },

  app: {
    head: {
      htmlAttrs: { lang: 'zh-Hant-TW' },
      link: [
        { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32.png' },
        { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/favicon-16.png' },
        // iOS 加到主畫面時抓這一張(它不看 manifest 的 icons)
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
      ],
      meta: [
        // 狀態列 / 網址列跟頁面底色(main.css 的 --background)同色;要和 manifest 的兩個顏色一起改
        { name: 'theme-color', content: '#f6f5f9' },
        // iOS 主畫面啟動時的狀態列樣式
        { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
        { name: 'apple-mobile-web-app-title', content: '旅帳' },
      ],
    },
  },

  runtimeConfig: {
    fxBase: 'TWD',
    fxSourceUrl: 'https://open.er-api.com/v6/latest',
    // 估算用的價差假設,不是官方數字。可用每筆的 fx_rate_override 覆寫。
    // 現金預設 0:這個團的做法是**出發前就在台灣換好現金**,
    // 那筆錢的成本在換鈔當下就固定了,記帳時再加一次價差等於重複計價。
    // (如果是在當地 ATM 提領或臨櫃換,那才有價差 —— 那種情況每筆自己填。)
    cashSpreadPct: '0',
    // 刷卡才有國外交易手續費:國際組織費 + 發卡行加收,
    // 台灣的 Visa / Mastercard / JCB 實務上合計約 1.5%(AmEx 約 2%)。
    cardFeePct: '1.5',
    // wrangler secret put NUXT_VAPID_PRIVATE_JWK / NUXT_VAPID_PUBLIC_KEY / NUXT_VAPID_SUBJECT
    vapidPrivateJwk: '',
    vapidPublicKey: '',
    vapidSubject: '',
    // task 走 self-fetch 後路時用的共享密鑰
    taskSecret: '',
    publicOrigin: '',
    // 密碼雜湊的 PBKDF2 迭代次數。
    //
    // ⚠️ 這個值是被 Cloudflare 的 CPU 上限逼出來的妥協,不是安全上的建議值。
    // OWASP 對 PBKDF2-SHA256 的建議是 600,000 次。
    // 實測(node scripts/bench-pbkdf2.mjs,M 系列 Mac):
    //     50,000 →  3.6ms      100,000 →  7.2ms
    //    200,000 → 14.5ms      600,000 → 45.3ms
    // Workers 免費版每次呼叫只有 10ms CPU,而線上的 CPU 比本機慢,
    // 所以 100,000 在免費版上很可能就超標,登入會直接失敗。
    //
    // 升級 Workers Paid(30 秒 CPU)之後,把這個值改成 600000 ——
    // 每個使用者的迭代次數存在自己那一列,舊帳號照樣登得進來,
    // 並在下次登入成功時自動用新參數重算(見 server/api/auth/login.post.ts)。
    // 也就是說「之後再升級」不需要任何資料遷移。
    pbkdf2Iterations: '50000',
  },

  pwa: {
    registerType: 'autoUpdate',
    // injectManifest 才能用自己的 service worker(推播需要)
    strategies: 'injectManifest',
    // ⚠️ 這個 srcDir 是相對於 Nuxt 的 srcDir 解析，而 Nuxt 4 的 srcDir 是 app/，
    // 所以實際位置是 app/service-worker/sw.ts。放在專案根目錄會噴 ENOENT。
    srcDir: 'service-worker',
    filename: 'sw.ts',
    injectManifest: {
      // 自己託管的字型要預先快取,離線時才不會退回系統字。
      // Nuxt 的 PWA 模組會在這個清單後面再補上 _nuxt/builds/**/*.json。
      // ⚠️ 頁面本身的 js / css 一直都不在預先快取清單裡(加字型之前就是這樣),
      // 所以「冷啟動完全離線」目前靠的是瀏覽器的 HTTP 快取,不是這裡。
      globPatterns: ['**/*.woff2'],
    },
    manifest: {
      name: '旅遊記帳',
      short_name: '旅帳',
      lang: 'zh-TW',
      display: 'standalone',
      background_color: '#f6f5f9',
      theme_color: '#f6f5f9',   // 要和 app.head 的 theme-color meta 一致
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        // maskable:Android 會把圖示裁成圓形/圓角,圖形必須落在中央 80% 安全區內。
        // 沒有這一張的話,系統會自己在四周補白邊,看起來像縮小一號的貼紙。
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    devOptions: { enabled: true, type: 'module' },
    // public/ 裡要被 SW 預先快取的檔案
    includeAssets: ['favicon-32.png', 'favicon-16.png', 'apple-touch-icon.png'],
  },
})
