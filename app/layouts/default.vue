<script setup lang="ts">
/**
 * 整體外框。
 *
 * 手機(< md):固定在底部的五格導覽(總覽 / 支出 / 記一筆 / 結算 / 更多),
 *              旅程名和頁面標題在各頁的 <UiPageHeader> 裡。
 * md 以上   :左側 13.75rem 側邊欄(旅程名 / 導覽 / 記一筆),內容填滿剩下的寬度。
 *
 * 版面內距由這裡給,頁面不要再加。<main> 是至少一個視窗高的 flex 直欄,
 * 頁面根節點加 `flex flex-1 flex-col` 就能撐到底。
 *
 * 沒有 tripId 的路由(進入頁 /)不顯示任何導覽,維持置中的窄欄。
 */
const route = useRoute();
const tripId = useTripId();

/** 有 tripId 才代表「在某趟旅程裡」,才需要導覽 */
const inTrip = computed(() => !!tripId.value);

const { people } = useTrip(tripId);
const { tripName, tripLoading, displayName } = useTripName();

// 進到任何旅程頁就記進「最近開啟」—— 直接貼連結進來的人也會被記住,
// 下次回進入頁就有一鍵回去的捷徑。
const { remember } = useRecentTrips();
watch(
  [tripId, tripName],
  ([currentToken, currentName]) => {
    if (currentToken) remember(currentToken, currentName);
  },
  { immediate: true },
);

interface NavItem {
  to: string;
  label: string;
  /** 只有手機底部導覽會畫圖示 */
  icon?: string;
  /** 這些路由也算在這一項底下 */
  also?: string[];
}

const base = computed(() => `/t/${tripId.value}`);

const pages = computed(() => ({
  overview: { to: `${base.value}/overview`, label: '總覽', icon: 'lucide:layout-dashboard' },
  expenses: { to: base.value, label: '支出', icon: 'lucide:receipt-text' },
  settle: { to: `${base.value}/settle`, label: '結算', icon: 'lucide:scale' },
  plan: { to: `${base.value}/plan`, label: '行程與預約' },
  members: { to: `${base.value}/members`, label: '成員' },
}));

const sideNav = computed<NavItem[]>(() => Object.values(pages.value));

/** 手機底部導覽:null 是中間那顆「記一筆」 */
const tabs = computed<(NavItem | null)[]>(() => [
  pages.value.overview,
  pages.value.expenses,
  null,
  pages.value.settle,
  {
    to: `${base.value}/more`,
    label: '更多',
    icon: 'lucide:ellipsis',
    also: [pages.value.plan.to, pages.value.members.to],
  },
]);

const trimSlash = (p: string) => p.replace(/\/+$/, '') || '/';

/**
 * 支出列表是預設頁,只在完全相符時 active(否則每一頁都會把它一起點亮);
 * 其餘頁允許底下再長出子路由(例如日後的支出詳情頁)。
 */
function matches(to: string): boolean {
  const path = trimSlash(route.path);
  const target = trimSlash(to);
  if (target === trimSlash(base.value)) return path === target;
  return path === target || path.startsWith(`${target}/`);
}

function isActive(item: NavItem): boolean {
  return matches(item.to) || !!item.also?.some(matches);
}

const newTo = computed(() => `${base.value}/new`);
</script>

<template>
  <div class="min-h-dvh bg-background">
    <!-- ───────── md 以上:側邊欄 ───────── -->
    <aside
      v-if="inTrip"
      class="hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:flex md:w-55 md:flex-col md:gap-1
             md:overflow-y-auto md:overscroll-contain md:border-r md:bg-card md:px-3.5 md:py-4"
    >
      <NuxtLink
        to="/"
        class="flex min-h-11 w-fit shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs
               text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon name="lucide:plane-takeoff" size="0.875rem" />
        <span>旅遊記帳</span>
      </NuxtLink>

      <div class="px-2.5 pb-3">
        <ScSkeleton v-if="tripLoading" class="h-6 w-36 bg-muted" />
        <!-- 不是 h1:整頁的 h1 是 UiPageHeader 的頁面標題 -->
        <p v-else class="text-lg leading-snug font-bold text-balance break-words">{{ displayName }}</p>
        <p v-if="people.length" class="mt-1 text-xs text-muted-foreground">
          <span class="tnum">{{ people.length }}</span> 位成員
        </p>
      </div>

      <nav aria-label="旅程導覽" class="flex flex-col gap-1">
        <NuxtLink
          v-for="item in sideNav"
          :key="item.to"
          :to="item.to"
          class="flex min-h-11 items-center rounded-lg px-3 text-[0.9375rem] transition-colors motion-reduce:transition-none"
          :class="isActive(item)
            ? 'bg-primary-soft font-bold text-primary-soft-foreground'
            : 'text-foreground/85 hover:bg-accent'"
          :aria-current="isActive(item) ? 'page' : undefined"
        >
          {{ item.label }}
        </NuxtLink>
      </nav>

      <UiAppButton :to="newTo" icon="lucide:plus" block class="mt-3 shrink-0 font-semibold">
        記一筆
      </UiAppButton>
    </aside>

    <!-- ───────── 內容區 ───────── -->
    <main class="flex min-h-dvh flex-col" :class="inTrip && 'md:pl-55'">
      <!-- 底部留白:手機要多留導覽列 + iOS 安全區,內容才不會被遮住 -->
      <div
        class="flex w-full flex-1 flex-col"
        :class="inTrip
          ? 'px-4 pt-3 pb-[calc(var(--tab-bar-h)+var(--safe-b)+1rem)] md:px-9 md:pt-7 md:pb-9'
          : 'mx-auto max-w-2xl px-4 pt-4 pb-10 md:max-w-4xl md:px-8 md:pt-8'"
      >
        <slot />
      </div>
    </main>

    <!--
      ───────── 手機:底部導覽 ─────────
      pb 是 iOS 底部安全區:home indicator 不要蓋住按鈕。
      五格等寬,min-w-0 讓 320px 上也壓得進去。
    -->
    <nav
      v-if="inTrip"
      aria-label="旅程導覽"
      class="fixed inset-x-0 bottom-0 z-30 grid h-[calc(var(--tab-bar-h)+var(--safe-b))] grid-cols-5
             items-center border-t bg-card px-1 pb-[var(--safe-b)] md:hidden"
    >
      <template v-for="item in tabs" :key="item?.to ?? 'new'">
        <NuxtLink
          v-if="item"
          :to="item.to"
          class="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 text-xs leading-none
                 whitespace-nowrap transition active:scale-[0.93] motion-reduce:transition-none"
          :class="isActive(item) ? 'font-bold text-primary' : 'text-muted-foreground'"
          :aria-current="isActive(item) ? 'page' : undefined"
        >
          <Icon v-if="item.icon" :name="item.icon" size="1.375rem" />
          <span>{{ item.label }}</span>
        </NuxtLink>
        <NuxtLink
          v-else
          :to="newTo"
          aria-label="記一筆"
          class="grid size-13.5 place-items-center justify-self-center rounded-full bg-primary text-primary-foreground
                 shadow-md transition active:scale-[0.93] motion-reduce:transition-none"
          :class="matches(newTo) && 'ring-4 ring-primary/25'"
          :aria-current="matches(newTo) ? 'page' : undefined"
        >
          <Icon name="lucide:plus" size="1.75rem" />
        </NuxtLink>
      </template>
    </nav>

    <UiAppToaster :tab-bar="inTrip" />
  </div>
</template>
