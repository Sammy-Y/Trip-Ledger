<script setup lang="ts">
/**
 * 彈出面板。自動註冊名稱是 <UiAppSheet>。
 *
 * 手機 = 從底部滑上來的 bottom sheet(拇指可及);md 以上 = 置中對話框。
 * 用來取代 window.alert / confirm / prompt —— 那些在 PWA 裡又醜又不能客製,一律不用。
 *
 *   <UiAppSheet v-model:open="showConfirm" title="刪除這筆花費?">
 *     <p class="text-sm text-muted-foreground">刪掉之後結算會立刻重算,無法復原。</p>
 *     <template #footer>
 *       <UiAppButton variant="ghost" block @click="showConfirm = false">取消</UiAppButton>
 *       <UiAppButton block :loading="deleting" @click="remove()">刪除</UiAppButton>
 *     </template>
 *   </UiAppSheet>
 *
 * footer 裡的送出鈕要送出 body 裡的表單時,用 <form id="x"> + <UiAppButton type="submit" form="x">。
 *
 * 面板可以疊(後開的在上);確認對話框用 <UiConfirmSheet>。
 *
 * 行為:Esc 關閉、點背景關閉、開啟時鎖住背景滾動、開啟時焦點移進面板並鎖在裡面(Tab 循環)、
 * 關閉後焦點回到原本的元素。這些由 Reka Dialog 提供,裡面的 Select / Popover 開著時
 * Esc 只關最上層那一個,所以**不要**自己在 document 上掛 keydown。
 */
import { DialogClose, DialogContent, DialogOverlay, DialogPortal } from 'reka-ui';
import type { PointerDownOutsideEvent } from 'reka-ui';

// class 與其他 attribute 落在面板上,不是落在看不見的根節點
defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<{
  /** 標題。留空就不畫標題(讀螢幕的人會聽到「對話框」) */
  title?: string;
  /**
   * 可否用 Esc / 點背景關閉。送出中想避免使用者手滑關掉時設 false
   * (右上角的 X 也會跟著隱藏,只能由程式關閉)
   */
  dismissible?: boolean;
  /** md 以上的對話框寬度 */
  size?: 'sm' | 'md' | 'lg';
}>(), {
  title: undefined,
  dismissible: true,
  size: 'md',
});

/** v-model:open */
const open = defineModel<boolean>('open', { default: false });

const emit = defineEmits<{
  /** 面板關閉後觸發(不論來自 Esc、背景、X 或程式),掛載時不觸發。適合用來重設表單狀態 */
  close: [];
}>();

watch(open, (isOpen, wasOpen) => {
  if (!isOpen && wasOpen) emit('close');
});

// ---- 疊放順序 ----------------------------------------------------------------
/**
 * Portal 開啟時才掛、離場完才拆,讓 DOM 順序 = 開啟順序。
 * 一直掛著的話順序等於 template 裡的宣告順序:後開的面板會畫在先開的底下,
 * Reka 判斷「誰在上層」看的也是 DOM 順序。
 */
const rendered = ref(open.value);
watch(open, (isOpen) => {
  if (isOpen) rendered.value = true;
});

function onAfterLeave(): void {
  if (!open.value) rendered.value = false;
}

const widthClass = computed(() => ({
  sm: 'md:max-w-sm',
  md: 'md:max-w-md',
  lg: 'md:max-w-xl',
}[props.size]));

// ---- 焦點 --------------------------------------------------------------------
const layerEl = useTemplateRef<HTMLElement>('layerEl');

/** 焦點落在面板本身,而不是第一顆按鈕 —— 手機上直接 focus 輸入框會彈鍵盤遮住內容 */
function focusPanel(): void {
  layerEl.value?.querySelector<HTMLElement>('[data-sheet-panel]')?.focus({ preventScroll: true });
}

function onOpenAutoFocus(event: Event): void {
  event.preventDefault();
  focusPanel();
}

// 裡面有欄位在掛載時自己搶焦點(autofocus)的話,Reka 就不會觸發 openAutoFocus,
// 所以畫出來之後再收回面板一次。
watch(layerEl, async (el) => {
  if (!el) return;
  await nextTick();
  focusPanel();
});

/**
 * 補 Reka 焦點鎖的一個洞:焦點所在的按鈕在送出中變成 disabled 之後按 Tab,
 * 焦點鎖想把焦點丟回「上一個元素」,而那顆按鈕已經不能 focus,焦點就跑到背景頁面上。
 * 裡面的 Select / Popover 算在面板的上層,不會走到這裡。
 *
 * 焦點在別種對話框(AlertDialog)裡時一定要放手:兩邊互搶會變成同步的無限迴圈,整個分頁凍結。
 * 下層的面板不在此限 —— 焦點掉到它身上要收回來,而它不會來搶(它看上層不算「外面」)。
 */
function onFocusOutside(): void {
  const panel = layerEl.value?.querySelector('[data-sheet-panel]');
  const active = document.activeElement;
  if (!panel || panel.contains(active)) return;
  if (!active?.closest('[role=alertdialog], [role=dialog]:not([data-sheet-panel])')) focusPanel();
}

// ---- 關閉條件 ----------------------------------------------------------------
function onEscapeKeyDown(event: KeyboardEvent): void {
  if (!props.dismissible) event.preventDefault();
}

