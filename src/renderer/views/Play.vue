<template>
  <div class="overlay play">
    <div class="row play-head">
      <button class="btn icon" title="返回" @click="close"><Icon name="back" /></button>
      <span class="muted ell">{{ src.siteKey ? siteName(src.siteKey) : '正在找片源' }}</span>
    </div>

    <div v-if="loading" class="play-body">
      <div class="left"><div class="sk stagebox"></div><div class="sk" style="height:26px;width:40%;margin-top:18px;border-radius:10px"></div><div class="sk" style="height:14px;width:70%;margin-top:12px;border-radius:7px"></div></div>
      <div class="sk side"></div>
    </div>
    <div v-else-if="error" class="empty" style="padding-top:110px">
      <div class="orb"><Icon name="info" /></div><b>没能打开这部影片</b><span style="max-width:520px">{{ error }}</span>
      <div class="row" style="margin-top:8px"><button class="btn" @click="retry">重试</button><button v-if="ranked.some((s) => !s.bad && !sameSrc(s))" class="btn primary" @click="nextSource">换个片源</button></div>
    </div>

    <div v-else-if="vod" class="play-body fade-in">
      <div class="left">
        <div class="stagebox">
          <Player ref="player" :title="title" :has-next="epIndex + 1 < episodes.length" :qualities="current && current.qualities" :quality="qIndex"
            @ended="onEnded" @time="onTime" @next="playEp(epIndex + 1)" @quality="switchQuality" @cast="openCast" @meta="onMeta" @error="onPlayerError" @playing="onPlaying">
            <template #actions>
              <button class="btn" @click="retryPlay"><Icon name="refresh" />重试</button>
              <button v-if="vod.flags.length > 1" class="btn" @click="nextFlag"><Icon name="swap" />换条线路</button>
              <button v-if="ranked.some((s) => !s.bad && !sameSrc(s))" class="btn" @click="nextSource"><Icon name="swap" />换个片源</button>
              <button v-if="current && !isWeb" class="btn" @click="external"><Icon name="external" />外部播放器</button>
            </template>
            <template #settings>
              <div class="pset">
                <div class="row"><span class="grow">循环播放</span><Sw :model-value="state.settings.loop" @change="(v) => setSetting({ loop: v })" /></div>
                <div class="row"><span class="grow">智能去广告</span><Sw :model-value="state.settings.smartAdFilter" @change="(v) => setSetting({ smartAdFilter: v })" /></div>
                <div class="row"><span class="grow">跳过片头</span><button class="btn sm" @click="markSkip('skipIntro')">设为当前</button><span class="num">{{ state.settings.skipIntro || 0 }}s</span><button class="btn icon sm ghost" @click="setSetting({ skipIntro: 0 })"><Icon name="close" /></button></div>
                <div class="row"><span class="grow">跳过片尾</span><button class="btn sm" @click="markSkip('skipOutro')">设为当前</button><span class="num">{{ state.settings.skipOutro || 0 }}s</span><button class="btn icon sm ghost" @click="setSetting({ skipOutro: 0 })"><Icon name="close" /></button></div>
                <div class="faint" style="font-size:11.5px">开关全局生效；片头片尾按当前进度记录</div>
              </div>
            </template>
          </Player>
          <Transition name="fade">
            <div v-if="epIndex < 0" class="cover" @click="startPlay">
              <img v-if="vod.pic && coverSoft !== null" :src="coverSoft || vod.pic" class="cover-bg" :class="{ raw: !coverSoft }" />
              <button class="btn primary lg cover-btn"><Icon name="play" />{{ resumeText || '播放' }}</button>
            </div>
          </Transition>
        </div>

        <div class="info">
          <h1 class="title">{{ vod.vod_name || info.name }}</h1>
          <div class="meta">
            <span v-for="m in metas" :key="m">{{ m }}</span>
            <span v-if="epName" class="now">{{ epName }}</span>
          </div>
          <div class="row wrap actions">
            <button class="btn" :class="{ on: fav }" @click="toggleFav"><Icon :name="fav ? 'heartf' : 'heart'" />{{ fav ? '已收藏' : '收藏' }}</button>
            <!-- 下载、分享、外部播放器、投屏都要靠电脑本身，浏览器里（局域网访问）不摆 -->
            <template v-if="!isWeb">
              <button class="btn" @click="dlOpen = true"><Icon name="download" />下载</button>
              <button class="btn" :disabled="!current" @click="share"><Icon name="share" />分享</button>
              <button class="btn" :disabled="!current" @click="external"><Icon name="external" />外部播放</button>
              <button class="btn cast-open" :disabled="!current" @click="openCast"><Icon name="cast" />投屏</button>
            </template>
          </div>
          <p v-if="vod.vod_content" class="desc" :class="{ open: descOpen }" @click="descOpen = !descOpen">{{ vod.vod_content }}</p>
          <dl class="credits">
            <template v-if="vod.vod_director"><dt>导演</dt><dd>{{ vod.vod_director }}</dd></template>
            <template v-if="vod.vod_actor"><dt>主演</dt><dd>{{ vod.vod_actor }}</dd></template>
            <template v-if="current && current.from"><dt>来源</dt><dd>{{ current.from }}</dd></template>
            <template v-if="dmCount"><dt>弹幕</dt><dd>{{ dmCount }} 条</dd></template>
          </dl>
        </div>

        <section v-if="related.length" class="related" style="margin-top:8px">
          <div class="h2" style="margin-bottom:4px">相关推荐</div>
          <Rail>
            <VodCard v-for="(r, i) in related" :key="r.id" class="rec" :vod="r" :index="i" :sub="r.vod_year" @open="openTitle(r)" />
          </Rail>
        </section>
      </div>

      <aside class="side">
        <!-- 片源：每个标出清晰度，好的在前，默认只摆最好的几个 -->
        <div v-if="!isPush && (sources.length || srcBusy)" class="srcs">
          <div class="row" style="margin-bottom:8px"><span class="h2 grow">片源<small class="faint">{{ sources.length }}</small></span><span v-if="srcBusy" class="spinner s" title="还在别的源里找"></span></div>
          <button v-for="s in shownSources" :key="s.siteKey + s.vodId" class="srow" :class="{ on: sameSrc(s), bad: s.bad }" :title="qTip(s)" @click="useSource(s)">
            <span class="q" :class="{ sure: s.sure, cam: s.cam, none: !s.h }">{{ s.label }}</span>
            <span class="grow ell">{{ s.siteName }}</span>
            <span class="faint ell note">{{ s.bad ? (s.why || '打不开') : (s.remarks || s.eps + ' 集') }}</span>
          </button>
          <button v-if="ranked.length > TOP" class="more" @click="srcAll = !srcAll">{{ srcAll ? '收起' : `其余 ${ranked.length - shownSources.length} 个片源` }}<Icon name="down" :style="{ transform: srcAll ? 'rotate(180deg)' : '' }" /></button>
        </div>
        <div v-if="!vod.flags.length" class="empty" style="padding:40px 10px"><b>没有可播放的线路</b></div>
        <template v-else>
          <Seg v-model="flagIndex" scroll sm style="margin-bottom:12px" :items="vod.flags.map((f, i) => ({ value: i, label: f.flag, count: f.episodes.length }))" />
          <div class="row" style="margin-bottom:10px">
            <span class="h2 grow">选集<small class="faint">{{ episodes.length }}</small></span>
            <button class="btn sm ghost" @click="reverse = !reverse"><Icon name="swap" />{{ reverse ? '倒序' : '正序' }}</button>
          </div>
          <Seg v-if="ranges.length > 1" v-model="range" scroll sm style="margin-bottom:10px" :items="ranges" />
          <!-- 换线路、换一段、倒序：新的一组选集一放进来就淡入 -->
          <div :key="'e' + flagIndex + ':' + range + ':' + reverse" class="eps fade-in" :class="{ long: longNames }">
            <button v-for="(it, n) in shownEps" :key="flagIndex + '-' + it.i" class="ep" :class="{ on: it.i === epIndex && flagIndex === playingFlag, seen: seen.has(flagIndex + ':' + it.i) }" :style="{ '--i': n }" :title="it.ep.name" @click="playEp(it.i)">
              <span class="ell">{{ it.ep.name }}</span>
            </button>
          </div>
        </template>
      </aside>
    </div>

    <!-- 下载 -->
    <Sheet :open="dlOpen" title="离线缓存" :width="620" @close="dlOpen = false">
      <div class="row" style="margin-bottom:10px"><span class="muted grow">线路：{{ vod && vod.flags[flagIndex] ? vod.flags[flagIndex].flag : '' }}　已选 {{ dlPick.size }} 集</span><button class="btn sm" @click="pickAll">{{ dlPick.size === episodes.length ? '取消全选' : '全选' }}</button></div>
      <div class="eps dl-eps" :class="{ long: longNames }"><button v-for="(ep, i) in episodes" :key="i" class="ep" :class="{ on: dlPick.has(i) }" @click="togglePick(i)"><span class="ell">{{ ep.name }}</span></button></div>
      <template #foot>
        <button class="btn" :disabled="!dlPick.size" @click="copyLinks"><Icon name="copy" />复制链接</button>
        <button class="btn primary" :disabled="!dlPick.size || dlBusy" @click="startDownload"><Icon name="download" />{{ dlBusy ? '正在加入…' : '开始下载' }}</button>
      </template>
    </Sheet>

    <Cast ref="caster" :open="castOpen" :media="castMedia" @close="castOpen = false" @started="onCastStarted" />

    <!-- 分享 -->
    <Sheet :open="!!shareData" title="分享" :width="380" @close="shareData = null">
      <div v-if="shareData" class="col" style="align-items:center;gap:12px">
        <img :src="shareData.qr" class="qr" />
        <div class="h2 ell" style="max-width:100%">{{ title }}</div>
        <div class="faint" style="font-size:12px">扫码在手机上打开播放地址 · 仅供个人使用，请勿传播资源</div>
        <div class="field sq" style="width:100%"><input readonly :value="shareData.url" /><button class="btn sm" @click="copy(shareData.url)">复制</button></div>
      </div>
    </Sheet>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { state, call, on, errMsg, toast, siteName, closeOverlay, openTitle, setSetting, fmtTime, isWeb } from '../lib/store.js';
