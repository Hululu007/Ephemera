<template>
  <div ref="scroller" class="page film" @scroll.passive="onScroll">
    <!-- 源的清单还没到的时候不说「还没有影视源」：先按平常的样子摆出来，内容到了再填 -->
    <div v-if="state.ready && !state.lib.sites.length" class="empty" style="padding-top:calc(var(--bar) + 120px)">
      <div class="orb"><Icon name="film" /></div>
      <b>还没有影视源</b>
      <span>添加配置、接口或爬虫脚本之后，片库会自动整理出来</span>
      <button v-if="!isWeb" class="btn primary lg" style="margin-top:14px" @click="state.view = 'sources'; state.addOpen = true">添加源</button>
      <span v-else class="faint">源要在电脑上的播放器里添加</span>
    </div>
    <template v-else>
      <!-- 站点和类型 -->
      <div class="subbar" :class="{ over: heroOn && !pinned, pinned }">
        <Pop :width="330" keep warm quick @open="openSites">
          <template #default="{ open }">
            <button class="site-btn" :class="{ on: open }"><span class="ell">{{ site ? site.name : '全部站点' }}</span><Icon name="down" /></button>
          </template>
          <template #content="{ close }">
            <label class="field" style="margin:4px"><Icon name="search" /><input v-model="siteFilter" placeholder="筛选站点" /></label>
            <div v-if="homeGroups.length" style="padding:6px 4px"><Seg v-model="group" sm scroll :items="[{ value: '', label: '全部' }].concat(homeGroups.map((g) => ({ value: g, label: g })))" /></div>
            <div style="max-height:46vh;overflow:auto" @scroll.passive="onSiteScroll">
              <div v-if="!siteFilter && !group" class="item all-sites" :class="{ on: !siteKey }" @click="pickSite(null, close)">
                <span class="grow">全部站点</span><span class="faint" style="font-size:12px">{{ usable }} 个源汇总</span>
              </div>
              <div v-for="s in sitePage" :key="s.key" class="item site-row" :class="{ on: s.key === siteKey, off: !s.supported }" :title="s.api" @click="pickSite(s, close)">
                <span class="grow ell">{{ s.name }}</span>
                <span v-if="s.group" class="faint" style="font-size:12px">{{ s.group }}</span>
                <span class="tag" :class="'k-' + s.kind">{{ KIND[s.kind] }}</span>
              </div>
              <div v-if="!siteList.length" class="faint" style="padding:14px">没有匹配的站点</div>
            </div>
          </template>
        </Pop>
        <i class="vr"></i>
        <Seg v-model="f.type" plain scroll class="grow types" :items="TYPE_TABS" />
        <!-- 局域网联动：同一个 Wi-Fi 下的手机、平板用浏览器打开这台电脑上的片库。只在电脑上有这个入口；有设备连着时图标会动 -->
        <button v-if="!isWeb" class="btn icon ghost tip lan-btn" :class="{ live: lanOn, linked: lanLinked }" data-tip="局域网联动" @click="lanOpen = true"><Icon name="lan" /><span v-if="lanLinked" class="lan-wave" aria-hidden="true"></span></button>
        <button class="btn icon ghost tip" :data-tip="stats.updating ? '正在更新片库' : '更新片库'" :class="{ spin: stats.updating }" @click="refresh"><Icon name="refresh" /></button>
      </div>

      <!-- 大屏：接着上次看的往下看；还没有看过东西时放最新的片子 -->
      <section v-if="heroList.length" v-show="heroOn" class="hero fade-in" :class="{ hold: heroHold, quick: heroQuick }" @pointerenter="heroHold = true" @pointerleave="heroHold = false">
        <div class="hero-back">
          <div v-for="(h, i) in heroList" :key="h.key" class="hero-bg" :class="{ on: i === heroIndex && heroSoft[h.pic] != null, was: i === heroWas, raw: heroSoft[h.pic] === '' }" :style="heroSoft[h.pic] != null ? { backgroundImage: `url(${heroSoft[h.pic] || h.pic})` } : {}"></div>
          <div class="hero-shade"></div>
        </div>
        <Transition name="heroart">
          <div :key="heroCur.key" v-tilt="4" class="hero-art" @click="openHero(heroCur, $event.currentTarget)"><img :src="heroCur.pic" decoding="async" referrerpolicy="no-referrer" /></div>
        </Transition>
        <div class="hero-main">
          <Transition name="herotxt" mode="out-in">
            <div :key="heroCur.key">
              <h1 class="hero-title">{{ heroCur.name }}</h1>
              <div class="hero-meta"><span v-for="(m, i) in heroCur.meta" :key="i" :class="{ box: i === 0 && heroCur.resume }">{{ m }}</span></div>
              <div v-if="heroCur.resume && heroCur.progress > 0" class="hero-prog"><i :style="{ width: heroCur.progress + '%' }"></i></div>
              <div class="row hero-btns">
                <button class="btn primary lg hero-play" @click="openHero(heroCur)"><Icon name="play" />{{ heroCur.resume ? '继续播放' : '播放' }}</button>
              </div>
            </div>
          </Transition>
        </div>
        <div v-if="heroList.length > 1" class="hero-pager">
          <button v-for="(h, i) in heroList" :key="h.key" class="pg" :class="{ on: i === heroIndex }" :aria-label="'第 ' + (i + 1) + ' 部'" @click="pickHero(i)"><i @animationend="heroNext"></i></button>
        </div>
      </section>

      <!-- 第一次打开、内容还在路上：大图的位置先占着，别让人对着一片空白 -->
      <section v-else-if="heroWait" class="hero hero-wait" aria-hidden="true">
        <div class="hero-art sk"></div>
        <div class="hero-main"><div class="sk" style="height:38px;width:68%;border-radius:12px"></div><div class="sk" style="height:14px;width:44%;margin:18px 0 26px;border-radius:7px"></div><div class="sk" style="height:46px;width:128px;border-radius:999px"></div></div>
      </section>

      <!-- 检索：类型（题材，跟着上面选的电视剧、电影…换一套）、地区、年份 -->
      <div class="filters">
        <div class="frow genre"><span class="flabel">类型</span><div class="chips"><span class="chip" :class="{ on: !f.genre }" @click="f.genre = ''">全部</span><span v-for="g in genres" :key="g" class="chip" :class="{ on: f.genre === g }" @click="f.genre = g">{{ g }}</span></div></div>
        <div class="frow area"><span class="flabel">地区</span><div class="chips"><span v-for="a in AREAS" :key="a.value" class="chip" :class="{ on: f.area === a.value }" @click="f.area = a.value">{{ a.label }}</span></div></div>
        <div class="frow year"><span class="flabel">年份</span><div class="chips">
          <span v-for="y in YEARS" :key="y.value" class="chip" :class="{ on: f.year === y.value }" @click="f.year = y.value">{{ y.label }}</span>
          <span v-if="customYear" class="chip on custom" @click="f.year = ''">{{ customYear }}<Icon name="close" /></span>
          <label class="year-input" :class="{ bad: yearBad }" title="输入任意一年，回车确认">
            <Icon name="search" /><input v-model="yearText" inputmode="numeric" maxlength="4" placeholder="输入年份" @keydown.enter="pickYear" @input="yearBad = false" />
            <button v-if="yearText" class="go" @click="pickYear">确定</button>
          </label>
        </div></div>
      </div>

      <!-- 首页两栏：同步自影视资料的榜单，和你的源里有什么无关；点开再去找片源。资料还没取到（或者关掉了）时用片库里的顶上 -->
      <section v-if="railWait" class="fresh" aria-hidden="true">
        <div class="sec-head"><span class="h2">最近新剧</span></div>
        <div class="rail-wait"><div v-for="i in 8" :key="i" class="rail-card"><div class="sk" style="aspect-ratio:2/3"></div><div class="sk" style="height:13px;margin-top:10px;width:70%;border-radius:6px"></div></div></div>
      </section>
      <!-- 选了筛选条件时大图和这两栏只是收起来（不拆掉）：回到全部时原样亮出来，不用把几十张海报重新建一遍 -->
      <div v-else v-show="isHome" class="home-rails">
      <template v-if="auth">
        <section v-if="aFresh.length" class="fresh fade-in">
          <div class="sec-head"><span class="h2">最近新剧</span><span class="faint">新近开播、上映的，自动同步</span></div>
          <Rail><VodCard v-for="(v, i) in aFresh" :key="v.id" class="rail-card" :class="{ busy: locating === v.id }" :vod="v" :index="i" :sub="mSub(v)" :badge="v.eps || ''" @open="(el) => openMuseum(v, el)"><template #corner-r><span v-if="locating === v.id" class="mark"><span class="spinner s"></span></span><span v-else-if="v.cid" class="mark can"><Icon name="play" />可播</span></template></VodCard></Rail>
        </section>
        <section v-if="aHot.length" class="hot fade-in">
          <div class="sec-head"><span class="h2">热播</span><span class="faint">眼下最受关注的，自动同步</span></div>
          <Rail><VodCard v-for="(v, i) in aHot" :key="v.id" class="rail-card" :class="{ busy: locating === v.id }" :vod="v" :index="i" :sub="mSub(v)" :badge="v.eps || ''" @open="(el) => openMuseum(v, el)"><template #corner-r><span v-if="locating === v.id" class="mark"><span class="spinner s"></span></span><span v-else-if="v.cid" class="mark can"><Icon name="play" />可播</span></template></VodCard></Rail>
        </section>
      </template>
      <template v-else>
        <section v-if="fresh.length" class="fresh fade-in">
          <div class="sec-head"><span class="h2">最近新剧</span><span class="faint">刚上线和刚更新的</span></div>
          <Rail><VodCard v-for="(v, i) in fresh" :key="v.id" class="rail-card" :vod="v" :index="i" :sub="subOf(v)" @open="(el) => open(v, el)"><template #corner-r><span v-if="v.quality" class="mark">{{ v.quality }}</span></template></VodCard></Rail>
        </section>
        <section v-if="hot.length" class="hot fade-in">
          <div class="sec-head"><span class="h2">热播</span><span class="faint">收录的源最多、最近在更新</span></div>
          <Rail><VodCard v-for="(v, i) in hot" :key="v.id" class="rail-card" :vod="v" :index="i" :sub="subOf(v)" @open="(el) => open(v, el)"><template #corner-r><span v-if="v.quality" class="mark">{{ v.quality }}</span></template></VodCard></Rail>
        </section>
      </template>
      </div>

      <div class="sec-head lib-head" style="margin-bottom:14px">
        <Seg v-if="museumOn && !siteKey" v-model="mode" class="mode" :items="[{ value: 'museum', label: '剧集博物馆' }, { value: 'lib', label: '片库' }]" />
        <span class="h2">{{ sf.mode === 'museum' && isHome ? '全部' : sf.title }}</span>
        <span v-if="sf.mode === 'lib'" class="faint">{{ total }} 部，从新到旧</span>
        <span v-else class="faint">{{ mTotal }} 部，从新到旧{{ buildText }}</span>
        <span class="grow"></span>
        <span v-if="sf.mode === 'lib' && stats.updating" class="building"><span class="spinner s"></span>正在从 {{ stats.sites }} 个源更新</span>
      </div>
      <template v-if="sf.mode === 'museum'">
        <div v-if="!mList.length && (mLoading || mPending)" class="grid fade-in"><div v-for="i in 14" :key="i"><div class="sk" style="aspect-ratio:2/3"></div><div class="sk" style="height:13px;margin-top:10px;width:70%;border-radius:6px"></div></div></div>
        <div v-else-if="!mList.length" class="empty">
          <div class="orb"><Icon name="box" /></div>
          <b>{{ mError ? '资料暂时取不到' : '这个条件下没有内容' }}</b>
          <span style="max-width:520px">{{ mError ? '连不上影视资料库（' + mError + '），稍后会自动再试' : '换一个类型、地区或年份试试' }}</span>
          <div class="row" style="margin-top:10px"><button v-if="mError" class="btn primary" @click="retryMuseum">现在重试</button><button v-if="!isHome" class="btn" @click="clearFilters">看全部</button></div>
        </div>
        <template v-else>
          <div :key="'m' + gridGen" class="grid museum-grid">
            <VodCard v-for="(v, i) in mList" :key="v.id" :class="{ busy: locating === v.id }" :vod="v" :index="i % 24" :sub="mSub(v)" badge="" @open="(el) => openMuseum(v, el)"><template #corner-r><span v-if="locating === v.id" class="mark"><span class="spinner s"></span></span><span v-else-if="v.cid" class="mark can"><Icon name="play" />可播</span></template></VodCard>
          </div>
          <div ref="mSentinel" class="tail"><span v-if="mLoading || mPending" class="building"><span class="spinner s"></span>正在补更早的资料</span><span v-else-if="!mMore" class="faint">已经到底了</span></div>
        </template>
      </template>
      <div v-else-if="!list.length && (loading || stats.updating)" class="grid fade-in"><div v-for="i in 14" :key="i"><div class="sk" style="aspect-ratio:2/3"></div><div class="sk" style="height:13px;margin-top:10px;width:70%;border-radius:6px"></div></div></div>
      <div v-else-if="!list.length" class="empty">
        <div class="orb"><Icon name="box" /></div>
        <b>{{ isHome && !sf.site ? '片库里还没有内容' : '没有符合条件的片子' }}</b>
        <span style="max-width:520px">{{ isHome && !sf.site ? (stats.failed ? `有 ${stats.failed} 个源没有连上，可以到源管理里检测一下` : '启用的源还没有返回内容') : '换一个类型、地区或年份试试；片库会随着源的更新越来越全' }}</span>
        <div class="row" style="margin-top:10px"><button v-if="!isHome" class="btn primary" @click="clearFilters">看全部</button><button class="btn" @click="refresh">更新片库</button><button v-if="!isWeb" class="btn" @click="state.view = 'sources'">源管理</button></div>
      </div>
      <template v-else>
        <div :key="'l' + gridGen" class="grid">
          <VodCard v-for="(v, i) in list" :key="v.id" :vod="v" :index="i % 24" :sub="subOf(v)" @open="(el) => open(v, el)"><template #corner-r><span v-if="v.quality" class="mark">{{ v.quality }}</span></template></VodCard>
        </div>
        <div ref="sentinel" class="tail"><span v-if="deepening" class="building"><span class="spinner s"></span>正在往更早的内容里找</span><span v-else-if="loading" class="spinner"></span><span v-else-if="ended" class="faint">已经到底了</span></div>
      </template>
    </template>
    <LanPanel v-if="!isWeb" :open="lanOpen" @close="lanOpen = false" @state="(s) => { lanOn = !!s.running; lanLinked = !!s.running && s.devices > 0; }" />
  </div>
