<script setup lang="ts">
/**
 * 更多 —— 手機底部導覽放不下的東西。md 以上有側邊欄,但直接打網址進來也要能用。
 */
const tripId = useTripId();
const { trip, members, pot } = useTrip(tripId);
const { shareHref, copyShareLink } = useShareLink();

useHead({ title: computed(() => (trip.value?.name ? `${trip.value.name} — 更多` : '更多')) });

interface Row {
  label: string;
  sub: string;
  icon: string;
  to?: string;
}

const rows = computed<Row[]>(() => {
  const base = `/t/${tripId.value}`;
  const count = members.value.filter((m) => !m.is_pot).length;
  return [
    { label: '行程與預約', sub: '熱門餐廳開放訂位前提醒你', icon: 'lucide:calendar-clock', to: `${base}/plan` },
    {
      label: '成員',
      sub: !count ? '誰一起分帳' : `${count} 位${pot.value ? ',另有公費' : ''}`,
      icon: 'lucide:users',
      to: `${base}/members`,
    },
    {
      label: '換匯紀錄',
      sub: '誰換了多少外幣、盤點',
      icon: 'lucide:arrow-left-right',
      to: `${base}/overview?tab=wallet&list=exchanges`,
    },
    // 沒有 to = 分享。拿不到分享金鑰的人看不到這一列
    ...(shareHref.value ? [{ label: '分享連結', sub: '有連結就能一起記帳,旅伴不必註冊', icon: 'lucide:link' }] : []),
  ];
});

const NuxtLinkComponent = resolveComponent('NuxtLink');
</script>

<template>
  <div class="flex flex-1 flex-col gap-3 md:gap-5">
    <UiPageHeader title="更多" />

    <ul class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-5 xl:grid-cols-3">
      <li v-for="row in rows" :key="row.label" class="flex min-w-0">
        <component
          :is="row.to ? NuxtLinkComponent : 'button'"
          :to="row.to"
          :type="row.to ? undefined : 'button'"
          class="flex min-h-16 w-full min-w-0 cursor-pointer items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-left
                 outline-none transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted"
          @click="row.to ? undefined : copyShareLink()"
        >
          <UiIconTile :icon="row.icon" size="sm" />
          <span class="min-w-0 flex-1">
            <span class="block text-[0.9375rem] font-semibold">{{ row.label }}</span>
            <span class="block text-xs leading-relaxed text-muted-foreground">{{ row.sub }}</span>
          </span>
          <Icon
            :name="row.to ? 'lucide:chevron-right' : 'lucide:copy'" size="1rem"
            class="shrink-0 text-muted-foreground" aria-hidden="true"
          />
        </component>
      </li>
    </ul>
  </div>
</template>