import Icon from '../components/Icon.vue';
import Seg from '../components/Seg.vue';
import Sw from '../components/Sw.vue';
import Sheet from '../components/Sheet.vue';
import Player from '../components/Player.vue';
import Rail from '../components/Rail.vue';
import VodCard from '../components/VodCard.vue';
import { softImage } from '../lib/soft.js';
import Cast from '../components/Cast.vue';

const props = defineProps({ info: Object });
// 当前在看的是哪个源的哪一条。从片库点进来时一开始是空的，等片源找到以后挑最好的那个
const src = reactive({ siteKey: props.info.siteKey || '', vodId: props.info.vodId || '' });
const sources = ref([]);
const srcBusy = ref(false);
const srcAll = ref(false);
const related = ref([]);
const castOpen = ref(false);
const castMedia = ref(null);
const caster = ref(null);
const TOP = 4;
let srcToken = '';
let pickTimer = 0;
let picked = false;
let badKey = '';
const offs = [];
const vod = ref(null);
const loading = ref(true);
// 播放前封面后面那一片虚化：事先算好的小图（lib/soft.js）。null 是还没算好，'' 是算不出来、退回原图加实时虚化
const coverSoft = ref(null);
let coverSeq = 0;
watch(() => (vod.value && vod.value.pic) || '', async (pic) => {
  const seq = ++coverSeq;
  coverSoft.value = null;
  if (!pic) return;
  // 原来是 blur(34px) brightness(0.5) saturate(125%)，画面区域一般一千像素上下
  const s = await softImage(pic, { width: 96, blur: Math.min(0.1, Math.max(0.028, Math.round((34 / Math.min(1200, window.innerWidth)) * 200) / 200)), saturate: 1.25, brightness: 0.5 });
  if (seq === coverSeq) coverSoft.value = s || '';
});
const error = ref('');
const flagIndex = ref(0);
const playingFlag = ref(0);
const epIndex = ref(-1);
const reverse = ref(false);
const range = ref(0);
const player = ref(null);
const current = ref(null);
const qIndex = ref(0);
const fav = ref(false);
// 解析接口不用手选：默认按线路自动匹配（设置里可以指定固定用哪个）。skipParse 是这部片子里已经试过、放不了的
const skipParse = ref([]);
// 放不了的时候全程自动处理：先把用过的解析接口排除掉换下一个，接口都试过了再换下一个片源
let hops = 0; // 这一次点播里已经自动换了几回（防止没完没了）
let pinned = ''; // 人自己点回一个之前被自动换掉的片源：就停在它上面，不再替人换走（万一它又能放了）
let started = false; // 这一回的地址放出画面了没有
let wantPos = 0; // 这一回打算从哪儿开始放
let watchdog = 0;
let durChecked = false;
let failing = false;
let alone = 0; // 开始加载时没有别的可换：记下时间，后面找到了再开始计时
let hunting = null; // 这一集放不了又没有别的片源可换时记下来，等后面找到的
const HOPS_MAX = 14;
const WAIT_MS = 25000; // 这么久还没出画面就当它放不了
const resume = ref(null);
const descOpen = ref(false);
const dmCount = ref(0);
const seen = reactive(new Set());
const dlOpen = ref(false);
const dlPick = reactive(new Set());
const dlBusy = ref(false);
const shareData = ref(null);
let playSeq = 0;
let lastSave = 0;
let lastPos = 0;
let outroDone = false;
let preloaded = -1;
const PAGE = 50;