</template>

<script setup>
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch } from 'vue';
import { state, call, on, toast, openPlay, openTitle, KIND, fmtTime, isWeb, HERE } from '../lib/store.js';
import LanPanel from '../components/LanPanel.vue';
import Rail from '../components/Rail.vue';
import { morph, swapClock } from '../lib/fx.js';
import { finishAll } from '../lib/enter.js';
import { softImage } from '../lib/soft.js';
import Icon from '../components/Icon.vue';
import Pop from '../components/Pop.vue';
import Seg from '../components/Seg.vue';
import VodCard from '../components/VodCard.vue';

const museumOn = computed(() => state.settings.museum !== false);
// 局域网联动：窗口开没开、服务开没开
const lanOpen = ref(false);
const lanOn = ref(false);
const lanLinked = ref(false); // 有设备连着
const TYPE_TABS = [{ value: '', label: '全部' }, { value: 'tv', label: '电视剧' }, { value: 'movie', label: '电影' }, { value: 'variety', label: '综艺' }, { value: 'anime', label: '动画' }];
const AREAS = [{ value: '', label: '全部' }, { value: 'cn', label: '中国大陆' }, { value: 'jp', label: '日本' }, { value: 'kr', label: '韩国' }, { value: 'hmt', label: '港澳台' }, { value: 'west', label: '欧美' }, { value: 'other', label: '其他' }];
// 类型（题材）：跟着上面选的电视剧、电影、综艺、动画各换一套常用的。用的是影视资料库（豆瓣）那一套说法，片库里各家源的近义说法筛的时候也算上
const GENRES = {
  '': ['剧情', '喜剧', '爱情', '动作', '科幻', '悬疑', '犯罪', '惊悚', '恐怖', '奇幻', '冒险', '战争', '历史', '古装', '武侠', '家庭', '传记', '灾难', '运动', '音乐', '纪录片', '真人秀'],
  tv: ['剧情', '爱情', '古装', '悬疑', '喜剧', '家庭', '犯罪', '武侠', '历史', '战争', '奇幻', '科幻', '动作', '惊悚', '冒险', '传记'],
  movie: ['剧情', '喜剧', '动作', '爱情', '科幻', '悬疑', '犯罪', '惊悚', '恐怖', '奇幻', '冒险', '战争', '历史', '传记', '武侠', '古装', '灾难', '家庭', '歌舞', '音乐', '运动', '西部', '纪录片'],
  variety: ['真人秀', '脱口秀', '音乐', '歌舞', '喜剧', '纪录片'],
  anime: ['剧情', '喜剧', '冒险', '奇幻', '科幻', '动作', '爱情', '悬疑', '运动', '家庭', '历史'],
};
const THIS_YEAR = new Date().getFullYear();
// 年份：近年一年一个，一直排到 2010；再往前按年代；想要具体哪一年可以直接输入
const FIRST_YEAR = 2010;
const OLDEST = 1990;
const YEARS = [{ value: '', label: '全部' }].concat(
  Array.from({ length: THIS_YEAR - FIRST_YEAR + 1 }, (_, i) => ({ value: String(THIS_YEAR - i), label: String(THIS_YEAR - i) })),
  [{ value: '2000-2009', label: '2000 年代' }, { value: '1990-1999', label: '90 年代' }, { value: 'older', label: '更早' }],
);
const PAGE = 60;

