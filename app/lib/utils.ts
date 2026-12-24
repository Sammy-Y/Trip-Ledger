/**
 * cn():合併 class,後面的 Tailwind utility 蓋掉前面衝突的那個。
 *
 * app/components/shadcn/ 的產生檔直接 import 'cn' 套件;這裡再出口一次,
 * 是讓自己寫的元件有同一個入口(components.json 的 aliases.utils 指向這裡)。
 */
export { cn } from 'cn'
