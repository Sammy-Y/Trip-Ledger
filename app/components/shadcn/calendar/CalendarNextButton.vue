<script lang="ts" setup>
import type { CalendarNextProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { ChevronRight } from "@lucide/vue"
import { reactiveOmit } from "@vueuse/core"
import { cn } from "cn"
import { CalendarNext, useForwardProps } from "reka-ui"
import { buttonVariants } from '@/components/shadcn/button'

const props = defineProps<CalendarNextProps & { class?: HTMLAttributes["class"] }>()

const delegatedProps = reactiveOmit(props, "class")

const forwardedProps = useForwardProps(delegatedProps)
</script>

<template>
  <CalendarNext
    aria-label="下個月"
    data-slot="calendar-next-button"
    :class="cn(
      buttonVariants({ variant: 'ghost' }),
      'pointer-events-auto size-11 p-0 has-[>svg]:px-0',
      props.class,
    )"
    v-bind="forwardedProps"
  >
    <slot>
      <ChevronRight class="size-4" />
    </slot>
  </CalendarNext>
</template>