const episodes = computed(() => (vod.value && vod.value.flags[flagIndex.value] ? vod.value.flags[flagIndex.value].episodes : []));
const longNames = computed(() => episodes.value.some((e) => e.name.length > 7));
const ranges = computed(() => {
  const n = episodes.value.length;
  if (n <= PAGE) return [];
  return Array.from({ length: Math.ceil(n / PAGE) }, (_, i) => ({ value: i, label: `${i * PAGE + 1}-${Math.min(n, (i + 1) * PAGE)}` }));
});
const shownEps = computed(() => {
  let arr = episodes.value.map((ep, i) => ({ ep, i }));
  if (ranges.value.length) arr = arr.slice(range.value * PAGE, (range.value + 1) * PAGE);
  return reverse.value ? arr.reverse() : arr;
});
const metas = computed(() => { const v = vod.value; return v ? [v.type_name, v.vod_year, v.vod_area, v.vod_lang, v.vod_remarks].filter(Boolean) : []; });
const epName = computed(() => { const f = vod.value && vod.value.flags[playingFlag.value]; const ep = f && f.episodes[epIndex.value]; return ep ? ep.name : ''; });
const title = computed(() => (vod.value ? (vod.value.vod_name || props.info.name) + (epName.value ? ' · ' + epName.value : '') : ''));
const isPush = computed(() => src.siteKey === 'push_agent');
const sameSrc = (s) => s.siteKey === src.siteKey && s.vodId === src.vodId;
// 片源：清晰度高的在前；一样清晰的，集数多的在前。默认只摆出最好的几个，其余收起来
const ranked = computed(() => [...sources.value].sort((a, b) => (b.score - a.score) || (b.eps - a.eps)));
const shownSources = computed(() => {
  if (srcAll.value || ranked.value.length <= TOP) return ranked.value;
  const top = ranked.value.slice(0, TOP);
  const cur = ranked.value.find(sameSrc);
  return cur && !top.includes(cur) ? top.slice(0, TOP - 1).concat(cur) : top;
});
const qTip = (s) => (s.cam ? '影院翻录的抢先版，画质和声音都比较差' : s.sure ? '读视频数据量出来的清晰度' : s.h ? '按片源自己的标注推测的清晰度' : '这个源没有标注清晰度，播放后就知道了');
const resumeText = computed(() => { const h = resume.value; return h ? `继续播放 ${h.epName || ''}${h.position > 5 ? ' ' + fmtTime(h.position) : ''}` : ''; });

