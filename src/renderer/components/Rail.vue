<template>
  <div ref="root" class="rail" @pointermove="onMove" @pointerleave="near = ''">
    <div ref="box" class="rail-box" @scroll.passive="update"><slot /></div>
    <button class="rail-nav prev" :class="{ can: canPrev, show: canPrev && near === 'prev' }" tabindex="-1" aria-label="向左" @click.stop="page(-1)"><Icon name="back" /></button>
    <button class="rail-nav next" :class="{ can: canNext, show: canNext && near === 'next' }" tabindex="-1" aria-label="向右" @click.stop="page(1)"><Icon name="fwd" /></button>
  </div>
</template>

<script setup>
// 横向片单：能翻的时候两端有翻页的小圆钮，指针移到片单的那一端才浮出来
import { nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue';
import Icon from './Icon.vue';

const root = ref(null);
const box = ref(null);
const near = ref(''); // 指针靠近哪一端：prev / next / 都不靠
const canPrev = ref(false);
const canNext = ref(false);
let ro = null;

function update() {
  const el = box.value;
  if (!el) return;
  canPrev.value = el.scrollLeft > 4;
  canNext.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
}
/** 片单两端各一小段算「那个位置」：页边的留白，加上最靠边那张海报的大半 */
function onMove(e) {
  if (e.pointerType === 'touch') return;
  const r = root.value.getBoundingClientRect();
  const zone = Math.min(170, r.width * 0.22);
  const x = e.clientX - r.left;
  near.value = x < zone ? 'prev' : x > r.width - zone ? 'next' : '';
}
function page(dir) {
  const el = box.value;
  el.scrollBy({ left: dir * el.clientWidth * 0.82, behavior: 'smooth' });
}

let mo = null;
onMounted(() => {
  ro = new ResizeObserver(update); ro.observe(box.value);
  // 里面的卡片是陆续加进来的：数量一变就重新看看能不能翻
  mo = new MutationObserver(() => requestAnimationFrame(update)); mo.observe(box.value, { childList: true });
  nextTick(update);
});
onUpdated(() => nextTick(update));
onBeforeUnmount(() => { if (ro) ro.disconnect(); if (mo) mo.disconnect(); });
</script>