const scroller = ref(null);
const sentinel = ref(null);
const siteKey = ref(''); // 空：全部站点
const siteFilter = ref('');
const group = ref('');
const f = reactive({ type: '', genre: '', area: '', year: '' });
const list = ref([]);
const total = ref(0);
const fresh = ref([]);
const hot = ref([]);
// 首页两栏的正式来源：影视资料的榜单（最近新剧、热播）。上面两个是片库里的，资料没取到时顶上，也给大屏用
const aFresh = ref([]);
const aHot = ref([]);
const history = ref([]);
const stats = reactive({ total: 0, sites: 0, done: 0, failed: 0, updating: false });
const loading = ref(false);
const yearText = ref('');
const yearBad = ref(false);
const deepening = ref(false);
const ended = ref(false);
const pinned = ref(false);
const heroIndex = ref(0);
// 上一张是哪张：换片时只有「正亮着的」和「正在退下去的」两张大图要画，其余几张不占显存
const heroWas = ref(-1);
watch(heroIndex, (now, old) => { heroWas.value = old; });
const heroHold = ref(false);
let reqId = 0;
// 剧集博物馆：资料在本机，点开就有；后台补到新的会通知过来
const mode = ref(state.settings.museum !== false ? 'museum' : 'lib'); // museum 博物馆（默认）/ lib 片库
// 片库在末尾多一个「其他」：源没给、资料库里也借不到类型的片子都归在这里（博物馆的片子都有类型，用不着）
const NO_GENRE = '其他';
const genres = computed(() => (GENRES[f.type] || GENRES['']).concat(mode.value === 'lib' ? [NO_GENRE] : []));
// 换了电视剧、电影…，或者从片库切到博物馆：原来选的类型在新的那套里没有，就回到全部
watch(() => [f.type, mode.value], () => { if (f.genre && !genres.value.includes(f.genre)) f.genre = ''; });
const mList = ref([]);
const mTotal = ref(0);
const mMore = ref(false);
const mPending = ref(false);
const mLoading = ref(false);
const mError = ref('');
const mStats = reactive({ total: 0, syncing: false, build: null });
const mSentinel = ref(null);
const locating = ref('');
let mReq = 0;
// 人点了换类型、换筛选、换「博物馆 / 片库」：新内容到的那一刻整格海报重新摆一遍，全都淡入。
// 不这样的话，两边都有的片子原地不动、只有新来的淡入，看着像没换干净。后台自己刷新的时候不动它
const gridGen = ref(0);
let swap = false; // 博物馆那一格等着换
let swapL = false; // 片库那一格等着换
/** 把「眼下摆的是哪一套」对上现在选的 */
function show() { sf.home = wantHome.value; sf.site = siteKey.value; sf.mode = mode.value; sf.title = gridTitle.value; }
/** 人点出来的换内容：新旧交叠着化开（见 lib/fx.js 的 crossfade）。apply 里把新内容放上去 */
// 换类型、换检索时那一格海报怎么换：新旧交叠着化过去，中间不空。
// 换之前把眼下这一格原样拓一份（图都是现成的），叠在原来的位置上慢慢淡出去；新的一格同时在它底下淡进来。
// 以前是旧的一下子没了、新的再从空白淡入——中间那一下空白，加上海报的图陆续才到，看着就是闪。
// 拓的那一份不接鼠标，也不用浏览器的整屏过渡（那种过渡进行时整页点不动）：化的过程中照常点别的类型、别的检索
// 新的一格先在底下淡进来（260 毫秒），旧的那张在上面先停一小会儿再化掉（一共 420 毫秒）：
// 两边要是一起半透明，中间会透出底色、暗一下；这样错开，任何一刻都是满的
const FADE_IN = 260;
const FADE_OUT = 420;
// 新的一格头一屏的海报到齐了（或者等够了）再开始化：手机上海报是隔着局域网拿的，来得比电脑慢，
// 不等的话旧画面化完了海报还在一张张冒出来，看着还是闪。电脑上图基本是现成的，这一步几乎不占时间
const WAIT_MAX = 650;
function postersReady(grids) {
  const imgs = [];
  for (const g of grids) {
    if (!g.offsetParent) continue;
    for (const im of g.querySelectorAll('.poster img')) {
      if (imgs.length >= 24) break;
      const r = im.getBoundingClientRect();
      if (r.top > window.innerHeight) break;
      if (!(im.complete && im.naturalWidth > 0)) imgs.push(im);
    }
  }
  if (!imgs.length) return Promise.resolve();
  return new Promise((res) => {
    let left = imgs.length;
    const t = setTimeout(res, WAIT_MAX);
    const one = () => { if (--left <= 0) { clearTimeout(t); res(); } };
    // 到了还不算，要解好码能直接画了才算：手机上解码慢，光是「到了」就亮出来，头几帧还是空的
    for (const im of imgs) { if (im.decode) im.decode().then(one, one); else { im.addEventListener('load', one, { once: true }); im.addEventListener('error', one, { once: true }); } }
  });
}
let swapRun = 0;
let held = null;      // 还原样盖在上面、没开始化的那张旧画面
async function commit(apply) {
  const run = ++swapRun;
  const el = scroller.value;
  // 上一回的旧画面还盖着没化（连着点了几下）：接着用它，不拿底下那格还没露面的来拓
  let ghost = held && held.isConnected ? held : null;
  const old = !ghost && el && [...el.querySelectorAll('.grid')].find((g) => !g.closest('.grid-ghost') && g.offsetParent && g.querySelector(':scope > .vcard'));
  let tall = 0;
  if (old) {
    for (const g of el.querySelectorAll('.grid-ghost')) g.remove();
    ghost = document.createElement('div');
    ghost.className = 'grid-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    // 不写上下左右：它就待在「本来该排到的位置」，也就是这一格现在的位置；只限住高度（一屏），不把页面撑长
    tall = Math.min(old.offsetHeight, window.innerHeight);
    ghost.style.cssText = `position:absolute;width:${old.offsetWidth}px;height:${tall}px;overflow:hidden;pointer-events:none;z-index:2`;
    old.parentElement.insertBefore(ghost, old);
  }
  held = ghost;
  if (el) el.scrollTop = 0;
  swapClock.until = performance.now() + WAIT_MAX + FADE_OUT;
  // 这一格整个换成新的（gridGen 一变，旧的那一格连同里面的海报被整块摘下来）。
  // 摘下来的就是屏幕上原来那些东西本身——图是已经解好码的——马上原样放回盖在上面的那一层里。
  // 不能拓一份新的：拓出来的图要重新解码，手机上会先白几帧，看着就是闪
  gridGen.value += 1;
  apply(); show();
  await nextTick();
  if (old && ghost) {
    if (!old.isConnected) {
      old.removeAttribute('id');
      old.style.opacity = '';
      const top0 = old.firstElementChild ? old.firstElementChild.offsetTop : 0;
      ghost.appendChild(old);
      // 一屏以外的用不着留
      const kids = [...old.children];
      let cut = kids.length;
      for (let i = 0; i < kids.length; i++) if (kids[i].offsetTop - top0 > tall) { cut = i; break; }
      for (let i = kids.length - 1; i >= cut; i--) kids[i].remove();
    } else { ghost.remove(); if (held === ghost) held = null; ghost = null; }
  }
  if (!el || run !== swapRun) return;
  finishAll(el);
  const grids = [...el.querySelectorAll('.grid')].filter((g) => !g.closest('.grid-ghost'));
  if (ghost) {
    for (const g of grids) g.style.opacity = '0';
    await postersReady(grids);
    if (run !== swapRun) return;      // 又点了别的：后面那一回接手
  }
  for (const g of grids) g.style.opacity = '';
  held = null;
  swapClock.until = performance.now() + FADE_OUT;
  const ease = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)';
  for (const g of grids) {
    try { g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_IN, easing: ease }); } catch { /* 忽略 */ }
  }
  if (ghost) {
    const done = () => ghost.remove();
    try { ghost.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: FADE_OUT, easing: 'linear', fill: 'forwards' }).finished.then(done, done); } catch { done(); }
  }
}
let offMuseum = null;
let io = null;
let offChanged = null;
let waiting = false; // 源还没翻完，等后台抓到新内容再接着取
let stale = false; // 正在取数据的时候片库又变了：取完再取一次

