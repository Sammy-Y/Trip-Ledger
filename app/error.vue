<script setup lang="ts">
/**
 * 整個 app 掛掉或網址對不到頁面時的畫面。它取代 app.vue,所以沒有 layout 和導覽,
 * 唯一的出口要自己給。
 */
import type { NuxtError } from '#app';

const props = defineProps<{ error: NuxtError }>();

const notFound = computed(() => props.error.statusCode === 404);

useHead({ title: () => (notFound.value ? '找不到頁面 — 旅遊記帳' : '出了點問題 — 旅遊記帳') });
</script>

<template>
  <main class="grid min-h-dvh place-items-center bg-background px-4 py-10 text-foreground">
    <div class="flex w-full max-w-sm flex-col items-center gap-4 text-center">
      <UiIconTile :icon="notFound ? 'lucide:map-pin-off' : 'lucide:triangle-alert'" size="lg" />
      <h1 class="text-2xl font-semibold tracking-tight">
        {{ notFound ? '找不到這個頁面' : '出了點問題' }}
      </h1>
      <p class="text-sm leading-relaxed text-pretty text-muted-foreground">
        {{ notFound
          ? '網址可能打錯了,或這一頁已經不在了。回首頁再找一次。'
          : '畫面沒辦法正常顯示。回首頁再試一次;如果一直這樣,稍後再開。' }}
      </p>
      <UiAppButton icon="lucide:house" @click="clearError({ redirect: '/' })">
        回首頁
      </UiAppButton>
    </div>
  </main>
</template>
