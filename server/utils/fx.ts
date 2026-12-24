/**
 * 匯率同步與查詢。
 *
 * 刻意寫成「把 db 當參數傳進來」的純函式,不從 event 或 async context 自己撈 binding。
 * 這樣 API route 和 scheduled task 都能呼叫,也能在 node 裡直接測。
 *
 * 為什麼不用台灣銀行牌告:
 *   台銀 CSV(rate.bot.com.tw/xrt/flcsv/0/day)有 JS bot challenge,實測從機房 IP
 *   只會拿到 "Challenge Validation" 頁,換 User-Agent 也無效 → Worker 一定被擋。
 *   (台銀是唯一有現金/即期買賣四價的權威來源,真要那個精度得靠家用網路的機器抓再回填。)
 *
 * open.er-api.com 給的是**中價**,不是你換現金或刷卡的成本價 —— 價差在 money.ts 用 markup 處理。
 */
export type FxConfig = { base: string; sourceUrl: string };

const WANTED = ['JPY', 'USD', 'KRW', 'EUR', 'HKD', 'CNY', 'THB', 'SGD'];

export async function syncRates(dbh: D1Database, cfg: FxConfig) {
  const url = `${cfg.sourceUrl}/${cfg.base}`;
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) return { ok: false as const, error: `HTTP ${res.status}` };

  const data = (await res.json()) as {
    result?: string;
    time_last_update_utc?: string;
    rates?: Record<string, number>;
  };
  if (data.result !== 'success' || !data.rates) return { ok: false as const, error: 'unexpected payload' };

  const rateDate = new Date(data.time_last_update_utc ?? Date.now()).toISOString().slice(0, 10);
  const stmt = dbh.prepare(
    `INSERT INTO fx_rates (rate_date, base, currency, rate, source)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(rate_date, base, currency) DO UPDATE SET
       rate = excluded.rate, source = excluded.source, fetched_at = datetime('now')`,
  );

  const batch = [];
  for (const code of WANTED) {
    // 回傳是「1 base = N foreign」,我們要存「1 foreign = ? base」,取倒數。
    const perBase = data.rates[code];
    if (!perBase || perBase <= 0) continue;
    batch.push(stmt.bind(rateDate, cfg.base, code, 1 / perBase, 'open.er-api.com'));
  }
  if (batch.length) await dbh.batch(batch);

  // 剛拿到新匯率,順手把還沒有 snapshot 的支出補上 —— 理由見 backfillMissingRates。
  // 放在這裡而不是各個呼叫端:task 走 binding、endpoint 走 HTTP,
  // 兩條路都會經過 syncRates,只有這裡是唯一不會漏掉的位置。
  const backfilled = await backfillMissingRates(dbh, cfg.base);

  return { ok: true as const, date: rateDate, count: batch.length, backfilled };
}

/** 一次補多少筆就好。免費版 Workers 每次呼叫只有 10ms CPU,不要一次掃全表。 */
const BACKFILL_LIMIT = 500;

/**
 * 一次最多查幾種(本位幣, 幣別, 日期)組合。一組最多 4 次查詢,而 D1 每次 Worker 呼叫的
 * 查詢數有上限(免費版文件寫 1000):超過會在寫入前丟例外,一筆都補不到,隔天又是同一批。
 */
const BACKFILL_COMBOS = 100;

/**
 * 把 `fx_rate IS NULL` 的支出補上匯率 snapshot。
 *
 * ── 為什麼需要這支 ────────────────────────────────────────────
 *
 * 記帳時如果 fx_rates 是空的(還沒跑過 sync-rates),`rateOn()` 會回 null,
 * 那筆支出的 fx_rate 就留空。而 balance.get.ts 對 fx_rate 為 null 的列
 * **退回用「今天」的匯率**換算 —— 於是那筆支出的台幣金額**每天都會變**,
 * 而且支出明細(顯示存下來的匯率)和總覽/結算(顯示今天的匯率)會對不起來。
 *
 * 「同一筆帳今天看和明天看要是同一個數字」是這個 App 的基本承諾,
 * 所以只要匯率一旦可得,就要把它釘進那筆支出裡,讓它停止漂移。
 *
 * 補的是**消費當日**的匯率(和記帳時同一套 rateOn 政策,含 fallback:earliest 標記),
 * 不是今天的 —— 否則補完之後數字雖然固定了,但固定在錯的值上。
 */
