<script lang="ts">
export interface TrackSummary {
  kind: 'shared' | 'personal';
  label: string;
  hint: string;
  icon: string;
  failed: boolean;
  /** 第一次還沒抓回來 */
  loading: boolean;
  totals: Array<{ currency: string; minor: number; count: number }>;
}
export interface MemberStat {
  id: string;
  name: string;
  sharedOwedBase: number;
  personalBase: number;
  totalBase: number;
  unconverted: number;
}
</script>

<script setup lang="ts">
/**
 * 「這趟花費」:逐幣別的共同 / 個人合計,加上每人合計。自動註冊名稱是 <ExpenseSummary>。
 *
 * 逐幣別、絕不相加;唯一做跨幣別換算的是每人合計,所以一定要標明是估算。
 * collapsible(手機):收成一行,點開才看得到,把第一屏留給列表。
 */
import { CURRENCY_LABEL, formatMoney, fromMinor, toMinor } from '~~/shared/money';

const props = defineProps<{
  tripId: string;
  /** 有任何換匯紀錄:放一個到總覽錢包區的連結 */
  hasWallets?: boolean;
  collapsible?: boolean;
  /** 高度被欄位限制住(xl):標題固定,只捲內容 */
  scroll?: boolean;
  loading: boolean;
  totalCount: number;
  tracks: TrackSummary[];
  members: MemberStat[];
  baseCurrency: string;
  totalBase: number;
  unconverted: number;
  balanceLoading: boolean;
  balanceError: string | null;
  /** 換算免責聲明與匯率來源標註是資料來源的授權要求 */
  disclaimer: string;
  attribution: string;
}>();

defineEmits<{ retry: [] }>();

const open = ref(false);
const baseLabel = computed(() => CURRENCY_LABEL[props.baseCurrency] ?? props.baseCurrency);
/** 收合時那個估算大數字不帶角分,和總覽同一個寫法 */
const totalText = computed(() => formatMoney(
  toMinor(Math.round(fromMinor(props.totalBase, props.baseCurrency)), props.baseCurrency), props.baseCurrency,
).replace(/\.00$/, ''));
const showTotal = computed(() => !props.balanceError && !props.balanceLoading);
</script>

