<template>
  <div ref="root" class="seg" :class="{ scroll, sm, tabbar, plain }">
    <i class="pill" :style="pill"></i>
    <button v-for="it in items" :key="it.value" :ref="(el) => setRef(it.value, el)" class="seg-item" :class="{ on: it.value === modelValue }" @click="pick(it.value)">
      <slot name="item" :item="it">{{ it.label }}<small v-if="it.count !== undefined">{{ it.count }}</small></slot>
    </button>
  </div>
</template>

<script setup>
// 分段控件。选中的滑块移动时，前沿先到、后沿慢慢跟上，像一滴水被拉长再收拢
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';

const props = defineProps({ items: { type: Array, default: () => [] }, modelValue: [String, Number, Boolean], scroll: Boolean, sm: Boolean, tabbar: Boolean, plain: Boolean });
const emit = defineEmits(['update:modelValue', 'change']);
const root = ref(null);
const refs = new Map();
const pill = reactive({ left: '0px', right: '0px', opacity: 0, transitionDuration: '0ms' });
const ready = ref(false);
let lastLeft = 0;
let lastValue;
let stale = false;
let ro = null;

function setRef(v, el) { if (el) refs.set(v, el); else refs.delete(v); }

function place() {
  const el = refs.get(props.modelValue);
  const r = root.value;
  if (!el || !r) { pill.opacity = 0; return; }
  // 这一页眼下没摆在屏幕上（切到别的页面去了）：量出来全是 0，不能照着摆，等回来再量
  if (!r.clientWidth || !el.offsetWidth) { stale = true; return; }
  const left = el.offsetLeft;
  const right = r.clientWidth - left - el.offsetWidth;
  // 只有换了选中项，滑块才滑过去。选中项没变、只是它的宽度或位置变了（数字从 7 变成 8、刚切回这一页、窗口变了大小），
  // 直接摆到位：不然滑块会按「滑过去」的那套一边快一边慢地挪，看着像被拉变形了
  const moved = props.modelValue !== lastValue && !stale;
  lastValue = props.modelValue;
  stale = false;
  // 三个时长依次对应 left、right、opacity
  if (pill.opacity === 0 || !ready.value || !moved) pill.transitionDuration = '0ms, 0ms, 320ms';
  // 影视页上那一排类型（plain）只要一个普通的小动作：底色很快地挪过去，两条边一起到，不拉长
  else if (props.plain) pill.transitionDuration = '180ms, 180ms, 180ms';
  else pill.transitionDuration = left >= lastLeft ? '700ms, 380ms, 320ms' : '380ms, 700ms, 320ms';
  lastLeft = left;
  pill.left = left + 'px';
  pill.right = right + 'px';
  pill.opacity = 1;
  if (props.scroll) r.scrollTo({ left: left - (r.clientWidth - el.offsetWidth) / 2, behavior: ready.value ? 'smooth' : 'auto' });
}

function pick(v) {
  if (v === props.modelValue) return;
  emit('update:modelValue', v);
  emit('change', v);
}

watch(() => [props.modelValue, props.items.map((x) => x.value + x.label).join()], () => nextTick(place));
onMounted(() => {
  nextTick(() => { place(); requestAnimationFrame(() => { ready.value = true; }); });
  ro = new ResizeObserver(() => place());
  ro.observe(root.value);
});
onBeforeUnmount(() => ro && ro.disconnect());
</script>

<style scoped>
.seg { position: relative; display: inline-flex; padding: 3px; border-radius: 999px; background: var(--g-fill-thin); max-width: 100%; }
.seg.scroll { display: flex; overflow-x: auto; scrollbar-width: none; }
.seg.scroll::-webkit-scrollbar { display: none; }
.pill { position: absolute; top: 3px; bottom: 3px; border-radius: 999px; background: var(--seg-pill); box-shadow: var(--seg-pill-shadow); transition-property: left, right, opacity; transition-timing-function: var(--flow); }
.seg-item { position: relative; z-index: 1; flex: none; height: 30px; padding: 0 15px; border: 0; background: none; border-radius: 999px; cursor: pointer; color: var(--text-2); font-weight: 500; transition: color var(--t) var(--flow); white-space: nowrap; }
.seg.sm .seg-item { height: 26px; padding: 0 12px; font-size: 12.5px; }
.seg-item:hover { color: var(--text); }
.seg-item.on { color: var(--text); font-weight: 600; }
.seg-item small { margin-left: 5px; font-size: 11px; color: var(--text-3); font-weight: 500; }

/* 顶部导航：一整条悬浮玻璃 */
.seg.tabbar { padding: 4px; background: var(--g-fill); backdrop-filter: var(--g-blur); box-shadow: var(--g-inner), var(--g-shadow); }
.seg.tabbar::before { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; background: var(--g-rim); -webkit-mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); pointer-events: none; }
.seg.tabbar .pill { top: 4px; bottom: 4px; }
.seg.tabbar .seg-item { height: 36px; padding: 0 20px; font-size: 14px; }

/* 文字标签：没有底，只有选中项带一块浅色 */
.seg.plain { padding: 0; background: none; gap: 2px; }
.seg.plain .pill { top: 0; bottom: 0; background: var(--g-hover); box-shadow: none; }
.seg.plain .seg-item { height: 32px; padding: 0 14px; font-size: 14px; }
.seg.plain.sm .seg-item { height: 28px; padding: 0 12px; font-size: 13px; }
</style>
