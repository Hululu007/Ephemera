<template>
  <div class="app" :class="[platform, { 'has-overlay': !!state.overlay }]" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <!-- 玻璃边缘折射用的滤镜：位移贴图只在四周一圈起作用 -->
    <svg width="0" height="0" style="position:absolute" aria-hidden="true">
      <filter v-for="f in LENSES" :id="f.id" :key="f.id" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feImage :href="f.x" x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="mx" />
        <feImage :href="f.y" x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="my" />
        <feBlend in="mx" in2="my" mode="screen" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" :scale="f.scale" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
    <div class="backdrop">
      <div class="tint a" :class="{ on: amb.on && amb.top === 'a', raw: amb.rawA }" :style="amb.a ? { backgroundImage: `url(${amb.a})` } : {}"></div>
      <div class="tint b" :class="{ on: amb.on && amb.top === 'b', raw: amb.rawB }" :style="amb.b ? { backgroundImage: `url(${amb.b})` } : {}"></div>
      <div class="veil"></div>
      <!-- 四角四种很淡的色光，盖在最上面：黑里、白里都带一点流转的颜色 -->
      <i class="iris a"></i><i class="iris b"></i><i class="iris c"></i><i class="iris d"></i>
    </div>
    <div class="titlebar drag"></div>

    <!-- 顶栏：左边是导航，右边一颗玻璃胶囊装着搜索和几个工具 -->
    <header class="topbar" :class="{ clear, searching: searchOpen }">
      <Seg v-glow tabbar class="tabs lens nodrag" :model-value="tabValue" :items="NAV" @change="go" />
      <div class="tools-wrap nodrag">
        <div v-glow class="tools glass lens">
          <label class="search" :class="{ open: searchOpen }">
            <Icon name="search" />
            <input ref="searchInput" v-model="kw" placeholder="片名、演员，或视频 / 网页链接" @focus="openPanel" @keydown.enter="submit()" @keydown.esc="closePanel(); $event.target.blur()" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" />
            <button v-if="kw" class="tb sm" @click.prevent="kw = ''; searchInput.focus()"><Icon name="close" /></button>
          </label>
          <button v-if="!isWeb && !state.settings.navLive" class="tb tip" data-tip="直播" data-nav="live" :class="{ on: state.view === 'live' && !state.overlay }" @click="go('live')"><Icon name="live" /></button>
          <Pop v-if="!isWeb" placement="bottom-end" :width="340" keep quick>
            <button class="tb tip" data-tip="下载" data-nav="downloads" :class="{ on: running > 0 }"><Icon name="download" /><i v-if="running" class="count">{{ running }}</i></button>
            <template #content>
              <div class="row" style="padding:6px 8px"><b class="grow">离线缓存</b><span class="faint">{{ state.downloads.length }} 个任务</span></div>
              <div v-if="!state.downloads.length" class="faint" style="padding:16px 10px">还没有下载任务。在播放页点「下载」即可缓存。</div>
              <div v-for="d in state.downloads" :key="d.id" class="dl">
                <div class="row"><span class="grow ell">{{ d.name }}</span>
                  <button v-if="d.state === 'done'" class="btn icon sm ghost" title="在文件夹中显示" @click="call('download.reveal', d.file)"><Icon name="folder" /></button>
                  <button class="btn icon sm ghost" :title="d.state === 'running' ? '取消' : '移除'" @click="cancelDl(d)"><Icon name="close" /></button>
                </div>
                <div class="bar" style="margin:6px 0 4px"><i :style="{ width: Math.round(d.progress * 100) + '%', background: d.state === 'error' ? 'var(--danger)' : undefined }"></i></div>
                <div class="faint" style="font-size:12px">{{ dlText(d) }}</div>
              </div>
            </template>
          </Pop>
          <button v-if="!isWeb" class="tb tip" data-tip="设置" data-nav="settings" :class="{ on: state.view === 'settings' && !state.overlay }" @click="go('settings')"><Icon name="gear" /></button>
        </div>
        <Transition name="pop">
          <div v-if="searchOpen" class="search-panel glass strong">
            <template v-if="isLink">
              <div class="item on" @click="submit()"><Icon name="link" style="width:16px;height:16px" /><span class="grow ell">播放或嗅探这个链接</span><kbd>Enter</kbd></div>
            </template>
            <template v-else-if="kw.trim() && suggests.length">
              <div v-for="(s, i) in suggests" :key="s.vod_name + i" class="item" :class="{ on: i === cursor }" @click="submit(s.vod_name)">
                <Icon name="search" style="width:15px;height:15px;opacity:.5" /><span class="grow ell">{{ s.vod_name }}</span><span class="faint ell" style="max-width:46%">{{ [s.by && s.by + ' 出演', s.vod_year, s.type_name].filter(Boolean).join(' · ') }}</span>
              </div>
            </template>
            <template v-else>
              <div v-if="history.length" class="row" style="padding:6px 10px"><span class="cap grow">最近搜索</span><button class="btn sm ghost" @click="clearHistory">清空</button></div>
              <div v-if="history.length" class="row wrap" style="padding:0 8px 8px;gap:7px"><span v-for="h in history.slice(0, 12)" :key="h" class="chip" @click="submit(h)">{{ h }}</span></div>
              <div v-if="hot.length" class="cap" style="padding:6px 10px">{{ hotTitle }}</div>
              <div class="hot-grid">
                <div v-for="h in hot.slice(0, 10)" :key="h.vod_id" class="item" @click="submit(h.vod_name)"><span class="grow ell">{{ h.vod_name }}</span><span v-if="h.vod_year" class="faint" style="font-size:12px">{{ h.vod_year }}</span></div>
              </div>
              <div v-if="!history.length && !hot.length" class="faint" style="padding:14px 12px">输入片名后回车，会同时搜索所有可用站点</div>
            </template>
          </div>
        </Transition>
      </div>
    </header>

    <main ref="stage" class="stage">
      <KeepAlive><component :is="VIEWS[state.view]" :key="state.view" /></KeepAlive>
    </main>

    <Transition name="over">
      <Play v-if="state.overlay && state.overlay.type === 'play'" :key="'p' + state.overlay.t" :info="state.overlay" />
      <SearchView v-else-if="state.overlay && state.overlay.type === 'search'" :key="'s' + state.overlay.t" :wd="state.overlay.wd" />
    </Transition>

    <!-- 浏览器里：和电脑的连接断了，说一声 -->
    <Transition name="pop"><div v-if="state.offline" class="offline glass strong"><span class="spinner s"></span>和电脑的连接断开了，正在重连</div></Transition>

    <Teleport :to="state.full" :disabled="!state.full">
      <TransitionGroup name="toast" tag="div" class="toasts">
        <div v-for="t in state.toasts" :key="t.id" class="toast glass strong" :class="t.type"><span v-ink>{{ t.msg }}</span></div>
      </TransitionGroup>
    </Teleport>

    <Transition name="sheet">
      <div v-if="dragging" class="scrim dropzone"><div class="sheet-body glass strong drop-card"><Icon name="download" /><b>松开，添加到源管理</b><span class="muted">文件或整个文件夹都可以：配置、JS / Python 爬虫、drpy 规则、直播列表</span></div></div>
    </Transition>

    <Sheet :open="state.ready && !isWeb && !state.settings.disclaimerAgreed" title="使用须知" :width="560" @close="() => {}">
      <div class="md muted">
        <p>这是一个开源的本地播放器，本身不提供、不存储任何影视内容。</p>
        <p style="margin-top:8px">所有站点、解析和直播数据都来自你自己导入的配置，它们的合法性、准确性由数据提供方负责。请只导入你有权使用的内容，并遵守所在地区的法律法规。</p>
        <p style="margin-top:8px">剧集博物馆的资料、弹幕、节目单等功能会访问第三方公开接口；嗅探和「去广告」功能可能与部分网站的服务条款冲突，请自行判断是否使用。</p>
      </div>
      <template #foot><button class="btn" @click="call('win.close')">不同意并退出</button><button class="btn primary" @click="setSetting({ disclaimerAgreed: true })">同意并继续</button></template>
    </Sheet>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { state, call, on, refresh, toast, errMsg, setSetting, applyTheme, openSearch, openPlay, closeOverlay, switchView, platform, isWeb, isMobile, goBack } from './lib/store.js';
