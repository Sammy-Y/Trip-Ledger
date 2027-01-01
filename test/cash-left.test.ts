/**
 * 記完現金支出的 toast:誰的現金、要講哪一句。
 */
import { cashPayerOf, cashLeftText } from '../app/lib/cash-left.ts';
import type { WalletCurrency } from '../shared/types.ts';
import { group, check, eq, summary } from './_harness.ts';

const row = (remainingMinor: number, currency = 'JPY') =>
  ({ currency, remainingMinor }) as WalletCurrency;

// ═══════════════════════════════════════════════════════════════
group('[付款人] 只有單一付款人的現金支出才算');

eq('現金、一位付款人', cashPayerOf({ payment_method: 'cash', payers: [{ member_id: 'a' }] }), 'a');
eq('刷卡不算', cashPayerOf({ payment_method: 'card', payers: [{ member_id: 'a' }] }), null);
eq('沒帶付款方式不算', cashPayerOf({ payers: [{ member_id: 'a' }] }), null);
eq('多人合付不算', cashPayerOf({
  payment_method: 'cash',
  payers: [{ member_id: 'a', amount: 1 }, { member_id: 'b', amount: 2 }],
}), null);
eq('沒有付款人', cashPayerOf({ payment_method: 'cash', payers: [] }), null);
eq('沒有 payers 欄位', cashPayerOf({ payment_method: 'cash' }), null);

// ═══════════════════════════════════════════════════════════════
group('[文案] 一律帶名字 / 負數 / 0');

eq('帶名字', cashLeftText({ row: row(6800), name: '小美' }),
  { text: '小美 現金還剩 JP¥6,800', negative: false });
eq('長名字照樣帶全名', cashLeftText({ row: row(6800), name: 'Alexander Christopher Montgomery' }),
  { text: 'Alexander Christopher Montgomery 現金還剩 JP¥6,800', negative: false });
eq('剛好用完不算警示', cashLeftText({ row: row(0), name: '民' }),
  { text: '民 現金還剩 JP¥0', negative: false });
eq('負數:負號在幣別符號前', cashLeftText({ row: row(-500), name: '小美' }),
  { text: '小美 現金變成 -\u2060JP¥500 了,可能有換匯或提款還沒記', negative: true });
eq('差一塊就是負數', cashLeftText({ row: row(-1), name: '民' }),
  { text: '民 現金變成 -\u2060JP¥1 了,可能有換匯或提款還沒記', negative: true });
check('有輔幣的幣別照小數位印',
  cashLeftText({ row: row(12345, 'TWD'), name: '民' }).text === '民 現金還剩 NT$123.45');

process.exit(summary() ? 1 : 0);
