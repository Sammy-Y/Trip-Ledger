/**
 * 支出分類 → 標籤上的一個字與顏色。分類是自由輸入的,對不到就歸「其他」那一色。
 */
export interface CategoryStyle {
  /** 膠囊上的全名;沒填分類時是「其他」 */
  name: string;
  /** 方塊裡的那一個字 */
  char: string;
  /** 前景 + 淡底。要寫完整的 class 名,Tailwind 才掃得到 */
  tone: string;
}

const OTHER_TONE = 'bg-cat-other-soft text-cat-other';

const KNOWN: Record<string, Omit<CategoryStyle, 'name'>> = {
  餐飲: { char: '食', tone: 'bg-cat-food-soft text-cat-food' },
  交通: { char: '交', tone: 'bg-cat-transit-soft text-cat-transit' },
  購物: { char: '購', tone: 'bg-cat-shopping-soft text-cat-shopping' },
  住宿: { char: '住', tone: 'bg-cat-lodging-soft text-cat-lodging' },
  門票: { char: '票', tone: 'bg-cat-ticket-soft text-cat-ticket' },
  其他: { char: '他', tone: OTHER_TONE },
};

export function categoryStyle(category: string | null | undefined): CategoryStyle {
  const name = category?.trim() || '其他';
  // 自訂分類取第一個「字」;用展開運算子,emoji 才不會被切成半個
  const hit = Object.hasOwn(KNOWN, name) ? KNOWN[name]! : { char: [...name][0]!, tone: OTHER_TONE };
  return { name, ...hit };
}