export async function backfillMissingRates(dbh: D1Database, pivot = 'TWD') {
  // 只挑「現在解得掉」的列。解不掉的(沒有任何匯率的幣別)如果也撈出來,
  // 累積到 LIMIT 筆之後會永遠佔住窗口,後面的列一筆都補不到。
  // 這四個條件要和 rateOn() 回傳非 null 的情況一致:本位幣 / 直接 / 單腿 / 兩腿同日。
  const rows = await dbh.prepare(
    `SELECT e.id, e.currency, e.spent_at, t.base_currency
     FROM expenses e JOIN trips t ON t.id = e.trip_id
     WHERE e.fx_rate IS NULL AND (
       e.currency = t.base_currency
       OR EXISTS (SELECT 1 FROM fx_rates r
                  WHERE r.base = t.base_currency AND r.currency = e.currency)
       OR (e.currency = ?1 AND EXISTS (SELECT 1 FROM fx_rates r
                  WHERE r.base = ?1 AND r.currency = t.base_currency))
       OR EXISTS (SELECT 1 FROM fx_rates c JOIN fx_rates b
                    ON b.base = c.base AND b.rate_date = c.rate_date
                  WHERE c.base = ?1 AND c.currency = e.currency AND b.currency = t.base_currency)
     )
     ORDER BY e.created_at
     LIMIT ?2`,
  ).bind(pivot, BACKFILL_LIMIT).all<{
    id: string; currency: string; spent_at: string; base_currency: string;
  }>();

  const pending = rows.results ?? [];

  // 同一天同一個幣別只查一次匯率 —— 幾十筆支出通常只有幾種組合,
  // 逐筆查會變成幾百次 D1 往返。超出組合上限的列留到下次:
  // 這次補掉的不會再被撈出來,所以每次都會前進。
  const comboKey = (r: (typeof pending)[number]) =>
    `${r.base_currency}|${r.currency}|${r.spent_at.slice(0, 10)}`;
  const resolved = new Map<string, { rate: number; date: string; source: string } | null>();
  for (const r of pending) {
    const key = comboKey(r);
    if (resolved.has(key) || resolved.size >= BACKFILL_COMBOS) continue;
    resolved.set(key, await rateOn(dbh, r.base_currency, r.currency, r.spent_at.slice(0, 10), pivot));
  }

  // 上面查匯率要好幾次往返,這段時間內支出可能已被 PATCH 改過:
  // 已經有匯率的不能蓋,幣別或日期換了的也不能套舊的查詢結果。
  const stmt = dbh.prepare(
    `UPDATE expenses SET fx_rate = ?, fx_rate_date = ?, fx_rate_source = ?
     WHERE id = ? AND fx_rate IS NULL AND currency = ? AND spent_at = ?`,
  );
  const updates = [];
  for (const r of pending) {
    const fx = resolved.get(comboKey(r));
    if (!fx) continue;
    updates.push(stmt.bind(fx.rate, fx.date, fx.source, r.id, r.currency, r.spent_at));
  }
  const written = updates.length ? await dbh.batch(updates) : [];
  const updated = written.reduce((n, w) => n + w.meta.changes, 0);

  // 仍然沒有匯率的筆數(WANTED 之外的幣別等)。留著 null,下次再試。
  const left = await dbh.prepare(
    `SELECT COUNT(*) AS n FROM expenses WHERE fx_rate IS NULL`,
  ).first<{ n: number }>();

  return { updated, unresolved: left?.n ?? 0 };
}

