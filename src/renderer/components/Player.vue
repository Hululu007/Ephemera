<template>
  <div ref="box" class="pl" :class="{ idle: idle && playing && !menu, fs: isFull, fill }" @pointerdown="onDown" @pointermove="wake" @pointerleave="onLeave" @click="onStageClick" @dblclick="onDouble">
    <video ref="video" class="pl-video" crossorigin="anonymous" playsinline
      @loadedmetadata="onMeta" @durationchange="onDur" @timeupdate="onTime" @progress="onProgress" @ended="$emit('ended')" @error="onVideoError"
      @play="active || tell(1)" @playing="onPlaying" @pause="onPause" @waiting="buffering = true" @canplay="buffering = false" @volumechange="onVolume" @ratechange="rate = video.playbackRate"></video>
    <div ref="dmLayer" class="pl-dm"></div>

    <Transition name="fade"><div v-if="status" class="pl-status">
      <div class="glass strong pl-card">
        <span v-if="busy" class="spinner"></span>
        <Icon v-else-if="isError" name="info" style="width:26px;height:26px;color:var(--danger)" />
        <div class="pl-msg">{{ status }}</div>
        <div v-if="isError" class="row wrap" style="justify-content:center"><slot name="actions" /></div>
      </div>
    </div></Transition>
    <div v-if="buffering && !status && playing" class="pl-buffer"><span class="spinner" style="width:34px;height:34px;border-width:3px"></span></div>
    <Transition name="pop"><div v-if="bubble" :key="bubble" class="pl-bubble glass strong">{{ bubble }}</div></Transition>
    <Transition name="pop"><button v-if="!playing && ready && !status" class="pl-big glass lens" @click.stop="togglePlay"><Icon name="play" /></button></Transition>

    <div class="pl-top"><div class="ell">{{ title }}</div></div>

    <div class="pl-bottom" @click.stop @dblclick.stop>
      <div v-show="!live" ref="track" class="pl-track" @pointerdown="seekStart" @pointermove="hover" @pointerleave="hoverX = -1">
        <div class="pl-rail">
          <i class="buf" :style="{ width: bufPct + '%' }"></i>
          <i class="cur" :style="{ width: curPct + '%' }"></i>
        </div>
        <i class="pl-thumb" :class="{ drag: dragging }" :style="{ left: curPct + '%' }"></i>
        <span v-if="hoverX >= 0 && duration" class="pl-tip glass strong" :style="{ left: hoverX + 'px' }">{{ fmtTime(hoverT) }}</span>
      </div>
      <div class="pl-bar glass lens" v-glow>
        <button class="pb" @click="togglePlay"><Icon :name="playing ? 'pause' : 'play'" /></button>
        <button v-if="hasNext" class="pb tip up" data-tip="下一集 (N)" @click="$emit('next')"><Icon name="next" /></button>
        <span class="pl-time">{{ fmtTime(position) }} <em>/ {{ live ? '直播' : fmtTime(duration) }}</em></span>
        <span class="grow"></span>
        <button v-if="danmakuCount" class="pb tip up" :class="{ off: !dmOn }" :data-tip="dmOn ? '关闭弹幕' : '打开弹幕'" @click="toggleDm"><Icon name="danmaku" /></button>
        <Pop v-if="qualities && qualities.length > 1" placement="top-end" :width="150" quick @open="menu = true" @close="menu = false">
          <button class="pb txt">{{ qualities[quality] ? qualities[quality].name : '清晰度' }}</button>
          <template #content><div v-for="(q, i) in qualities" :key="i" class="item" :class="{ on: i === quality }" data-close @click="$emit('quality', i)">{{ q.name }}</div></template>
        </Pop>
        <Pop placement="top-end" :width="120" quick @open="menu = true" @close="menu = false">
          <button class="pb txt">{{ rate === 1 ? '倍速' : rate + 'x' }}</button>
          <template #content><div v-for="r in RATES" :key="r" class="item" :class="{ on: r === rate }" data-close @click="setRate(r)">{{ r }}x</div></template>
        </Pop>
        <div class="pl-vol">
          <button class="pb" @click="toggleMute"><Icon :name="muted || volume === 0 ? 'mute' : 'volume'" /></button>
          <input class="slider" type="range" min="0" max="1" step="0.02" :value="muted ? 0 : volume" :style="{ '--p': (muted ? 0 : volume) * 100 + '%' }" @input="setVolume(+$event.target.value)" />
        </div>
        <Pop placement="top-end" :width="270" keep quick @open="menu = true" @close="menu = false">
          <button class="pb tip up" data-tip="播放设置"><Icon name="sliders" /></button>
          <template #content><slot name="settings" /></template>
        </Pop>
        <button v-if="!isWeb" class="pb tip up cast-btn" data-tip="投屏" @click="$emit('cast')"><Icon name="cast" /></button>
        <button v-if="pipOk" class="pb tip up" data-tip="画中画" @click="pip"><Icon name="pip" /></button>
        <button class="pb tip up" data-tip="全屏 (F)" @click="toggleFull"><Icon :name="isFull ? 'unfull' : 'full'" /></button>
      </div>
    </div>
  </div>
