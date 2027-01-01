import { formatMoney } from '~~/shared/money';

/** 把轉帳清單組成可以貼到聊天室的純文字:第一行是標題,之後一筆一行。 */
export function transferText({ currency, heading, transfers, nameOf }: {
  currency: string;
  heading: string;
  transfers: ReadonlyArray<{ from: string; to: string; amountMinor: number }>;
  nameOf: (id: string) => string;
}): string {
  const lines = transfers.map(
    t => `${nameOf(t.from)} → ${nameOf(t.to)} ${formatMoney(t.amountMinor, currency)}`,
  );
  return [heading, ...lines].join('\n');
}