/** 這一下點在背景上,但使用者的意思不是「關掉面板」 */
function isMeantForSomethingElse({ clientX: x, clientY: y }: PointerEvent): boolean {
  // 裡面的 Popover(日期、時間)還開著:這一下只是要收掉它,不該連整張表單一起關掉。
  if (document.querySelector('[data-reka-popper-content-wrapper] [data-state="open"]')) return true;
  // toast 的層級在面板底下,遮罩後面看得到它;點它(想把它撥掉)不算點背景。
  return Array.from(document.querySelectorAll('[data-sonner-toast]')).some((toast) => {
    const r = toast.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
}

function onPointerDownOutside(event: PointerDownOutsideEvent): void {
  if (!props.dismissible || isMeantForSomethingElse(event.detail.originalEvent)) {
    event.preventDefault();
  }
}
</script>

<template>
  <ScDialog v-model:open="open">
    <DialogPortal v-if="rendered">
      <!--
        進出場交給 Vue 的 Transition,不用 Reka 的 Presence(所以下面是 force-mount + v-if):
        Vue 在離場動畫期間不會再更新 DOM。很多呼叫端一關就把資料清掉
        (:open="!!target"),讓內容繼續反應的話,面板會在滑下去的途中變成空的。
      -->
      <Transition name="ui-sheet" appear :duration="260" @after-leave="onAfterLeave">
        <div
          v-if="open"
          ref="layerEl"
          class="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4"
        >
          <DialogOverlay force-mount class="absolute inset-0 bg-black/45 backdrop-blur-[2px]" />

          <DialogContent
            force-mount
            data-sheet-panel
            aria-modal="true"
            :aria-describedby="undefined"
            v-bind="$attrs"
            class="ui-sheet-panel relative flex max-h-[88dvh] w-full flex-col rounded-t-2xl border border-b-0 bg-card text-card-foreground shadow-lg outline-none md:max-h-[85dvh] md:rounded-2xl md:border-b"
            :class="widthClass"
            @open-auto-focus="onOpenAutoFocus"
            @escape-key-down="onEscapeKeyDown"
            @focus-outside="onFocusOutside"
            @pointer-down-outside="onPointerDownOutside"
          >
            <div
              v-if="title || dismissible"
              class="flex shrink-0 items-start gap-2 px-4 pt-3 pb-1"
            >
              <ScDialogTitle v-if="title" class="min-w-0 flex-1 py-2.5 text-base leading-6 font-semibold break-words">
                {{ title }}
              </ScDialogTitle>
              <div v-else class="flex-1" />
              <DialogClose
                v-if="dismissible"
                type="button"
                class="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-95"
                aria-label="關閉"
              >
                <Icon name="lucide:x" size="1.25rem" />
              </DialogClose>
            </div>
            <!-- 沒有標題也要給對話框一個名字 -->
            <ScDialogTitle v-if="!title" class="sr-only">
              對話框
            </ScDialogTitle>

            <!-- 內容。過長會自己滾,面板本身不會超出畫面 -->
            <div
              class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4"
              :class="[
                title || dismissible ? 'pt-1' : 'pt-4',
                $slots.footer ? 'pb-4' : 'pb-[calc(var(--safe-b)+1rem)]',
              ]"
            >
              <slot />
            </div>

            <!-- 動作列。手機上放在拇指可及的下緣,按鈕給 block 就會平分寬度 -->
            <div
              v-if="$slots.footer"
              class="flex shrink-0 items-center gap-2 border-t px-4 pt-3 pb-[calc(var(--safe-b)+0.75rem)]"
            >
              <slot name="footer" />
            </div>
          </DialogContent>
        </div>
      </Transition>
    </DialogPortal>
  </ScDialog>
</template>

<style scoped>
/* 遮罩淡入、面板滑上來(md 以上改成輕微縮放)。面板是子元件畫的,要用 :deep */
.ui-sheet-enter-active,
.ui-sheet-leave-active {
  transition: opacity 0.2s ease;
}
.ui-sheet-enter-from,
.ui-sheet-leave-to {
  opacity: 0;
}

.ui-sheet-enter-active :deep(.ui-sheet-panel),
.ui-sheet-leave-active :deep(.ui-sheet-panel) {
  transition: transform 0.26s cubic-bezier(0.32, 0.72, 0, 1);
}
.ui-sheet-enter-from :deep(.ui-sheet-panel),
.ui-sheet-leave-to :deep(.ui-sheet-panel) {
  transform: translateY(100%);
}

@media (min-width: 48rem) {
  .ui-sheet-enter-from :deep(.ui-sheet-panel),
  .ui-sheet-leave-to :deep(.ui-sheet-panel) {
    transform: translateY(0.5rem) scale(0.97);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ui-sheet-enter-active,
  .ui-sheet-leave-active,
  .ui-sheet-enter-active :deep(.ui-sheet-panel),
  .ui-sheet-leave-active :deep(.ui-sheet-panel) {
    transition-duration: 0.01ms;
  }
  .ui-sheet-enter-from :deep(.ui-sheet-panel),
  .ui-sheet-leave-to :deep(.ui-sheet-panel) {
    transform: none;
  }
}
</style>
