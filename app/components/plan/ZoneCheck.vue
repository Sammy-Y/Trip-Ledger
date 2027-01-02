<script setup lang="ts">
/**
 * 「確認一下時間對不對」的時區換算框。自動註冊名稱是 <PlanZoneCheck>。
 * 新增預約與訂位面板共用;提醒時間之類的補充放預設 slot。
 */
defineProps<{
  zones: ReadonlyArray<{ id: string; label: string; text: string; isInput: boolean }>;
  /** 給了才多列一行「存進資料庫(UTC)」 */
  iso?: string;
}>();
</script>

<template>
  <div class="rounded-xl bg-muted p-3">
    <p class="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground">
      <Icon name="lucide:globe" size="0.875rem" class="shrink-0" />
      確認一下時間對不對
    </p>

    <dl class="flex flex-col gap-1.5 text-xs">
      <div v-for="z in zones" :key="z.id" class="flex items-baseline justify-between gap-3">
        <dt class="shrink-0" :class="z.isInput ? 'font-semibold text-foreground' : 'text-muted-foreground'">
          {{ z.label }}<ScBadge v-if="z.isInput" variant="neutral" class="ml-1">你輸入的</ScBadge>
        </dt>
        <dd class="tnum text-right" :class="z.isInput ? 'font-semibold text-foreground' : 'text-muted-foreground'">
          {{ z.text }}
        </dd>
      </div>
      <div v-if="iso !== undefined" class="flex items-baseline justify-between gap-3 border-t pt-1.5">
        <dt class="shrink-0 text-muted-foreground">
          存進資料庫(UTC)
        </dt>
        <dd class="tnum text-right text-muted-foreground">
          {{ iso }}
        </dd>
      </div>
    </dl>

    <slot />
  </div>
</template>
