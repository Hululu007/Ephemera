<template>
  <div v-tilt="5" class="vcard" :class="shape" :style="{ '--i': index }" @click="$emit('open', $event.currentTarget.querySelector('.poster'))">
    <div class="poster" :class="{ wait: src && !loaded && !broken }">
      <img v-if="src && !broken" ref="imgEl" :key="tries" :src="shownSrc" :class="{ in: loaded, now: instant }" loading="lazy" decoding="async" referrerpolicy="no-referrer" @load="onLoad" @error="onError" />
      <div v-if="!src || broken" class="ph">{{ (vod.vod_name || vod.vodName || '?').slice(0, 8) }}</div>
      <div class="corner"><slot name="corner"><span v-if="vod.siteName" class="mark ell">{{ vod.siteName }}</span></slot></div>
      <div class="corner r"><slot name="corner-r"><span v-if="vod.vod_tag === 'folder'" class="mark">目录</span></slot></div>
      <div v-if="remark" class="badge ell">{{ remark }}</div>
      <div class="play"><Icon name="play" /></div>
      <slot name="over" />
    </div>
    <div class="name" :title="vod.vod_name || vod.vodName">{{ vod.vod_name || vod.vodName }}</div>
    <div v-if="sub" class="sub ell">{{ sub }}</div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { swapClock } from '../lib/fx.js';

const props = defineProps({ vod: Object, index: { type: Number, default: 0 }, shape: String, sub: String, badge: String });
defineEmits(['open']);
const loaded = ref(false);
const broken = ref(false);
// 图已经在手边（刚看过、或者换内容之前先取好了）：卡片一摆上来图就在，不用再从空白淡入一遍
const imgEl = ref(null);
const instant = ref(false);
onMounted(() => { const el = imgEl.value; if (el && el.complete && el.naturalWidth > 0) { instant.value = true; loaded.value = true; } });
const src = computed(() => props.vod.pic || '');
// 图片一时没取到：隔一会儿自己再试，试过两回还不行才摆占位
const tries = ref(0);
let retryTimer = 0;
const shownSrc = computed(() => (tries.value ? src.value + (src.value.includes('?') ? '&' : '?') + '_r=' + tries.value : src.value));
function onLoad() { if (performance.now() < swapClock.until) instant.value = true; loaded.value = true; }
function onError() {
  if (tries.value >= 2 || /^(data|blob|file):/.test(src.value)) { broken.value = true; return; }
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { tries.value++; }, 1200 + tries.value * 2500);
}
const remark = computed(() => props.badge ?? props.vod.vod_remarks);
watch(src, () => { loaded.value = false; instant.value = false; broken.value = false; tries.value = 0; clearTimeout(retryTimer); });
onBeforeUnmount(() => clearTimeout(retryTimer));
</script>