async function load() {
  if (!src.siteKey) return;
  loading.value = true;
  error.value = '';
  vod.value = null;
  try {
    const v = await call('site.detail', src.siteKey, src.vodId);
    vod.value = v;
    state.tint = v.pic || props.info.pic || '';
    fav.value = !!v.favorite;
    if (v.favorite) call('fav.seen', src.siteKey, src.vodId);
    if (v.history) {
      resume.value = v.history;
      const fi = v.flags.findIndex((f) => f.flag === v.history.flag);
      if (fi >= 0) { flagIndex.value = fi; range.value = Math.floor((v.history.epIndex || 0) / PAGE); }
    }
    if (isPush.value) nextTick(() => playEp(0));
    return true;
  } catch (e) {
    error.value = errMsg(e);
    return false;
  } finally {
    loading.value = false;
  }
}

// ---------- 片源 ----------
function findSources() {
  if (isPush.value) return;
  const i = props.info;
  srcToken = 'src' + Date.now() + Math.random().toString(36).slice(2, 6);
  sources.value = [];
  srcBusy.value = true;
  const refs = (i.refs || []).map((r) => ({ siteKey: r.siteKey, vodId: r.vodId }));
  if (src.siteKey) refs.push({ siteKey: src.siteKey, vodId: src.vodId });
  call('catalog.sources', { token: srcToken, id: i.id || '', name: i.name || '', year: i.year || '', type: i.kind || '', refs }).catch(() => { srcBusy.value = false; });
  call('catalog.related', { id: i.id || '', name: i.name || '' }).then((r) => { related.value = r; }).catch(() => {});
}

/** 还没定下来看哪个源：挑清晰度最高的；指定了站点的优先用那个站点。打不开就换下一个 */
async function autoPick() {
  if (picked || src.siteKey) return;
  const list = ranked.value.filter((s) => !s.bad);
  const s = list.find((x) => x.siteKey === props.info.prefer) || list[0];
  if (!s) return;
  picked = true;
  clearTimeout(pickTimer);
  src.siteKey = s.siteKey; src.vodId = s.vodId;
  if (await load()) { if (props.info.auto) nextTick(startPlay); return; }
  s.bad = true;
  src.siteKey = ''; src.vodId = '';
  picked = false;
  if (ranked.value.some((x) => !x.bad)) { error.value = ''; loading.value = true; autoPick(); }
}

/** 换一个源接着看：停在第几集、看到哪里都带过去 */
async function useSource(s, o = {}) {
  if (sameSrc(s)) return;
  if (!o.auto) { pinned = s.bad || s.why ? s.siteKey + '|' + s.vodId : ''; s.bad = false; s.why = ''; }
  const prev = o.ep != null ? { ep: o.ep, pos: o.pos || 0 } : epIndex.value >= 0 ? { ep: epIndex.value, pos: lastPos } : null;
  clearTimeout(watchdog);
  if (player.value && epIndex.value >= 0) { const c = player.value.current(); if (c.position > 1) save(c.position, c.duration, true); }
  playSeq++;
  picked = true;
  epIndex.value = -1; current.value = null; flagIndex.value = 0; playingFlag.value = 0; resume.value = null; range.value = 0; seen.clear(); skipParse.value = [];
  src.siteKey = s.siteKey; src.vodId = s.vodId;
  if (!(await load())) {
    s.bad = true;
    // 自动换过来的这个源也打不开：接着换下一个
    const n = o.auto && prev && hops < HOPS_MAX ? ranked.value.find((x) => !x.bad && x !== s && (!(x.eps > 0) || x.eps > prev.ep)) : null;
    if (n) { hops++; await useSource(n, { auto: true, ep: prev.ep, pos: prev.pos }); }
    return;
  }
  if (prev) nextTick(() => playEp(Math.min(prev.ep, episodes.value.length - 1), prev.pos, { auto: !!o.auto }));
}

function onSourceEvent(ch, d) {
  if (d.token !== srcToken) return;
  if (ch === 'item') {
    const i = sources.value.findIndex((x) => x.siteKey === d.source.siteKey && x.vodId === d.source.vodId);
    if (d.source.siteKey + '|' + d.source.vodId === badKey) d.source.bad = true;
    if (i >= 0) sources.value[i] = Object.assign(sources.value[i], d.source); else sources.value.push(d.source);
    if (hunting && hunting.ep === epIndex.value && otherSource(hunting.ep)) switchSource(hunting.pos);
    else if (alone && !started && epIndex.value >= 0 && otherSource(epIndex.value)) { arm(playSeq, Math.max(5000, WAIT_MS - (Date.now() - alone)), true); alone = 0; }
    // 等一小会儿，让更清晰的源有机会排上来；指定了站点的等那个站点的源到了再定
    if (!src.siteKey && !picked) { if (props.info.prefer) { if (d.source.siteKey === props.info.prefer) autoPick(); } else if (!pickTimer) pickTimer = setTimeout(autoPick, 650); }
  } else if (ch === 'known') { if (sources.value.length) autoPick(); } else {
    srcBusy.value = false;
    if (!src.siteKey && !picked) { if (sources.value.length) autoPick(); else { loading.value = false; error.value = '启用的源里没有找到这部片子'; } }
  }
}

/** 实际播放出来的分辨率最准：记到片库里，片源列表也跟着更新 */
function onMeta({ width, height }) {
  const h = Math.min(width, height) >= 64 ? (width >= height ? height : width) : 0;
  if (!h || isPush.value) return;
  call('catalog.learn', { siteKey: src.siteKey, vodId: src.vodId, h }).catch(() => {});
  const s = sources.value.find(sameSrc);
  if (s && !s.cam) Object.assign(s, { h, sure: true, score: h, label: h >= 2000 ? '4K' : h >= 1300 ? '2K' : h >= 1000 ? '1080P' : h >= 700 ? '720P' : h >= 450 ? '480P' : '标清' });
}