import Icon from './components/Icon.vue';
import Pop from './components/Pop.vue';
import Seg from './components/Seg.vue';
import Sheet from './components/Sheet.vue';
import { lensMap } from './lib/fx.js';
import { softImage } from './lib/soft.js';
import { watchEnter, finishInside } from './lib/enter.js';
import Film from './views/Film.vue';

// 首屏只需要影视页，其余页面用到时再加载，启动更快
const Live = defineAsyncComponent(() => import('./views/Live.vue'));
const Sources = defineAsyncComponent(() => import('./views/Sources.vue'));
const Moment = defineAsyncComponent(() => import('./views/Moment.vue'));
const Lab = defineAsyncComponent(() => import('./views/Lab.vue'));
const Settings = defineAsyncComponent(() => import('./views/Settings.vue'));
const Play = defineAsyncComponent(() => import('./views/Play.vue'));
const SearchView = defineAsyncComponent(() => import('./views/SearchView.vue'));

// 折射滤镜：长条（导航、工具、播放控制条）和圆形（按钮）各一套
const LENSES = [
  { id: 'lens-bar', x: lensMap('r', 7, false), y: lensMap('g', 46, true), scale: 44 },
  { id: 'lens-dot', x: lensMap('r', 40, false), y: lensMap('g', 40, true), scale: 30 },
];