// 站点的清单每回都是整份换新的（lib:changed），里面的条目不会单独改：直接用原始的那份数组来筛。
// 不然头一回点开下拉时，几千个站点要一个个包成响应式的、每个字段再登记一遍依赖，点下去就顿在这儿
const rawSites = computed(() => toRaw(state.lib.sites) || []);
const site = computed(() => rawSites.value.find((s) => s.key === siteKey.value));
const usable = computed(() => rawSites.value.filter((s) => s.supported).length);
// 首页站点列表里的分组：只剩 Animeko 那种只能搜的源的分组不列出来
const homeGroups = computed(() => { const has = new Set(rawSites.value.filter((x) => x.kind !== 'animeko').map((x) => x.group || '')); return (state.lib.groups || []).filter((g) => has.has(g)); });
const siteList = computed(() => {
  const q = siteFilter.value.trim().toLowerCase();
  // Animeko 的源只能搜、没有首页内容，不放进首页的站点列表
  return rawSites.value.filter((s) => s.kind !== 'animeko' && (s.supported || state.settings.showUnsupported) && (!group.value || s.group === group.value) && (!q || s.name.toLowerCase().includes(q)));
});
// 上面那几排选的是「要看什么」（f、siteKey、mode），一点就变，滑块马上跟过去；
// 下面摆着的内容是「眼下摆的是哪一套」（sf）：等新的内容取回来，连同版式（有没有大图、榜单）一起换，新旧交叠着化开。
// 两样分开，才不会出现「条件已经变了、版式先跳一下、内容还是旧的、过一会儿又闪着换掉」
const wantHome = computed(() => !f.type && !f.genre && !f.area && !f.year);
const sf = reactive({ home: true, site: '', mode: 'museum', title: '片库' });
const isHome = computed(() => sf.home);
// 站点多的时候（几千个）不一口气全摆进下拉里：先摆头一百个，往下滚再接着添；要找某一个用上面的筛选框。
// 一次建几千行，点开下拉、选完收起都要顿一下
const SITE_STEP = 100;
// 点开的那一下只摆看得见的头二十来行，下拉先出来；等它展开完了再把后面的补上（往下滚也会接着添）
const SITE_FIRST = 24;
const siteLimit = ref(SITE_FIRST);
let siteMore = 0;
function openSites() {
  siteFilter.value = '';
  siteLimit.value = SITE_FIRST;
  clearTimeout(siteMore);
  // 后面的行等下拉展开完、浏览器闲下来再补，不跟展开的动画抢同一帧
  siteMore = setTimeout(() => (window.requestIdleCallback || ((fn) => setTimeout(fn, 60)))(() => { if (siteLimit.value < SITE_STEP) siteLimit.value = SITE_STEP; }, { timeout: 600 }), 420);
}
// 站点的名字里常带表情符号、少见的字，头一回画要现去找字体，点开下拉就顿在这儿。
// 趁空闲的时候先在看不见的地方把头一屏的名字画一遍，真点开时字都是现成的
let warmed = false;
function warmSites() {
  if (warmed || !state.lib.sites.length) return;
  warmed = true;
  const run = () => {
    const box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    box.style.cssText = 'position:fixed;left:0;top:0;width:330px;height:1px;overflow:hidden;opacity:0;pointer-events:none;contain:strict;z-index:-1';
    const inner = document.createElement('div');
    inner.className = 'popover';
    inner.style.cssText = 'position:static;animation:none';
    for (const s of state.lib.sites.filter((x) => x.supported).slice(0, SITE_FIRST)) {
      const row = document.createElement('div');
      row.className = 'item';
      row.textContent = `${s.name} ${s.group || ''} ${KIND[s.kind] || ''}`;
      inner.appendChild(row);
    }
    box.appendChild(inner);
    document.body.appendChild(box);
    requestAnimationFrame(() => requestAnimationFrame(() => box.remove()));
  };
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 600)))(run, { timeout: 2500 });
}
watch(() => state.lib.sites.length, warmSites, { immediate: true });
const sitePage = computed(() => (siteList.value.length > siteLimit.value ? siteList.value.slice(0, siteLimit.value) : siteList.value));
function onSiteScroll(e) { const el = e.target; if (siteLimit.value < siteList.value.length && el.scrollHeight - el.scrollTop - el.clientHeight < 400) siteLimit.value += SITE_STEP * 2; }
watch([siteFilter, group], () => { siteLimit.value = SITE_STEP; });
const auth = computed(() => museumOn.value && !sf.site && (aFresh.value.length > 0 || aHot.value.length > 0));
// 手动输入的年份（不在上面那排里的）单独显示成一个选中的标签
const customYear = computed(() => (f.year && !YEARS.some((y) => y.value === f.year) ? f.year : ''));
function pickYear() {
  const y = parseInt(yearText.value, 10);
  if (!(y >= 1900 && y <= THIS_YEAR + 1)) { yearBad.value = true; toast(`请输入 1900 到 ${THIS_YEAR + 1} 之间的年份`, 'error'); return; }
  f.year = String(y);
  yearText.value = '';
}
const yearLabel = computed(() => {
  if (!f.year) return '';
  if (f.year === 'older') return `${OLDEST} 年以前`;
  const hit = YEARS.find((y) => y.value === f.year);
  return /^\d{4}$/.test(f.year) ? f.year + ' 年' : hit ? hit.label : f.year;
});
const filterOf = () => ({ site: siteKey.value, type: f.type, genre: f.genre, area: f.area, year: f.year, before: OLDEST });
const gridTitle = computed(() => {
  if (wantHome.value) return site.value ? site.value.name : '片库';
  const parts = [yearLabel.value, (AREAS.find((a) => a.value === f.area && a.value) || {}).label, f.genre === NO_GENRE ? '其他类型' : f.genre, (TYPE_TABS.find((t) => t.value === f.type && t.value) || {}).label || '影视'];
  return parts.filter(Boolean).join(' · ');
});
const subOf = (v) => [v.vod_year, v.vod_area, v.sites > 1 ? v.sites + ' 个源' : ''].filter(Boolean).join(' · ');

