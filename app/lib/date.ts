/**
 * 日期一律用裝置時區的曆日。不能用 toISOString():那是 UTC,
 * 台灣清晨記的帳會落在前一天。
 */
export function toLocalDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function todayLocal(now = new Date()): string {
  return toLocalDate(now);
}

export function yesterdayLocal(now = new Date()): string {
  // 減一個曆日而不是 24 小時:日光節約切換那天只有 23 小時,會跳過一天。
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  return toLocalDate(d);
}