</template>

<script setup>
// 播放器：hls.js / mpegts.js / 原生，自绘控制条，弹幕层
import { onBeforeUnmount, onMounted, ref, computed, watch } from 'vue';
import Hls from 'hls.js';
import Icon from './Icon.vue';
import Pop from './Pop.vue';
import { Danmaku } from '../lib/danmaku.js';
import { fmtTime, toast, state, setSetting, isWeb, isMobile, call, onBack } from '../lib/store.js';

const props = defineProps({ title: String, hasNext: Boolean, qualities: Array, quality: { type: Number, default: 0 }, live: Boolean });
const emit = defineEmits(['ended', 'time', 'error', 'playing', 'next', 'quality', 'cast', 'meta']);
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const box = ref(null);
const video = ref(null);
const dmLayer = ref(null);
const track = ref(null);
const status = ref('');
const busy = ref(false);
const isError = ref(false);
const buffering = ref(false);
const playing = ref(false);
const ready = ref(false);
const idle = ref(false);
const menu = ref(false);
const isFull = ref(false);
const position = ref(0);
const duration = ref(0);
const bufPct = ref(0);
const volume = ref(state.settings.volume ?? 1);
const muted = ref(false);
const rate = ref(1);
const bubble = ref('');
const hoverX = ref(-1);
const hoverT = ref(0);
const dragging = ref(false);
const dmOn = ref(true);
const danmakuCount = ref(0);
const curPct = computed(() => (duration.value ? Math.min(100, (position.value / duration.value) * 100) : 0));
let hls = null;
let flv = null;
let dm = null;
let idleTimer = 0;
let bubbleTimer = 0;
let mediaRecover = 0;
let recoverAt = 0;
let netRetry = 0;
let startAt = 0;
let clickTimer = 0;
let playSeq = 0; // 每换一个地址加一：还在路上的那一次作废
let byTouch = false; // 这一下是手指点的
let wasHidden = false; // 点下去的时候控制条正藏着
const pipOk = !!document.pictureInPictureEnabled;

// 触屏上没有「指针移上来」这回事：控制条藏着的时候，点一下先把它亮出来，再点才是暂停
function onDown(e) {
  byTouch = e.pointerType === 'touch';
  wasHidden = idle.value && playing.value;
  wake();
}
// 手指抬起来也会触发「指针离开」，那不算离开画面
function onLeave(e) { if (e.pointerType !== 'touch') idle.value = playing.value; }

function wake() {
  idle.value = false;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { idle.value = true; }, 2600);
}

function say(text) {
  bubble.value = text;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { bubble.value = ''; }, 900);
}

// 手机上：告诉主程序在放片子，后台更新先停下，不和播放抢处理器
// 0 没在放，1 正在加载，2 放起来了
let active = 0;
let sent = 0;
let beat = 0;
function tell(level) {
  active = level;
  if (!isMobile) return;
  setTimeout(() => { // 换一集是先停再放，紧挨着的两下只报最后的样子
    if (sent === active) return;
    sent = active;
    const report = () => call('play.active', sent).catch(() => {});
    clearInterval(beat);
    if (sent) beat = setInterval(report, 20000);
    report();
  }, 0);
}