// 大屏：最近看过的几部排前面，每部都能接着看；没有观看记录时放片库里最新的
const heroList = computed(() => {
  const seen = history.value.filter((h) => h.pic && state.lib.sites.some((s) => s.key === h.siteKey)).slice(0, 5).map((h) => {
    const done = h.duration && h.position / h.duration > 0.95;
    return {
      key: 'h:' + h.siteKey + h.vodId, resume: true, name: h.vodName, pic: h.pic, raw: h,
      meta: [done ? '已看完这一集' : '上次看到', [h.epName, !done && h.position > 5 ? fmtTime(h.position) : ''].filter(Boolean).join('　')].filter(Boolean),
      progress: h.duration ? Math.min(100, (h.position / h.duration) * 100) : 0,
    };
  });
  if (seen.length) return seen;
  return fresh.value.filter((v) => v.pic).slice(0, 5).map((v) => ({ key: 'n:' + v.id, resume: false, name: v.vod_name, pic: v.pic, raw: v, meta: [v.vod_year, v.type_name, v.vod_area].filter(Boolean), progress: 0 }));
});
const heroCur = computed(() => heroList.value[heroIndex.value] || heroList.value[0]);
// 大图后面铺的那一片：每张海报事先算成一张小虚化图（lib/soft.js），不让显卡每一帧现算。
// 没算好之前是 null（先不亮），算不出来是 ''（退回原图加实时虚化）
const heroSoft = reactive({});
watch(heroList, (list) => {
  const keep = new Set(list.map((h) => h.pic));
  for (const k of Object.keys(heroSoft)) if (!keep.has(k)) delete heroSoft[k];
  // 原来是 blur(46px)，那一片比窗口两边各宽出 90 像素：换算成占宽度的比例，窗口越窄比例越大
  const blur = Math.min(0.12, Math.max(0.026, Math.round((46 / (window.innerWidth + 180)) * 200) / 200));
  for (const h of list) {
    if (h.pic in heroSoft) continue;
    heroSoft[h.pic] = null;
    const pic = h.pic;
    softImage(pic, { width: 96, blur, saturate: 1.4, brightness: 0.8 }).then((s) => { if (pic in heroSoft) heroSoft[pic] = s || ''; });
  }
}, { immediate: true });
const heroOn = computed(() => isHome.value && !sf.site && heroList.value.length > 0);
// 刚打开、第一批内容还没到：大图和榜单的位置先用占位的摆上
const booting = ref(true);
const heroWait = computed(() => booting.value && isHome.value && !sf.site && !heroList.value.length);
const railWait = computed(() => booting.value && isHome.value && !sf.site && !aFresh.value.length && !aHot.value.length && !fresh.value.length && !hot.value.length);
function heroNext() {
  if (document.documentElement.classList.contains('calm') || heroList.value.length < 2 || !heroOn.value) return;
  heroIndex.value = (heroIndex.value + 1) % heroList.value.length;
}
// 手点下面的小横条换一部：和别处换界面一个快慢（自己轮播的时候才慢慢化开）
const heroQuick = ref(false);
let quickTimer = 0;
function pickHero(i) {
  heroQuick.value = true;
  heroIndex.value = i;
  clearTimeout(quickTimer);
  quickTimer = setTimeout(() => { heroQuick.value = false; }, 900);
}
function openHero(h, el) {
  const go = () => (h.resume ? openPlay(h.raw.siteKey, h.raw.vodId, h.raw.vodName, h.raw.pic, { auto: true }) : openTitle(h.raw, { auto: true }));
  if (el) morph(el, go); else go();
}
// 滚动的时候一帧里可能来好几次：攒到下一帧只算一次，量尺寸和改状态不和滚动抢时间
let scrollRaf = 0;
function onScroll() {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    const el = scroller.value;
    if (!el) return;
    const hero = heroOn.value ? el.querySelector('.hero') : null;
    pinned.value = el.scrollTop > (hero ? hero.offsetHeight - 110 : 6);
    state.heroTop = !!hero && !pinned.value;
  });
}

function pickSite(s, close) {
  if (s && !s.supported) { toast(`这个站点依赖安卓 Jar，${HERE}上无法运行`, 'error'); return; }
  close();
  siteKey.value = s ? s.key : '';
}
// 博物馆还在建库的时候说一声存到哪一年了
const buildText = computed(() => {
  const b = mStats.build;
  if (b && b.total && b.done < b.total) return `，正在建库：${b.year <= THIS_YEAR ? '已存到 ' + b.year + ' 年' : '刚开始'}（${Math.floor((b.done / b.total) * 100)}%）`;
  return mStats.syncing ? '，还在补全' : '';
});
const mSub = (v) => [v.vod_year, v.vod_area, v.genres && v.genres.slice(0, 2).join(' ')].filter(Boolean).join(' · ');
const mFilter = () => ({ type: f.type, genre: f.genre === NO_GENRE ? '' : f.genre, area: f.area, year: f.year, before: OLDEST });

/** 博物馆的一页：直接从本机的资料库里取，不用等网络 */
async function loadMuseum(reset) {
  if (!reset && (mLoading.value || !mMore.value)) return;
  const id = reset ? ++mReq : mReq;
  mLoading.value = true;
  try {
    const r = await call('museum.query', Object.assign({ offset: reset ? 0 : mList.value.length, size: PAGE }, mFilter()));
    if (id !== mReq) return;
    const put = () => {
      if (reset) mList.value = r.list; else { const have = new Set(mList.value.map((x) => x.id)); mList.value = mList.value.concat(r.list.filter((x) => !have.has(x.id))); }
      mTotal.value = r.total;
      mMore.value = r.more;
      mPending.value = r.pending;
      mError.value = r.error || '';
    };
    if (reset && swap) { swap = false; await commit(put); } else { put(); if (reset && !swapL) show(); }
  } catch (e) {
    if (id === mReq) { mError.value = String((e && e.message) || e).replace(/^Error: /, ''); mMore.value = false; mPending.value = false; if (swap) { swap = false; show(); } }
  } finally {
    if (id === mReq) { mLoading.value = false; setTimeout(checkMuseumMore, 150); }
  }
}
function checkMuseumMore() {
  const el = mSentinel.value;
  if (mode.value !== 'museum' || !el || mLoading.value || !mMore.value) return;
  const r = el.getBoundingClientRect();
  if (r.width && r.top < innerHeight + 500) loadMuseum(false);
}
function retryMuseum() { call('museum.sync'); mError.value = ''; mPending.value = true; }
/** 后台补到了新资料：还没填满一屏、或者正等在列表尽头，就接着取；否则不打断 */
function onMuseumChanged(st) {
  Object.assign(mStats, st);
  if (st.rails || (st.added && !aFresh.value.length && !aHot.value.length)) loadRailsSoon();
  if (mode.value !== 'museum' || mLoading.value) return;
  if (mList.value.length < PAGE) { loadMuseum(true); return; }
  // 停在最上面时看一眼有没有新剧排到了最前面
  if (st.added && scroller.value && scroller.value.scrollTop < 300) {
    call('museum.query', Object.assign({ offset: 0, size: 1 }, mFilter())).then((r) => { if (r.list[0] && mList.value[0] && r.list[0].id !== mList.value[0].id && mode.value === 'museum') loadMuseum(true); }).catch(() => {});
  }
  if (mPending.value || !mMore.value) { mMore.value = true; mPending.value = false; loadMuseum(false); }
}

