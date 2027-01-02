<script setup lang="ts">
/**
 * 時間選擇(24 小時制)。自動註冊名稱是 <UiTimePicker>。取代 <input type="time">。
 *
 *   <UiTimePicker v-model="form.time" aria-label="開放時刻" />
 *
 * v-model 和原生 time input 一樣是 'HH:MM' 或 ''。永遠不送半套的值:
 *   - 先點「時」→ 分補 00
 *   - 先點「分」→ 只記在面板裡,點了時才一起送出
 *   - 沒有「時」的時候「完成」不能按(按了會把選到的分無聲丟掉)
 *
 * 分鐘預設只列 5 的倍數(12 格,很快就點到),要 18:07 這種就打開「每一分鐘」。
 */
import { ListboxContent, ListboxItem, ListboxRoot } from 'reka-ui';
import { fieldTriggerClass } from '@/components/shadcn/input';
import { cn } from '@/lib/utils';

defineOptions({ inheritAttrs: false });

const props = withDefaults(defineProps<{
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  id?: string;
  invalid?: boolean;
  /** 沒有外部 <label> 時給讀螢幕的名稱(會接上目前的時間) */
  ariaLabel?: string;
  /** 外部 <label> 的 id */
  labelId?: string;
}>(), {
  placeholder: '選擇時間',
  clearable: false,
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

const pad = (n: number) => String(n).padStart(2, '0');

/** 認得 '9:05'、'18:00'、'18:00:00';其他一律當沒填 */
const parsed = computed(() => {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(model.value ?? '');
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return { hour: pad(Number(m[1])), minute: m[2]! };
});

const display = computed(() => (parsed.value ? `${parsed.value.hour}:${parsed.value.minute}` : props.placeholder));

/** 還沒選時之前先點的分 */
const pendingMinute = ref<string>();
const hour = computed(() => parsed.value?.hour);
const minute = computed(() => parsed.value?.minute ?? pendingMinute.value);

const HOURS = Array.from({ length: 24 }, (_, i) => pad(i));
const everyMinute = ref(false);
const minutes = computed(() => Array.from(
  { length: everyMinute.value ? 60 : 12 },
  (_, i) => pad(everyMinute.value ? i : i * 5),
));

function pickHour(value: unknown) {
  if (typeof value !== 'string') return;
  model.value = `${value}:${minute.value ?? '00'}`;
  pendingMinute.value = undefined;
}

function pickMinute(value: unknown) {
  if (typeof value !== 'string') return;
  if (hour.value === undefined) {
    pendingMinute.value = value;
    return;
  }
  model.value = `${hour.value}:${value}`;
  // 時 → 分是正常的填寫順序,點完分就收起來
  open.value = false;
}

function clear() {
  pendingMinute.value = undefined;
  model.value = '';
  open.value = false;
}

const panel = ref<HTMLElement | null>(null);

/** 把每一欄捲到選到的那格置中。只動欄自己的 scrollTop,不牽動外層頁面 */
function centerSelected() {
  for (const column of panel.value?.querySelectorAll<HTMLElement>('[data-column]') ?? []) {
    const item = column.querySelector<HTMLElement>('[data-state="checked"]');
    if (item) column.scrollTop = item.offsetTop - (column.clientHeight - item.offsetHeight) / 2;
  }
}

function onOpenChange(next: boolean) {
  if (next) {
    pendingMinute.value = undefined;
    // 目前的值不在 5 的倍數上,就直接列出每一分鐘,不然清單裡找不到它
    everyMinute.value = Number(parsed.value?.minute ?? 0) % 5 !== 0;
  }
  open.value = next;
}

/** Popover 打開:焦點落在選到的「時」,而不是清單最上面 */
function onOpenAutoFocus(event: Event) {
  event.preventDefault();
  // 清單項目要等一拍才標好選取狀態
  nextTick(() => {
    centerSelected();
    const column = panel.value?.querySelector<HTMLElement>('[data-column="hour"]');
    const item = column?.querySelector<HTMLElement>('[data-state="checked"]')
      ?? column?.querySelector<HTMLElement>('[role="option"]');
    item?.focus({ preventScroll: true });
  });
}

watch(everyMinute, () => nextTick(centerSelected));

const ITEM_CLASS = 'tnum flex h-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-base outline-none select-none data-[state=unchecked]:hover:bg-accent focus-visible:ring-ring/50 focus-visible:ring-3 data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground';
const COLUMN_CLASS = 'relative flex h-55 flex-col gap-0.5 overflow-y-auto overscroll-contain p-1';
</script>

<template>
  <ScPopover :open="open" modal @update:open="onOpenChange">
    <ScPopoverTrigger as-child>
      <button
        v-bind="{ ...$attrs, class: undefined }"
        :id="triggerId"
        type="button"
        data-slot="time-trigger"
        :disabled="disabled"
        :aria-invalid="invalid || undefined"
        :aria-labelledby="labelId ? `${labelId} ${valueId}` : undefined"
        :aria-label="!labelId && ariaLabel ? `${ariaLabel} ${display}` : undefined"
        :class="cn(fieldTriggerClass, $attrs.class as string)"
      >
        <span :id="valueId" class="tnum truncate" :class="!parsed && 'text-muted-foreground'">
          {{ display }}
        </span>
        <Icon name="lucide:clock" size="1rem" class="shrink-0 text-muted-foreground" />
      </button>
    </ScPopoverTrigger>

    <ScPopoverContent
      :collision-padding="4"
      prioritize-position
      class="w-52 max-h-(--reka-popover-content-available-height) overflow-y-auto overscroll-contain p-0"
      @open-auto-focus="onOpenAutoFocus"
    >
      <div ref="panel">
        <div class="grid grid-cols-2 divide-x">
          <ListboxRoot :model-value="hour ?? ''" selection-behavior="replace" @update:model-value="pickHour">
            <div class="border-b py-1.5 text-center text-xs text-muted-foreground" aria-hidden="true">時</div>
            <ListboxContent :class="COLUMN_CLASS" data-column="hour" aria-label="時">
              <ListboxItem v-for="h in HOURS" :key="h" :value="h" :class="ITEM_CLASS">
                {{ h }}
              </ListboxItem>
            </ListboxContent>
          </ListboxRoot>

          <ListboxRoot :model-value="minute ?? ''" selection-behavior="replace" @update:model-value="pickMinute">
            <div class="border-b py-1.5 text-center text-xs text-muted-foreground" aria-hidden="true">分</div>
            <ListboxContent :class="COLUMN_CLASS" data-column="minute" aria-label="分">
              <ListboxItem v-for="m in minutes" :key="m" :value="m" :class="ITEM_CLASS">
                {{ m }}
              </ListboxItem>
            </ListboxContent>
          </ListboxRoot>
        </div>

        <div class="flex flex-col border-t p-1">
          <UiAppButton variant="plain" :aria-pressed="everyMinute" @click="everyMinute = !everyMinute">
            {{ everyMinute ? '只列每 5 分鐘' : '列出每一分鐘' }}
          </UiAppButton>
          <div class="flex gap-1">
            <UiAppButton v-if="clearable" variant="plain" class="flex-1" :disabled="!model" @click="clear">
              清除
            </UiAppButton>
            <UiAppButton variant="ghost" class="flex-1" :disabled="!parsed" @click="open = false">
              {{ !parsed && pendingMinute !== undefined ? '請選時' : '完成' }}
            </UiAppButton>
          </div>
        </div>
      </div>
    </ScPopoverContent>
  </ScPopover>
</template>
