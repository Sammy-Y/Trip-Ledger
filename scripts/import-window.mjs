/**
 * import-excel.mjs 的分批匯入窗口規則。抽出來是為了能測:import 這支不會觸發匯入。
 *
 * 'pre'(行前付的)只屬於**含旅程第一天**的那一批,'wrap'(跨全程彙總、回程)
 * 只屬於**含最後一天**的那一批。整個落在旅程之外的窗口兩者都不含 ——
 * 這樣互不重疊、合起來又蓋滿的幾個窗口,每一列恰好匯一次。
 */
const DAY = 86_400_000;
const shiftDay = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** from / until 是 YYYY-MM-DD 或 null(不限)。 */
export function importWindow({ from, until, tripStart, tripEnd }) {
  for (const d of [from, until]) {
    if (d != null && !(/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && shiftDay(d, 0) === d)) {
      throw new Error(`日期要寫成 YYYY-MM-DD:${d}`);
    }
  }
  if (from && until && from > until) throw new Error(`--from(${from})不能晚於 --until(${until})`);

  const covers = (d) => (!from || from <= d) && (!until || until >= d);
  const hasStart = covers(tripStart);
  const hasEnd = covers(tripEnd);

  // 這次窗口以外的部分:之前一段、之後一段。之前那段只有在 from 晚於第一天
  // 時才有東西(不然 'pre' 已經在這批了,再印會匯兩次);之後同理。
  const rest = [];
  if (from && from > tripStart) rest.push({ until: shiftDay(from, -1) });
  if (until && until < tripEnd) rest.push({ from: shiftDay(until, 1) });

  return {
    hasStart,
    hasEnd,
    /** date 為 null 的列改看 stage。 */
    includes(date, stage) {
      if (date) return covers(date);
      return stage === 'wrap' ? hasEnd : hasStart;
    },
    rest,
  };
}