// 直播默认收在右上角的工具里，在设置里可以把它放回导航
// 浏览器里（局域网访问）只有影视和历史，直播、源管理留在电脑上
const NAV = computed(() => (isWeb ? [{ value: 'film', label: '影视' }, { value: 'moment', label: '历史' }] : [{ value: 'film', label: '影视' }].concat(state.settings.navLive ? [{ value: 'live', label: '直播' }] : [], [{ value: 'moment', label: '历史' }, { value: 'sources', label: '源管理' }], state.settings.navLab ? [{ value: 'lab', label: '实验室' }] : [])));
const VIEWS = { film: Film, live: Live, sources: Sources, moment: Moment, lab: Lab, settings: Settings };
const stage = ref(null);
let viewWatch = null;
const tabValue = computed(() => (state.overlay ? '' : state.view));
// 首页大图在最上面时，顶栏不加底色，让画面顶到窗口边
const clear = computed(() => state.view === 'film' && !state.overlay && state.heroTop);

function go(v) { switchView(v); }

// ---------- 搜索 ----------
const kw = ref('');
const searchOpen = ref(false);
const searchInput = ref(null);
const suggests = ref([]);
const history = ref([]);
const hot = ref([]);
const hotTitle = ref('最近新剧');
const cursor = ref(-1);
const isLink = computed(() => /^(https?|rtmp|rtsp):\/\//i.test(kw.value.trim()));
let sugTimer = 0;
let sugSeq = 0;

async function openPanel() {
  searchOpen.value = true;
  cursor.value = -1;
  call('search.history').then((h) => { history.value = h; }).catch(() => {});
  call('catalog.home', {}).then((h) => { hot.value = h.hot.length ? h.hot : h.fresh; hotTitle.value = h.hot.length ? '热播' : '最近新剧'; }).catch(() => {});
}
function closePanel() { searchOpen.value = false; }
function move(d) {
  const n = suggests.value.length;
  if (!n) return;
  cursor.value = (cursor.value + d + n + 1) % (n + 1);
  if (cursor.value === n) cursor.value = -1;
}
function submit(text) {
  const w = (text || (cursor.value >= 0 && suggests.value[cursor.value] ? suggests.value[cursor.value].vod_name : kw.value)).trim();
  if (!w) return;
  kw.value = w;
  closePanel();
  searchInput.value.blur();
  if (/^(https?|rtmp|rtsp):\/\//i.test(w)) openPlay('push_agent', w, w, '');
  else openSearch(w);
}
async function clearHistory() { await call('search.clear'); history.value = []; }
watch(kw, (v) => {
  clearTimeout(sugTimer);
  cursor.value = -1;
  const w = v.trim();
  if (!w || isLink.value) { suggests.value = []; return; }
  const seq = ++sugSeq;
  sugTimer = setTimeout(async () => {
    try { const r = await call('catalog.suggest', w); if (seq === sugSeq) suggests.value = r; } catch { /* 忽略 */ }
  }, 110);
});
function onDocDown(e) { if (searchOpen.value && !e.target.closest('.tools-wrap')) closePanel(); }

// ---------- 下载 ----------
const running = computed(() => state.downloads.filter((d) => d.state === 'running').length);
function dlText(d) {
  const mb = (d.bytes / 1048576).toFixed(1) + ' MB';
  if (d.state === 'running') return d.total ? `下载中 ${d.done}/${d.total} 片 · ${mb}` : `下载中 ${Math.round(d.progress * 100)}% · ${mb}`;
  return { done: '已完成 · ' + mb, error: '失败：' + d.error, canceled: '已取消' }[d.state] || d.state;
}
async function cancelDl(d) {
  await call('download.cancel', d.id);
  if (d.state !== 'running') state.downloads = state.downloads.filter((x) => x.id !== d.id);
}

// ---------- 背景 ----------
// 背景的颜色取自当前的海报（首页大图或正在播放的片子），两层交替淡入淡出
// 铺上去的是事先算好的一张小虚化图（lib/soft.js），不让显卡每一帧现算整屏的虚化；图读不出来才退回原图加实时虚化（raw）
const amb = reactive({ a: '', b: '', rawA: false, rawB: false, top: 'a', on: false, src: '' });
let ambSeq = 0;
watch(() => state.tint || state.ambient, async (v) => {
  const seq = ++ambSeq;
  if (!v) { amb.on = false; return; }
  if (amb.src === v) { amb.on = true; return; }
  // 原来是 blur(110px) saturate(150%)，那一层比窗口宽出三成多：110 像素大约是它宽度的 5.5%
  const soft = await softImage(v, { width: 64, blur: 0.055, saturate: 1.5 });
  if (seq !== ambSeq) return;
  const next = amb.top === 'a' ? 'b' : 'a';
  amb[next] = soft || v;
  amb[next === 'a' ? 'rawA' : 'rawB'] = !soft;
  amb.src = v;
  amb.top = next;
  amb.on = true;
}, { immediate: true });

// ---------- 拖入文件 ----------
const dragging = ref(false);
const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
function onDragOver(e) { if (!isWeb && hasFiles(e)) { e.preventDefault(); dragging.value = true; } }
function onDragLeave(e) { if (!e.relatedTarget) dragging.value = false; }
function onDrop(e) {
  if (isWeb || !hasFiles(e)) return;
  e.preventDefault();
  dragging.value = false;
  const paths = [...e.dataTransfer.files].map((f) => window.ephemera.pathOf(f)).filter(Boolean);
  if (!paths.length) return;
  switchView('sources');
  state.dropFiles = paths;
}

// 窗口按钮的颜色：深色主题或压在大图上时用白色
watch([clear, () => state.dark, () => state.ready], () => { if (state.ready && !isWeb) call('win.overlay', state.dark || clear.value).catch(() => {}); }, { immediate: isMobile }); // 手机上是状态栏的字

// 手机上习惯用「返回」手势关掉播放页、搜索页：打开时在浏览器的历史里记一笔，返回时关掉它，而不是直接退出网页
function onPop() { if (state.overlay) closeOverlay(); }
if (isWeb) {
  watch(() => !!state.overlay, (now, was) => {
    if (now && !was) window.history.pushState({ jz: 'overlay' }, '');
    else if (!now && was && window.history.state && window.history.state.jz === 'overlay') window.history.back();
  });
}

// 安卓的返回键、苹果从左边缘往右滑（由系统那一侧调用）：从最上面一层开始，一次退一步；退到首页再按就回桌面
if (isMobile) {
  window.__back = () => {
    const layer = [...document.querySelectorAll('.popover, .scrim')].some((e) => !/-leave-active/.test(e.className));
    if (layer && state.settings.disclaimerAgreed) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; }
    if (!state.ready || layer) return false;
    if (searchOpen.value) { closePanel(); searchInput.value.blur(); return true; }
    if (goBack()) return true;
    if (state.overlay) { closeOverlay(); return true; }
    if (state.view !== 'film') { go('film'); return true; }
    return false;
  };
}

const offs = [];
onMounted(async () => {
  // 浏览器里、手机版这些已经跟着页面一起到了（见 lib/store.js），不用再取一遍
  if (!state.ready) { try { await refresh(); } catch (e) { toast(errMsg(e), 'error'); } }
  applyTheme();
  state.ready = true;
  if (!isWeb && !state.lib.sites.length && !state.lib.lives.length) state.view = 'sources';
  if (!isWeb) state.downloads = await call('download.list').catch(() => []);
  offs.push(on('lib:changed', (s) => { state.lib = s; }));
  offs.push(on('download:update', (t) => {
    const i = state.downloads.findIndex((x) => x.id === t.id);
    if (i >= 0) state.downloads.splice(i, 1, t); else state.downloads.unshift(t);
    if (t.state === 'done') toast(`「${t.name}」下载完成`, 'ok');
  }));
  document.addEventListener('pointerdown', onDocDown, true);
  if (isWeb) window.addEventListener('popstate', onPop);
  // 切栏目的淡入：页面真正放进来的那一刻才开始（不管是刚装好还是之前留着的），所以和它出现的时间正好对上。
  // 同时管着「进场的淡入只演一层」（lib/enter.js）
  viewWatch = watchEnter(stage.value.closest('.app'), stage.value);
  // 手机上刚打开时整个界面一起淡入：里面的同样不再各演各的
  if (isWeb || isMobile) finishInside(stage.value.closest('.app'));
  // 各个页面的代码趁空闲先装好，点过去的时候不用等
  const warm = () => { for (const load of [() => import('./views/Play.vue'), () => import('./views/Moment.vue'), () => import('./views/SearchView.vue')].concat(isWeb ? [] : [() => import('./views/Sources.vue'), () => import('./views/Lab.vue'), () => import('./views/Settings.vue'), () => import('./views/Live.vue')])) load().catch(() => {}); };
  if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 1200 }); else setTimeout(warm, 500);
});
onBeforeUnmount(() => { if (viewWatch) viewWatch(); offs.forEach((f) => f()); document.removeEventListener('pointerdown', onDocDown, true); window.removeEventListener('popstate', onPop); });
</script>

