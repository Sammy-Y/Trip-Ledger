/**
 * 支出的輸入驗證 —— POST 與 PATCH 共用。
 *
 * 兩支是同一份資料的兩條寫入路徑,各寫一份遲早只改到一邊(同 utils/exchange.ts)。
 * 這裡只看「送進來的東西本身」;守恆、成員歸屬、公費規則仍在各自的 handler 裡。
 *
 * 全部要在這裡擋成 400:漏過去的值不是撞到 DB 約束變成看不懂的 500,
 * 就是安靜存進去把帳弄壞。
 */
import { toMinor } from './money';

export type ExpenseSplit =
  | { mode: 'equal'; members: string[] }
  | { mode: 'shares'; shares: Record<string, number> }
  | { mode: 'exact'; amounts: Record<string, number> };

const bad = (statusMessage: string) => createError({ statusCode: 400, statusMessage });

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** 數字或數字字串 → 有限的數字;其他一律 null(Number() 會把 ''、true、[] 都變成數字) */
function toNumber(v: unknown): number | null {
  if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function requireMinor(v: unknown, currency: string, label: string): { value: number; minor: number } {
  const value = toNumber(v);
  const minor = value == null ? NaN : toMinor(value, currency);
  if (!Number.isSafeInteger(minor)) throw bad(`${label}必須是數字,而且不能大到失去精度`);
  return { value: value!, minor };
}

/**
 * spent_at 是列表的排序與分日鍵,所以開頭一定要是真實存在的 YYYY-MM-DD;
 * 後面只允許接時間。合法的值原樣存,不截斷。
 */
function requireSpentAt(raw: unknown): string {
  const date = typeof raw === 'string' ? raw.match(/^\d{4}-\d{2}-\d{2}(?=$|[T ])/)?.[0] : undefined;
  // 來回比對:Date 會把 2026-02-30 溢位成 3/2 而不是報錯(見 exchange.ts)
  const t = date ? Date.parse(`${date}T00:00:00Z`) : NaN;
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== date) {
    throw bad('消費日期(spent_at)必填,而且要是真實存在的 YYYY-MM-DD(例:2026-09-01)');
  }
  return raw as string;
}

function optionalText(v: unknown, label: string): string | null {
  if (v == null) return null;
  if (typeof v !== 'string') throw bad(`${label}必須是文字`);
  return v;
}

function memberIds(v: unknown): string[] {
  if (!Array.isArray(v) || !v.length || !v.every((m) => typeof m === 'string')) {
    throw bad('均分需要至少一位分攤成員(split.members)');
  }
  if (new Set(v).size !== v.length) throw bad('分攤名單裡有重複的成員');
  return v as string[];
}

/** 檢查的是**輸入**而不是算出來的結果:¥1 三人均分有人拿到 0 是合法的。 */
function parseSplit(split: unknown, currency: string, amountMinor: number): ExpenseSplit {
  if (!isObject(split) || !split.mode) throw bad('缺少分攤方式(split)');

  if (split.mode === 'equal') return { mode: 'equal', members: memberIds(split.members) };

  if (split.mode === 'shares') {
    const entries = isObject(split.shares) ? Object.entries(split.shares) : [];
    if (!entries.length) throw bad('按份數分攤需要每個人的份數(split.shares)');
    return {
      mode: 'shares',
      shares: Object.fromEntries(entries.map(([id, v]) => {
        const n = toNumber(v);
        if (n == null || n <= 0) throw bad('每個人的份數都必須大於 0(不分攤的人請直接不要列)');
        return [id, n];
      })),
    };
  }

  if (split.mode === 'exact') {
    const entries = isObject(split.amounts) ? Object.entries(split.amounts) : [];
    if (!entries.length) throw bad('指定金額分攤需要每個人的金額(split.amounts)');
    return {
      mode: 'exact',
      amounts: Object.fromEntries(entries.map(([id, v]) => {
        const { value, minor } = requireMinor(v, currency, '分攤金額');
        // 正負混在一起合計照樣對得上,但等於憑空讓某個人收錢
        if (minor === 0 || Math.sign(minor) !== Math.sign(amountMinor)) {
          throw bad('每個人的分攤金額都不能是 0,正負號也要和支出金額一致');
        }
        return [id, value];
      })),
    };
  }

  throw bad('分攤方式(split.mode)只能是 equal、shares 或 exact');
}