function destroy() {
  playSeq++;
  tell(0);
  if (hls) { try { hls.destroy(); } catch { /* 忽略 */ } hls = null; }
  if (flv) { try { flv.pause(); flv.unload(); flv.detachMediaElement(); flv.destroy(); } catch { /* 忽略 */ } flv = null; }
  const v = video.value;
  if (v) { v.pause(); v.removeAttribute('src'); try { v.load(); } catch { /* 忽略 */ } }
  ready.value = false;
  playing.value = false;
  position.value = 0;
  duration.value = 0;
  bufPct.value = 0;
  if (dm) dm.clear();
}

function setStatus(msg, o = {}) { status.value = msg; busy.value = !!o.busy; isError.value = !!o.error; }
function fail(msg) { tell(0); setStatus(msg, { error: true }); emit('error', msg); }

// eager：还有别的地址可换的时候用。开头就加载不出来的少试几次、早点报错，好让外面换下一个
// FLV 用的那套解码（mpegts.js）平时用不上，个头又不小：碰到 FLV 才去装，播放页和别的格式打开得更快
async function playFlv(seq, src, live) {
  let mpegts;
  try { mpegts = (await import('mpegts.js')).default; } catch { if (seq === playSeq) fail('FLV 播放组件没有加载出来'); return; }
  if (seq !== playSeq || !video.value) return; // 等的这一会儿已经换了别的地址
  if (!mpegts.isSupported()) { fail('当前环境不支持 FLV 播放'); return; }
  const v = video.value;
  flv = mpegts.createPlayer({ type: 'flv', url: src, isLive: live }, { enableWorker: false, lazyLoad: !live, stashInitialSize: 384 * 1024, liveBufferLatencyChasing: live });
  flv.attachMediaElement(v);
  flv.on(mpegts.Events.ERROR, (type, detail) => fail(`播放失败：${type} ${detail}`));
  flv.load();
  v.play().catch(() => {});
}

function play({ src, kind, startAt: s = 0, live = false, eager = false }) {
  destroy();
  tell(1);
  const seq = playSeq;
  mediaRecover = 0;
  netRetry = 0;
  startAt = s || 0;
  setStatus('');
  buffering.value = true;
  const v = video.value;
  v.volume = volume.value;
  if (kind === 'hls') {
    if (!Hls.isSupported()) { v.src = src; v.play().catch(() => {}); return; }
    hls = new Hls({ enableWorker: true, maxBufferLength: 60, maxMaxBufferLength: 180, backBufferLength: 60, manifestLoadingTimeOut: eager ? 12000 : 20000, levelLoadingTimeOut: eager ? 12000 : 20000, fragLoadingTimeOut: eager ? 20000 : 30000, manifestLoadingMaxRetry: eager ? 1 : 2, levelLoadingMaxRetry: eager ? 1 : 3, fragLoadingMaxRetry: eager ? 2 : 4, startPosition: startAt > 0 ? startAt : -1 });
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecover < 2) { mediaRecover++; recoverAt = Date.now(); hls.recoverMediaError(); return; }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetry < 2 && data.details !== 'manifestLoadError' && !(eager && !ready.value)) { netRetry++; hls.startLoad(); return; }
      fail('播放失败：' + data.details + (data.response && data.response.code ? `（HTTP ${data.response.code}）` : ''));
    });
    hls.loadSource(src);
    hls.attachMedia(v);
    // 又能取到数据了：之前的断线不再算数，不然长片里网络抖上几次就被当成放不了
    hls.on(Hls.Events.FRAG_BUFFERED, () => { netRetry = 0; if (mediaRecover && Date.now() - recoverAt > 60000) mediaRecover = 0; });
    hls.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => {}));
    // 片长从播放列表里就能算出来，不必等浏览器报
    hls.on(Hls.Events.LEVEL_LOADED, (_e, data) => { const d = data && data.details; if (d && !d.live && d.totalduration > 0 && !duration.value) duration.value = d.totalduration; });
    startAt = 0;
  } else if (kind === 'flv') {
    playFlv(seq, src, live);
  } else if (kind === 'external') {
    fail('这个地址需要用外部播放器播放（rtmp / rtsp 等）');
  } else {
    v.src = src;
    v.play().catch(() => {});
  }
  if (rate.value !== 1) setTimeout(() => { if (video.value) video.value.playbackRate = rate.value; }, 300);
}

