/**
 * 支出輸入驗證(POST / PATCH 共用)。
 *   node --experimental-strip-types test/expense-input.test.ts
 */
import { group, check, eq, summary } from './_harness.ts';
import { openD1 } from './_d1.ts';

const { parseExpenseInput } = await import('../server/utils/expense-input.ts');
const { d1 } = openD1();

const ok = {
  kind: 'shared', description: '晚餐', currency: 'JPY', amount: 1000, spent_at: '2026-03-08',
  payers: [{ member_id: 'a' }], split: { mode: 'equal', members: ['a', 'b'] },
};
const parse = (patch: Record<string, unknown> = {}, base = 'TWD') =>
  parseExpenseInput(d1, { ...ok, ...patch }, base);

async function rejects(name: string, patch: Record<string, unknown>) {
  try {
    await parse(patch);
    check(name, false, '沒有被擋');
  } catch (e: any) {
    check(name, e.statusCode === 400 && /[一-鿿]/.test(e.statusMessage ?? ''),
      `${e.statusCode} ${e.message}`);
  }
}

group('[合法]');
{
  const v = await parse();
  eq('預設 cash', v.method, 'cash');
  eq('amountMinor', v.amountMinor, 1000);
  eq('override 沒給 = null', v.fxRateOverride, null);
  eq('markup 沒給 = null', v.markup, null);
  eq('category / note 預設 null', [v.category, v.note], [null, null]);
}
eq('數字字串可轉換', (await parse({ amount: '12.5', currency: 'TWD' })).amountMinor, 1250);
eq('負數支出', (await parse({ amount: -500 })).amountMinor, -500);
eq('小數日幣四捨五入照舊', (await parse({ amount: 100.5 })).amountMinor, 101);
eq('spent_at 原樣保留', (await parse({ spent_at: '2026-03-08T12:00:00.000Z' })).spentAt, '2026-03-08T12:00:00.000Z');
eq('閏日', (await parse({ spent_at: '2028-02-29' })).spentAt, '2028-02-29');
eq('¥1 三人均分合法', (await parse({ amount: 1, split: { mode: 'equal', members: ['a', 'b', 'c'] } })).amountMinor, 1);
eq('override 數字字串', (await parse({ fx_rate_override: '0.21' })).fxRateOverride, 0.21);
eq('本位幣的 override 存 null', (await parse({ fx_rate_override: 2 }, 'JPY')).fxRateOverride, null);
eq('本位幣的 markup 歸零', (await parse({ fx_markup_pct: 500 }, 'JPY')).markup, 0);
eq('負數 exact', (await parse({ amount: -100, split: { mode: 'exact', amounts: { a: -40, b: -60 } } })).amountMinor, -100);

group('[拒絕] 一律 400 + 中文訊息');
for (const [name, patch] of [
  ['kind 缺少', { kind: undefined }], ['kind 亂填', { kind: 'weird' }],
  ['payment_method 亂填', { payment_method: 'bitcoin' }],
  ['description 空白', { description: '  ' }], ['description 非字串', { description: 5 }],
  ['category 非字串', { category: 1 }], ['note 非字串', { note: {} }],
  ['currency 不存在', { currency: 'ZZZ' }], ['currency 缺少', { currency: undefined }],
  ['amount 缺少', { amount: undefined }], ['amount 0', { amount: 0 }], ['amount 換算後 0', { amount: 0.4 }],
  ['amount 非數字', { amount: 'abc' }], ['amount 空字串', { amount: '' }], ['amount 無限大', { amount: 1e400 }],
  ['amount 超出安全整數', { amount: 1e30 }], ['amount 布林', { amount: true }],
  ['spent_at 缺少', { spent_at: undefined }], ['spent_at 中文', { spent_at: '昨天' }],
  ['spent_at 斜線', { spent_at: '2026/9/1' }], ['spent_at 2/30', { spent_at: '2026-02-30' }],
  ['spent_at 13 月', { spent_at: '2026-13-01' }], ['spent_at 非字串', { spent_at: 20260308 }],
  ['spent_at 黏著雜訊', { spent_at: '2026-03-089' }],
  ['override 0', { fx_rate_override: 0 }], ['override 負', { fx_rate_override: -0.2 }],
  ['override 空字串', { fx_rate_override: '' }], ['override 非數字', { fx_rate_override: 'x' }],
  ['markup 超出範圍', { fx_markup_pct: 101 }],
  ['payers 缺少', { payers: undefined }], ['payers 空', { payers: [] }], ['payers 非陣列', { payers: {} }],
  ['payers 元素 null', { payers: [null] }], ['payer id 非字串', { payers: [{ member_id: 1 }] }],
  ['payers 重複', { payers: [{ member_id: 'a', amount: 500 }, { member_id: 'a', amount: 500 }] }],
  ['payer amount 非數字', { payers: [{ member_id: 'a', amount: 'x' }] }],
  ['personal 多付款人', { kind: 'personal', payers: [{ member_id: 'a', amount: 600 }, { member_id: 'b', amount: 400 }] }],
  ['split 缺少', { split: undefined }], ['mode 亂填', { split: { mode: 'other', amounts: { a: 1000 } } }],
  ['equal 沒有 members', { split: { mode: 'equal' } }], ['equal 空', { split: { mode: 'equal', members: [] } }],
  ['equal 重複', { split: { mode: 'equal', members: ['a', 'a'] } }],
  ['equal 非字串', { split: { mode: 'equal', members: [1] } }],
  ['shares 缺少', { split: { mode: 'shares' } }], ['shares 空', { split: { mode: 'shares', shares: {} } }],
  ['shares 是陣列', { split: { mode: 'shares', shares: [1] } }],
  ['shares 負', { split: { mode: 'shares', shares: { a: 3, b: -1 } } }],
  ['shares 0', { split: { mode: 'shares', shares: { a: 1, b: 0 } } }],
  ['exact 缺少', { split: { mode: 'exact' } }], ['exact 空', { split: { mode: 'exact', amounts: {} } }],
  ['exact 換算後 0', { split: { mode: 'exact', amounts: { a: 1000, b: 0.4 } } }],
  ['exact 正負號不符', { split: { mode: 'exact', amounts: { a: 1500, b: -500 } } }],
  ['exact 非數字', { split: { mode: 'exact', amounts: { a: null } } }],
] as Array<[string, Record<string, unknown>]>) await rejects(name, patch);

for (const body of [null, 'x', []]) {
  try { await parseExpenseInput(d1, body, 'TWD'); check('body 不是物件', false); }
  catch (e: any) { eq(`body = ${JSON.stringify(body)} → 400`, e.statusCode, 400); }
}

process.exit(summary() > 0 ? 1 : 0);