// ---------- 投屏 ----------
function openCast() {
  const c = current.value;
  castMedia.value = c ? { url: c.url, src: c.src, headers: c.headers || {}, kind: c.kind, title: title.value, position: player.value ? player.value.current().position : 0 } : null;
  castOpen.value = true;
}
function onCastStarted() { if (player.value) player.value.pause(); }

function startPlay() {
  const h = resume.value;
  if (h && h.flag === (vod.value.flags[flagIndex.value] || {}).flag && h.epIndex < episodes.value.length) playEp(h.epIndex, h.position);
  else playEp(0);
}

async function playEp(i, startAt = 0, o = {}) {
  const flag = vod.value.flags[flagIndex.value];
  const ep = flag && flag.episodes[i];
  if (!ep) return;
  if (!o.auto) hops = 0;
  hunting = null;
  alone = 0;
  clearTimeout(watchdog);
  started = false; durChecked = false; wantPos = startAt || 0;
  epIndex.value = i;
  playingFlag.value = flagIndex.value;
  seen.add(flagIndex.value + ':' + i);
  current.value = null;
  qIndex.value = 0;
  outroDone = false;
  dmCount.value = 0;
  const seq = ++playSeq;
  await nextTick();
  player.value.setStatus(o.note || '正在获取播放地址…', { busy: true });
  try {
    const r = await call('play.resolve', { siteKey: src.siteKey, flag: flag.flag, id: ep.url, skip: [...skipParse.value] });
    if (seq !== playSeq) return;
    current.value = r;
    player.value.setStatus('正在加载视频…', { busy: true });
    // 还有别的解析或者别的片源可换的时候不死等：加载不出来就早点认输，好换下一个
    const backup = !!r.from || (otherSource(i) != null && pinned !== src.siteKey + '|' + src.vodId);
    player.value.play({ src: r.src, kind: r.kind, startAt: Math.max(startAt || 0, state.settings.skipIntro || 0), eager: backup });
    alone = backup ? 0 : Date.now();
    if (backup) arm(seq, WAIT_MS, true);
    save(startAt || 0, 0, true);
    loadDanmaku(flag.flag, ep.url, seq);
  } catch (e) {
    if (seq !== playSeq) return;
    // 解析这一步就不行（接口都试过了，或者这个源取不到地址）：换下一个片源；没得换了才报错
    const msg = errMsg(e);
    // 人点的（不是自动换的）却连试都没法试，是因为之前排除掉的接口太多：清掉重新来一遍
    if (!o.auto && !o.again && skipParse.value.length) { skipParse.value = []; playEp(i, startAt, { again: true }); return; }
    if (!switchSource(wantPos)) showFail(skipParse.value.length ? '换了几个解析接口都放不了：' + msg : msg);
  }
}

// ---------- 放不了的时候自动换 ----------
const otherSource = (i) => (isPush.value ? null : ranked.value.find((s) => !s.bad && !sameSrc(s) && (!(s.eps > 0) || s.eps > i)) || null);
/** 等一阵还没出画面就当它放不了。已经读到视频信息、只是慢的，再多等一回 */
function arm(seq, ms, canWait) {
  clearTimeout(watchdog);
  watchdog = setTimeout(() => {
    if (seq !== playSeq || started || !player.value) return;
    const v = player.value.el;
    if (v && v.readyState >= 3) return; // 数据已经到了，只是没在放（比如被暂停了）：不算放不了
    if (canWait && player.value.current().ready) arm(seq, 20000, false); else recover();
  }, ms);
}
/** 手动重试：之前自动排除掉的解析接口、标成放不了的片源都重新算 */
function retryPlay() {
  for (const x of sources.value) if (x.why === '放不了') { x.bad = false; x.why = ''; }
  skipParse.value = [];
  playEp(epIndex.value, lastPos);
}
function showFail(msg) { failing = true; try { player.value.fail(msg); } finally { failing = false; } }

/** 这一回的地址放不了：用了解析接口的，排除掉它再解析一次（自动匹配会换下一个）；否则换片源。返回有没有接着试 */
function recover() {
  clearTimeout(watchdog);
  if (epIndex.value < 0 || !vod.value || hops >= HOPS_MAX) return false;
  const cur = current.value;
  const pos = started ? lastPos : wantPos;
  if (cur && cur.from) {
    if (cur.pk) call('play.feedback', { pk: cur.pk, from: cur.from, ok: false }).catch(() => {});
    if (!skipParse.value.includes(cur.from)) skipParse.value = skipParse.value.concat(cur.from);
    hops++;
    flagIndex.value = playingFlag.value;
    const note = `「${cur.from}」解析出来的放不了，正在自动换下一个…`;
    if (player.value) player.value.setStatus(note, { busy: true }); // 马上换掉报错的那一屏，不让它闪一下
    nextTick(() => playEp(epIndex.value, pos, { auto: true, note }));
    return true;
  }
  return switchSource(pos);
}

/** 换到下一个还没试过、也有这一集的片源，接着刚才的位置放 */
function switchSource(pos) {
  if (hops >= HOPS_MAX) return false;
  if (pinned && pinned === src.siteKey + '|' + src.vodId) return false; // 这个源是人特意点回来的，放不了就如实说，不换走
  const i = epIndex.value;
  const next = otherSource(i);
  if (!next) { if (srcBusy.value) hunting = { ep: i, pos }; return false; } // 眼下没得换，但还在找：找到了马上接着放
  hunting = null;
  const me = sources.value.find(sameSrc);
  if (me) { me.bad = true; me.why = '放不了'; }
  hops++;
  toast(`这个片源放不了，自动换到「${next.siteName}」`);
  useSource(next, { auto: true, ep: i, pos });
  return true;
}

