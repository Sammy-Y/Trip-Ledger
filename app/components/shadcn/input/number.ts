/**
 * 數字輸入框的「文字 → 值」規則,UiAppField、UiAmountInput 與 ScInput 共用同一份。
 *
 * 空白、或打到一半還不是數字(「1.」「-」)一律是 null,**不是 0** ——
 * 表單靠這個分辨「還沒填」和「填了 0」,兩者送出去的帳不一樣。
 */
export function parseAmount(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}