/** 片库有了新内容：博物馆里哪些能播重新对一遍（本机取，很快） */
let markTimer = 0;
function remark() {
  if (!museumOn.value || mode.value !== 'museum' || !mList.value.length) return;
  clearTimeout(markTimer);
  markTimer = setTimeout(async () => {
    try {
      const r = await call('museum.query', Object.assign({ offset: 0, size: Math.min(120, mList.value.length) }, mFilter()));
      const marks = new Map(r.list.map((v) => [v.id, v]));
      for (const v of mList.value) { const m = marks.get(v.id); if (m) { v.cid = m.cid; v.sites = m.sites; } }
    } catch { /* 下次再对 */ }
  }, 1200);
}

/** 点博物馆里的片子：片库里有就直接打开；没有就到各个源里找一遍，找不到提示暂无片源 */
async function openMuseum(v, el) {
  if (locating.value) return;
  if (v.cid) { morph(el, () => openTitle({ id: v.cid, vod_name: v.vod_name, pic: v.pic, vod_year: v.vod_year, type: v.type })); return; }
  locating.value = v.id;
  try {
    const hit = await call('museum.locate', { name: v.vod_name, year: v.vod_year, type: v.type });
    if (hit) { v.cid = hit.id; v.sites = hit.sites; openTitle(Object.assign({}, hit, { pic: hit.pic || v.pic })); } else toast(`暂无片源：你启用的源里没有找到《${v.vod_name}》`, 'error', 4500);
  } catch (e) { toast('暂无片源', 'error'); }
  locating.value = '';
}

function clearFilters() { f.type = ''; f.genre = ''; f.area = ''; f.year = ''; }
function open(v, el) { morph(el, () => openTitle(v, siteKey.value ? { prefer: siteKey.value } : null)); }

// 上次看到的首页先存一份，下次打开直接显示，再换成新的
const cache = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 存不下就不存 */ } },
};

async function loadHome() {
  try {
    const r = await call('catalog.home', { site: siteKey.value });
    fresh.value = r.fresh;
    hot.value = r.hot;
    Object.assign(stats, r.stats);
    if (!siteKey.value) cache.set('cat:home', { fresh: r.fresh, hot: r.hot });
  } catch { /* 首页两栏拿不到不影响下面的片库 */ }
}
/** 首页两栏：从本机的资料库里取（榜单在后台自动同步），顺手对一下哪些能播 */
let railTimer = 0;
async function loadRails() {
  if (!museumOn.value) { aFresh.value = []; aHot.value = []; return; }
  try {
    const r = await call('museum.rails');
    aFresh.value = r.fresh;
    aHot.value = r.hot;
    cache.set('mus:rails', { fresh: r.fresh, hot: r.hot });
  } catch { /* 取不到就用片库里的 */ }
}
const loadRailsSoon = () => { clearTimeout(railTimer); railTimer = setTimeout(loadRails, 900); };
async function loadHistory() { try { history.value = await call('history.list'); } catch { history.value = []; } }

/** 取片库的一页。翻到头了就让后台往更早的内容再抓一轮，抓到新的接着显示 */
async function load(reset) {
  if (!reset && (loading.value || ended.value)) return;
  waiting = false;
  const id = reset ? ++reqId : reqId;
  if (reset) { ended.value = false; deepening.value = false; }
  loading.value = true;
  try {
    const flt = filterOf();
    let r = await call('catalog.query', Object.assign({ offset: reset ? 0 : list.value.length, size: PAGE }, flt));
    if (id !== reqId) return;
    const put = () => {
      if (reset) { list.value = r.list; reset = false; } else { const have = new Set(list.value.map((x) => x.id)); list.value = list.value.concat(r.list.filter((x) => !have.has(x.id))); }
      total.value = r.total;
    };
    const merge = async () => {
      if (reset && swapL) { swapL = false; await commit(put); return; }
      const first = reset;
      put();
      if (first && !swap) show();
    };
    await merge();
    if (id !== reqId) return;
    if (!r.more) {
      deepening.value = true;
      const m = await call('catalog.more', flt);
      if (id !== reqId) return;
      deepening.value = false;
      if (m.added > 0) { r = await call('catalog.query', Object.assign({ offset: list.value.length, size: PAGE }, flt)); if (id !== reqId) return; await merge(); if (id !== reqId) return; } else if (m.pending) waiting = true; else ended.value = true;
    }
    if (wantHome.value && !siteKey.value) cache.set('cat:list', list.value.slice(0, PAGE));
  } catch (e) {
    if (id === reqId) { ended.value = true; if (reset) list.value = []; if (swapL) { swapL = false; show(); } }
  } finally {
    if (id === reqId) { loading.value = false; deepening.value = false; if (stale) { stale = false; load(true); loadHome(); } else setTimeout(checkMore, 120); }
  }
}
function checkMore() {
  const el = sentinel.value;
  if (!el || loading.value || ended.value || waiting) return;
  const r = el.getBoundingClientRect();
  if (r.width && r.top < innerHeight + 500) load(false);
}
// 换类型、换筛选、换站点：原来那一屏先留在原地，新的内容取回来了，连同版式一起交叠着化过去（commit）。
// 眼下看着的是哪一格（博物馆还是片库），就等哪一格的内容；另一格悄悄换好
function reload() {
  const museum = mode.value === 'museum';
  swap = museum; swapL = !museum;
  load(true); loadHome();
  if (museum) loadMuseum(true);
}
function refresh() { call('catalog.refresh'); stats.updating = true; }

watch([siteKey, () => f.type, () => f.genre, () => f.area, () => f.year], reload);
// 整个应用的背景色跟着大图当前这张海报走
watch(() => (heroOn.value && heroCur.value ? heroCur.value.pic : ''), (pic) => { state.ambient = pic || ''; }, { immediate: true });
watch(heroList, () => { heroIndex.value = 0; });
watch([heroOn, isHome], () => nextTick(onScroll));
watch(() => state.lib.sites, (n) => { if (siteKey.value && !n.find((x) => x.key === siteKey.value && x.supported)) siteKey.value = ''; });
watch(() => state.overlay, (v, old) => { if (!v && old) loadHistory(); });
watch(sentinel, (el) => { if (io && el) io.observe(el); });
watch(mSentinel, (el) => { if (io && el) io.observe(el); });
// 博物馆、片库互换。换到博物馆：等它的内容到了再化过去；换到片库：内容本来就备着，马上化过去。
// 要是正好还有一次换内容在路上（比如换站点会顺带换这个），就并到那一次里，不化两回
watch(mode, (m) => {
  if (m === 'museum') { swapL = false; swap = true; loadMuseum(true); } else if (swap || swapL) { swap = false; swapL = true; } else commit(() => {});
});
// 选了某个站点就只看它的片库；回到全部站点时回到博物馆
watch(siteKey, (k) => { mode.value = k || !museumOn.value ? 'lib' : 'museum'; });
watch(museumOn, (on) => { mode.value = on && !siteKey.value ? 'museum' : 'lib'; loadRails(); });
show();
onMounted(() => {
  io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { checkMore(); checkMuseumMore(); } }, { rootMargin: '500px' });
  offMuseum = on('museum:changed', onMuseumChanged);
  if (museumOn.value) call('museum.stats').then((st) => Object.assign(mStats, st)).catch(() => {});
  const old = cache.get('cat:home');
  if (old) { fresh.value = old.fresh || []; hot.value = old.hot || []; }
  const oldRails = museumOn.value && cache.get('mus:rails');
  if (oldRails) { aFresh.value = oldRails.fresh || []; aHot.value = oldRails.hot || []; }
  list.value = cache.get('cat:list') || [];
  // 片库在后台更新：人停在最上面时把新内容换上来，往下翻着的时候不打断
  offChanged = on('catalog:changed', (s) => {
    const was = stats.updating;
    Object.assign(stats, s);
    // 内容真的变了才重新取；只是「开始更新」「更新完了」这种状态变化不用
    if (!s.changed && !(was && !s.updating && !list.value.length)) return;
    remark();
    loadRailsSoon();
    const top = !scroller.value || scroller.value.scrollTop < 500;
    if (top || !list.value.length) { if (loading.value) stale = true; else { load(true); loadHome(); } } else { ended.value = false; waiting = false; setTimeout(checkMore, 200); }
  });
  Promise.allSettled([loadHistory(), loadHome(), loadRails()]).then(() => { booting.value = false; });
  load(true);
  if (mode.value === 'museum') loadMuseum(true);
});
onActivated(() => { loadHistory(); nextTick(onScroll); });
onBeforeUnmount(() => { if (io) io.disconnect(); if (offChanged) offChanged(); if (offMuseum) offMuseum(); });
</script>

