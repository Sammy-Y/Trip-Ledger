/**
 * 說明可以晚點補,但 server 不收空說明,所以由前端補一個佔位字串。
 */
export function placeholderDescription(category: string, now = new Date()): string {
  const name = category.trim();
  if (name) return name;
  const p = (n: number) => String(n).padStart(2, '0');
  return `未命名 ${p(now.getHours())}:${p(now.getMinutes())}`;
}

/** 只認「未命名 HH:mm」—— 用分類名補的那種已經看得出是什麼,不必標「待補說明」。 */
export function isPlaceholderDescription(text: string): boolean {
  return /^未命名 (?:[01]\d|2[0-3]):[0-5]\d$/.test(text);
}