<template>
  <section
    class="min-w-0 rounded-2xl border bg-card"
    :class="collapsible ? 'px-4 py-0.5' : 'flex flex-col pt-5 pb-2'"
  >
    <UiDisclosure v-if="collapsible" v-model:open="open" as="h2" trigger-class="min-h-12">
      <template #trigger>
        <span class="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span class="text-sm font-bold">這趟花費</span>
          <span v-if="totalCount" class="text-xs font-normal text-muted-foreground">
            共 <span class="tnum">{{ totalCount }}</span> 筆
          </span>
        </span>
      </template>
      <template v-if="showTotal && totalCount" #meta>
        <span class="tnum text-sm font-semibold text-foreground">≈ {{ totalText }}</span>
      </template>
    </UiDisclosure>

    <div v-else class="flex shrink-0 items-baseline justify-between gap-3 px-5.5">
      <h2 class="text-base font-bold">這趟花費</h2>
      <p v-if="totalCount" class="text-xs text-muted-foreground">
        共 <span class="tnum">{{ totalCount }}</span> 筆
      </p>
    </div>

    <!-- tabindex:讓鍵盤也捲得動 -->
    <div
      v-if="!collapsible || open"
      :tabindex="scroll ? 0 : undefined"
      :class="collapsible
        ? 'border-t pt-3 pb-3'
        : 'min-h-0 flex-1 overflow-y-auto px-5.5 pt-3 pb-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset'"
    >
      <UiLoadingBlock v-if="loading" :rows="3" variant="plain" label="正在算這趟的花費" />

      <template v-else>
        <!-- 兩軌各自逐幣別列出 -->
        <!-- 金額不斷行;兩欄放不下時整軌換到下一排 -->
        <div class="flex flex-wrap gap-3">
          <div v-for="track in tracks" :key="track.kind" class="flex-1 basis-24">
            <h3 class="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Icon :name="track.icon" size="0.8125rem" aria-hidden="true" />
              {{ track.label }}
            </h3>
            <ul v-if="track.totals.length" class="flex flex-col gap-1">
              <li v-for="row in track.totals" :key="row.currency" class="min-w-0">
                <span class="tnum block text-lg leading-tight font-bold whitespace-nowrap">{{ formatMoney(row.minor, row.currency) }}</span>
                <span class="text-xs text-muted-foreground">
                  {{ CURRENCY_LABEL[row.currency] ?? row.currency }} · <span class="tnum">{{ row.count }}</span> 筆
                </span>
              </li>
            </ul>
            <p v-else class="text-lg leading-tight font-bold text-muted-foreground">—</p>
            <p v-if="track.failed" class="mt-1 text-xs text-debit">載入失敗</p>
            <p v-else class="mt-1 text-xs text-muted-foreground">{{ track.loading ? '載入中…' : track.hint }}</p>
          </div>
        </div>

        <!-- 用 #wallet:總覽只認這個 hash 來捲到錢包區,電腦版和手機版都會到 -->
        <NuxtLink
          v-if="hasWallets"
          :to="{ path: `/t/${tripId}/overview`, hash: '#wallet' }"
          class="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary"
        >
          看每個人的現金還剩多少
          <Icon name="lucide:chevron-right" size="1rem" class="shrink-0" aria-hidden="true" />
        </NuxtLink>

        <div class="border-t pt-3" :class="hasWallets ? 'mt-1' : 'mt-3'">
          <div class="flex flex-wrap items-baseline justify-between gap-x-3">
            <h3 class="text-sm font-bold">每人合計</h3>
            <p class="text-xs text-muted-foreground">換算{{ baseLabel }}·估算</p>
          </div>

          <UiNotice v-if="balanceError" variant="inline" tone="debit" class="mt-2">
            {{ balanceError }}
            <template #action>
              <UiAppButton variant="outline" size="sm" @click="$emit('retry')">重試</UiAppButton>
            </template>
          </UiNotice>

          <UiLoadingBlock v-else-if="balanceLoading" :rows="3" variant="plain" label="正在算每人合計" />

          <template v-else>
            <p v-if="!members.length" class="mt-2 text-xs leading-relaxed text-muted-foreground">
              還沒有成員,所以算不出每人合計。
              <NuxtLink :to="`/t/${tripId}/members`" class="inline-flex min-h-11 items-center font-semibold text-primary">去新增成員</NuxtLink>
            </p>

            <ul v-else class="divide-y">
              <li v-for="row in members" :key="row.id" class="py-2">
                <p class="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span class="min-w-0 text-sm break-words">{{ row.name }}</span>
                  <UiMoney :minor="row.totalBase" :currency="baseCurrency" class="ml-auto" />
                </p>
                <p class="text-xs text-muted-foreground">
                  共同 <span class="tnum">{{ formatMoney(row.sharedOwedBase, baseCurrency) }}</span>
                  · 個人 <span class="tnum">{{ formatMoney(row.personalBase, baseCurrency) }}</span>
                </p>
              </li>
            </ul>

            <UiNotice v-if="unconverted" variant="inline" tone="warn" class="mt-2">
              有 <span class="tnum">{{ unconverted }}</span> 筆找不到匯率,沒有計入合計。
            </UiNotice>

            <p v-if="disclaimer" class="mt-2 text-xs leading-relaxed text-muted-foreground">{{ disclaimer }}</p>
            <p v-if="attribution" class="mt-1 text-[0.6875rem] text-muted-foreground">{{ attribution }}</p>
          </template>
        </div>
      </template>
    </div>
  </section>
</template>
