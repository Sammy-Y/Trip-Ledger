<script setup lang="ts">
/**
 * 確認對話框(刪除、撤銷、結清…)。自動註冊名稱是 <UiConfirmSheet>。
 *
 * 只管外觀與「處理中鎖住」;送出、成功後關閉、錯誤訊息都由呼叫端決定。
 * 可以從另一個 UiAppSheet 裡面開。
 *
 *   <UiConfirmSheet
 *     :open="!!target" title="刪除這筆花費?" confirm-label="刪除" destructive
 *     :loading="deleting" :error="errorMessage"
 *     @update:open="(v) => { if (!v) target = null }" @confirm="remove()"
 *   >
 *     <p>刪掉之後結算會立刻重算,無法復原。</p>
 *   </UiConfirmSheet>
 */
withDefaults(defineProps<{
  title: string;
  confirmLabel: string;
  confirmIcon?: string;
  /** 刪除這類無法復原的動作 */
  destructive?: boolean;
  /** 送出中:確認鈕轉圈,面板不能用 Esc / 背景 / X / 取消關掉 */
  loading?: boolean;
  /** 只鎖確認鈕 */
  disabled?: boolean;
  error?: string | null;
  size?: 'sm' | 'md' | 'lg';
}>(), {
  confirmIcon: undefined,
  destructive: false,
  loading: false,
  disabled: false,
  error: null,
  size: 'sm',
});

/** v-model:open */
const open = defineModel<boolean>('open', { default: false });

const emit = defineEmits<{
  confirm: [];
  close: [];
}>();
</script>

<template>
  <UiAppSheet
    v-model:open="open"
    :title="title"
    :size="size"
    :dismissible="!loading"
    @close="emit('close')"
  >
    <div class="space-y-3 text-sm leading-relaxed text-muted-foreground">
      <slot />
      <UiNotice v-if="error" tone="debit">{{ error }}</UiNotice>
    </div>

    <template #footer>
      <UiAppButton variant="ghost" block :disabled="loading" @click="open = false">取消</UiAppButton>
      <UiAppButton
        block
        :variant="destructive ? 'destructive' : 'primary'"
        :icon="confirmIcon"
        :loading="loading"
        :disabled="disabled"
        @click="emit('confirm')"
      >
        {{ confirmLabel }}
      </UiAppButton>
    </template>
  </UiAppSheet>
</template>