function onPlayerError() { if (!failing) recover(); }
function onPlaying() {
  if (started) return;
  started = true;
  clearTimeout(watchdog);
  const c = current.value;
  if (c && c.pk && c.from && !c.weak) call('play.feedback', { pk: c.pk, from: c.from, ok: true }).catch(() => {});
}

async function loadDanmaku(flag, url, seq) {
  const b = state.settings.barrage || {};
  if (!b.enabled || !b.url || !(b.support || []).some((s) => flag.toLowerCase().includes(String(s).toLowerCase()))) { player.value.setDanmaku([]); return; }
  try {
    const list = await call('rec.barrage', url);
    if (seq !== playSeq) return;
    dmCount.value = list.length;
    player.value.setDanmaku(list);
  } catch { /* 忽略 */ }
}

async function switchQuality(i) {
  const q = current.value.qualities[i];
  qIndex.value = i;
  try {
    const pos = player.value.current().position;
    const p = await call('play.playable', q.url, current.value.headers, src.siteKey);
    current.value = Object.assign({}, current.value, { src: p.src, kind: p.kind, url: p.url });
    player.value.play({ src: p.src, kind: p.kind, startAt: pos });
  } catch (e) { toast(errMsg(e), 'error'); }
}

function nextFlag() {
  const want = epIndex.value;
  flagIndex.value = (flagIndex.value + 1) % vod.value.flags.length;
  toast('已切换线路：' + vod.value.flags[flagIndex.value].flag);
  nextTick(() => playEp(Math.min(want, episodes.value.length - 1), lastPos));
}

function save(position, duration, force) {
  const now = Date.now();
  if (!force && now - lastSave < 5000) return;
  lastSave = now;
  const flag = vod.value.flags[playingFlag.value];
  const ep = flag && flag.episodes[epIndex.value];
  if (!ep || src.siteKey === 'push_agent') return;
  const item = { siteKey: src.siteKey, vodId: src.vodId, vodName: vod.value.vod_name || props.info.name, vodPic: vod.value.vod_pic, flag: flag.flag, epIndex: epIndex.value, epName: ep.name, position, duration: duration || 0 };
  resume.value = item;
  call('history.add', item);
}

function onTime({ position, duration }) {
  lastPos = position;
  // 解析接口有时给的不是正片，而是十几秒的「解析失败」提示片：当成放不了，自动换下一个
  if (!durChecked && duration > 0) {
    durChecked = true;
    const c = current.value;
    if (c && c.from && !c.weak && c.clip && duration < c.clip && !/预告|花絮|片花|彩蛋|特辑|先导|MV/i.test(epName.value) && recover()) return;
  }
  if (position > 1) save(position, duration);
  const eps = vod.value.flags[playingFlag.value].episodes;
  const outro = state.settings.skipOutro || 0;
  if (duration > 60 && position > duration - 45 && preloaded !== epIndex.value && epIndex.value + 1 < eps.length) {
    preloaded = epIndex.value;
    call('play.preload', { siteKey: src.siteKey, flag: vod.value.flags[playingFlag.value].flag, id: eps[epIndex.value + 1].url, skip: skipParse.value });
  }
  if (outro > 0 && duration > outro * 2 && position >= duration - outro && !outroDone) { outroDone = true; onEnded(); }
}

function onEnded() {
  const c = player.value ? player.value.current() : null;
  if (c) save(c.position, c.duration, true);
  const eps = vod.value.flags[playingFlag.value].episodes;
  if (state.settings.loop) { flagIndex.value = playingFlag.value; playEp(epIndex.value); return; }
  if (epIndex.value + 1 < eps.length) {
    flagIndex.value = playingFlag.value;
    toast('自动播放下一集');
    nextTick(() => playEp(epIndex.value + 1));
  }
}

function markSkip(key) {
  const c = player.value.current();
  const v = key === 'skipIntro' ? Math.round(c.position) : Math.max(0, Math.round(c.duration - c.position));
  setSetting({ [key]: v });
  toast(`${key === 'skipIntro' ? '片头' : '片尾'}已设为 ${v} 秒`, 'ok');
}

async function toggleFav() {
  fav.value = await call('fav.toggle', { siteKey: src.siteKey, vodId: src.vodId, vodName: vod.value.vod_name || props.info.name, vodPic: vod.value.vod_pic, remarks: vod.value.vod_remarks });
  toast(fav.value ? '已加入收藏' : '已取消收藏', 'ok');
}
function nextSource() {
  const list = ranked.value.filter((s) => !s.bad && !sameSrc(s));
  if (list.length) useSource(list[0]);
}
async function external() {
  if (!current.value) return;
  try { player.value.pause(); await call('play.external', { src: current.value.src, url: current.value.url, title: title.value }); } catch (e) { toast(errMsg(e), 'error', 5000); }
}
async function copy(text) { await call('app.copy', text); toast('已复制', 'ok'); }
async function share() {
  const url = current.value.url;
  const QRCode = (await import('qrcode')).default; // 用到的时候再装，不拖慢播放页打开
  shareData.value = { url, qr: await QRCode.toDataURL(url, { margin: 1, width: 400, color: { dark: '#111827', light: '#ffffff' } }) };
}

