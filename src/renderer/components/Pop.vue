<template>
  <span ref="anchor" class="pop-anchor" @click="toggle"><slot :open="open" /></span>
  <Teleport :to="state.full || 'body'">
    <Transition name="pop">
      <div v-if="open" ref="panel" class="popover glass strong" :class="{ quick }" :style="style" @click="onPanelClick"><slot name="content" :close="close" /></div>
    </Transition>
    <!-- 预热：空闲时在看不见的地方把里面的内容先摆一遍（组件、样式、字都过一遍），真点开的那一下就不用现做 -->
    <div v-if="pre && !open" class="pop-warm" aria-hidden="true" :style="{ width: typeof width === 'number' ? width + 'px' : width }"><slot name="content" :close="close" /></div>
  </Teleport>
</template>

<script setup>
// 弹出层：从触发元素处弹性展开
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { state } from '../lib/store.js';

const props = defineProps({ placement: { type: String, default: 'bottom-start' }, width: [Number, String], keep: Boolean, quick: Boolean, warm: Boolean });
const emit = defineEmits(['open', 'close']);
const open = ref(false);
const anchor = ref(null);
const panel = ref(null);
const pre = ref(false);
let preTimer = 0;
const style = reactive({ left: '0px', top: '0px', width: undefined, '--ox': '0%', '--oy': '0%' });

function place() {
  const a = anchor.value && anchor.value.getBoundingClientRect();
  const p = panel.value;
  if (!a || !p) return;
  const w = p.offsetWidth;
  const h = p.offsetHeight;
  let left = props.placement.endsWith('end') ? a.right - w : props.placement.endsWith('start') ? a.left : a.left + a.width / 2 - w / 2;
  let top = props.placement.startsWith('top') ? a.top - h - 8 : props.placement.startsWith('right') ? a.top : a.bottom + 8;
  if (props.placement.startsWith('right')) left = a.right + 10;
  if (top + h > innerHeight - 10 && a.top - h - 8 > 10 && !props.placement.startsWith('right')) top = a.top - h - 8;
  top = Math.max(10, Math.min(top, innerHeight - h - 10));
  left = Math.max(10, Math.min(left, innerWidth - w - 10));
  style.left = left + 'px';
  style.top = top + 'px';
  style['--ox'] = `${Math.round(a.left + a.width / 2 - left)}px`;
  style['--oy'] = top < a.top ? '100%' : '0%';
}

// 手机转方向、控制条正在滑进来时，按钮还没停在最后的位置：等它停下再对一次
let settleTimer = 0;
function settle() { place(); clearTimeout(settleTimer); settleTimer = setTimeout(() => { if (open.value) place(); }, 360); }

// 开着的时候按钮又挪了地方（转方向后让开刘海、控制条换了高度，这些不一定有通知）：跟过去
let watchTimer = 0;
let lastAt = '';
function follow() {
  const a = anchor.value && anchor.value.getBoundingClientRect();
  if (!a) return;
  const at = `${Math.round(a.left)},${Math.round(a.top)},${Math.round(a.width)},${innerWidth},${innerHeight}`;
  if (at !== lastAt) { lastAt = at; place(); }
}
function onMoved(e) { if (e.propertyName === 'transform' && anchor.value && e.target.contains(anchor.value)) place(); }

function toggle() { open.value ? close() : show(); }
function show() {
  style.width = props.width ? (typeof props.width === 'number' ? props.width + 'px' : props.width) : undefined;
  open.value = true;
  emit('open');
  nextTick(() => { place(); requestAnimationFrame(settle); });
}
function close() { if (open.value) { open.value = false; emit('close'); } }
function onPanelClick(e) { if (!props.keep && e.target.closest('[data-close]')) close(); }
function onDoc(e) {
  if (!open.value) return;
  if (panel.value && panel.value.contains(e.target)) return;
  if (anchor.value && anchor.value.contains(e.target)) return;
  close();
}
function onKey(e) { if (e.key === 'Escape' && open.value) { e.stopPropagation(); close(); } }

watch(open, (v) => {
  const fn = v ? 'addEventListener' : 'removeEventListener';
  document[fn]('pointerdown', onDoc, true);
  document[fn]('keydown', onKey, true);
  document[fn]('transitionend', onMoved, true);
  window[fn]('resize', settle);
  clearInterval(watchTimer);
  if (v) { lastAt = ''; watchTimer = setInterval(follow, 250); }
});
onMounted(() => {
  if (!props.warm) return;
  preTimer = setTimeout(() => (window.requestIdleCallback || ((fn) => setTimeout(fn, 200)))(() => {
    if (open.value) return;
    pre.value = true;
    requestAnimationFrame(() => requestAnimationFrame(() => { pre.value = false; }));
  }, { timeout: 3000 }), 1500);
});
onBeforeUnmount(() => { clearTimeout(preTimer); clearTimeout(settleTimer); clearInterval(watchTimer); document.removeEventListener('pointerdown', onDoc, true); document.removeEventListener('keydown', onKey, true); document.removeEventListener('transitionend', onMoved, true); window.removeEventListener('resize', settle); });
defineExpose({ show, close, place });
</script>

<style scoped>
.pop-anchor { display: inline-flex; min-width: 0; }
.pop-warm { position: fixed; left: 0; top: 0; max-height: 62vh; overflow: hidden; padding: 6px; visibility: hidden; pointer-events: none; contain: layout paint; z-index: -1; }
</style>
