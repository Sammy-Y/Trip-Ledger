<script setup lang="ts">
/**
 * 日期選擇。自動註冊名稱是 <UiDatePicker>。取代 <input type="date">。
 *
 *   <UiDatePicker v-model="spentAt" />
 *   <UiDatePicker v-model="endsAt" :min="startsAt" clearable aria-label="結束日期" />
 *
 * v-model 和原生 date input 一樣是 'YYYY-MM-DD' 或 ''。
 *
 * 全程只處理「曆面上的年月日」(CalendarDate),**不經過 Date / 時區** ——
 * new Date('2026-12-28') 是 UTC 零點,在美洲時區會顯示成 27 號。
 * 唯一需要時區的是「今天是哪一天」,那本來就該用手機當地的日期。
 */
import type { DateValue } from '@internationalized/date';
import { CalendarDate, getDayOfWeek, getLocalTimeZone, today } from '@internationalized/date';
import { fieldTriggerClass } from '@/components/shadcn/input';
import { cn } from '@/lib/utils';

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<{
  placeholder?: string;
  /** 顯示「清除」,按了送出 '' */
  clearable?: boolean;
  /** 'YYYY-MM-DD',範圍外的日子不能點 */
  min?: string;
  max?: string;
  disabled?: boolean;
  id?: string;
  invalid?: boolean;
  /** 沒有外部 <label> 時給讀螢幕的名稱(會接上目前的日期) */
  ariaLabel?: string;
  /** 外部 <label> 的 id。按鈕的名稱 = 標籤 + 目前的日期 */
  labelId?: string;
}>(), {
  placeholder: '選擇日期',
  clearable: false,
  min: undefined,
  max: undefined,
  disabled: false,
  id: undefined,
  invalid: false,
  ariaLabel: undefined,
  labelId: undefined,
});

const model = defineModel<string>({ required: true });
const open = ref(false);

const autoId = useId();
const triggerId = computed(() => props.id ?? autoId);
const valueId = computed(() => `${triggerId.value}-value`);

function parse(value: string | undefined): CalendarDate | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!m) return undefined;
  const date = new CalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
  // CalendarDate 會把 2/30 收成 2/28;那不是使用者給的日期,當成沒填
  return date.toString() === value ? date : undefined;
}

const selected = computed(() => parse(model.value));
const minDate = computed(() => parse(props.min));
const maxDate = computed(() => parse(props.max));

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
const display = computed(() => (selected.value ? model.value.replaceAll('-', '/') : props.placeholder));
// zh-TW 的一週從週日開始,所以 0 就是週日
const weekday = computed(() => (selected.value ? `週${WEEKDAY[getDayOfWeek(selected.value, 'zh-TW')]}` : ''));
/** 讀螢幕用的完整字串 */
const spoken = computed(() => (weekday.value ? `${display.value} ${weekday.value}` : display.value));

function outOfRange(d: CalendarDate): boolean {
  return Boolean(
    (minDate.value && d.compare(minDate.value) < 0) || (maxDate.value && d.compare(maxDate.value) > 0),
  );
}

/** 打開時停在哪個月:選到的那天;沒選就今天,今天超出範圍就靠到邊界 */
const initialMonth = ref<CalendarDate>();
/** 「今天」在打開的當下才算 —— PWA 可能開著過了午夜 */
const todayDate = ref<CalendarDate>();

function onOpenChange(next: boolean) {
  if (next) {
    const now = today(getLocalTimeZone());
    todayDate.value = now;
    let start = selected.value ?? now;
    if (!selected.value && minDate.value && start.compare(minDate.value) < 0) start = minDate.value;
    if (!selected.value && maxDate.value && start.compare(maxDate.value) > 0) start = maxDate.value;
    initialMonth.value = start;
  }
  open.value = next;
}

function pick(value: string) {
  model.value = value;
  open.value = false;
}

function onCalendarPick(value: DateValue | DateValue[] | undefined) {
  if (value && !Array.isArray(value)) pick(value.toString().slice(0, 10));
}

/**
 * 焦點落在選到的那天(或今天),鍵盤使用者可以直接用方向鍵。
 * 不接手的話 Reka 會把焦點放在第一顆「上個月」。
 */
function focusDay(event: Event) {
  const root = event.target as HTMLElement | null;
  const day = root?.querySelector<HTMLElement>('[data-reka-calendar-cell-trigger][data-selected]:not([data-outside-view])')
    ?? root?.querySelector<HTMLElement>('[data-reka-calendar-cell-trigger][data-today]:not([data-outside-view])')
    ?? root?.querySelector<HTMLElement>('[data-reka-calendar-cell-trigger]:not([data-outside-view]):not([data-disabled])');
  if (!day) return;
  event.preventDefault();
  day.focus({ preventScroll: true });
}
</script>

<template>
  <!-- modal:點外面只關掉月曆,不會順手按到底下的按鈕(和原生日期選擇器一樣) -->
  <ScPopover :open="open" modal @update:open="onOpenChange">
    <ScPopoverTrigger as-child>
      <button
        v-bind="{ ...$attrs, class: undefined }"
        :id="triggerId"
        type="button"
        data-slot="date-trigger"
        :disabled="disabled"
        :aria-invalid="invalid || undefined"
        :aria-labelledby="labelId ? `${labelId} ${valueId}` : undefined"
        :aria-label="!labelId && ariaLabel ? `${ariaLabel} ${spoken}` : undefined"
        :class="cn(fieldTriggerClass, '@container relative px-2.5', $attrs.class as string)"
      >
        <span :id="valueId" class="tnum truncate" :class="!selected && 'text-muted-foreground'">
          {{ display }}
          <!-- 半欄寬(320px 的兩欄表單)放不下時,星期只留給讀螢幕的人 -->
          <span v-if="weekday" class="@max-[8rem]:sr-only">{{ weekday }}</span>
        </span>
        <!-- 窄欄先讓出圖示,日期本身不能被截掉。class 掛在外層:Icon 自己的 display 樣式蓋得過 hidden -->
        <span class="flex shrink-0 text-muted-foreground @max-[10.5rem]:hidden">
          <Icon name="lucide:calendar" size="1rem" />
        </span>
      </button>
    </ScPopoverTrigger>

    <!--
      prioritize-position:上下都放不下整個月曆時(320px 手機、按鈕在畫面中間),
      寧可蓋住按鈕也要整個留在畫面裡。
    -->
    <ScPopoverContent
      :collision-padding="4"
      prioritize-position
      class="w-[21rem] max-h-(--reka-popover-content-available-height) overflow-y-auto overscroll-contain p-0"
      @open-auto-focus="focusDay"
    >
      <ScCalendar
        :model-value="selected"
        :default-placeholder="initialMonth"
        :min-value="minDate"
        :max-value="maxDate"
        fixed-weeks
        prevent-deselect
        class="w-full p-1"
        @update:model-value="onCalendarPick"
      />
      <div class="flex gap-2 border-t p-1">
        <UiAppButton
          variant="plain"
          class="flex-1"
          :disabled="!todayDate || outOfRange(todayDate)"
          @click="pick(todayDate!.toString())"
        >
          今天
        </UiAppButton>
        <UiAppButton v-if="clearable" variant="plain" class="flex-1" :disabled="!model" @click="pick('')">
          清除
        </UiAppButton>
      </div>
    </ScPopoverContent>
  </ScPopover>
</template>