/**
 * 取某日匯率。優先往前找「消費當日或之前」最近的一筆。
 *
 * 若完全找不到(常見於補登或從 Excel 匯入舊行程 —— 免費 API 只給最新匯率,
 * 沒有歷史資料可回填),則退而使用**現有最早**的一筆,並把 source 標成
 * `fallback:earliest`。這樣做的理由:
 *   - 回傳 null 會讓 expenses.fx_rate 留空,之後任何統計都得再猜一次匯率
 *   - 標記來源讓它可稽核 —— UI 可以提示「此筆為近似匯率」並讓使用者用
 *     fx_rate_override 照信用卡帳單回填正確數字
 *
 * fx_rates 只同步 base = pivot(runtimeConfig.fxBase)的列,所以本位幣不是 pivot 的
 * 旅程(例如 JPY)多半沒有直接匯率 —— 那時經由 pivot 推導交叉匯率(見 crossRateOn)。
 * 直接匯率(含它的 fallback)一律優先。
 */
export async function rateOn(
  dbh: D1Database, base: string, currency: string, onDate: string, pivot = 'TWD',
) {
  if (currency === base) return { rate: 1, date: onDate, source: 'identity', approximate: false };

  const onOrBefore = await dbh.prepare(
    `SELECT rate, rate_date, source FROM fx_rates
     WHERE base = ? AND currency = ? AND rate_date <= ?
     ORDER BY rate_date DESC LIMIT 1`,
  ).bind(base, currency, onDate).first<{ rate: number; rate_date: string; source: string }>();
  if (onOrBefore) {
    return { rate: onOrBefore.rate, date: onOrBefore.rate_date, source: onOrBefore.source, approximate: false };
  }

  const earliest = await dbh.prepare(
    `SELECT rate, rate_date, source FROM fx_rates
     WHERE base = ? AND currency = ?
     ORDER BY rate_date ASC LIMIT 1`,
  ).bind(base, currency).first<{ rate: number; rate_date: string; source: string }>();
  if (!earliest) return crossRateOn(dbh, base, currency, onDate, pivot);

  return {
    rate: earliest.rate,
    date: earliest.rate_date,
    source: `${earliest.source} (fallback:earliest)`,
    approximate: true,
  };
}

/**
 * rate(base←currency) = rate_pivot(currency) / rate_pivot(base),pivot 自己是 1。
 *
 * 兩條腿必須是**同一個 rate_date**:拿不同天的兩個數字相除,
 * 得到的匯率在任何一天都不存在。
 */
async function crossRateOn(
  dbh: D1Database, base: string, currency: string, onDate: string, pivot: string,
) {
  // base 就是 pivot 的話,交叉匯率等於直接匯率,而那個剛剛已經查過了
  if (base === pivot) return null;

  // currency 是 pivot 時只有一條腿(分子是 1),否則兩條腿用 JOIN 對齊日期。
  // ?4 = 1 取「當日或之前最近」,0 取「最早」。
  const find = (onOrBefore: boolean) => (currency === pivot
    ? dbh.prepare(
        `SELECT 1.0 / rate AS rate, rate_date, source FROM fx_rates
         WHERE base = ?1 AND currency = ?2 AND (?4 = 0 OR rate_date <= ?3)
         ORDER BY CASE WHEN ?4 = 1 THEN rate_date END DESC, rate_date ASC LIMIT 1`,
      ).bind(pivot, base, onDate, onOrBefore ? 1 : 0)
    : dbh.prepare(
        `SELECT c.rate / b.rate AS rate, c.rate_date, c.source
         FROM fx_rates c JOIN fx_rates b
           ON b.base = c.base AND b.rate_date = c.rate_date AND b.currency = ?2
         WHERE c.base = ?1 AND c.currency = ?5 AND (?4 = 0 OR c.rate_date <= ?3)
         ORDER BY CASE WHEN ?4 = 1 THEN c.rate_date END DESC, c.rate_date ASC LIMIT 1`,
      ).bind(pivot, base, onDate, onOrBefore ? 1 : 0, currency)
  ).first<{ rate: number; rate_date: string; source: string }>();

  const hit = await find(true);
  const row = hit ?? await find(false);
  if (!row) return null;

  const source = `${row.source} (cross:${pivot})`;
  return {
    rate: row.rate,
    date: row.rate_date,
    // '(fallback:earliest)' 這個字樣前端靠它判斷「近似匯率」,不能改
    source: hit ? source : `${source} (fallback:earliest)`,
    approximate: !hit,
  };
}
