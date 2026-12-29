<template>
  <div class="page live" :class="{ idle: !cur }">
    <div v-if="!lives.length" class="empty" style="flex:1">
      <div class="orb"><Icon name="live" /></div><b>还没有直播源</b>
      <span>导入的配置里如果带直播源会自动出现；也可以直接填一个 txt / m3u 地址</span>
      <div class="row add-row"><label class="field add-url"><Icon name="link" /><input v-model="customUrl" placeholder="https://…/live.m3u" @keydown.enter="addCustom" /></label><button class="btn primary" @click="addCustom">添加</button></div>
    </div>
    <template v-else>
      <aside class="side">
        <Sel quick v-model="liveId" :options="lives.map((l) => ({ value: l.id, label: l.name }))" width="230" style="margin:0 0 10px" @change="loadLive(false)" />
        <label class="field" style="margin-bottom:10px"><Icon name="search" /><input v-model="filter" placeholder="搜索频道" /></label>
        <div v-if="!filter" class="groups">
          <div v-for="(g, i) in groups" :key="g.name" class="item" :class="{ on: gi === i }" @click="gi = i"><span class="grow ell">{{ g.name }}</span><span class="faint">{{ g.channels.length }}</span></div>
        </div>
        <div v-if="loading" style="padding:20px;text-align:center"><span class="spinner"></span></div>
        <div v-if="error" class="faint" style="padding:10px">{{ error }}<br /><button class="btn sm" style="margin-top:8px" @click="loadLive(true)">重试</button></div>
      </aside>
      <section class="channels">
        <div class="row ch-head">
          <span class="h2 grow ell">{{ filter ? '搜索结果' : (groups[gi] || {}).name }}</span>
          <button v-if="state.settings.liveDelay !== false" class="btn sm" :class="{ spin: testing }" @click="testDelay"><Icon name="wifi" />测速</button>
          <button class="btn icon sm" :class="{ spin: loading }" title="刷新频道" @click="loadLive(true)"><Icon name="refresh" /></button>
        </div>
        <!-- 换一个分组：新的一组频道一放进来就淡入（搜索时边打字边筛，不重复淡入） -->
        <div :key="filter ? 'search' : liveId + ':' + gi" class="ch-grid fade-in">
          <button v-for="(c, i) in channelList" :key="c.number" class="ch" :class="{ on: cur && cur.number === c.number }" :style="{ '--i': i % 40 }" @click="playChannel(c, 0)">
            <span class="ch-logo"><img v-if="c.logoUrl && !c._noLogo" :src="c.logoUrl" loading="lazy" @error="c._noLogo = true" /><b v-else>{{ c.name.slice(0, 2) }}</b></span>
            <span class="grow" style="min-width:0;text-align:left">
              <span class="ell" style="display:block;font-weight:500">{{ c.name }}</span>
              <span class="row faint" style="gap:6px;font-size:11px">
                <span>{{ String(c.number).padStart(3, '0') }}</span>
                <span v-if="c.urls.length > 1">{{ c.urls.length }} 源</span>
                <span v-if="state.settings.liveIpMark && isV6(c)" class="tag">IPv6</span>
                <span v-if="delays[c.number] !== undefined" :style="{ color: delays[c.number] < 0 ? 'var(--danger)' : delays[c.number] < 600 ? 'var(--ok)' : 'var(--warn)' }">{{ delays[c.number] < 0 ? '超时' : delays[c.number] + 'ms' }}</span>
              </span>
            </span>
            <i v-if="cur && cur.number === c.number" class="dot onair"></i>
          </button>
        </div>
        <div v-if="!channelList.length && !loading" class="empty"><b>没有频道</b></div>
      </section>
      <section class="stage-col">
        <div class="pbox">
          <Player ref="player" :title="cur ? cur.name : ''" live @error="onError" @cast="castOpen = true">
            <template #actions>
              <button v-if="cur && cur.urls.length > 1" class="btn" @click="nextSource"><Icon name="swap" />换个源</button>
              <button v-if="cur" class="btn" @click="playChannel(cur, srcIndex)"><Icon name="refresh" />重试</button>
              <button v-if="playing" class="btn" @click="external"><Icon name="external" />外部播放器</button>
            </template>
            <template #settings><div class="faint" style="padding:10px">直播没有额外的播放设置</div></template>
          </Player>
          <Cast :open="castOpen" :media="playing ? { url: playing.url, src: playing.src, headers: playing.headers || {}, kind: playing.kind, title: cur ? cur.name : '直播' } : null" @close="castOpen = false" @started="player && player.pause()" />
          <div v-if="!cur" class="hint"><Icon name="live" style="width:40px;height:40px;opacity:.4" /><span>选择一个频道开始观看</span></div>
        </div>
        <div v-if="cur" class="row wrap now-row">
          <span class="h2" style="margin-right:6px">{{ cur.name }}</span>
          <span v-for="(u, i) in cur.urls" :key="i" class="chip" :class="{ on: srcIndex === i }" @click="playChannel(cur, i)">{{ u.label || '源 ' + (i + 1) }}</span>
          <span class="grow"></span>
          <button class="btn sm" :disabled="!playing" @click="external"><Icon name="external" />外部播放</button>
          <button class="btn sm" :disabled="!playing" @click="copy"><Icon name="copy" />复制</button>
        </div>
        <div v-if="cur" class="epg">
          <div class="h2" style="margin-bottom:8px;font-size:15px">节目单</div>
          <div v-if="!epg.length" class="faint">这个频道暂时没有节目信息</div>
          <div v-for="(p, i) in epg" :key="i" class="prog" :class="{ now: isNow(p), past: isPast(p) }">
            <span class="t">{{ p.start }}</span><i class="dot" :class="{ onair: isNow(p) }"></i><span class="grow ell">{{ p.title }}</span><span v-if="isNow(p)" class="faint" style="font-size:12px">正在播出</span>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onActivated, onDeactivated, onMounted, reactive, ref, watch } from 'vue';