export async function parseExpenseInput(dbh: D1Database, body: unknown, baseCurrency: string) {
  if (!isObject(body)) throw bad('請求內容必須是 JSON 物件');
  const b = body;

  const kind = b.kind;
  if (kind !== 'shared' && kind !== 'personal') throw bad('kind 只能是 shared(共同)或 personal(個人)');

  const method = b.payment_method ?? 'cash';
  if (method !== 'cash' && method !== 'card') throw bad('付款方式只能是 cash(現金)或 card(刷卡)');

  const description = b.description;
  if (typeof description !== 'string' || !description.trim()) throw bad('請填寫說明(description)');
  const category = optionalText(b.category, '分類(category)');
  const note = optionalText(b.note, '備註(note)');

  const currency = b.currency;
  if (typeof currency !== 'string' || !currency) throw bad('請選擇幣別(currency)');
  const known = await dbh.prepare(`SELECT code FROM currencies WHERE code = ?`).bind(currency).first();
  if (!known) throw bad(`不支援的幣別:${currency}`);

  // 負數是刻意支援的(退款、代購扣回),只擋 0
  const { value: amount, minor: amountMinor } = requireMinor(b.amount, currency, '金額(amount)');
  if (amountMinor === 0) throw bad('金額不能是 0');

  const spentAt = requireSpentAt(b.spent_at);

  // 0 / 負數的覆寫匯率會讓本位幣統計歸零或變號,而且畫面上不會有任何提示
  let fxRateOverride: number | null = null;
  if (b.fx_rate_override != null) {
    const rate = toNumber(b.fx_rate_override);
    if (rate == null || rate <= 0) throw bad('自訂匯率(fx_rate_override)必須大於 0');
    if (currency !== baseCurrency) fxRateOverride = rate;
  }

  // 本位幣不需要換匯,任何加成都沒有意義 —— 使用者就算送了值也一律歸零。
  // 外幣沒給回 null,由呼叫端套 runtimeConfig 的預設值。
  let markup: number | null = null;
  if (currency === baseCurrency) {
    markup = 0;
  } else if (b.fx_markup_pct != null) {
    markup = Number(b.fx_markup_pct);
    if (!Number.isFinite(markup) || markup < 0 || markup > 100) {
      throw bad('fx_markup_pct 必須是 0 到 100 之間的數字');
    }
  }

  // 沒有付款人就無法結算 —— 這正是原 Excel 卡住的地方,所以這裡直接擋掉。
  if (!Array.isArray(b.payers) || !b.payers.length) throw bad('至少要有一個付款人');
  const payers = b.payers.map((p: unknown) => {
    if (!isObject(p) || typeof p.member_id !== 'string') throw bad('付款人資料格式不對(需要 member_id)');
    return {
      member_id: p.member_id,
      amount: p.amount == null ? null : requireMinor(p.amount, currency, '付款金額').value,
    };
  });
  if (new Set(payers.map((p) => p.member_id)).size !== payers.length) throw bad('付款人不能重複');
  // 個人花費不進結算,第二位付款人墊的錢會永遠沒有人還他
  if (kind === 'personal' && payers.length > 1) {
    throw bad('個人花費只能有一位付款人;要多人墊款請記成共同花費');
  }

  const split = parseSplit(b.split, currency, amountMinor);

  return {
    kind: kind as 'shared' | 'personal', description, category, note, currency, amount, amountMinor,
    method: method as 'cash' | 'card', spentAt, fxRateOverride, markup, payers, split,
  };
}
