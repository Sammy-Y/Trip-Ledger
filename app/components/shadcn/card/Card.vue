<!--
  和 shadcn-vue 產生檔不同:只保留外框樣式,版面(padding / gap)由呼叫端決定,
  並加 `as` 保留原本的 section / article / form 語意。
-->
<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { cn } from "cn"
import { Primitive } from "reka-ui"

const props = withDefaults(defineProps<{
  as?: string
  class?: HTMLAttributes["class"]
}>(), {
  as: "div",
})
</script>

<template>
  <Primitive
    :as="props.as"
    data-slot="card"
    :class="cn('rounded-2xl border bg-card text-card-foreground', props.class)"
  >
    <slot />
  </Primitive>
</template>