// 一共多长。有的手机浏览器（自带的 HLS、电脑转发过来的流）一开始报不出总时长，或者一直报「无限长」：
// 那就看它说的「能拖到哪儿」，那个范围的尽头就是片长。两样都没有才算不知道
function totalOf(v) {
  let d = v.duration;
  if (!isFinite(d) || d <= 0) {
    d = 0;
    try { const s = v.seekable; if (s && s.length) { const e = s.end(s.length - 1); if (isFinite(e) && e > 0) d = e; } } catch { /* 忽略 */ }
  }
  return d;
}
function onDur() { const v = video.value; if (!v) return; const d = totalOf(v); if (d) duration.value = d; }
function onMeta() {
  const v = video.value;
  ready.value = true;
  duration.value = totalOf(v);
  if (startAt > 0 && duration.value && startAt < duration.value - 5) v.currentTime = startAt;
  if (v.videoHeight) emit('meta', { width: v.videoWidth, height: v.videoHeight });
}
function onTime() {
  const v = video.value;
  if (active < 2 && !v.paused && ready.value) tell(2); // 有的手机从后台回来接着放时，「放起来了」这个信号来得很晚甚至不来：进度在走就算
  if (!dragging.value) position.value = v.currentTime;
  const d = totalOf(v);
  if (d) duration.value = d;
  if (dm) dm.tick(v.currentTime, !v.paused);
  emit('time', { position: v.currentTime, duration: duration.value });
}
function onProgress() {
  const v = video.value;
  if (!v.buffered.length || !duration.value) return;
  for (let i = v.buffered.length - 1; i >= 0; i--) if (v.buffered.start(i) <= v.currentTime + 1) { bufPct.value = (v.buffered.end(i) / duration.value) * 100; break; }
}
function onPlaying() { tell(2); buffering.value = false; playing.value = true; if (status.value && !isError.value) setStatus(''); if (dm) dm.resume(); wake(); emit('playing'); }
function onPause() { tell(0); playing.value = false; if (dm) dm.pause(); }
function onVolume() { volume.value = video.value.volume; muted.value = video.value.muted; }
function onVideoError() {
  const v = video.value;
  if (hls || flv || !v.getAttribute('src')) return;
  const map = { 1: '已中止', 2: '网络错误', 3: '解码失败（可能是不支持的编码，可以试试外部播放器）', 4: '格式不支持或地址无效' };
  fail('播放失败：' + (v.error ? map[v.error.code] || v.error.message : '未知错误'));
}

