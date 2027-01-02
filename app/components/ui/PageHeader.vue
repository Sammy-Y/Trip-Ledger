<script setup lang="ts">
/**
 * 每一頁最上面的標題列。自動註冊名稱是 <UiPageHeader>。整頁唯一的 h1 在這裡。
 *
 *   <UiPageHeader title="總覽">
 *     <template #action><UiAppButton variant="outline" size="sm">重新整理</UiAppButton></template>
 *   </UiPageHeader>
 *   <UiPageHeader title="成員" :back="`/t/${tripId}/more`" />
 *
 * 手機:小字旅程名(點了回旅程列表)+ 大標 + 右側按鈕,黏在頂端;
 *       給了 back 就多一顆「返回」。
 * md 以上:大標 + 右側按鈕。旅程名在側邊欄,返回也用不到。
 *
 * 黏住的只有旅程名 + 大標那一塊;說明文字和預設 slot 會捲走,不然手機畫面會被吃掉一大截。
 * 所以是兩個根節點(sticky 不能再包一層),class 落在最後一塊。
 *
 * 左右的負邊距是配合 layouts/default.vue 的手機內距(px-4),黏住時底色才蓋得滿。
 * 只用在旅程頁(/t/[trip]/*)的根節點直接子層,包在別的小容器裡 sticky 會失效。
 */
defineOptions({ inheritAttrs: false });

defineProps<{
  title: string;
  /** 手機版「返回」要去的路由 */
  back?: string;
  description?: string;
}>();

const { tripLoading, displayName } = useTripName();
</script>

<template>
  <header
    v-bind="description || $slots.default ? {} : $attrs"
    class="sticky top-0 z-20 -mx-4 bg-background/95 px-4 pb-2 backdrop-blur-md md:static md:mx-0 md:bg-transparent md:p-0 md:backdrop-blur-none"
  >
    <!-- 44px 的點擊範圍往上吃掉版面的上內距(-mt-3),文字貼在下緣,不會蓋到標題 -->
    <NuxtLink
      to="/"
      class="-mt-3 flex min-h-11 w-fit max-w-full items-end gap-0.5 pr-4 pb-0.5 text-xs text-muted-foreground md:hidden"
      :aria-label="`回旅程列表(目前:${displayName})`"
    >
      <Icon name="lucide:chevron-left" size="1rem" class="shrink-0" aria-hidden="true" />
      <ScSkeleton v-if="tripLoading" class="h-4 w-32 bg-muted" />
      <span v-else class="truncate leading-4">{{ displayName }}</span>
    </NuxtLink>

    <div class="flex min-w-0 items-center justify-between gap-3 md:min-h-11">
      <h1 class="min-w-0 text-[1.375rem] leading-tight font-bold break-words md:text-[1.625rem]">{{ title }}</h1>
      <div v-if="$slots.action || back" class="flex shrink-0 items-center gap-2">
        <slot name="action" />
        <UiAppButton v-if="back" :to="back" variant="outline" size="sm" class="h-11 rounded-full px-3.5 md:hidden">
          返回
        </UiAppButton>
      </div>
    </div>
  </header>

  <div v-if="description || $slots.default" v-bind="$attrs">
    <p v-if="description" class="text-sm leading-relaxed text-muted-foreground">{{ description }}</p>
    <slot />
  </div>
</template>
