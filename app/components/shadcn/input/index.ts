export { default as Input } from "./Input.vue"

/**
 * 長得像輸入框的「按鈕」共用的外觀(日期、時間這種點了才跳出面板的控件)。
 * 和 Input.vue 同一套高度、框線、字級,排在同一列才不會一高一低。
 */
export const fieldTriggerClass =
  "flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-input bg-card px-3 text-left text-base transition-[color,box-shadow] outline-none cursor-pointer md:text-sm focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3 aria-invalid:border-destructive aria-invalid:ring-destructive/20 disabled:cursor-not-allowed disabled:opacity-50"