function togglePlay() { const v = video.value; if (!v || !ready.value) return; if (v.paused) v.play().catch(() => {}); else v.pause(); }
// 画面上面的这些有自己的点法，点在它们上面不算点画面（全屏时菜单、弹窗也在播放器里面）
const OVER = '.pl-bottom, .pl-status, .pl-big, .popover, .scrim, .toasts';
function onDouble(e) { if (!e.target.closest(OVER)) toggleFull(); }
function onStageClick(e) {
  if (e.target.closest(OVER)) return;
  clearTimeout(clickTimer);
  if (byTouch) { if (!wasHidden) togglePlay(); return; }
  // 点一下马上暂停、继续，不等。以前为了分清「点一下」和「双击全屏」要先等 220 毫秒，每次暂停都慢半拍；
  // 现在双击的两下各算一次（停了又放、等于没变），然后进全屏
  togglePlay();
}
// 手机上全屏以后顺手横过来（不支持就算了）
function turn(on) {
  const o = window.screen && window.screen.orientation;
  if (!o || !window.matchMedia('(pointer: coarse)').matches) return;
  try { if (on) { const p = o.lock && o.lock('landscape'); if (p && p.catch) p.catch(() => {}); } else if (o.unlock) o.unlock(); } catch { /* 忽略 */ }
}
// 点全屏一定要有反应，按浏览器肯给的一样样试下来：
// 1. 让播放器这一块全屏（老一点的手机浏览器只认带 webkit 前缀的那个叫法）；
// 2. 不让的话（iPhone 的浏览器不让网页里的一块区域全屏），让视频本身用系统的全屏播放；
// 3. 连这个也不行（比如视频还没加载出来），播放器自己铺满整个页面。不转方向
const fill = ref(false);
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;
function nativeFull() {
  const v = video.value;
  if (v && v.webkitEnterFullscreen && v.webkitSupportsFullscreen !== false) {
    // 有的时候它不报错也不动（视频是一段段喂进去的那种）：等一下看，没进去就自己铺满
    try { v.webkitEnterFullscreen(); setTimeout(() => { if (!v.webkitDisplayingFullscreen && !fsEl() && !fill.value) { fill.value = true; isFull.value = true; } }, 450); return; } catch { /* 往下走 */ }
  }
  fill.value = true; isFull.value = true;
}
const appFull = window.ephemera && window.ephemera.full; // iPhone 版：网页里的一块区域不能全屏，由系统那一侧横过来、藏起状态栏，播放器铺满
function toggleFull() {
  clearTimeout(clickTimer);
  if (appFull) {
    const v = video.value;
    fill.value = isFull.value = !fill.value;
    appFull(fill.value, v && v.videoWidth, v && v.videoHeight);
    return;
  }
  if (fill.value) { fill.value = false; isFull.value = false; return; }
  if (fsEl()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  const b = box.value;
  const req = b.requestFullscreen || b.webkitRequestFullscreen;
  if (!req) { nativeFull(); return; }
  let p;
  try { p = req.call(b); } catch { nativeFull(); return; }
  if (p && p.then) p.then(() => turn(true), () => nativeFull());
  // 带前缀的老叫法不告诉你成没成：等一下看，没进全屏就走后面的办法
  else setTimeout(() => { if (fsEl() === b) turn(true); else nativeFull(); }, 300);
}
function seek(delta) {
  const v = video.value;
  if (!v || !duration.value) return;
  v.currentTime = Math.max(0, Math.min(duration.value - 1, v.currentTime + delta));
  say((delta > 0 ? '+' : '') + delta + ' 秒');
  wake();
}
function seekTo(t) { const v = video.value; if (v && duration.value) v.currentTime = Math.max(0, Math.min(duration.value - 0.5, t)); }
function setVolume(val) {
  const v = video.value;
  v.muted = false;
  v.volume = Math.max(0, Math.min(1, val));
  setSetting({ volume: v.volume });
}
function nudgeVolume(d) { setVolume((video.value.muted ? 0 : video.value.volume) + d); say(`音量 ${Math.round(video.value.volume * 100)}%`); }
function toggleMute() { video.value.muted = !video.value.muted; }
function setRate(r) { video.value.playbackRate = r; rate.value = r; say(r + 'x'); }
function pip() { const v = video.value; if (document.pictureInPictureElement) document.exitPictureInPicture(); else if (ready.value) v.requestPictureInPicture().catch(() => toast('当前视频不支持画中画', 'error')); }

// 进度条拖动
function pctAt(e) { const r = track.value.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); }
function hover(e) { const r = track.value.getBoundingClientRect(); hoverX.value = Math.max(20, Math.min(r.width - 20, e.clientX - r.left)); hoverT.value = pctAt(e) * duration.value; if (dragging.value) position.value = hoverT.value; }
function seekStart(e) {
  if (!duration.value) return;
  dragging.value = true;
  track.value.setPointerCapture(e.pointerId);
  position.value = pctAt(e) * duration.value;
  const up = (ev) => { dragging.value = false; seekTo(pctAt(ev) * duration.value); track.value.removeEventListener('pointerup', up); };
  track.value.addEventListener('pointerup', up);
}

// 弹幕
function setDanmaku(list) { danmakuCount.value = list.length; dm.load(list); if (video.value) dm.seek(video.value.currentTime || 0); }
function toggleDm() { dmOn.value = !dmOn.value; dm.setEnabled(dmOn.value); }

watch(isFull, (on) => { if (on) state.full = box.value; else if (state.full === box.value) state.full = null; });
const offBack = onBack(() => { if (!fill.value) return false; toggleFull(); return true; });
const onFs = () => { if (fill.value) return; isFull.value = fsEl() === box.value; if (!isFull.value) turn(false); };
onMounted(() => {
  dm = new Danmaku(dmLayer.value);
  const b = state.settings.barrage || {};
  dm.setOptions({ opacity: b.opacity ?? 0.85, area: b.area ?? 0.5, speed: b.speed ?? 1 });
  document.addEventListener('fullscreenchange', onFs);
  document.addEventListener('webkitfullscreenchange', onFs);
});
onBeforeUnmount(() => { offBack(); if (appFull && fill.value) appFull(false); if (state.full === box.value) state.full = null; destroy(); clearTimeout(idleTimer); clearTimeout(bubbleTimer); clearTimeout(clickTimer); document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('webkitfullscreenchange', onFs); });