<style scoped>
.film { padding-top: 0; }
/* 站点与分类：先压在大图上，滚动后变成一条吸顶的毛玻璃 */
.subbar { position: sticky; top: 0; z-index: 6; display: flex; align-items: center; gap: 10px; height: calc(var(--bar) + 48px); margin: 0 calc(-1 * var(--pad)); padding: var(--bar) var(--pad) 8px; transition: background var(--t) var(--out), color var(--t-fast); }
/* 吸顶后的虚化放在伪元素上，下沿渐隐，不留一条硬边 */
.subbar::before { content: ''; position: absolute; inset: 0 0 -28px; z-index: -1; pointer-events: none; opacity: 0; backdrop-filter: blur(30px) saturate(180%); background: linear-gradient(color-mix(in srgb, var(--bg) 58%, transparent) 60%, transparent); -webkit-mask-image: linear-gradient(#000 62%, transparent); mask-image: linear-gradient(#000 62%, transparent); transition: opacity var(--t) var(--flow); }
.subbar.pinned::before { opacity: 1; }
.site-btn { display: inline-flex; align-items: center; gap: 6px; max-width: 240px; height: 32px; padding: 0 6px 0 2px; border: 0; background: none; cursor: pointer; font: 700 17px var(--display); color: var(--text); flex: none; transition: opacity var(--t-fast), transform var(--t) var(--spring); }
.site-btn svg { width: 15px; height: 15px; opacity: 0.6; transition: transform var(--t) var(--spring); }
.site-btn { border-radius: 10px; }
/* 下拉里看不见的行先不排版、不画，滚到了再说 */
.site-row { content-visibility: auto; contain-intrinsic-block-size: auto 38px; }
.site-btn:hover svg { transform: translateY(2px); opacity: 1; }
.site-btn.on svg { transform: rotate(180deg); }
.vr { width: 1px; height: 16px; background: var(--line); flex: none; margin: 0 4px; }
.subbar.over { color: #fff; }
.subbar.over .site-btn { color: #fff; text-shadow: 0 1px 8px rgba(0, 0, 0, 0.45); }
.subbar.over .vr { background: rgba(255, 255, 255, 0.3); }
.subbar.over :deep(.seg-item) { color: rgba(255, 255, 255, 0.76); text-shadow: 0 1px 6px rgba(0, 0, 0, 0.45); }
.subbar.over :deep(.seg-item.on), .subbar.over :deep(.seg-item:hover) { color: #fff; }
.subbar.over :deep(.pill) { background: rgba(255, 255, 255, 0.22); }
.subbar.over .btn.ghost { color: rgba(255, 255, 255, 0.82); }
.subbar.over .btn.ghost:hover { background: rgba(255, 255, 255, 0.18); color: #fff; }
/* 局域网联动：平时就是一个普通图标；开着的时候亮一点；有设备连着时整个图标一呼一吸，外面荡开一圈 */
/* 联动开着：图标变绿，底下垫一团很淡的绿光，跟着图标一起缓缓地一呼一吸，一直到关掉才恢复原样。
   有设备连着时再多一圈往外荡开的波纹。只动透明度和大小，显卡直接合成，不用重画 */
.lan-btn { transition: transform var(--t) var(--flow), background var(--t) var(--flow), color 520ms var(--flow), opacity var(--t-fast) var(--flow); }
.lan-btn.live, .lan-btn.live:hover, .subbar.over .lan-btn.live, .subbar.over .lan-btn.live:hover { color: var(--ok); }
.lan-btn.live svg { animation: lanbeat 3.2s var(--glide) infinite; }
.lan-btn.live::before { content: ''; position: absolute; inset: 3px; border-radius: 50%; background: radial-gradient(closest-side, color-mix(in srgb, var(--ok) 34%, transparent), transparent); pointer-events: none; animation: langlow 3.2s var(--glide) infinite; }
.lan-wave { position: absolute; inset: 4px; border-radius: 50%; border: 1.5px solid currentColor; opacity: 0; pointer-events: none; animation: lanring 3.2s var(--flow) infinite; }
@keyframes lanbeat { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.09); } }
@keyframes langlow { 0%, 100% { opacity: 0.35; transform: scale(0.82); } 50% { opacity: 1; transform: scale(1.18); } }
@keyframes lanring { 0% { transform: scale(0.55); opacity: 0.6; } 80%, 100% { transform: scale(1.5); opacity: 0; } }
.hero-wait { color: var(--text); }
.hero-wait .hero-art { cursor: default; box-shadow: none; background: color-mix(in srgb, var(--text) 8%, transparent); }
.rail-wait { display: flex; gap: 14px; overflow: hidden; padding: 10px 0 16px; }

.hero { position: relative; height: clamp(400px, 57vh, 620px); margin: calc(-1 * (var(--bar) + 48px)) calc(-1 * var(--pad)) 0; color: #fff; }
.hero-bg { position: absolute; inset: -90px; background-size: cover; background-position: center 28%; opacity: 0; transition: opacity 1500ms var(--glide); animation: heroflow 34s var(--glide) infinite alternate; will-change: transform, opacity; }
.hero-bg.raw { filter: blur(46px) saturate(140%) brightness(0.8); }
.hero-bg.on { opacity: 1; }
.hero-bg:not(.on):not(.was) { visibility: hidden; }
/* 几张虚化的大图只有眼下亮着的那一张在缓缓流动，其余的停着；点开片子盖住首页的时候全都停下，下面的进度条也不再走 */
.hero-bg:not(.on), .has-overlay .hero-bg { animation-play-state: paused; }
:root.calm .hero-bg, :root.calm .pg.on i { animation: none; }
.has-overlay .pg.on i { animation-play-state: paused; }
/* 手点的换片：和别处换界面一个快慢 */
.hero.quick .herotxt-enter-active { transition: opacity var(--t-view) var(--fade), transform var(--t-rise) var(--flow); }
.hero.quick .herotxt-leave-active { transition-duration: 90ms; }
.hero.quick .heroart-enter-active { transition: opacity var(--t-view) var(--fade), transform var(--t-rise) var(--flow); }
.hero.quick .heroart-leave-active { transition: opacity var(--t-view) var(--fade), transform var(--t-view) var(--fade); }
.hero.quick .hero-bg { transition-duration: 420ms; }
@keyframes heroflow { from { transform: translate3d(-2%, -1%, 0) scale(1.02); } to { transform: translate3d(3%, 2%, 0) scale(1.14); } }
.hero-shade { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0, 0, 0, 0.42), rgba(0, 0, 0, 0) 30%), linear-gradient(90deg, rgba(0, 0, 0, 0.42), rgba(0, 0, 0, 0) 62%); }
/* 大图下沿渐隐，和页面背后的流光接上，不留一条硬边；浅色主题下保留一条暗边，白字才看得清 */
.hero-back { position: absolute; inset: 0; overflow: hidden; -webkit-mask-image: linear-gradient(#000 64%, transparent); mask-image: linear-gradient(#000 64%, transparent); }
:root[data-theme="light"] .hero-back { -webkit-mask-image: none; mask-image: none; }
:root[data-theme="light"] .hero-shade { background: linear-gradient(180deg, rgba(0, 0, 0, 0.42), rgba(0, 0, 0, 0) 30%), linear-gradient(90deg, rgba(0, 0, 0, 0.42), rgba(0, 0, 0, 0) 62%), linear-gradient(0deg, rgba(0, 0, 0, 0.55), rgba(0, 0, 0, 0) 44%); }
.hero-main { position: absolute; left: var(--pad); bottom: 58px; width: min(54%, 660px); }
.hero-title { font: 800 clamp(34px, 4.6vw, 62px)/1.1 var(--display); letter-spacing: -0.02em; padding-bottom: 0.08em; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.hero-meta { display: flex; align-items: center; gap: 12px; margin: 14px 0 24px; font-size: 14.5px; font-weight: 500; color: rgba(255, 255, 255, 0.84); }
.hero-btns { gap: 12px; }
.hero-btns .btn { height: 46px; padding: 0 28px; font-size: 16px; }
.hero-btns .btn.primary { background: #fff; color: #000; }
.hero-btns .btn.primary:hover { background: rgba(255, 255, 255, 0.86); }
.hero-art { position: absolute; right: calc(var(--pad) + 4vw); bottom: 46px; height: 66%; aspect-ratio: 2 / 3; border-radius: var(--r); overflow: hidden; cursor: pointer; background: #1c1c1e; box-shadow: 0 34px 90px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(255, 255, 255, 0.14); transform: perspective(1100px) rotateX(var(--rx, 0)) rotateY(var(--ry, 0)); transition: transform var(--t) var(--out); }
.hero-art:hover { transform: perspective(1100px) rotateX(var(--rx, 0)) rotateY(var(--ry, 0)) scale(1.025); transition-duration: 140ms; }
.hero-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
.hero-pager { position: absolute; left: var(--pad); bottom: 24px; display: flex; gap: 6px; }
.pg { position: relative; width: 22px; height: 3px; padding: 0; border: 0; border-radius: 3px; overflow: hidden; background: rgba(255, 255, 255, 0.32); cursor: pointer; transition: width var(--t) var(--spring), background var(--t-fast); }
.pg::before { content: ''; position: absolute; inset: -10px 0; }
.pg:hover { background: rgba(255, 255, 255, 0.55); }
.pg.on { width: 44px; }
.pg i { position: absolute; inset: 0; background: #fff; transform-origin: left; transform: scaleX(0); }
.pg.on i { animation: pgfill 8s linear forwards; }
.hero.hold .pg.on i { animation-play-state: paused; }
@keyframes pgfill { to { transform: scaleX(1); } }
.herotxt-enter-active { transition: opacity 700ms var(--flow), transform 900ms var(--flow); }
.herotxt-leave-active { transition: opacity 260ms var(--flow); }
.herotxt-enter-from { opacity: 0; transform: translateY(14px); }
.herotxt-leave-to { opacity: 0; }
.heroart-enter-active, .heroart-leave-active { transition: opacity 1100ms var(--flow), translate 1100ms var(--flow); }
.heroart-enter-from { opacity: 0; translate: 26px 0; }
.heroart-leave-to { opacity: 0; translate: -18px 0; }

.filters { display: flex; flex-direction: column; gap: 10px; padding: 18px 0 4px; }
.filters .frow { display: flex; align-items: flex-start; gap: 14px; }
.filters .flabel { flex: none; width: 34px; line-height: 30px; font-size: 13px; color: var(--text-3); }
.filters .chips { display: flex; flex-wrap: wrap; gap: 7px; }
.hero-prog { width: min(360px, 80%); height: 3px; border-radius: 3px; background: rgba(255, 255, 255, 0.26); overflow: hidden; margin: -10px 0 22px; }
.hero-prog i { display: block; height: 100%; background: #fff; border-radius: 3px; }
.building { display: flex; align-items: center; gap: 10px; color: var(--text-2); font-size: 13.5px; }
.rail-card { width: 150px; flex: none; }
.year-input { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 4px 0 10px; border-radius: 15px; background: var(--g-fill-thin); box-shadow: inset 0 0 0 1px var(--line); color: var(--text-2); transition: box-shadow var(--t) var(--flow); }
.year-input:focus-within { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 46%, transparent); color: var(--text); }
.year-input.bad { box-shadow: inset 0 0 0 1px var(--danger); }
.year-input svg { width: 13px; height: 13px; flex: none; opacity: 0.7; }
.year-input input { width: 62px; border: 0; outline: 0; background: none; color: var(--text); font: inherit; font-size: 13px; }
.year-input input::placeholder { color: var(--text-3); }
.year-input .go { height: 22px; padding: 0 9px; border: 0; border-radius: 11px; background: var(--accent); color: var(--on-accent); font: inherit; font-size: 12px; cursor: pointer; }
.chip.custom { display: inline-flex; align-items: center; gap: 4px; }
.chip.custom svg { width: 11px; height: 11px; }
.lib-head .mode { margin-right: 6px; }
.mark.can { gap: 3px; padding: 0 7px 0 5px; background: linear-gradient(180deg, rgba(255, 255, 255, 0.26), rgba(255, 255, 255, 0.12)), rgba(18, 18, 20, 0.5); box-shadow: inset 0 0 0 0.5px rgba(255, 255, 255, 0.34); font-weight: 500; letter-spacing: 0.02em; }
.mark.can svg { width: 9px; height: 9px; }
.vcard.busy { pointer-events: none; }

.sec-head { display: flex; align-items: center; gap: 14px; margin: 28px 0 4px; }
.hot + .empty, .hot, .home-rails + .empty { margin-bottom: 6px; }

.tail { display: grid; place-items: center; height: 70px; color: var(--text-3); }
@media (max-width: 1100px) { .hero-art { right: var(--pad); } }
/* 手机横过来：屏幕很矮，大图别把一整屏都占了 */
@media (max-height: 520px) {
  .hero { height: max(280px, 82vh); }
  .hero-art { height: 50%; bottom: 40px; }
  .hero-main { bottom: 44px; }
  .hero-title { font-size: 32px; }
  .hero-meta { margin: 8px 0 14px; }
}
/* 手机竖屏：版式和电脑上一样（上面是站点和类型，接着大图、检索、两栏榜单、片库），尺寸按窄屏收一收 */
@media (max-width: 720px) {
  .subbar { gap: 6px; height: calc(var(--bar) + 44px); padding-bottom: 6px; }
  .site-btn { font-size: 16px; max-width: 36vw; }
  .vr { margin: 0 1px; }
  .hero { height: 430px; }
  .hero-main { bottom: 50px; width: auto; right: calc(var(--pad) + 118px + 14px); }
  .hero-title { font-size: 25px; line-height: 1.16; -webkit-line-clamp: 3; }
  .hero-meta { flex-wrap: wrap; gap: 4px 10px; margin: 10px 0 16px; font-size: 13px; }
  .hero-btns .btn { height: 42px; padding: 0 22px; font-size: 15px; }
  .hero-art { right: var(--pad); bottom: 50px; width: 118px; height: auto; border-radius: var(--r-sm); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.14); }
  .hero-pager { bottom: 22px; }
  .hero-prog { margin: -6px 0 16px; }
  /* 检索：每一行排成一条可以横着划的，不往下折 */
  .filters { gap: 8px; padding: 14px 0 2px; }
  .filters .frow { align-items: center; gap: 8px; margin-right: calc(-1 * var(--pad)); }
  .filters .flabel { width: 28px; line-height: 28px; }
  .filters .chips { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding-right: var(--pad); }
  .filters .chips::-webkit-scrollbar { display: none; }
  .filters .chips > * { flex: none; }
  .rail-card { width: 112px; }
  .rail-wait { gap: 10px; padding: 8px 0 12px; }
  .sec-head { flex-wrap: wrap; gap: 4px 10px; margin: 22px 0 2px; }
  .sec-head .faint { font-size: 12.5px; }
  .lib-head { margin-bottom: 12px !important; }
  .lib-head .mode { margin-right: 2px; }
}
</style>
