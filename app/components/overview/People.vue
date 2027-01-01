<script setup lang="ts">
/**
 * 每人這趟花費。自動註冊名稱是 <OverviewPeople>。
 *
 * 平常只看「誰花了多少」;共同 / 個人怎麼組成、誰還要付、逐幣別合計
 * 收在同一個開關後面 —— 那些是對帳時才要的數字。
 */
import { CURRENCY_LABEL, formatMoney } from '~~/shared/money';

const props = defineProps<{
  tripId: string;
  members: Array<{
    id: string; name: string; sharedOwedBase: number; personalBase: number; totalBase: number;
  }>;
  nets: Map<string, Array<{ currency: string; netMinor: number }>>;
  totals: Array<{ currency: string; sharedMinor: number; personalMinor: number }>;
  baseCurrency: string;
  totalBase: number;
  unconvertedCount: number;
}>();

const detail = ref(false);
const max = computed(() => Math.max(1, ...props.members.map(m => m.totalBase)));
const currencyName = (code: string) => CURRENCY_LABEL[code] ?? code;
</script>

<template>
  <UiPanel title="每人這趟花費">
    <template #meta>折合{{ currencyName(baseCurrency) }}(估算)</template>

    <UiEmptyState
      v-if="!totals.length"
      dense
      icon="lucide:receipt"
      title="還沒有任何花費"
      description="記第一筆之後,這裡會列出每個人花了多少。"
    >
      <UiAppButton :to="`/t/${tripId}/new`" icon="lucide:plus">記一筆</UiAppButton>
    </UiEmptyState>

    <p v-if="!members.length" class="text-sm leading-relaxed text-muted-foreground">
      這趟還沒有成員。
      <NuxtLink :to="`/t/${tripId}/members`" class="inline-flex min-h-11 min-w-11 items-center font-semibold text-primary">
        去加人
      </NuxtLink>
    </p>

    <ul v-if="members.length && totals.length" class="flex flex-col gap-3.5">
      <li v-for="m in members" :key="m.id" class="flex min-w-0 items-start gap-3">
        <UiPersonAvatar :name="m.name" />
        <div class="min-w-0 flex-1">
          <!-- 欄窄時金額掉到下一行,名字不截斷 -->
          <div class="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
            <span class="min-w-0 font-medium break-words">{{ m.name }}</span>
            <UiMoney :minor="m.totalBase" :currency="baseCurrency" class="ml-auto" />
          </div>
          <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div class="h-full rounded-full bg-primary" :style="{ width: `${(Math.max(0, m.totalBase) / max) * 100}%` }" />
          </div>
          <div v-if="detail" class="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span class="tnum">共同 {{ formatMoney(m.sharedOwedBase, baseCurrency) }}</span>
            <span class="tnum">個人 {{ formatMoney(m.personalBase, baseCurrency) }}</span>
            <span
              v-for="n in nets.get(m.id) ?? []" :key="n.currency"
              class="tnum" :class="n.netMinor < 0 ? 'text-debit' : 'text-credit'"
            >
              {{ n.netMinor < 0 ? '還要付' : '可收回' }} {{ formatMoney(Math.abs(n.netMinor), n.currency) }}
            </span>
          </div>
        </div>
      </li>
    </ul>

    <UiNotice v-if="unconvertedCount" variant="inline" tone="warn">
      有 {{ unconvertedCount }} 筆沒有匯率可用,沒被算進換算金額裡。
    </UiNotice>

    <template v-if="totals.length">
      <UiAppButton
        variant="link" size="sm" class="self-start px-0" :aria-expanded="detail"
        @click="detail = !detail"
      >
        {{ detail ? '收起明細' : '看共同 / 個人明細' }}
      </UiAppButton>

      <div v-if="detail" class="rounded-xl bg-muted px-3 py-2">
        <div v-for="t in totals" :key="t.currency" class="py-1">
          <div class="flex items-baseline justify-between gap-3 text-sm font-semibold">
            <span>{{ currencyName(t.currency) }}合計</span>
            <UiMoney :minor="t.sharedMinor + t.personalMinor" :currency="t.currency" />
          </div>
          <div class="tnum flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
            <span>共同 {{ formatMoney(t.sharedMinor, t.currency) }}</span>
            <span>個人 {{ formatMoney(t.personalMinor, t.currency) }}</span>
          </div>
        </div>
        <div class="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 border-t pt-1.5 text-sm font-semibold">
          <span>換算{{ currencyName(baseCurrency) }}(估算)</span>
          <UiMoney :minor="totalBase" :currency="baseCurrency" />
        </div>
      </div>
    </template>
  </UiPanel>
</template>
