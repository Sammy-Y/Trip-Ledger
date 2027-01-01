<script setup lang="ts">
/**
 * 確認框裡的「A → B 金額」灰底框。自動註冊名稱是 <SettleTransferSummary>。
 *
 * 和 <SettleTransferCard> 一樣只收名字,不收 member_id。
 */
defineProps<{
  fromName: string;
  toName: string;
  /** 最小單位整數 */
  amountMinor: number;
  currency: string;
}>();
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-muted px-3.5 py-3 text-foreground">
    <p class="min-w-0 break-words">
      <span class="font-medium">{{ fromName }}</span>
      <Icon name="lucide:arrow-right" size="0.875rem" class="mx-1.5 inline align-[-0.1em] text-muted-foreground" />
      <span class="font-medium">{{ toName }}</span>
    </p>
    <UiMoney
      :minor="amountMinor"
      :currency="currency"
      with-label
      class="ml-auto shrink-0"
    />
  </div>
</template>
