<script setup lang="ts">
import type { TabsListProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { cn } from "cn"
import { TabsList } from "reka-ui"

const props = defineProps<TabsListProps & { class?: HTMLAttributes["class"] }>()

const delegatedProps = reactiveOmit(props, "class")
</script>

<template>
  <TabsList
    data-slot="tabs-list"
    v-bind="delegatedProps"
    :class="cn(
      // h-12 扣掉上下 p-0.5,裡面的 trigger 剛好 44px
      'bg-muted text-muted-foreground inline-flex h-12 w-fit items-center justify-center rounded-xl p-0.5',
      props.class,
    )"
  >
    <slot />
  </TabsList>
</template>