// 下载
function togglePick(i) { if (dlPick.has(i)) dlPick.delete(i); else dlPick.add(i); }
function pickAll() { if (dlPick.size === episodes.value.length) dlPick.clear(); else episodes.value.forEach((_, i) => dlPick.add(i)); }
async function copyLinks() {
  await call('app.copy', [...dlPick].sort((a, b) => a - b).map((i) => `${episodes.value[i].name}$${episodes.value[i].url}`).join('\n'));
  toast('已复制所选剧集的原始链接（部分链接需要嗅探后才能下载）', 'ok', 4000);
}
async function startDownload() {
  dlBusy.value = true;
  const flag = vod.value.flags[flagIndex.value];
  let okCount = 0;
  for (const i of [...dlPick].sort((a, b) => a - b)) {
    try { await call('download.start', { name: `${vod.value.vod_name || props.info.name} ${flag.episodes[i].name}`, siteKey: src.siteKey, flag: flag.flag, id: flag.episodes[i].url }); okCount++; } catch (e) { toast(`${flag.episodes[i].name}：${errMsg(e)}`, 'error'); }
  }
  dlBusy.value = false;
  dlOpen.value = false;
  dlPick.clear();
  if (okCount) toast(`已加入 ${okCount} 个下载任务，可在右上角查看进度`, 'ok', 4000);
}

function close() {
  if (player.value) {
    const c = player.value.current();
    if (epIndex.value >= 0 && c.position > 1) save(c.position, c.duration, true);
    // 先只暂停（声音马上停）：画面留着，返回时旧的这一屏要带着画面化出去；播放器跟着这一页撤掉时自己会收拾
    player.value.pause();
  }
  closeOverlay();
}

function onKey(e) {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || dlOpen.value || shareData.value || castOpen.value) return;
  const p = player.value;
  if (e.key === 'Escape' && !document.fullscreenElement) { close(); return; }
  if (!p || epIndex.value < 0) return;
  const k = e.key.toLowerCase();
  if (e.key === ' ') { e.preventDefault(); p.togglePlay(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); p.seek(e.shiftKey ? 60 : 10); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); p.seek(e.shiftKey ? -60 : -10); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); p.nudgeVolume(0.1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); p.nudgeVolume(-0.1); }
  else if (k === 'f') p.toggleFull();
  else if (k === 'n') { const eps = vod.value.flags[playingFlag.value].episodes; if (epIndex.value + 1 < eps.length) { flagIndex.value = playingFlag.value; nextTick(() => playEp(epIndex.value + 1)); } }
}

watch(flagIndex, () => { range.value = flagIndex.value === playingFlag.value && epIndex.value >= 0 ? Math.floor(epIndex.value / PAGE) : 0; });
/** 一开始就指定了源（历史、收藏、链接播放）：先播它；它打不开了，再从找到的片源里挑 */
async function firstLoad() {
  if (await load()) { if (props.info.auto) nextTick(startPlay); return; }
  if (isPush.value) return;
  const keep = error.value;
  badKey = src.siteKey + '|' + src.vodId;
  const bad = sources.value.find(sameSrc);
  if (bad) bad.bad = true;
  src.siteKey = ''; src.vodId = ''; picked = false;
  if (srcBusy.value || ranked.value.some((x) => !x.bad)) { error.value = ''; loading.value = true; autoPick(); } else error.value = keep;
}
function retry() {
  if (src.siteKey) { load(); return; }
  error.value = ''; loading.value = true; picked = false; pickTimer = 0; badKey = '';
  findSources();
}

onMounted(async () => {
  state.tint = props.info.pic || '';
  window.addEventListener('keydown', onKey);
  offs.push(on('sources:item', (d) => onSourceEvent('item', d)), on('sources:known', (d) => onSourceEvent('known', d)), on('sources:done', (d) => onSourceEvent('done', d)));
  // 从片库点进来、以前看过这部：接着用上次那个源，进度才接得上
  if (!src.siteKey && props.info.name && !props.info.prefer) {
    try {
      const h = (await call('history.list')).find((x) => x.vodName === props.info.name && state.lib.sites.some((k) => k.key === x.siteKey));
      if (h) { src.siteKey = h.siteKey; src.vodId = h.vodId; picked = true; }
    } catch { /* 没有历史 */ }
  }
  findSources();
  if (src.siteKey) firstLoad();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  playSeq++;
  offs.forEach((f) => f());
  clearTimeout(pickTimer);
  if (srcToken) call('catalog.stopSources', srcToken).catch(() => {});
});
</script>