<style>
.app { position: relative; height: 100%; }
.titlebar { position: fixed; top: 0; left: 0; right: 0; height: var(--bar); z-index: 5; }

/* 顶栏：导航靠左，和页面内容共用一条左边线；右侧给系统的窗口按钮留出位置。
   没有底色，滚到下面的内容会被渐渐虚化，而不是被一条黑带挡住 */
.topbar { position: fixed; z-index: 40; top: 0; left: 0; right: 0; height: var(--bar); display: flex; align-items: center; justify-content: space-between; padding: 0 150px 0 calc(var(--pad) - 6px); pointer-events: none; }
.darwin .topbar { padding: 0 var(--pad) 0 88px; }
.topbar::before { content: ''; position: absolute; inset: 0 0 -36px; pointer-events: none; z-index: -1; backdrop-filter: blur(16px); background: linear-gradient(color-mix(in srgb, var(--bg) 50%, transparent), transparent); -webkit-mask-image: linear-gradient(#000 34%, transparent); mask-image: linear-gradient(#000 34%, transparent); transition: opacity var(--t) var(--flow); }
.topbar.clear::before { opacity: 0; }
.topbar > * { pointer-events: auto; }
/* 播放器自己铺满整页的时候（iPhone 版、iPhone 的浏览器）：顶栏让开 */
.app:has(.pl.fill) .topbar { visibility: hidden; }
.tabs.seg.tabbar.lens { backdrop-filter: url(#lens-bar) blur(5px) saturate(190%) brightness(1.08); }
.no-lens .tabs.seg.tabbar.lens { backdrop-filter: var(--g-blur); }

.tools-wrap { position: relative; }
.tools { display: flex; align-items: center; gap: 2px; padding: 4px; border-radius: 999px; }
.tb { position: relative; width: 36px; height: 36px; flex: none; border: 0; padding: 0; border-radius: 50%; background: none; color: var(--text); display: grid; place-items: center; cursor: pointer; transition: background var(--t) var(--flow), color var(--t) var(--flow); }
.tb svg { width: 17px; height: 17px; }
.tb:hover { background: var(--g-hover); }
.tb.on { background: var(--seg-pill); box-shadow: var(--seg-pill-shadow); }
.tb.sm { width: 24px; height: 24px; color: var(--text-2); }
.tb.sm svg { width: 13px; height: 13px; }

/* 搜索：平时只是一个放大镜，点开后整颗胶囊向左流开 */
/* 点一下就展开：320 毫秒（以前 620，等它慢慢拉开才能打字） */
.tools .search { display: flex; align-items: center; gap: 8px; height: 36px; width: 36px; padding: 0 0 0 10px; border-radius: 999px; overflow: hidden; cursor: pointer; flex: none; transition: width 320ms var(--flow), background 240ms var(--flow); }
.tools .search > svg { width: 16px; height: 16px; flex: none; }
.tools .search input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; opacity: 0; transition: opacity 220ms var(--flow); }
.tools .search input::placeholder { color: var(--text-3); }
.tools .search kbd, .search .tb { opacity: 0; margin-right: 6px; transition: opacity var(--t) var(--flow); }
.tools .search:hover { background: var(--g-hover); }
.tools .search.open { width: min(320px, 28vw); background: var(--g-fill-thin); cursor: text; }
.tools .search.open input, .search.open kbd, .search.open .tb { opacity: 1; }
.search-panel { position: absolute; top: 54px; right: 0; width: min(420px, 60vw); padding: 8px; border-radius: 22px; max-height: 70vh; overflow: auto; transform-origin: 100% 0; }
.hot-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 8px; }
.count { position: absolute; top: 0; right: 0; min-width: 15px; height: 15px; padding: 0 4px; border-radius: 15px; background: var(--danger); color: #fff; font: 600 10px/15px var(--font); font-style: normal; }
.dl { padding: 8px 10px; border-radius: 10px; }
.dl + .dl { margin-top: 2px; }

.stage { position: absolute; z-index: 1; inset: 0; }
.page { position: absolute; inset: 0; overflow: auto; padding: calc(var(--bar) + 20px) var(--pad) 48px; scroll-behavior: smooth; }
.has-overlay .stage { visibility: hidden; }
.overlay { position: absolute; z-index: 10; inset: 0; overflow: auto; padding: calc(var(--bar) + 20px) var(--pad) 48px; }

.toasts { position: fixed; z-index: 900; bottom: 28px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column-reverse; align-items: center; gap: 8px; pointer-events: none; }
.toast { display: flex; align-items: center; gap: 9px; padding: 10px 20px; border-radius: 999px; font-size: 13px; font-weight: 500; max-width: 70vw; }
.toast.error { color: var(--danger); }

.offline { position: fixed; z-index: 880; top: calc(var(--bar) + 6px); left: 50%; translate: -50% 0; display: flex; align-items: center; gap: 9px; padding: 8px 16px; border-radius: 999px; font-size: 13px; white-space: nowrap; }

.dropzone { z-index: 950; pointer-events: none; }
.drop-card { width: auto; align-items: center; gap: 8px; padding: 34px 54px; text-align: center; }
.drop-card svg { width: 34px; height: 34px; margin-bottom: 4px; }
.drop-card b { font: 600 19px var(--display); }

/* ---------- 浏览器里（局域网访问）、手机版 ----------
   浏览器里校验码页之后是一个转圈的等待画面，手机版点开后先是和主题一样的底色：
   界面什么时候到就什么时候接着淡入，不是一下子跳出来，也不多等 */
.app.web, .app.android, .app.ios { animation: viewfade var(--t-view) var(--fade) backwards; }
/* 没有系统的窗口按钮，顶栏右边不用留位置 */
.web .topbar { padding: 0 calc(var(--pad) - 6px); }
.web .titlebar { display: none; }

/* ---------- 手机版 ----------
   状态栏、导航条、刘海占掉的地方（--sat 等由系统那一侧量好）都让出来，画面照样铺满 */
.mobile .topbar { padding: var(--sat, 0px) calc(var(--pad) - 6px) 0; }
.mobile .titlebar { display: none; }
.mobile .page, .mobile .overlay { padding-bottom: calc(48px + var(--sab, 0px)); }
.mobile .toasts { bottom: calc(28px + var(--sab, 0px)); }

/* ---------- 手机竖屏：同一套顶栏，收窄 ---------- */
@media (max-width: 720px) {
  .topbar { padding: 0 calc(var(--pad) - 4px); gap: 8px; }
  .web .topbar { padding: 0 calc(var(--pad) - 4px); }
  .mobile .topbar { padding: var(--sat, 0px) calc(var(--pad) - 4px) 0; }
  /* 手机版右边多几个按钮：导航按屏幕宽度收紧，再放不下就左右滑 */
  .mobile .topbar .tabs { min-width: 0; overflow: auto hidden; scrollbar-width: none; }
  .mobile .topbar .tabs::-webkit-scrollbar { display: none; }
  .mobile .topbar .tabs .seg-item { padding: 0 clamp(8px, calc((100vw - 300px) / 7), 14px); }
  .mobile .topbar .tools-wrap { flex: none; }
  /* 点开搜索时整条让给它，导航先收起来 */
  .topbar.searching .tabs { display: none; }
  .topbar.searching .tools-wrap, .topbar.searching .tools { flex: 1 !important; min-width: 0; }
  .topbar.searching .tools .search.open { flex: 1; width: auto; }
  .search-panel { position: fixed; top: calc(var(--bar) + 2px); left: calc(var(--pad) - 4px); right: calc(var(--pad) - 4px); width: auto; max-height: 72vh; transform-origin: 50% 0; }
  .hot-grid { grid-template-columns: 1fr; }
  .page, .overlay { padding: calc(var(--bar) + 10px) var(--pad) 40px; scroll-behavior: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
  .mobile .page, .mobile .overlay { padding-bottom: calc(40px + var(--sab, 0px)); }
  .toasts { bottom: 18px; width: calc(100vw - 2 * var(--pad)); }
  .toast { max-width: 100%; padding: 10px 16px; white-space: normal; text-align: center; border-radius: 18px; }
}
</style>
