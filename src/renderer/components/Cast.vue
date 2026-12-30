<template>
  <Sheet :open="open" title="投屏" :width="440" quick @close="$emit('close')">
    <!-- 正在投屏 -->
    <div v-if="active" class="casting">
      <div class="orb"><Icon name="cast" /></div>
      <b class="ell">正在「{{ active.name }}」上播放</b>
      <span class="faint ell" style="max-width:100%">{{ media && media.title }}</span>
      <div v-if="st.duration" class="bar" style="width:100%;margin:6px 0 2px"><i :style="{ width: Math.min(100, st.position / st.duration * 100) + '%' }"></i></div>
      <span v-if="st.duration" class="faint mono" style="font-size:12px">{{ fmtTime(st.position) }} / {{ fmtTime(st.duration) }}</span>
      <div class="row" style="margin-top:10px">
        <button class="btn cast-toggle" @click="toggle"><Icon :name="paused ? 'play' : 'pause'" />{{ paused ? '继续' : '暂停' }}</button>
        <button class="btn danger cast-stop" @click="end"><Icon name="stop" />结束投屏</button>
      </div>
      <span v-if="active.relay" class="faint" style="font-size:12px;text-align:center">这个视频由{{ HERE }}转给电视，投屏期间请不要关闭程序</span>
    </div>
    <!-- 选设备 -->
    <template v-else>
      <div class="row" style="margin-bottom:10px">
        <span class="muted grow">{{ busy ? '正在找同一个网络里的电视和盒子…' : devices.length ? '选一台设备' : '没有找到设备' }}</span>
        <button class="btn sm" :class="{ spin: busy }" :disabled="busy" @click="scan"><Icon name="refresh" />重新搜索</button>
      </div>
      <div v-if="devices.length" class="col" style="gap:6px">
        <button v-for="d in devices" :key="d.id" class="dev" :disabled="!!sending" @click="send(d)">
          <Icon name="cast" /><span class="grow ell">{{ d.name }}</span><span class="faint mono">{{ d.host }}</span><span v-if="sending === d.id" class="spinner s"></span>
        </button>
      </div>
      <div v-else-if="!busy" class="faint" style="line-height:1.7;padding:6px 2px 4px">
        电视或盒子要和{{ HERE === '电脑' ? '这台电脑' : HERE }}连着同一个路由器，并且打开了投屏（DLNA）功能。有些电视需要先打开自带的「投屏」或「多屏互动」应用才能被找到。
      </div>
    </template>
  </Sheet>
</template>

<script setup>
import { onBeforeUnmount, reactive, ref, watch } from 'vue';
import { call, errMsg, toast, fmtTime, HERE } from '../lib/store.js';
import Icon from './Icon.vue';
import Sheet from './Sheet.vue';

const props = defineProps({ open: Boolean, media: Object }); // media: { url, src, headers, kind, title, position }
const emit = defineEmits(['close', 'started', 'ended']);
const devices = ref([]);
const busy = ref(false);
const sending = ref('');
const active = ref(null);
const paused = ref(false);
const st = reactive({ position: 0, duration: 0 });
let timer = 0;

async function scan() {
  busy.value = true;
  try { devices.value = await call('cast.discover'); } catch { devices.value = []; }
  busy.value = false;
}

async function send(d) {
  if (!props.media || !props.media.url) { toast('还没有开始播放，先点一集再投屏', 'error'); return; }
  sending.value = d.id;
  try {
    const m = props.media;
    const r = await call('cast.play', { id: d.id, url: m.url, src: m.src, headers: m.headers || {}, kind: m.kind, title: m.title });
    active.value = { id: d.id, name: r.name, relay: r.relay };
    paused.value = false;
    st.position = 0; st.duration = 0;
    emit('started', d);
    // 接着电脑上看到的位置往下放
    if (m.position > 15) setTimeout(() => call('cast.control', d.id, 'seek', m.position).catch(() => {}), 1800);
    clearInterval(timer);
    timer = setInterval(poll, 2000);
  } catch (e) { toast('投屏失败：' + errMsg(e), 'error', 5000); }
  sending.value = '';
}

async function poll() {
  if (!active.value) return;
  try {
    const s = await call('cast.state', active.value.id);
    st.position = s.position; st.duration = s.duration;
    if (s.status === 'PAUSED_PLAYBACK') paused.value = true; else if (s.status === 'PLAYING') paused.value = false;
  } catch { /* 电视暂时没回应 */ }
}

async function toggle() {
  try { await call('cast.control', active.value.id, paused.value ? 'resume' : 'pause'); paused.value = !paused.value; } catch (e) { toast(errMsg(e), 'error'); }
}

async function end() {
  const a = active.value;
  clearInterval(timer);
  active.value = null;
  if (a) { try { await call('cast.control', a.id, 'stop'); } catch { /* 电视已经停了 */ } }
  emit('ended', { position: st.position });
}

watch(() => props.open, (v) => { if (v && !active.value) scan(); });
onBeforeUnmount(() => { clearInterval(timer); if (active.value) call('cast.control', active.value.id, 'stop').catch(() => {}); });
defineExpose({ active });
</script>

<style scoped>
.casting { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 8px 0 4px; }
.casting .orb { width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; background: var(--g-fill-thin); margin-bottom: 6px; }
.casting .orb svg { width: 26px; height: 26px; }
.dev { display: flex; align-items: center; gap: 12px; width: 100%; height: 52px; padding: 0 14px; border: 0; border-radius: 14px; cursor: pointer; color: var(--text); background: var(--g-fill-thin); font: inherit; text-align: left; transition: background var(--t) var(--flow); }
.dev:hover { background: var(--g-hover); }
.dev svg { width: 20px; height: 20px; flex: none; opacity: 0.8; }
.dev .mono { font-size: 12px; }
</style>