import { state, call, errMsg, toast } from '../lib/store.js';
import Icon from '../components/Icon.vue';
import Sel from '../components/Sel.vue';
import Player from '../components/Player.vue';
import Cast from '../components/Cast.vue';

const lives = computed(() => state.lib.lives);
const liveId = ref(state.settings.liveId || '');
const groups = ref([]);
const gi = ref(0);
const filter = ref('');
const loading = ref(false);
const error = ref('');
const cur = ref(null);
const srcIndex = ref(0);
const playing = ref(null);
const epg = ref([]);
const player = ref(null);
const customUrl = ref('');
const delays = reactive({});
const testing = ref(false);
let seq = 0;

const channelList = computed(() => {
  const f = filter.value.trim().toLowerCase();
  if (f) return groups.value.flatMap((g) => g.channels).filter((c) => c.name.toLowerCase().includes(f));
  return (groups.value[gi.value] || {}).channels || [];
});
const isV6 = (c) => c.urls.some((u) => /^https?:\/\/\[/.test(u.url));
const hm = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const isNow = (p) => p.start <= hm() && (!p.end || p.end > hm());
const isPast = (p) => p.end && p.end <= hm();

async function loadLive(force) {
  if (!lives.value.length) return;
  if (!lives.value.find((l) => l.id === liveId.value)) liveId.value = lives.value[0].id;
  loading.value = true;
  error.value = '';
  groups.value = [];
  try {
    const r = await call('live.load', liveId.value, force);
    groups.value = r.groups;
    gi.value = 0;
  } catch (e) { error.value = errMsg(e); } finally { loading.value = false; }
}

const castOpen = ref(false);
async function playChannel(c, i) {
  cur.value = c;
  srcIndex.value = i;
  playing.value = null;
  const s = ++seq;
  const u = c.urls[i];
  player.value.setStatus('正在连接…', { busy: true });
  try {
    const p = await call('play.playable', u.url, u.headers || {});
    if (s !== seq) return;
    playing.value = p;
    player.value.play({ src: p.src, kind: p.kind, live: true });
  } catch (e) { if (s === seq) player.value.fail(errMsg(e)); }
  epg.value = [];
  call('live.epg', liveId.value, { name: c.name, tvgName: c.tvgName, tvgId: c.tvgId }).then((r) => { if (cur.value === c) epg.value = r; }).catch(() => {});
}
function nextSource() { if (cur.value) playChannel(cur.value, (srcIndex.value + 1) % cur.value.urls.length); }
function onError() {
  if (cur.value && srcIndex.value + 1 < cur.value.urls.length) { toast('当前源连接失败，自动切换下一个源'); setTimeout(nextSource, 700); }
}
async function testDelay() {
  testing.value = true;
  const list = channelList.value.slice(0, 80);
  try {
    const r = await call('live.delay', list.map((c) => ({ url: c.urls[0].url, headers: c.urls[0].headers || {} })));
    list.forEach((c, i) => { delays[c.number] = r[i]; });
  } catch (e) { toast(errMsg(e), 'error'); }
  testing.value = false;
}
async function external() { if (playing.value) { try { await call('play.external', { src: playing.value.src, url: playing.value.url, title: cur.value.name }); } catch (e) { toast(errMsg(e), 'error'); } } }
async function copy() { await call('app.copy', playing.value.url); toast('已复制', 'ok'); }
async function addCustom() {
  if (!customUrl.value.trim()) return;
  try { const r = await call('lib.save', 'live', { name: '我的直播', url: customUrl.value.trim() }); liveId.value = r.id; } catch (e) { toast(errMsg(e), 'error'); }
}

watch(() => state.lib.lives.map((l) => l.id).join(','), () => loadLive(false));
onMounted(() => loadLive(false));
onActivated(() => { if (!groups.value.length && !loading.value) loadLive(false); });
onDeactivated(() => { seq++; if (player.value) player.value.destroy(); playing.value = null; cur.value = null; });
</script>

<style scoped>
.live { display: flex; gap: 22px; overflow: hidden; padding-bottom: 20px; }
.side { width: 210px; flex: none; display: flex; flex-direction: column; min-height: 0; }
.groups { flex: 1; overflow: auto; margin: 0 -4px; }
.channels { width: 300px; flex: none; display: flex; flex-direction: column; min-height: 0; }
.ch-grid { flex: 1; overflow: auto; display: flex; flex-direction: column; padding: 0 6px 10px 0; }
.ch { position: relative; display: flex; align-items: center; gap: 12px; padding: 9px 10px; border: 0; border-radius: var(--r-sm); background: none; cursor: pointer; color: var(--text); flex: none; transition: transform var(--t) var(--spring), background var(--t-fast); }
.ch + .ch::before { content: ''; position: absolute; left: 68px; right: 0; top: 0; height: 1px; background: var(--line); }
.ch:hover { background: var(--g-fill-thin); }
.ch:hover::before, .ch:hover + .ch::before, .ch.on::before, .ch.on + .ch::before { opacity: 0; }
.ch:active { transform: scale(0.98); }
.ch.on { background: var(--g-hover); }
.ch-logo { width: 46px; height: 32px; border-radius: 7px; flex: none; display: grid; place-items: center; background: var(--g-fill-thin); overflow: hidden; }
.ch-logo img { max-width: 100%; max-height: 100%; object-fit: contain; }
.ch-logo b { font-size: 12px; font-weight: 600; color: var(--text-3); }
.stage-col { flex: 1; min-width: 0; overflow: auto; padding-right: 4px; }
.pbox { position: relative; aspect-ratio: 16 / 9; max-height: calc(100vh - 300px); width: 100%; }
.hint { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 10px; align-items: center; justify-content: center; color: rgba(255, 255, 255, 0.5); pointer-events: none; z-index: 7; }
.epg { padding: 4px 2px; max-height: 300px; overflow: auto; }
.prog { display: flex; align-items: center; gap: 12px; padding: 6px 0; color: var(--text-2); }
.prog .t { width: 42px; font-variant-numeric: tabular-nums; color: var(--text-3); }
.prog.past { opacity: 0.5; }
.prog.now { color: var(--text); font-weight: 600; }

.add-row { margin-top: 10px; }
.add-url { width: 380px; }
.now-row { margin: 14px 0 12px; gap: 8px; }
.ch-head { margin-bottom: 12px; }
/* 手机竖屏：画面在上，下面是直播源、分组和频道；还没选频道时画面先不占地方 */
@media (max-width: 720px) {
  .live { flex-direction: column; gap: 0; padding-bottom: 0 !important; }
  .stage-col { order: -1; flex: none; overflow: visible; padding: 0; margin: 12px calc(-1 * var(--pad)) 0; }
  .live.idle .stage-col { display: none; }
  .pbox { max-height: 40vh; }
  .pbox :deep(.pl) { border-radius: 0; box-shadow: none; }
  .pbox :deep(.pl:not(.fs) .pl-top) { display: none; }
  .now-row { margin: 10px var(--pad); gap: 6px; }
  .now-row .h2 { flex: 1 1 100%; }
  .epg { margin: 0 var(--pad) 10px; max-height: 88px; }
  .side { width: auto; flex: none; display: grid; grid-template-columns: 1fr 1fr; gap: 0 8px; }
  .side > * { min-width: 0; margin: 0 0 10px !important; }
  .side > .groups { grid-column: 1 / -1; display: flex; gap: 2px; overflow: auto hidden; scrollbar-width: none; margin: 0 calc(-1 * var(--pad)) 8px !important; padding: 0 calc(var(--pad) - 6px); }
  .groups::-webkit-scrollbar { display: none; }
  .groups .item { flex: none; gap: 6px; }
  .channels { width: auto; flex: 1; }
  .ch-head { margin-bottom: 6px; }
  .ch-grid { padding: 0 0 calc(24px + var(--sab, 0px)); }
  .add-row { flex-direction: column; align-self: stretch; }
  .add-url { width: 100%; flex: none; }
}
</style>
