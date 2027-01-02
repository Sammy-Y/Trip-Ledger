<script setup lang="ts">
/**
 * 接下來的行程與預約。自動註冊名稱是 <OverviewUpcoming>。
 *
 * 兩種東西排在一起:訂到的(看訂位時間)、還沒訂到的(看開放時間,橘色提醒)。
 * 沒填時間的排不出先後,留在行程頁。
 */
import type { Reservation } from '~~/shared/types';

const props = defineProps<{ tripId: string }>();
const api = useApi();

// 和 plan.vue 同一個 key 與選項,切頁不重抓
const state = useAsyncData<Reservation[]>(
  // 不和「行程與預約」頁共用 key:共用的話從總覽點過去不會重抓
  () => `upcoming:${props.tripId}`,
  () => api.get<Reservation[]>(`/api/trips/${encodeURIComponent(props.tripId)}/reservations`),
  { default: () => [], deep: false },
);
const error = computed(() => {
  const e = state.error.value;
  return e && !isAbortError(e) ? api.errorMessage(e, '預約清單載入失敗。') : '';
});

// 和行程頁共用「用哪個時區看」的設定
const zone = useLocalStorage<'JST' | 'TWN'>('trip-ledger:plan-zone', 'JST', { onError: () => {} });
const now = ref(Date.now());
useIntervalFn(() => { now.value = Date.now(); }, 30_000);

/** D1 存的是沒有 Z 的 UTC,直接 Date.parse 會當成本地時間(同 plan.vue 的 parseUtc) */
function parseUtc(value: string | null): number | null {
  if (!value) return null;
  const t = value.trim().replace(' ', 'T');
  const ms = Date.parse(/([zZ]|[+-]\d{2}:?\d{2})$/.test(t) ? t : `${t}Z`);
  return Number.isFinite(ms) ? ms : null;
}

function timeText(ms: number): string {
  const d = new Date(ms + (zone.value === 'TWN' ? 8 : 9) * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

const entries = computed(() => state.data.value.flatMap((r) => {
  const booked = r.status === 'booked';
  const ms = parseUtc(booked ? r.booked_for_utc : r.opens_at_utc);
  // 過去的訂位不用再看;已開放卻還沒訂的反而最要緊,要留著
  if (r.status === 'cancelled' || ms === null || (booked && ms < now.value)) return [];
  const opened = !booked && ms <= now.value;
  return [{
    id: r.id,
    booked,
    opened,
    ms,
    title: booked ? r.name : `${r.name} ${opened ? '已開放預約' : '開放預約'}`,
    sub: booked
      ? [r.party_size ? `${r.party_size} 位` : '', '已訂到'].filter(Boolean).join(' · ')
      : opened ? '還沒訂到' : `開放前 ${r.remind_before_min} 分鐘提醒`,
  }];
}));

/**
 * 最多三列。已開放卻還沒訂的時間都在過去,照時間排會永遠霸佔最前面,
 * 所以只放最近開放的那一間,其餘收成一行;剩下的位置給真正接下來的。
 */
const opened = computed(() => entries.value.filter(x => x.opened).sort((a, b) => b.ms - a.ms));
const items = computed(() => {
  const first = opened.value.slice(0, 1);
  const future = entries.value.filter(x => !x.opened).sort((a, b) => a.ms - b.ms);
  return [...first, ...future.slice(0, 3 - first.length)];
});
const moreOpened = computed(() => Math.max(0, opened.value.length - 1));
</script>

<template>
  <UiPanel title="接下來的行程與預約" grow>
    <template #action>
      <UiAppButton variant="link" size="sm" class="px-0" :to="`/t/${tripId}/plan`">看全部</UiAppButton>
    </template>

    <UiLoadingBlock v-if="state.status.value === 'pending' && !state.data.value.length" :rows="2" variant="plain" />
    <UiNotice v-else-if="error" tone="debit">
      {{ error }}
      <template #action>
        <UiAppButton variant="outline" size="sm" @click="state.refresh()">再試一次</UiAppButton>
      </template>
    </UiNotice>
    <p v-else-if="!items.length" class="text-sm leading-relaxed text-muted-foreground">
      還沒有接下來的行程或預約。
    </p>
    <template v-else>
      <ul class="divide-y border-t">
        <li
          v-for="x in items" :key="x.id"
          class="flex min-w-0 items-center justify-between gap-3 py-2.5"
          :class="!x.booked && 'text-warn'"
        >
          <div class="min-w-0">
            <p class="text-sm font-medium break-words">{{ x.title }}</p>
            <p class="text-xs" :class="x.booked && 'text-muted-foreground'">{{ x.sub }}</p>
          </div>
          <span class="tnum shrink-0 text-sm font-semibold">{{ timeText(x.ms) }}</span>
        </li>
      </ul>
      <UiAppButton v-if="moreOpened" variant="link" size="sm" class="self-start px-0 text-warn" :to="`/t/${tripId}/plan`">
        另有 {{ moreOpened }} 間已開放、還沒訂
      </UiAppButton>
      <p class="text-xs text-muted-foreground">時間是{{ zone === 'TWN' ? '台灣' : '日本' }}時間</p>
    </template>
  </UiPanel>
</template>