defineExpose({ play, destroy, pause: () => { const v = video.value; if (v) v.pause(); }, setStatus, fail, toggleFull, seek, seekTo, togglePlay, nudgeVolume, setRate, setDanmaku, current: () => ({ position: video.value ? video.value.currentTime : 0, duration: duration.value, ready: ready.value }), el: video });
</script>

<style scoped>
/* 播放器里始终用深色的一套变量，不跟随浅色主题 */
.pl { --text: #f5f5f7; --text-2: #a1a1a6; --text-3: #6e6e73; --line: rgba(255, 255, 255, 0.1); --accent: var(--play); --on-accent: var(--on-play);
  --g-fill: rgba(44, 44, 46, 0.5); --g-fill-strong: rgba(30, 30, 32, 0.86); --g-fill-thin: rgba(255, 255, 255, 0.1); --g-hover: rgba(255, 255, 255, 0.17); --g-active: rgba(255, 255, 255, 0.25);
  --g-rim: linear-gradient(150deg, rgba(255, 255, 255, 0.34), rgba(255, 255, 255, 0.05) 30%, rgba(255, 255, 255, 0.02) 66%, rgba(255, 255, 255, 0.16)); --g-inner: inset 0 1px 0 rgba(255, 255, 255, 0.1); --g-shadow: 0 12px 36px rgba(0, 0, 0, 0.45); --g-spec: rgba(255, 255, 255, 0.16);
  position: relative; width: 100%; height: 100%; background: #000; border-radius: var(--r); overflow: hidden; box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5); color: #fff; container-type: inline-size; isolation: isolate; }
.pl.fs { border-radius: 0; }
/* 全屏时让开刘海（只有手机版会有这几个量，别处都是 0） */
.pl.fs .pl-bottom { padding-left: calc(14px + var(--sal, 0px)); padding-right: calc(14px + var(--sar, 0px)); }
.pl.fs .pl-top { padding-left: calc(20px + var(--sal, 0px)); padding-right: calc(20px + var(--sar, 0px)); }
/* 浏览器什么全屏都不给的时候：播放器自己铺满整个页面（不转方向） */
.pl.fill { position: fixed; z-index: 9999; left: 0; top: 0; width: 100vw; height: 100vh; height: 100dvh; box-shadow: none; }
.pl.idle { cursor: none; }
.pl-video { width: 100%; height: 100%; display: block; object-fit: contain; background: #000; }
.pl-dm { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.pl-dm :deep(.dm) { position: absolute; white-space: nowrap; font-weight: 600; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 3px rgba(0, 0, 0, 0.7); will-change: transform; line-height: 1.2; }
.pl-status { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(0, 0, 0, 0.35); backdrop-filter: blur(8px); z-index: 3; }
.pl-card { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 22px 26px; max-width: min(80%, 460px); text-align: center; border-radius: var(--r); color: var(--text); }
.pl-msg { line-height: 1.6; word-break: break-all; }
.pl-buffer { position: absolute; left: 50%; top: 50%; translate: -50% -50%; pointer-events: none; }
.pl-bubble { position: absolute; top: 18%; left: 50%; translate: -50% 0; padding: 8px 18px; border-radius: 999px; font-size: 15px; font-weight: 600; color: var(--text); z-index: 4; }
.pl-big { position: absolute; left: 50%; top: 50%; translate: -50% -50%; width: 76px; height: 76px; border-radius: 50%; border: 0; display: grid; place-items: center; color: #fff; cursor: pointer; z-index: 2; transition: transform var(--t) var(--spring); }
.pl-big:hover { transform: scale(1.08); }
.pl-big:active { transform: scale(0.94); }
.pl-big svg { width: 30px; height: 30px; display: block; }
.pl-top { position: absolute; top: 0; left: 0; right: 0; padding: 16px 20px 44px; font: 600 15px var(--display); background: linear-gradient(rgba(0, 0, 0, 0.62), transparent); transition: opacity var(--t) var(--out), transform var(--t) var(--out); pointer-events: none; }
.pl-bottom { position: absolute; left: 0; right: 0; bottom: 0; padding: 44px 14px 14px; background: linear-gradient(transparent, rgba(0, 0, 0, 0.66)); transition: opacity var(--t) var(--out), transform var(--t) var(--soft); z-index: 5; }
.pl.idle .pl-top { opacity: 0; transform: translateY(-10px); }
.pl.idle .pl-bottom { opacity: 0; transform: translateY(14px); pointer-events: none; }
.pl-track { position: relative; height: 22px; margin: 0 8px 6px; cursor: pointer; touch-action: none; }
.pl-rail { position: absolute; left: 0; right: 0; top: 9.5px; height: 3px; border-radius: 4px; background: rgba(255, 255, 255, 0.24); overflow: hidden; transition: height var(--t) var(--spring), top var(--t) var(--spring); }
.pl-track:hover .pl-rail { height: 6px; top: 8px; }
.pl-rail .buf { position: absolute; left: 0; top: 0; bottom: 0; background: rgba(255, 255, 255, 0.28); }
.pl-rail .cur { position: absolute; left: 0; top: 0; bottom: 0; background: var(--play); }
.pl-thumb { position: absolute; top: 11px; width: 14px; height: 14px; margin: -7px 0 0 -7px; border-radius: 50%; background: #fff; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5); transform: scale(0); transition: transform var(--t) var(--spring); pointer-events: none; }
.pl-track:hover .pl-thumb { transform: scale(1); }
.pl-thumb.drag { transform: scale(1.35); }
.pl-tip { position: absolute; bottom: 24px; translate: -50% 0; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--text); pointer-events: none; }
.pl-bar { display: flex; align-items: center; gap: 2px; height: 48px; padding: 0 8px; border-radius: 999px; }
.pb { position: relative; height: 36px; min-width: 36px; padding: 0 9px; border: 0; background: none; border-radius: 999px; display: inline-grid; place-items: center; color: #fff; cursor: pointer; transition: background var(--t-fast), transform var(--t) var(--spring), opacity var(--t-fast); }
/* 连着点的时候不选中上面的字，也不画焦点框 */
.pb { user-select: none; -webkit-user-select: none; }
.pb:focus-visible { outline: none; }
.pb:hover { background: rgba(255, 255, 255, 0.16); }
.pb:active { transform: scale(0.88); }
.pb svg { width: 19px; height: 19px; }
.pb.txt { font-size: 13px; font-weight: 600; padding: 0 12px; }
.pb.off { opacity: 0.45; }
.pl-time { font-size: 13px; font-variant-numeric: tabular-nums; margin: 0 8px; white-space: nowrap; }
.pl-time em { font-style: normal; opacity: 0.6; }
.pl-vol { display: flex; align-items: center; }
.pl-vol .slider { width: 0; opacity: 0; transition: width var(--t) var(--soft), opacity var(--t-fast); }
.pl-vol:hover .slider { width: 84px; opacity: 1; margin-right: 6px; }
@container (max-width: 640px) { .pl-vol .slider, .pb.tip[data-tip="画中画"] { display: none; } }
/* 手机竖屏那么窄的画面：控制条还是那一条玻璃，按钮收紧一点；看到哪儿、一共多长都照样显示，字小一号 */
@container (max-width: 460px) {
  .pl-bottom { padding: 30px 8px 8px; }
  .pl-track { margin: 0 6px 2px; }
  .pl-bar { height: 44px; padding: 0 4px; gap: 0; }
  .pb { min-width: 32px; padding: 0 6px; }
  .pb.txt { padding: 0 6px; font-size: 12.5px; }
  .pb svg { width: 18px; height: 18px; }
  .pl-time { font-size: 11.5px; margin: 0 3px; letter-spacing: -0.01em; flex: none; }
  .pl-top { padding: 12px 14px 36px; font-size: 13.5px; }
  .pl-big { width: 62px; height: 62px; }
  .pl-big svg { width: 25px; height: 25px; }
  /* 提示卡片不压到控制条上 */
  .pl-status { padding-bottom: 54px; }
  .pl-card { padding: 12px 16px; gap: 8px; max-width: 88%; }
  .pl-card > svg { display: none; }
  .pl-msg { line-height: 1.45; font-size: 13px; }
}
/* 触屏：音量用机身的按键，进度条的圆点一直亮着好下手 */
@media (pointer: coarse) {
  .pl-vol { display: none; }
  .pl-thumb { transform: scale(1); }
  .pl-track { height: 26px; }
  .pl-rail { top: 11.5px; }
  .pl-thumb { top: 13px; }
}
</style>
