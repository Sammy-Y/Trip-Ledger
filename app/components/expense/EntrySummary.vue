<script lang="ts">
export interface SummaryLine {
  label: string;
  /** 格式化好的金額;純文字的一行給 '' */
  value: string;
  tone?: 'warn';
}
</script>

<script setup lang="ts">
/**
 * 「這筆會這樣記」與還缺什麼。ExpenseForm 用相對路徑明確 import。
 * 只負責排版:每一行的數字由 ExpenseForm 用送出時的同一份試算組好。
 *
 *   預設     一行一項(寬螢幕的摘要卡)
 *   compact  單欄:三行以內串成一句話;再多就和預設一樣一行一項,免得擠成一大段
 */
defineProps<{
  lines: SummaryLine[];
  /** 送出鈕為什麼不能按 */
  problems: string[];
  compact?: boolean;
}>();
</script>

<template>
  <div class="min-w-0 space-y-2">
    <template v-if="lines.length">
      <!-- 分隔用全形逗號:半形的會和金額的千分位混在一起 -->
      <p v-if="compact && lines.length <= 3" class="tnum rounded-xl bg-primary-soft px-3.5 py-3 text-sm leading-relaxed break-words">
        <template v-for="(line, i) in lines" :key="line.label">
          <template v-if="i">，</template><span :class="line.tone === 'warn' && 'font-semibold text-warn'">{{ [line.label, line.value].filter(Boolean).join(' ') }}</span>
        </template>
      </p>
      <!-- 一行一項時提醒的橘字要墊白底,藍底上對比不到 4.5 -->
      <dl v-else class="tnum space-y-2 text-sm" :class="compact && 'rounded-xl bg-primary-soft px-3.5 py-3'">
        <div
          v-for="line in lines" :key="line.label"
          class="flex items-baseline justify-between gap-3"
          :class="line.tone === 'warn' && 'text-warn'"
        >
          <dt class="min-w-0 break-words" :class="!line.tone && 'text-muted-foreground'">{{ line.label }}</dt>
          <dd class="shrink-0 font-semibold whitespace-nowrap">{{ line.value }}</dd>
        </div>
      </dl>
    </template>
    <p v-else-if="!compact" class="text-sm text-muted-foreground">
      填了金額,這裡會顯示每個人分攤多少。
    </p>
    <!-- 白底墊著:提醒的淡橘直接疊在藍色摘要卡上,字的對比不到 4.5 -->
    <div v-if="problems.length" class="rounded-xl bg-card">
      <UiNotice tone="warn" :items="problems" />
    </div>
  </div>
</template>
