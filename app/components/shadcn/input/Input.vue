<script setup lang="ts">
/**
 * 和上游不同的地方:**不用 v-model 綁原生 input**。
 *
 * v-model 遇到 type="number" 會自己轉型再寫回框裡,打到一半的字會被改掉
 * (例如「00」被收成「0」,游標跳到最後)。這裡往外只送框裡的原始字串,
 * 往內只有在「值真的不一樣」時才寫 DOM —— 使用者正在打的字永遠不會被重排。
 *
 * <ScInput v-model="text" />
 */
import type { HTMLAttributes } from "vue"
import { cn } from "cn"
import { parseAmount } from "./number"

const props = defineProps<{
  defaultValue?: string | number
  modelValue?: string | number | null
  class?: HTMLAttributes["class"]
}>()

const emits = defineEmits<{
  (e: "update:modelValue", payload: string): void
}>()

const el = useTemplateRef<HTMLInputElement>("el")

function sync() {
  const input = el.value
  // undefined = 沒有被控制,框裡的字歸使用者
  if (!input || props.modelValue === undefined) return
  const next = String(props.modelValue ?? "")
  // 數字欄比「值」不比字串:「1.50」和 1.5 是同一件事
  const same = input.type === "number"
    ? parseAmount(input.value) === parseAmount(next)
    : input.value === next
  if (!same) input.value = next
}

onMounted(() => {
  if (props.modelValue === undefined && props.defaultValue !== undefined) {
    el.value!.value = String(props.defaultValue)
  }
  sync()
})
watch(() => props.modelValue, sync, { flush: "post" })

function onInput(event: Event) {
  emits("update:modelValue", (event.target as HTMLInputElement).value)
}

defineExpose({ focus: () => el.value?.focus() })
</script>

<template>
  <input
    ref="el"
    data-slot="input"
    :class="cn(
      'file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground border-input h-11 w-full min-w-0 rounded-xl border bg-card px-3 py-1 text-base transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
      'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3',
      'aria-invalid:ring-destructive/20 aria-invalid:border-destructive',
      // 數字欄的上下小箭頭在記帳表單裡只會誤觸,而且會擠掉右對齊的金額
      '[&[type=number]]:[appearance:textfield] [&::-webkit-inner-spin-button]:m-0 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
      props.class,
    )"
    @input="onInput"
  >
</template>