<style scoped>
.srcs { margin-bottom: 16px; padding-bottom: 14px; border-bottom: 1px solid var(--line); }
.srow { display: flex; align-items: center; gap: 10px; width: 100%; height: 40px; padding: 0 10px 0 8px; margin-bottom: 4px; border: 0; border-radius: 11px; background: transparent; color: var(--text); font: inherit; font-size: 13.5px; text-align: left; cursor: pointer; transition: background var(--t) var(--flow); }
.srow:hover { background: var(--g-hover); }
.srow.on { background: var(--g-fill-thin); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 26%, transparent); font-weight: 600; }
.srow.bad { opacity: 0.45; }
.srow .note { max-width: 42%; font-size: 12px; font-weight: 400; }
.srow .q { flex: none; min-width: 50px; height: 22px; padding: 0 7px; display: inline-grid; place-items: center; border-radius: 6px; font: 600 11.5px var(--mono, ui-monospace, monospace); letter-spacing: 0.02em; color: var(--text-2); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 30%, transparent); }
.srow .q.sure { color: var(--bg); background: var(--text); box-shadow: none; }
.srow .q.cam { color: var(--danger); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--danger) 60%, transparent); }
.srow .q.none { color: var(--text-3); box-shadow: inset 0 0 0 1px var(--line); }
.srcs .more { display: flex; align-items: center; justify-content: center; gap: 4px; width: 100%; height: 30px; border: 0; background: none; color: var(--text-2); font: inherit; font-size: 12.5px; cursor: pointer; border-radius: 9px; transition: color var(--t-fast), background var(--t) var(--flow); }
.srcs .more:hover { color: var(--text); background: var(--g-hover); }
.srcs .more svg { width: 13px; height: 13px; }
.play-head { margin-bottom: 14px; gap: 12px; }
.play-body { display: flex; gap: 22px; align-items: flex-start; }
.left { flex: 1; min-width: 0; }
.stagebox { position: relative; width: 100%; aspect-ratio: 16 / 9; max-height: calc(100vh - 170px); border-radius: var(--r); }
/* 片源和选集这张卡片就待在画面旁边：页面往下滑，它和画面一起滑走，不停在屏幕上跟着走 */
.side { width: 340px; flex: none; padding: 16px; border-radius: var(--r); max-height: calc(100vh - var(--bar) - 70px); overflow: auto; background: var(--surface); box-shadow: inset 0 0 0 1px var(--line); }
.side .h2 small { margin-left: 8px; font-size: 13px; font-weight: 500; }
.sk.side { height: 520px; box-shadow: none; }
/* 里面那张虚化的海报是单独合成的一层，有的手机浏览器不会按圆角把它裁干净，四个角会支出来一点尖：用 clip-path 再裁一遍 */
.cover { position: absolute; inset: 0; border-radius: var(--r); overflow: hidden; clip-path: inset(0 round var(--r)); transform: translateZ(0); display: grid; place-items: center; cursor: pointer; background: #000; z-index: 6; }
.cover-bg { position: absolute; inset: -40px; width: calc(100% + 80px); height: calc(100% + 80px); object-fit: cover; }
.cover-bg.raw { filter: blur(34px) brightness(0.5) saturate(125%); }
.cover .cover-btn { position: relative; height: 52px; padding: 0 34px; font-size: 17px; background: #fff; color: #000; }
.cover-btn:hover, .cover:hover .cover-btn { background: #fff; transform: scale(1.05); }

.info { padding: 22px 2px 10px; max-width: 880px; }
.title { font: 700 30px/1.2 var(--display); letter-spacing: -0.015em; }
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin: 10px 0 16px; font-size: 14px; color: var(--text-2); }
.meta .score { color: var(--text); gap: 4px; }
.meta .now { color: var(--text); font-weight: 600; }
.actions { gap: 8px; margin-bottom: 18px; }
.desc { line-height: 1.75; color: var(--text-2); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; cursor: pointer; white-space: pre-wrap; user-select: text; transition: color var(--t-fast); }
.desc:hover { color: var(--text); }
.desc.open { -webkit-line-clamp: unset; }
.credits { display: grid; grid-template-columns: max-content 1fr; gap: 6px 18px; margin: 16px 0 0; font-size: 13.5px; }
.credits dt { color: var(--text-3); }
.credits dd { margin: 0; color: var(--text-2); user-select: text; }
.rec { width: 132px; }

.eps { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 8px; }
.eps.long { grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); }
/* 选集按钮上的字从头到尾不动：按下不缩放，选中不加粗、不往里塞别的东西，只换底色和字色 */
.ep { position: relative; height: 36px; padding: 0 8px; border: 0; border-radius: var(--r-sm); cursor: pointer; display: flex; align-items: center; justify-content: center; background: var(--g-fill-thin); color: var(--text); font-size: 13px; font-weight: 400; min-width: 0; transition: background var(--t-fast), color var(--t-fast), box-shadow var(--t-fast); }
.ep:hover { background: var(--g-hover); }
.ep:active { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 40%, transparent); }
.ep.seen { color: var(--text-3); }
.ep.on { color: var(--on-accent); background: var(--accent); }
.dl-eps { max-height: 46vh; overflow: auto; padding: 2px; }
.pset { display: flex; flex-direction: column; gap: 10px; padding: 8px 10px; }
.pset .num { width: 38px; text-align: right; font-variant-numeric: tabular-nums; color: var(--text-2); }
.qr { width: 190px; height: 190px; border-radius: var(--r); }
@media (max-width: 1180px) { .side { width: 290px; } }
/* 手机竖屏：从上到下依次是画面、片源和选集、简介、相关推荐。还是同一套卡片和按钮，只是由左右两栏改成一栏 */
@media (max-width: 720px) {
  .play-head { margin-bottom: 10px; }
  .play-body { flex-direction: column; align-items: stretch; gap: 0; }
  .left { display: contents; }
  /* 画面、封面、播放器共用一个圆角，免得大小不一在角上露出来 */
  .stagebox { --r: 12px; order: 1; width: auto; margin: 0 -8px; max-height: none; }
  .cover .cover-btn { height: 46px; padding: 0 28px; font-size: 16px; }
  .side { order: 2; width: auto; max-height: none; overflow: visible; margin-top: 16px; padding: 14px; }
  .sk.side { height: 220px; }
  .info { order: 3; padding: 20px 2px 8px; }
  .related { order: 4; }
  .title { font-size: 22px; }
  .meta { gap: 4px 12px; margin: 8px 0 14px; font-size: 13px; }
  .actions { margin-bottom: 14px; }
  .eps { grid-template-columns: repeat(auto-fill, minmax(62px, 1fr)); gap: 7px; }
  .eps.long { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); }
  .ep { height: 38px; }
  .srow { height: 42px; }
  .rec { width: 104px; }
}
</style>
