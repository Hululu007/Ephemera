'use strict';
// 剧集博物馆：本机存着一份不依赖你的源的影视资料库（片名、海报、年份、地区、题材、主创），从新到旧。
// 做法是「先把所有的片子存进来，之后有新的再自动补」：
//   建库  从今年往回一直到 1900 年，每一年的电视剧、电影、综艺、动画剧集、动画电影各取一整份（按热度的前五百部）；
//   加深  哪一年哪一类不止五百部，再按地区、按题材拆开取，直到取全；
//   更新  每小时同步一次各个平台的热榜，每三小时看一次今年的新片，每周把近两年的重新过一遍。
// 界面直接读本机的库，点开就有。首页的「最近新剧」「热播」也从这里出，参考的是豆瓣、360 影视、夸克、百度几家的榜单。
// 资料用豆瓣的选片接口（任何一年都能单独取），一直连不上时换 360 影视的列表接口。
//
// 这几年资料接口里混进了大量短剧（很多是 AI 生成的），所以每一条电视剧、动画剧集都要过一遍关：
// 标着「短片」的、片名里写着短剧的直接不收；其余的到详情里看单集片长，不到一刻钟的不要；
// 没有任何旁证（没评分、不在正规平台、不在更新）又验不出来的先不放。详见 judge() 和 shown()。
const fs = require('fs');
const readline = require('readline');
const http = require('./http');
const log = require('./log');
const fg = require('./fg');

const base = {
  db: process.env.EPHEMERA_MUSEUM_DOUBAN || 'https://m.douban.com/rexxar/api/v2',
  web: process.env.EPHEMERA_MUSEUM_DOUBAN_WEB || 'https://movie.douban.com',
  qh: process.env.EPHEMERA_MUSEUM_360 || 'https://api.web.360kan.com/v1',
  qk: process.env.EPHEMERA_MUSEUM_QUARK || 'https://quark.sm.cn/api/rest',
  bd: process.env.EPHEMERA_MUSEUM_BAIDU || 'https://opendata.baidu.com/api.php',
};
const REFERER = { db: 'https://movie.douban.com/', qh: 'https://www.360kan.com/' };
const GAP = Number(process.env.EPHEMERA_MUSEUM_GAP) || 1400; // 建好库以后，后台两次请求之间隔多久
const BUILD = Math.min(GAP, 650); // 建库的时候快一些：一小时左右把每一年都存进来
const FAST = Math.min(GAP, 220); // 界面正等着的时候
const QUICK = Math.min(GAP, 360); // 首页两栏要用的条目排队验的时候
const DAY = 86400000;
const HEAD_EVERY = 3 * 3600 * 1000; // 多久看一次今年有没有新片
const FEED_EVERY = 3600 * 1000; // 各个平台的热榜多久同步一次
const RECRAWL_EVERY = 7 * DAY; // 今年、去年的片单多久重新过一遍
const RECHECK = 10 * DAY; // 验不出来的隔多久再看一次（资料可能后来补上了）
const COUNT = 100; // 一页取多少
const CAP = 500; // 接口每一种条件最多给这么多：到了这个数说明还有，要拆细了再取
const FIRST_YEAR = Number(process.env.EPHEMERA_MUSEUM_FROM) || 1900;
const DAILY = 6000; // 库建好以后，后台一天最多发这么多请求
const RISK_FROM = 2021; // 短剧是这几年才泛滥的：这一年以后的电视剧、动画剧集都要验
const SHORT_NAME = /短剧|微短剧|竖屏|漫剧|动态漫|有声漫|AI(短|漫|真人)?剧/i;

let deps = null; // { file, legacy, send, norm, areaOf, genreHit, enabled(), has(e) }
const items = new Map();
const byYear = new Map(); // 年份 → { list, sorted }
const byName = new Map(); // 归一化的片名 → 条目（对别家榜单上的片名用）
let slices = {}; // 每一段片单翻到哪了（另有一个 __day 记当天发了多少请求）
let feeds = {}; // 榜单：名字 → { ids | names, at }
let provider = 'db';
let ready = false;
let loading = null;
let dirty = false;
let railsDirty = false;
let saveTimer = null;
let saving = false;
let saveGen = 0;
let changeTimer = null;
let timer = null;
let busy = false;
let fails = 0;
let pauseUntil = 0;
let lastError = '';
let want = []; // 界面正等着的那几段，优先翻
let focus = null; // 界面正在看的条件：对得上的条目优先验
let burst = 0;
let added = 0;
let turn = 0;
let vq = null; // 排着队等验的条目
let vqAt = 0;
let cand = null; // 首页两栏的候选（各家榜单上的条目）
let detailFails = 0;
let detailFailAt = 0;
const missing = new Map(); // 别家榜单上有、库里还没有的片名 → 什么时候找过

const YEAR = () => new Date().getFullYear();
const pad2 = (n) => String(n).padStart(2, '0');
const dayStr = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const HEADERS = () => ({ 'User-Agent': http.CHROME_UA, Referer: REFERER.db, Accept: 'application/json, text/plain, */*' });

// ---------- 片单怎么分段 ----------
const SHAPES = {
  tv: { kind: 'tv', category: '', format: '电视剧', type: 'tv' },
  movie: { kind: 'movie', category: '', format: '', type: 'movie' },
  variety: { kind: 'tv', category: '', format: '综艺', type: 'variety' },
  atv: { kind: 'tv', category: '动画', format: '电视剧', type: 'anime' },
  amv: { kind: 'movie', category: '动画', format: '', type: 'anime' },
};
const SHAPE_KEYS = Object.keys(SHAPES);
const TYPE_SHAPES = { tv: ['tv'], movie: ['movie'], variety: ['variety'], anime: ['atv', 'amv'] };
const REGIONS = ['中国大陆', '美国', '日本', '韩国', '中国香港', '中国台湾', '英国', '法国', '德国', '泰国', '印度', '意大利', '西班牙', '俄罗斯', '加拿大', '澳大利亚', '爱尔兰', '瑞典', '巴西', '丹麦'];
const GENRES = ['剧情', '喜剧', '爱情', '动作', '科幻', '悬疑', '犯罪', '惊悚', '冒险', '奇幻', '恐怖', '历史', '战争', '传记', '音乐', '歌舞', '武侠', '古装', '家庭', '纪录片', '运动', '西部', '灾难', '同性', '儿童', '真人秀', '脱口秀'];
const AREA_REGIONS = { cn: ['中国大陆'], jp: ['日本'], kr: ['韩国'], hmt: ['中国香港', '中国台湾', '中国澳门'], west: ['美国', '英国', '法国', '德国', '意大利', '西班牙', '俄罗斯', '加拿大', '澳大利亚', '爱尔兰', '瑞典', '丹麦'], other: ['泰国', '印度', '巴西'] };
const QH_CAT = { tv: 2, movie: 1, variety: 3, anime: 4 };

/** 年份条件：'2024'、'2000-2009'，或者 'older' 加 before（某一年以前） */
function yearRange(f) {
  const y = String(f.year || '');
  if (y === 'older') return [1, (f.before || 1) - 1];
  const m = /^(\d{4})(?:\s*-\s*(\d{4}))?$/.exec(y);
  return m ? [+m[1], +(m[2] || m[1])] : [0, 9999];
}

const S = (key) => slices[key] || (slices[key] = { next: 0, done: 0 });
const G = (key) => slices[key]; // 只看不建
const keyOf = (shape, year, region, genre) => [shape, year, region || '', genre || ''].join('|');
// 今年的按近期热度排（正在播的在前），往年按综合排序
const sortOf = (year) => (+year === YEAR() ? 'U' : '');

// ---------- 取数据 ----------
/**
 * 资料接口里的一条 → 库里用的样子。「2025 / 中国大陆 / 剧情 悬疑 / 导演 / 主演」这一行里拆出年份、地区、题材、主创。
 * 顺手把几样旁证记下来：
 *   short  题材里标着「短片」（短剧、AI 漫剧绝大多数带这个标记）
 *   trust  在正规平台上架、正在更新、有不少人评分、或者拿过榜单——短剧基本不会有这些
 *   aired  已经播了（有人评分、有「更新至几集」、平台上架日期已过）
 */
function dbItem(x) {
  const parts = String(x.card_subtitle || '').split(' / ').map((t) => t.trim());
  const rate = x.rating && x.rating.value ? Number(x.rating.value).toFixed(1) : '';
  const rc = (x.rating && Number(x.rating.count)) || 0;
  const why = String(x.null_rating_reason || '');
  const pic = (x.pic && (x.pic.normal || x.pic.large)) || (x.cover && x.cover.url) || '';
  const genres = (parts[2] || '').split(/\s+/).filter(Boolean);
  const online = x.playable_date ? String(x.playable_date).slice(0, 10) : '';
  return {
    id: 'db' + x.id, name: String(x.title), pic, movie: x.type === 'movie',
    year: +(x.year || (/\d{4}/.exec(parts[0] || '') || [0])[0]) || 0, area: (parts[1] || '').split(/\s+/)[0] || '', genres: genres.slice(0, 5),
    cast: [parts[3], parts[4]].filter(Boolean).join(' ').slice(0, 64), rate,
    eps: String(x.episodes_info || '').slice(0, 20),
    short: genres.includes('短片'),
    trust: x.vendor_count > 0 || !!x.has_linewatch || !!x.episodes_info || rc >= 1000 || (Array.isArray(x.honor_infos) && x.honor_infos.length > 0),
    aired: !!rate || rc > 0 || !!x.episodes_info || (!!online && online <= dayStr()) || /暂无评分/.test(why), unaired: /尚未/.test(why),
  };
}

async function dbFetch(job) {
  const sh = SHAPES[job.shape];
  const selected = { 类型: job.genre || sh.category };
  if (sh.format) selected['形式'] = sh.format;
  if (job.region) selected['地区'] = job.region;
  const tags = [];
  if (job.genre) tags.push(job.genre);
  if (sh.category) tags.push(sh.category); else if (sh.format) tags.push(sh.format);
  if (job.region) tags.push(job.region);
  if (job.tag) tags.push(job.tag);
  const q = new URLSearchParams({ refresh: '0', start: String(job.start), count: String(job.count || COUNT), selected_categories: JSON.stringify(selected), uncollect: 'false', score_range: job.score || '0,10', tags: tags.join(',') });
  if (job.sort) q.append('sort', job.sort);
  const r = await http.text(`${base.db}/${sh.kind}/recommend?${q}`, { headers: HEADERS(), timeout: 20000 });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  const j = JSON.parse(r.text);
  if (!j || !Array.isArray(j.items)) throw new Error('返回的内容不对');
  const list = j.items.filter((x) => x && (x.type === 'movie' || x.type === 'tv') && x.title).map(dbItem);
  return { list, raw: j.items.length };
}

// 360 的「更新到第几集」有时只是一个数字：剧集、动画补成一句话，别的写法里带「集」「期」的原样用，其余不要
const qhEps = (v, shape) => { const t = String(v || '').trim(); return /^\d{1,4}$/.test(t) ? ((shape === 'tv' || shape === 'anime') ? `更新至${t}集` : '') : /[集期]/.test(t) ? t.slice(0, 20) : ''; };

async function qhFetch(job) {
  const q = new URLSearchParams({ catid: String(QH_CAT[job.shape]), rank: job.rank || 'ranklatest', cat: '', year: '', area: '', act: '', size: '35', pageno: String(Math.floor(job.start / 35) + 1), callback: '' });
  const r = await http.text(`${base.qh}/filter/list?${q}`, { headers: { 'User-Agent': http.CHROME_UA, Referer: REFERER.qh }, timeout: 12000 });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  const j = JSON.parse(r.text);
  const movies = j && j.data && Array.isArray(j.data.movies) ? j.data.movies : null;
  if (!movies) throw new Error('返回的内容不对');
  const list = movies.filter((x) => x && x.title).map((x) => {
    const cover = String(x.cdncover || x.cover || '');
    return { id: 'qh' + QH_CAT[job.shape] + '_' + x.id, name: String(x.title), pic: cover.startsWith('//') ? 'https:' + cover : cover, year: +(/\d{4}/.exec(String(x.pubdate || '')) || [0])[0] || 0, date: (/\d{4}-\d{2}-\d{2}/.exec(String(x.pubdate || '')) || [''])[0], area: '', genres: [], cast: Array.isArray(x.actor) ? x.actor.join(' ').slice(0, 64) : '', aired: true, trust: true, eps: qhEps(x.upinfo, job.shape), rate: x.doubanscore ? String(x.doubanscore) : '' };
  });
  return { list, raw: movies.length, total: Number(j.data.total) || 0 };
}

// ---------- 各个平台的榜单 ----------
// 豆瓣自己的：近期热门榜（电视剧、电影、综艺、动画）和电影「最新」榜，榜单上直接是库里的条目
const FEEDS = [
  { key: 'hot|tv', type: 'tv', kind: 'tv', category: 'tv', sub: 'tv', alt: 'tv_hot' },
  { key: 'hot|movie', type: 'movie', kind: 'movie', category: '热门', sub: '全部' },
  { key: 'hot|variety', type: 'variety', kind: 'tv', category: 'show', sub: 'show', alt: 'tv_variety_show' },
  { key: 'hot|anime', type: 'anime', kind: 'tv', category: 'tv', sub: 'tv_animation' },
  { key: 'new|movie', type: 'movie', kind: 'movie', category: '最新', sub: '全部' },
  // 热播要国产、日、韩、欧美各占四分之一：这四个地区的剧集、电影热门榜各取一份
  { key: 'hot|tv|cn', type: 'tv', kind: 'tv', category: 'tv', sub: 'tv_domestic' },
  { key: 'hot|tv|jp', type: 'tv', kind: 'tv', category: 'tv', sub: 'tv_japanese' },
  { key: 'hot|tv|kr', type: 'tv', kind: 'tv', category: 'tv', sub: 'tv_korean' },
  { key: 'hot|tv|west', type: 'tv', kind: 'tv', category: 'tv', sub: 'tv_american' },
  { key: 'hot|movie|cn', type: 'movie', kind: 'movie', category: '热门', sub: '华语' },
  { key: 'hot|movie|jp', type: 'movie', kind: 'movie', category: '热门', sub: '日本' },
  { key: 'hot|movie|kr', type: 'movie', kind: 'movie', category: '热门', sub: '韩国' },
  { key: 'hot|movie|west', type: 'movie', kind: 'movie', category: '热门', sub: '欧美' },
];
const QH_FEEDS = Object.keys(QH_CAT).flatMap((t) => [{ key: 'hot|' + t, type: t, shape: t, rank: 'rankhot' }, { key: 'new|' + t, type: t, shape: t, rank: 'ranklatest' }]);
// 别家的：只拿片名（和年份、上线日期），回到库里对上条目再用。hot 是热度榜，否则是新上线的
const TYPES = ['tv', 'movie', 'variety', 'anime'];
const QK_CHANNEL = { tv: '电视剧', movie: '电影', variety: '综艺', anime: '动漫' };
const XFEEDS = [].concat(
  TYPES.map((t) => ({ key: 'x|qh|' + t, src: 'qh', type: t, rank: 'rankhot', hot: true })),
  TYPES.map((t) => ({ key: 'x|qhn|' + t, src: 'qh', type: t, rank: 'ranklatest', hot: false })),
  TYPES.map((t) => ({ key: 'x|qk|' + t, src: 'qk', type: t, rankType: '最热', hot: true })),
  TYPES.map((t) => ({ key: 'x|qkn|' + t, src: 'qk', type: t, rankType: '最新', hot: false })),
  [{ key: 'x|bd|tv', src: 'bd', type: 'tv', word: '电视剧', hot: true }, { key: 'x|bd|movie', src: 'bd', type: 'movie', word: '电影', hot: true }],
);
// 首页两栏会用到的豆瓣榜单（今年的片单开头那两份也算）
const RAIL_KEYS = ['hot|tv', 'hot|tv|cn', 'hot|tv|jp', 'hot|tv|kr', 'hot|tv|west', 'R|tv', 'hot|anime', 'R|atv', 'U|tv', 'U|atv', 'hot|movie', 'hot|movie|cn', 'hot|movie|jp', 'hot|movie|kr', 'hot|movie|west', 'new|movie', 'hot|variety', 'R|movie', 'R|variety', 'R|amv', 'R|tv|last', 'R|atv|last'];
// 热播里的四个地区，和各类内容的分量（以剧集为主，电影、动画、综艺也有）
const HOT_REGIONS = ['cn', 'jp', 'kr', 'west'];
const HOT_WEIGHT = { tv: 1, movie: 0.7, anime: 0.7, variety: 0.6 };
const regionOf = (e) => (/^中国/.test(e.at || '') ? 'cn' : e.a === 'jp' || e.a === 'kr' || e.a === 'west' ? e.a : '');

async function feedFetch(fd) {
  if (fd.rank) return (await qhFetch({ shape: fd.shape, rank: fd.rank, start: 0 })).list;
  const pick = (arr) => (Array.isArray(arr) ? arr.filter((x) => x && x.id && x.title && (!x.type || x.type === 'movie' || x.type === 'tv')).map(dbItem) : null);
  let err;
  try {
    const q = new URLSearchParams({ start: '0', limit: '50', category: fd.category, type: fd.sub });
    const r = await http.text(`${base.db}/subject/recent_hot/${fd.kind}?${q}`, { headers: HEADERS(), timeout: 12000 });
    if (r.code >= 400) throw new Error('HTTP ' + r.code);
    const list = pick(JSON.parse(r.text).items);
    if (list && list.length) return list;
    throw new Error('返回的内容不对');
  } catch (e) { err = e; }
  if (!fd.alt) throw err;
  // 换一份同样意思的榜单再试
  const r = await http.text(`${base.db}/subject_collection/${fd.alt}/items?start=0&count=50`, { headers: HEADERS(), timeout: 12000 });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  const list = pick(JSON.parse(r.text).subject_collection_items);
  if (!list || !list.length) throw err;
  return list;
}

/** 别家的榜单：返回 [片名, 年份, 上线日期] */
async function xFetch(fd) {
  const dateOf = (s) => (/\d{4}-\d{2}-\d{2}/.exec(String(s || '')) || [''])[0];
  if (fd.src === 'qh') return (await qhFetch({ shape: fd.type, rank: fd.rank, start: 0 })).list.map((x) => [x.name, x.year, x.date]);
  if (fd.src === 'qk') {
    const q = new URLSearchParams({ method: 'yingshi_list.getData', q: 'default', hit: '40', fi_channel: QK_CHANNEL[fd.type], vendor: '100002', belong: 'other', start: '1', fi_rank_type: fd.rankType, fi_cate: '全部', fi_area: '全部', fi_year: '全部', second_tag: 'true', _: String(Math.floor(Date.now() / 1000)) });
    const r = await http.text(`${base.qk}?${q}`, { headers: { 'User-Agent': http.CHROME_UA }, timeout: 12000 });
    if (r.code >= 400) throw new Error('HTTP ' + r.code);
    const list = JSON.parse(r.text).item;
    if (!Array.isArray(list)) throw new Error('返回的内容不对');
    return list.filter((x) => x && x.title).map((x) => [String(x.title), +x.year || 0, dateOf(x.pub_date)]);
  }
  const q = new URLSearchParams({ resource_id: '51274', ks_from: 'aladdin', new_need_di: '1', from_mid: '1', sort_type: '1', query: fd.word + '排行榜', tn: 'wisexmlnew', dsp: 'iphone', format: 'json', ie: 'utf-8', oe: 'utf-8', q_ext: '{"query_key":3,"is_person_related":0,"video_type_list":[]}', sort_key: '1', stat0: fd.word, stat1: '全部', stat2: '全部', stat3: '全部', rn: '40', pn: '0', trigger_srcid: '51251' });
  const r = await http.text(`${base.bd}?${q}`, { headers: { 'User-Agent': http.CHROME_UA }, timeout: 12000 });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  const j = JSON.parse(r.text);
  const list = j && j.Result && j.Result[0] && j.Result[0].DisplayData && j.Result[0].DisplayData.resultData && j.Result[0].DisplayData.resultData.tplData && j.Result[0].DisplayData.resultData.tplData.result && j.Result[0].DisplayData.resultData.tplData.result.result;
  if (!Array.isArray(list)) throw new Error('返回的内容不对');
  return list.filter((x) => x && x.ename).map((x) => [String(x.ename).replace(/:/g, '：'), 0, '']);
}

function setFeed(key, val) {
  const old = feeds[key];
  const sig = (f) => (f ? JSON.stringify(f.ids || f.names) : '');
  if (sig(old) !== sig(val)) { railsDirty = true; cand = null; }
  feeds[key] = Object.assign(val, { at: Date.now() });
  dirty = true;
  if (railsDirty) notify();
}

// ---------- 是不是短剧 ----------
/** 要验的那一类：这几年的电视剧、动画剧集（电影、综艺里的短片已经靠标记挡掉了） */
const risky = (e) => !e.m && (e.t === 'tv' || e.t === 'anime') && e.y >= RISK_FROM && e.id.startsWith('db');
/** 详情接口眼下用不了（连着失败了几次）：一小时内不再去验，先按旁证放行 */
const detailOff = () => detailFails >= 4 && Date.now() - detailFailAt < 3600000;
/** 上首页的条件：电视剧、动画剧集要验过不是短剧（详情接口用不了的时候退一步，有旁证的先放） */
const real = (e) => e.v !== 2 && (!risky(e) || e.v === 1 || (detailOff() && !e.v && e.tr === 1));

/**
 * 这一条能不能拿出来给人看。
 *   v: 1 验过了是正经剧集，2 是短剧（或标着短片），3 验不出来
 *   s: 1 已经播了，2 还没播
 */
function shown(e) {
  if (e.v === 2 || e.s === 2) return false; // 短剧不要；还没播的不算「有过的影视」
  if (!e.id.startsWith('db')) return true; // 360 的片单都是平台上架的内容
  if (risky(e)) return e.v === 1 || (!e.v && e.tr === 1); // 验过的；还没轮到验的，有旁证才先放
  if (e.y >= YEAR() - 1) return e.s === 1 || e.tr === 1; // 这两年的电影、综艺：看得出已经上映、播出的才放
  return true;
}

const minutesOf = (s) => { const t = String(s || ''); const h = /(\d+)\s*小时/.exec(t); const m = /(\d+)\s*分/.exec(t); const n = (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0); return n || (/^\d+$/.test(t.trim()) ? +t : 0); };

/** 看详情判断：1 正经剧集，2 短剧，3 看不出来 */
function judge(e, d) {
  const genres = Array.isArray(d.genres) ? d.genres : [];
  if (genres.includes('短片') || SHORT_NAME.test(String(d.title || ''))) return 2;
  const mins = (Array.isArray(d.durations) ? d.durations : []).map(minutesOf).filter((n) => n > 0);
  // 单集片长说了算：电视剧不到一刻钟的是短剧；动画放宽一些（几分钟一集的泡面番不算），三分钟以内的才当成 AI 漫剧
  if (mins.length) return Math.max(...mins) <= (genres.includes('动画') || e.t === 'anime' ? 3 : 15) ? 2 : 1;
  const eps = Number(d.episodes_count) || 0;
  const rc = (d.rating && Number(d.rating.count)) || 0;
  const onAir = d.vendor_count > 0 || !!d.episodes_info;
  if (eps >= 50 && !onAir && rc < 3000) return 2; // 没写片长、集数却很多、不在正规平台、也没什么人评分
  // 没写片长的：在正规平台上、或者已经有评分（短剧绝大多数是「暂无评分」），就认它是正经剧集
  if (onAir || rc >= 100 || (d.rating && d.rating.value > 0) || e.tr === 1) return 1;
  return 3;
}

/** 到详情里看一条：是不是短剧、哪天首播、播没播；榜单上找来的条目顺便把地区、题材、主创补上 */
async function runVerify(e) {
  try {
    const r = await http.text(`${base.db}/${e.m ? 'movie' : 'tv'}/${e.id.slice(2)}`, { headers: HEADERS(), timeout: 12000 });
    // 404 是条目没了，400 是这一条不给看（要登录的限制级内容）：都算看过了，不算接口出毛病
    const none = r.code === 404 || r.code === 400;
    if (!none && r.code >= 400) throw new Error('HTTP ' + r.code);
    const d = none ? null : JSON.parse(r.text);
    if (d && !d.title) throw new Error('返回的内容不对');
    detailFails = 0;
    e.v = d ? judge(e, d) : 3;
    e.vt = Date.now();
    e.vn = (e.vn || 0) + 1;
    delete e.vx;
    if (d) {
      const today = dayStr();
      const dates = (Array.isArray(d.pubdate) ? d.pubdate : []).map((s) => (/\d{4}-\d{2}-\d{2}/.exec(String(s)) || [])[0]).filter(Boolean).sort();
      // 剧集看最早的首播；电影各地上映有先有后（电影节往往早很多），看离现在最近的那一次
      const past = dates.filter((x) => x <= today);
      const when = e.m ? (past[past.length - 1] || dates[0]) : dates[0];
      if (when) e.d = when;
      if (d.is_released === false || /尚未/.test(String(d.null_rating_reason || '')) || (dates[0] && dates[0] > today)) e.s = 2; else if (d.is_released === true) e.s = 1;
      if (d.episodes_info) e.u = String(d.episodes_info).slice(0, 20);
      if (d.rating && d.rating.value) e.r = Number(d.rating.value).toFixed(1);
      if (d.vendor_count > 0) e.tr = 1;
      if (!e.at || !e.g) {
        const x = dbItem(d);
        if (!e.at && x.area) { e.at = x.area; e.a = deps.areaOf(x.area); }
        if (!e.g && x.genres.length) { e.g = x.genres.join(' '); if (x.genres.includes('动画') && e.t !== 'anime') e.t = 'anime'; }
        if (!e.c && x.cast) e.c = x.cast;
      }
    }
  } catch (err) {
    detailFails++;
    detailFailAt = Date.now();
    e.vx = Date.now(); // 这一条先放一放，别卡在它上面
    log.warn('博物馆', `《${e.n}》的详情没取到：${err.message}`);
    return;
  }
  dirty = true;
  railsDirty = true;
  saveSoon();
  notify();
}

// ---------- 首页两栏 ----------
/** 别家榜单上的片名在库里是哪一条：片名一样，类型、年份最对得上的 */
function resolve(name, year, type) {
  const list = byName.get(deps.norm(name));
  if (!list) return null;
  let best = null;
  let top = -1e9;
  for (const e of list) {
    if (e.v === 2) continue;
    const sc = (e.t === type ? 100 : 0) + (year ? -Math.abs(e.y - year) * 10 : e.y / 100);
    if (sc > top) { top = sc; best = e; }
  }
  return best && (!year || Math.abs(best.y - year) <= 2) ? best : null;
}

/** 各家榜单上的条目：[[条目, 类型, 是不是热度榜, 名次, 来源, 上线日期]]。别家榜单上有、库里没有的片名记到 missing 里，回头去找 */
function candidates() {
  if (cand) return cand;
  const out = [];
  if (provider === 'db') for (const k of RAIL_KEYS) {
    const f = feeds[k];
    if (!f || !f.ids) continue;
    const t = k.split('|')[1];
    const type = SHAPES[t] ? SHAPES[t].type : t;
    f.ids.forEach((id, i) => { const e = items.get(id); if (e) out.push([e, type, k.startsWith('hot|'), i, 'db', '']); });
  }
  else for (const fd of QH_FEEDS) { const f = feeds[fd.key]; if (f && f.ids) f.ids.forEach((id, i) => { const e = items.get(id); if (e) out.push([e, fd.type, fd.rank === 'rankhot', i, 'qh', e.d || '']); }); }
  for (const fd of XFEEDS) {
    const f = feeds[fd.key];
    if (!f || !f.names) continue;
    f.names.forEach(([n, y, d], i) => {
      const e = resolve(n, y, fd.type);
      if (e) out.push([e, fd.type, fd.hot, i, fd.src, d || '']);
      else if (provider === 'db' && i < 25 && !SHORT_NAME.test(n) && !missing.has(n)) missing.set(n, { y, type: fd.type, at: 0 });
    });
  }
  cand = out;
  return out;
}

/**
 * 首页的两栏。
 * 热播：几家平台的热度榜合起来排——每上一家的榜单按名次记分，上的榜越多、名次越靠前，排得越前；
 *       然后国产、日本、韩国、欧美轮着各出一部，各占四分之一（哪个地区不够了由别的补上）。
 * 最近新剧：几家榜单上出现过的片子里已经播了的，按首播（上线）日期从新到旧，各个类型穿插着排。
 */
function rails(limit = 36) {
  const y = YEAR();
  const today = dayStr();
  const cut = dayStr(Date.now() - 200 * DAY);
  // 资料里写着还没播的不算；看不出播没播的，你的源里已经有了才算
  const aired = (e) => e.s === 1 || (e.s !== 2 && !!deps.has && deps.has(e));
  const hot = new Map();
  const fresh = { tv: new Map(), movie: new Map(), variety: new Map(), anime: new Map() };
  for (const [e, type, isHot, rank, src, date] of candidates()) {
    if (!real(e) || e.s === 2) continue;
    const t = fresh[e.t] ? e.t : type;
    if (isHot) { const h = hot.get(e) || {}; h[src] = Math.max(h[src] || 0, 1 / (8 + rank)); hot.set(e, h); } // 同一家有几份榜单的，取名次最好的那一份
    // 上线日期：详情里的首播日期最准；没有的先用别家榜单给的
    const when = e.d || date;
    if (e.y >= y - 1 && aired(e) && (!when || (when >= cut && when <= today))) { const old = fresh[t].get(e); if (!old || (!old.when && when)) fresh[t].set(e, { when, rank: old ? old.rank : rank + (isHot ? 100 : 0) }); }
  }
  const freshBy = {};
  // 热播：先按分数排，再按地区分成四队轮着出；这四个地区以外的、看不出地区的排在最后补空
  const scored = [...hot.entries()].map(([e, by]) => [e, Object.values(by).reduce((a, b) => a + b, 0) * (HOT_WEIGHT[e.t] || 0.6)]).sort((a, b) => (b[1] - a[1]) || (a[0].h - b[0].h)).map((p) => p[0]);
  const teams = {};
  for (const r of HOT_REGIONS) teams[r] = [];
  const rest = [];
  for (const e of scored) (teams[regionOf(e)] || rest).push(e);
  const hotList = [];
  const per = Math.ceil(limit / HOT_REGIONS.length);
  for (let i = 0; i < per; i++) for (const r of HOT_REGIONS) if (i < teams[r].length && hotList.length < limit) hotList.push(teams[r][i]);
  // 哪个地区眼下凑不够四分之一（比如刚装好、条目还没验完）：剩下的位置按分数由别的补上
  if (hotList.length < limit) { const used = new Set(hotList); for (const e of scored) { if (hotList.length >= limit) break; if (!used.has(e)) hotList.push(e); } }
  for (const t of TYPES) {
    // 有日期的按日期从新到旧；没有日期的按榜单名次跟在后面
    freshBy[t] = [...fresh[t].entries()].sort((a, b) => (b[1].when || '').localeCompare(a[1].when || '') || (a[1].rank - b[1].rank)).map((p) => Object.assign(view(p[0]), { date: p[1].when || '' }));
  }
  const mix = (by, map) => {
    const order = ['tv', 'movie', 'tv', 'anime', 'tv', 'variety'];
    const out = []; const seen = new Set(); const at = {};
    for (let n = 0, idle = 0; out.length < limit && idle < order.length; n++) {
      const t = order[n % order.length]; const l = by[t];
      let i = at[t] || 0;
      while (i < l.length && seen.has(l[i].id)) i++;
      if (i < l.length) { seen.add(l[i].id); out.push(map(l[i])); i++; idle = 0; } else idle++;
      at[t] = i;
    }
    return out;
  };
  const times = Object.values(feeds).map((f) => f.at);
  return { fresh: mix(freshBy, (v) => v), hot: hotList.map(view), at: times.length ? Math.max(...times) : 0 };
}

// ---------- 入库 ----------
function notify() {
  if (!changeTimer) changeTimer = setTimeout(() => { changeTimer = null; const n = added; added = 0; const rails = railsDirty; railsDirty = false; deps.send('museum:changed', Object.assign(stats(), { added: n, rails })); }, 700);
}
function touch(e) {
  const b = byYear.get(e.y);
  if (b) b.sorted = false;
  dirty = true;
  saveSoon();
  notify();
}
function index(e) {
  items.set(e.id, e);
  let b = byYear.get(e.y);
  if (!b) byYear.set(e.y, b = { list: [], sorted: false });
  b.list.push(e);
  b.sorted = false;
  const l = byName.get(e.k);
  if (l) l.push(e); else byName.set(e.k, [e]);
}

// 海报地址绝大多数是同一种写法，只存编号，省一大半地方
const packPic = (u) => { const m = /^https:\/\/img(\d)\.doubanio\.com\/view\/photo\/s_ratio_poster\/public\/p(\d+)\.(jpg|webp)$/.exec(u || ''); return m ? '~' + m[1] + m[2] + (m[3] === 'webp' ? 'w' : '') : (u || ''); };
const unpackPic = (p) => (p && p[0] === '~' ? `https://img${p[1]}.doubanio.com/view/photo/s_ratio_poster/public/p${p.slice(2).replace(/w$/, '')}.${p.endsWith('w') ? 'webp' : 'jpg'}` : p || '');

/** rank 为空表示这一条是从榜单里看到的，不知道它在整年片单里排第几：不动已有的名次 */
function put(x, type, rank, fresh) {
  if (!x.year || x.year > YEAR() + 1) return;
  let e = items.get(x.id);
  if (x.short || SHORT_NAME.test(x.name)) { // 标着短片的、片名里写着短剧的：不收；已经收了的作废
    if (e && e.v !== 2) { e.v = 2; dirty = true; railsDirty = true; cand = null; }
    return;
  }
  const st = x.unaired ? 2 : x.aired ? 1 : 0; // 1 已经播了，2 还没播，0 看不出来
  const t = x.genres.includes('动画') ? 'anime' : (type === 'tv' && (x.genres.includes('真人秀') || x.genres.includes('脱口秀'))) ? 'variety' : type;
  if (!e) {
    e = { id: x.id, n: x.name, k: deps.norm(x.name), t, y: x.year, at: x.area, a: deps.areaOf(x.area), g: x.genres.join(' '), r: x.rate, p: packPic(x.pic), c: x.cast, h: rank == null ? 9000 : rank };
    if (x.movie) e.m = 1;
    if (x.trust) e.tr = 1;
    if (st) e.s = st;
    if (x.eps) e.u = x.eps;
    if (x.date) e.d = x.date;
    if (fresh) { e.nw = 1; e.ts = Date.now(); } // 库建好以后才冒出来的：新片，排在这一年的最前面
    index(e);
    added++;
    cand = null;
    touch(e);
    return;
  }
  let changed = false;
  if (rank != null && rank < e.h) { e.h = rank; changed = true; }
  if (x.rate && x.rate !== e.r) { e.r = x.rate; dirty = true; }
  if (!e.p && x.pic) { e.p = packPic(x.pic); dirty = true; }
  if (!e.at && x.area) { e.at = x.area; e.a = deps.areaOf(x.area); dirty = true; }
  if (!e.g && x.genres.length) { e.g = x.genres.join(' '); dirty = true; }
  if (!e.c && x.cast) { e.c = x.cast; dirty = true; }
  if (x.trust && !e.tr) { e.tr = 1; dirty = true; railsDirty = true; }
  if (st === 1 ? e.s !== 1 : (st === 2 && !e.s)) { e.s = st; dirty = true; railsDirty = true; }
  if (x.eps && x.eps !== e.u) { e.u = x.eps; dirty = true; }
  if (changed) touch(e);
}

// ---------- 后台：建库、加深、更新 ----------
const baseDone = (year) => SHAPE_KEYS.every((shape) => { const s = G(keyOf(shape, year)); return !!s && !!s.done; });
/** 建库走到哪了：每一年、每一类各算一段 */
function progress() {
  const from = YEAR();
  let done = 0;
  let year = from + 1;
  let whole = true;
  for (let y = from; y >= FIRST_YEAR; y--) {
    for (const shape of SHAPE_KEYS) { const s = G(keyOf(shape, y)); if (s && s.done) done++; else whole = false; }
    if (whole) year = y;
  }
  return { done, total: (from - FIRST_YEAR + 1) * SHAPE_KEYS.length, year };
}
let built = false; // 每一年都存进来了没有（算一次要扫六百多段，建好以后就不用再算了）
const building = () => { if (!built) { const p = progress(); built = p.done >= p.total; } return !built; };

/** 接下来干什么。顺序：各家榜单 → 今年的新片 → 界面正等着的 → 建库（从今年往回一年一年存） → 加深（不止五百部的按地区、题材拆开取） → 每周把近两年的重新过一遍 */
function nextJob() {
  const now = Date.now();
  const feedList = provider === 'qh' ? QH_FEEDS : FEEDS;
  for (const fd of feedList) { const s = S('feed|' + fd.key); if (now - (s.done || 0) > FEED_EVERY) return { feed: fd, s, urgent: true }; }
  for (const fd of XFEEDS) { if (provider === 'qh' && fd.src === 'qh') continue; const s = S('feed|' + fd.key); if (now - (s.done || 0) > FEED_EVERY) return { xfeed: fd, s, urgent: true }; }
  if (provider === 'qh') {
    for (const shape of Object.keys(QH_CAT)) { const s = S('qh|' + shape); if (!s.done || now - s.done > RECRAWL_EVERY) { if (s.done) { s.done = 0; s.next = 0; } return { shape, tag: '', region: '', sort: '', start: s.next, s, type: shape, fetch: qhFetch, cap: 35 * 120 }; } }
    return null;
  }
  const y = YEAR();
  // 今年的片单开头：按近期热度的（正在播的都在里面），和「有评分的、按首播时间」的（刚播完、刚有口碑的新片）
  for (const shape of SHAPE_KEYS) {
    for (const sort of ['R', 'U']) {
      const s = S('head|' + shape + '|' + sort);
      if (now - (s.done || 0) > HEAD_EVERY || !feeds[sort + '|' + shape]) return { head: sort + '|' + shape, shape, tag: String(y), sort, score: sort === 'R' ? '1,10' : '', count: 50, start: 0, s, fetch: dbFetch, urgent: true };
    }
  }
  // 年初今年的片单还很短：把去年按首播时间排的也看一眼，「最近新剧」才不至于空着
  if (new Date().getMonth() < 3) for (const shape of SHAPE_KEYS) {
    const s = S('head|' + shape + '|R|last');
    if (now - (s.done || 0) > HEAD_EVERY || !feeds['R|' + shape + '|last']) return { head: 'R|' + shape + '|last', shape, tag: String(y - 1), sort: 'R', score: '1,10', count: 50, start: 0, s, fetch: dbFetch, urgent: true };
  }
  const slice = (shape, year, region, genre, extra) => { const s = S(keyOf(shape, year, region, genre)); return Object.assign({ shape, tag: String(year), region: region || '', genre: genre || '', sort: sortOf(year), start: s.next, s, fetch: dbFetch }, extra); };
  while (want.length) {
    const w = want[0];
    const s = G(keyOf(w.shape, w.year, w.region, w.genre));
    if (!s || !s.done) return slice(w.shape, w.year, w.region, w.genre || '', { wanted: true });
    want.shift();
  }
  // 建库：一年一年往回，每一类取满（最多五百部）
  for (let yr = y; yr >= FIRST_YEAR; yr--) for (const shape of SHAPE_KEYS) { const s = G(keyOf(shape, yr)); if (!s || !s.done) return slice(shape, yr); }
  // 加深：这一年这一类不止五百部的，按地区拆开；某个地区还是不止五百部的，再按题材拆开
  for (let yr = y; yr >= FIRST_YEAR; yr--) for (const shape of SHAPE_KEYS) {
    if (!(G(keyOf(shape, yr)) || {}).capped) continue;
    for (const region of REGIONS) { const s = G(keyOf(shape, yr, region)); if (!s || !s.done) return slice(shape, yr, region, '', { deep: true }); }
  }
  for (let yr = y; yr >= FIRST_YEAR; yr--) for (const shape of ['tv', 'movie', 'variety']) {
    if (!(G(keyOf(shape, yr)) || {}).capped) continue;
    for (const region of REGIONS) {
      if (!(G(keyOf(shape, yr, region)) || {}).capped) continue;
      for (const genre of GENRES) { const s = G(keyOf(shape, yr, region, genre)); if (!s || !s.done) return slice(shape, yr, region, genre, { deep: true }); }
    }
  }
  for (const yr of [y, y - 1]) for (const shape of SHAPE_KEYS) {
    const s = G(keyOf(shape, yr));
    if (s && s.done && now - s.done > RECRAWL_EVERY) { s.done = 0; s.next = 0; return slice(shape, yr); }
  }
  return null;
}

/** 等着验的条目里，哪一条先来。railsOnly：只要首页两栏马上要用的 */
function nextVerify(railsOnly) {
  if (provider !== 'db' || detailOff()) return null;
  const now = Date.now();
  const stuck = (e) => e.vx && now - e.vx < 600000;
  const due = (e) => risky(e) && !stuck(e) && (!e.v || (e.v === 3 && now - (e.vt || 0) > RECHECK && (e.vn || 0) < 3));
  // 榜单上的：要验是不是短剧的、还没有首播日期的（好排进「最近新剧」）。名次靠前的先来
  let best = null;
  for (const c of candidates()) {
    const e = c[0];
    if (!e.id.startsWith('db') || stuck(e)) continue;
    const need = due(e) || (!e.d && !e.vn && e.y >= YEAR() - 1) || (risky(e) && e.v === 1 && !e.d && e.s === 1 && now - (e.vt || 0) > 2 * DAY && (e.vn || 0) < 4);
    if (need && (!best || c[3] < best[3])) best = c;
  }
  // 排在各家榜单最前面几名的马上验（首页一打开就要用）；后面的和存片单轮着来，不耽误建库
  if (best && (best[3] < 6 || !railsOnly)) return { verify: best[0], urgent: best[3] < 6, cand: true };
  if (railsOnly) return null;
  if (!vq || now - vqAt > 30000) {
    // 从今年往回一年一年验；同一年里先验已经凭旁证放出来的（万一里面混着短剧，早点拿掉），再验还藏着的
    vq = [];
    for (let y = YEAR() + 1; y >= RISK_FROM; y--) { const b = byYear.get(y); if (b) for (const e of b.list) if (due(e)) vq.push(e); }
    vq.sort((a, b) => (b.y - a.y) || ((b.tr || 0) - (a.tr || 0)) || (a.h - b.h));
    vqAt = now;
  }
  if (focus && now - focus.at < 90000) {
    const i = vq.findIndex((e) => due(e) && (!focus.type || e.t === focus.type) && (!focus.area || e.a === focus.area) && (!focus.genre || deps.genreHit(e.g, focus.genre)) && e.y >= focus.lo && e.y <= focus.hi);
    if (i >= 0) return { verify: vq.splice(i, 1)[0], urgent: !!focus.wait };
  }
  while (vq.length) { const e = vq.shift(); if (due(e)) return { verify: e }; }
  return null;
}

/** 别家榜单上有、库里没有的片名：到豆瓣按片名找一下（一小时最多找几部），找到了入库 */
function nextLookup() {
  if (provider !== 'db') return null;
  const now = Date.now();
  const hour = slices.__look && now - slices.__look.t < 3600000 ? slices.__look : (slices.__look = { t: now, n: 0 });
  if (hour.n >= 8) return null;
  candidates();
  for (const [n, m] of missing) {
    if (m.at) continue;
    if (resolve(n, m.y, m.type)) { missing.delete(n); continue; } // 后来存进来了，不用找了
    return { lookup: n, info: m, hour, urgent: true };
  }
  return null;
}
async function runLookup(job) {
  job.info.at = Date.now();
  job.hour.n++;
  try {
    const r = await http.text(`${base.web}/j/subject_suggest?q=${encodeURIComponent(job.lookup)}`, { headers: HEADERS(), timeout: 12000 });
    if (r.code >= 400) throw new Error('HTTP ' + r.code);
    const list = JSON.parse(r.text);
    const want = deps.norm(job.lookup);
    const hit = (Array.isArray(list) ? list : []).find((x) => x && x.id && deps.norm(x.title) === want && (!job.info.y || Math.abs((+x.year || 0) - job.info.y) <= 1));
    if (!hit) return;
    // 只知道片名、年份、海报；类型先照榜单的算，地区、题材、是不是短剧等验的时候从详情里补
    const serial = !!hit.episode && job.info.type !== 'movie';
    put({ id: 'db' + hit.id, name: String(hit.title), pic: String(hit.img || ''), movie: !serial, year: +hit.year || job.info.y || 0, area: '', genres: [], cast: '', rate: '', eps: '', trust: true, aired: false }, job.info.type, null, false);
  } catch (e) { log.warn('博物馆', `按片名找《${job.lookup}》没找到：${e.message}`); }
}

/** 这一轮干什么：榜单最优先，其次是首页两栏等着的；剩下的时间存片单和验条目轮着来（建库的时候以存为主） */
function pick() {
  const job = nextJob();
  if (job && (job.feed || job.xfeed || job.head)) return job;
  const v = nextVerify(true);
  if (v) return v;
  const lk = nextLookup();
  if (lk) return lk;
  if (job && job.wanted) return job;
  turn++;
  // 隔一轮看一眼有没有要验的：榜单上的条目马上验；其余的，建库期间每四轮才验一条（以存为主）
  const v2 = turn % 2 === 0 || !job ? nextVerify(false) : null;
  if (v2 && (v2.cand || !job || !building() || turn % 4 === 0)) return v2;
  return job || v2;
}

/** 这一类、这一年的片单是不是已经完整存过一遍了：存过以后再冒出来的没见过的片子，就是新的 */
function seededFor(type, year) {
  if (provider !== 'db') return false;
  return (TYPE_SHAPES[type] || []).every((shape) => { const s = G(keyOf(shape, year)); return !!s && !!s.done; });
}

async function runJob(job) {
  if (job.verify) return runVerify(job.verify);
  if (job.lookup) return runLookup(job);
  if (job.feed || job.xfeed) {
    // 哪一家的榜单取不到不耽误别的：过半小时再试
    const fd = job.feed || job.xfeed;
    try {
      if (job.xfeed) setFeed(fd.key, { names: await xFetch(fd) });
      else {
        const list = await feedFetch(fd);
        list.forEach((x) => put(Object.assign(x, { aired: true, unaired: false, trust: true }), fd.type, null, seededFor(fd.type, x.year)));
        setFeed(fd.key, { ids: list.map((x) => x.id).filter((id) => items.has(id)) });
      }
      job.s.done = Date.now();
    } catch (e) {
      job.s.done = Date.now() - FEED_EVERY + 30 * 60000;
      log.warn('博物馆', `榜单 ${fd.key} 没取到：${e.message}`);
    }
    return;
  }
  const r = await job.fetch(job);
  const type = job.type || SHAPES[job.shape].type;
  const s = job.s;
  const next = job.start + r.raw;
  if (job.head) {
    // 把这份片单的顺序记下来给首页用。这一类今年的片单已经存完过一遍的话，这里再看到没见过的，就是新片
    const seeded = seededFor(type, +job.tag) && !!(G(keyOf(job.shape, job.tag)) || {}).done;
    r.list.forEach((x) => put(x, type, null, seeded));
    s.done = Date.now();
    setFeed(job.head, { ids: r.list.map((x) => x.id).filter((id) => items.has(id)) });
    return;
  }
  const deep = !!(job.region || job.genre);
  r.list.forEach((x, i) => put(x, type, (deep ? 100000 : 0) + job.start + i, false));
  s.next = next;
  if (job.fetch === qhFetch) { if (!r.raw || (r.total && next >= r.total) || next >= job.cap) s.done = Date.now(); } else if (r.raw < (job.count || COUNT) || next >= CAP) {
    s.done = Date.now();
    // 取满了五百部：这一段还有更多，之后拆细了再取
    if (next >= CAP && r.raw >= (job.count || COUNT)) s.capped = 1; else delete s.capped;
  }
  dirty = true;
}

function useQh() { provider = 'qh'; fails = 0; cand = null; for (const k of Object.keys(slices)) if (k.startsWith('feed|')) slices[k].done = 0; }

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(tick, ms);
  if (timer.unref) timer.unref();
}

async function tick() {
  if (busy || !ready || !deps || !deps.enabled()) return;
  const now = Date.now();
  if (now < pauseUntil) return schedule(Math.min(pauseUntil - now + 50, 60000));
  if (fg.busy()) return schedule(1500); // 人正点开一部片子：先让路
  if (fg.playing()) return schedule(15000); // 手机上在放片子：放完再说
  const job = pick();
  if (!job) return schedule(30 * 60000);
  const build = building();
  // 库建好以后一天有个额度：用完了，首页和界面正等着的照常，后台的明天再说
  const day = new Date().toDateString();
  const quota = slices.__day && slices.__day.d === day ? slices.__day : (slices.__day = { d: day, n: 0 });
  if (!build && quota.n >= DAILY && burst <= 0 && !want.length && !job.urgent) return schedule(20 * 60000);
  quota.n++;
  busy = true;
  try {
    await runJob(job);
    fails = 0;
    lastError = '';
  } catch (e) {
    fails++;
    lastError = e.message;
    pauseUntil = Date.now() + Math.min(2 * 3600000, 20000 * 2 ** Math.min(fails, 8));
    log.warn('博物馆', `取片单失败（第 ${fails} 次）：${e.message}`);
    // 一开始就一直连不上：换另一份资料
    if (fails >= 3 && provider === 'db' && !items.size) { useQh(); pauseUntil = 0; log.info('博物馆', '改用 360 影视的片单'); }
    if (!changeTimer) changeTimer = setTimeout(() => { changeTimer = null; deps.send('museum:changed', Object.assign(stats(), { added: 0 })); }, 300);
  } finally {
    busy = false;
  }
  // 验条目不抢快：首页和界面正等着的隔三分之一秒一条。建库的时候快一些；加深那一遍量大、不着急，放慢一点
  schedule(job.verify || job.lookup ? (job.urgent ? QUICK : build ? BUILD : GAP) : burst-- > 0 ? FAST : build ? BUILD : job.deep && !want.length ? GAP * 2 : GAP);
}

/** 界面要看某个条件下的内容：把对得上的那几段排到最前面，先快一点取 */
function demand(f) {
  if (provider !== 'db') { burst = Math.max(burst, 8); schedule(0); return; }
  const [lo, hi] = yearRange(f);
  const shapes = f.type ? (TYPE_SHAPES[f.type] || SHAPE_KEYS) : SHAPE_KEYS;
  const regions = f.area ? AREA_REGIONS[f.area] || [''] : [''];
  const list = [];
  for (let y = Math.min(hi, YEAR()); y >= Math.max(lo, FIRST_YEAR) && list.length < 24; y--) {
    for (const shape of shapes) {
      const b = G(keyOf(shape, y));
      if (!b || !b.done) { list.push({ shape, year: y, region: '' }); continue; }
      if (b.capped) for (const region of regions) if (region) { const s = G(keyOf(shape, y, region)); if (!s || !s.done) list.push({ shape, year: y, region }); }
      if (b.capped && f.genre && GENRES.includes(f.genre) && !f.area) { const s = G(keyOf(shape, y, '', f.genre)); if (!s || !s.done) list.push({ shape, year: y, region: '', genre: f.genre }); }
    }
  }
  want = list;
  if (list.length) { burst = Math.max(burst, 14); if (Date.now() >= pauseUntil) schedule(0); }
}

// ---------- 查询 ----------
// 同一年里：库建好以后才冒出来的新片排最前，其余按片单里的名次
function bucket(y) {
  const b = byYear.get(y);
  if (!b) return null;
  if (!b.sorted) { b.list.sort((a, c) => ((c.nw || 0) - (a.nw || 0)) || (a.nw && c.nw ? (c.ts || 0) - (a.ts || 0) : 0) || (a.h - c.h) || (a.id < c.id ? -1 : 1)); b.sorted = true; }
  return b.list;
}
const yearsDesc = () => [...byYear.keys()].sort((a, b) => b - a);

const view = (e) => ({ id: e.id, name: e.n, type: e.t, year: String(e.y), area: e.at, genres: e.g ? e.g.split(' ') : [], rate: e.r, pic: unpackPic(e.p), cast: e.c, eps: e.u || '', date: e.d || '', fresh: !!e.nw, referer: REFERER[e.id.startsWith('qh') ? 'qh' : 'db'] });

/** 立刻从本机的库里取一页。pending 表示这个条件下的内容还在补（或者还有条目排着队等验），补到了会发 museum:changed */
function query(f = {}) {
  const size = Math.min(120, Math.max(1, f.size | 0 || 60));
  const start = Math.max(0, f.offset | 0);
  const [lo, hi] = yearRange(f);
  if (!ready) return { list: [], total: 0, more: false, pending: true, error: '' };
  const q = f.q ? deps.norm(f.q) : '';
  const qc = f.q ? String(f.q).trim().toLowerCase() : '';
  const list = [];
  let total = 0;
  let queued = false; // 这个条件下还有没验的条目：验过了是正经剧集的会补进来
  for (const y of yearsDesc()) {
    if (y < lo || y > hi) continue;
    for (const e of bucket(y)) {
      if (f.type && e.t !== f.type) continue;
      if (f.area && e.a !== f.area) continue;
      if (f.genre && !deps.genreHit(e.g, f.genre)) continue;
      if (q && !e.k.includes(q) && !(qc.length >= 2 && e.c && e.c.toLowerCase().includes(qc))) continue;
      if (!shown(e)) { if (!e.v && !e.vx && risky(e)) queued = true; continue; }
      if (total >= start && list.length < size) list.push(view(e));
      total++;
    }
  }
  const more = total > start + list.length;
  let pending = false;
  if (!q && !f.peek && deps.enabled()) {
    focus = { type: f.type || '', area: f.area || '', genre: f.genre || '', lo, hi, at: Date.now(), wait: false };
    if (!more) {
      demand(f);
      queued = queued && provider === 'db' && !detailOff();
      focus.wait = queued; // 界面已经翻到头、正等着：这个条件下的条目验得快一些
      pending = (want.length > 0 || queued || (provider === 'qh' && !!nextJob())) && Date.now() >= pauseUntil;
    }
  }
  return { list, total, more, pending, error: !list.length && lastError && Date.now() < pauseUntil ? lastError : '' };
}

function stats() {
  let total = 0;
  for (const e of items.values()) if (shown(e)) total++;
  const p = provider === 'db' ? progress() : null;
  return { total, ready, syncing: !ready || (!!deps && deps.enabled() && Date.now() >= pauseUntil && (busy || !!peek())), error: Date.now() < pauseUntil ? lastError : '', provider, build: p };
}
// 只看有没有活要干，不改动状态（nextJob 会顺手把到期的段重置）
function peek() {
  if (want.length) return true;
  if (provider === 'qh') return Object.keys(QH_CAT).some((k) => !S('qh|' + k).done);
  if (building()) return true;
  if (slices.__day && slices.__day.d === new Date().toDateString() && slices.__day.n >= DAILY) return false;
  return (vq && vq.length > 0) || Object.keys(slices).some((k) => slices[k] && slices[k].capped && !k.split('|')[3]);
}

// ---------- 存取 ----------
// 库可能有几十万条：一行一条地存，读写都分批来，不让程序卡住
const FIELDS = ['id', 'n', 't', 'y', 'at', 'g', 'r', 'p', 'c', 'h', 'm', 'tr', 's', 'u', 'd', 'nw', 'ts', 'v', 'vt', 'vn'];
const pack = (e) => { const o = {}; for (const k of FIELDS) if (e[k] !== undefined && e[k] !== '' && e[k] !== null) o[k] = e[k]; return JSON.stringify(o); };
function unpack(o) {
  if (!o || !o.id || !o.n || !o.y) return;
  if (items.has(o.id)) return;
  o.k = deps.norm(o.n);
  o.at = o.at || '';
  o.a = deps.areaOf(o.at);
  if (Array.isArray(o.g)) o.g = o.g.join(' ');
  o.g = o.g || '';
  o.r = o.r || '';
  o.c = o.c || '';
  o.p = packPic(o.p || '');
  if (o.h == null) o.h = 9000;
  index(o);
}
const header = () => JSON.stringify({ v: 3, provider, slices, feeds, saved: Date.now() });

async function load() {
  try {
    if (fs.existsSync(deps.file)) {
      const rl = readline.createInterface({ input: fs.createReadStream(deps.file, { encoding: 'utf8' }), crlfDelay: Infinity });
      let first = true;
      for await (const line of rl) {
        if (!line) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        if (first) { first = false; if (o.v !== 3) break; slices = o.slices || {}; feeds = o.feeds || {}; provider = o.provider === 'qh' ? 'qh' : 'db'; continue; }
        unpack(o);
      }
    } else if (deps.legacy && fs.existsSync(deps.legacy)) upgrade(JSON.parse(await fs.promises.readFile(deps.legacy, 'utf8')));
  } catch (e) { log.warn('博物馆', '读资料库出错，重新建：' + e.message); }
  ready = true;
  cand = null;
  railsDirty = true;
  notify();
}

/**
 * 以前的库是按年代一段一段存的，现在改成每一年单独存：条目留着（这样一打开就有东西看），进度从头算。
 * 更早的那一版没记「是不是短剧」要用的旁证：这几年的电视剧和动画、近两年的条目丢掉重新取。
 */
function upgrade(d) {
  if (!d || !Array.isArray(d.items)) return;
  const recent = YEAR() - 1;
  provider = d.provider === 'qh' ? 'qh' : 'db';
  for (const e of d.items) {
    if (!e || !e.id) continue;
    const g = Array.isArray(e.g) ? e.g : String(e.g || '').split(' ');
    if (e.id.startsWith('db') && (g.includes('短片') || SHORT_NAME.test(e.n || ''))) continue;
    if (d.v === 1 && e.id.startsWith('db') && (e.y >= recent || ((e.t === 'tv' || e.t === 'anime') && e.y >= RISK_FROM))) continue;
    if (d.v === 1) delete e.nw;
    unpack(e);
  }
  if (provider === 'qh') { slices = d.slices || {}; feeds = d.feeds || {}; } else for (const [k, f] of Object.entries(d.feeds || {})) if (f && Array.isArray(f.ids)) feeds[k] = f;
  dirty = true;
  log.info('博物馆', `资料库升级：留下 ${items.size} 部，之后每一年重新存一遍`);
}

/** 一口气写完（退出的时候用） */
function save() {
  if (!dirty || !deps || !ready) return;
  dirty = false;
  saveGen++;
  try {
    const tmp = deps.file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    fs.writeSync(fd, header() + '\n');
    let buf = [];
    for (const e of items.values()) { buf.push(pack(e)); if (buf.length >= 4000) { fs.writeSync(fd, buf.join('\n') + '\n'); buf = []; } }
    if (buf.length) fs.writeSync(fd, buf.join('\n') + '\n');
    fs.closeSync(fd);
    fs.renameSync(tmp, deps.file);
    if (deps.legacy) fs.rm(deps.legacy, { force: true }, () => {});
  } catch (e) { log.warn('博物馆', '保存失败：' + e.message); }
}
/** 平时隔一阵存一次，分批写，写的间隙让别的事情先走 */
function saveSoon() {
  if (saveTimer || !deps) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    if (!dirty || saving || !ready) return;
    saving = true;
    dirty = false;
    const gen = ++saveGen;
    const tmp = deps.file + '.part';
    try {
      const out = fs.createWriteStream(tmp, { encoding: 'utf8' });
      const write = (s) => new Promise((res, rej) => { out.write(s, (err) => (err ? rej(err) : res())); });
      await write(header() + '\n');
      let buf = [];
      for (const e of [...items.values()]) { buf.push(pack(e)); if (buf.length >= 2000) { await write(buf.join('\n') + '\n'); buf = []; await new Promise((r) => setImmediate(r)); } }
      if (buf.length) await write(buf.join('\n') + '\n');
      await new Promise((res, rej) => out.end((err) => (err ? rej(err) : res())));
      if (gen === saveGen) await fs.promises.rename(tmp, deps.file); else await fs.promises.rm(tmp, { force: true }); // 写的过程中已经另存过一份更新的了
      if (deps.legacy) fs.rm(deps.legacy, { force: true }, () => {});
    } catch (e) { dirty = true; log.warn('博物馆', '保存失败：' + e.message); }
    saving = false;
  }, Number(process.env.EPHEMERA_MUSEUM_GAP) ? 400 : 45000);
  if (saveTimer.unref) saveTimer.unref();
}

function init(d) {
  // 题材怎么算对得上：主进程传片库那一套（带近义说法）进来；单独测试时退回成直接比
  deps = Object.assign({ genreHit: (g, w) => !w || String(g || '').includes(w) }, d);
  loading = load().then(() => {
    if (!items.size) burst = 40; // 库还是空的：开头快一点，尽快有东西可看
    else if (!Object.keys(feeds).length) burst = 30; // 榜单还没有：先把它们取回来
    schedule(process.env.EPHEMERA_HEADLESS ? 50 : 1500);
  });
  return loading;
}

/** 马上再试（之前连不上在等的话不等了） */
function sync() { pauseUntil = 0; fails = 0; detailFails = 0; burst = Math.max(burst, 6); schedule(0); return stats(); }

function clear() { items.clear(); byYear.clear(); byName.clear(); missing.clear(); slices = {}; feeds = {}; vq = null; cand = null; built = false; want = []; focus = null; }
function reset() {
  clear();
  provider = 'db'; fails = 0; detailFails = 0; pauseUntil = 0; lastError = ''; dirty = true;
  save();
  schedule(0);
  return stats();
}

/** 测试用：不等间隔，一口气把能存的都存完、能验的都验完 */
async function drain(max = 20000) {
  await loading;
  clearTimeout(timer);
  for (let i = 0; i < max; i++) {
    vqAt = 0;
    const job = pick();
    if (!job) break;
    try { await runJob(job); fails = 0; } catch (e) { lastError = e.message; fails++; if (fails >= 3 && provider === 'db' && !items.size) { useQh(); continue; } if (fails >= 3) break; }
  }
  return stats();
}

module.exports = {
  init, query, rails, stats, sync, reset, save, drain, demand, judge, shown, progress,
  // 测试用：把接口地址换成本地的
  configure: (o) => {
    Object.assign(base, o.base || {});
    if (o.provider) provider = o.provider;
    if (o.headNow) for (const k of Object.keys(slices)) if (k.startsWith('head|') || k.startsWith('feed|')) slices[k].done = 0;
    if (o.detailFails != null) { detailFails = o.detailFails; detailFailAt = Date.now(); }
    if (o.reload) { clear(); ready = false; loading = load(); return loading; }
    return null;
  },
  peekItem: (id) => items.get(id),
  ready: () => loading,
  isReady: () => ready,
  size: () => items.size,
  /** 片库里的一部片子在资料库里对应的那部（片名一样、年份差不过一年、类型对得上）的题材；对不上返回空 */
  genresOf(k, y, t) {
    const list = byName.get(k);
    if (!list) return '';
    // 同名的不一定是同一部（翻拍、电影和剧集同名）：类型要一样（片库里分不出类型的不管），年份差不过一年
    const hit = list.find((e) => !!e.g && (!t || t === 'other' || e.t === t) && (!y || !e.y || Math.abs(e.y - y) <= 1));
    return hit ? hit.g : '';
  },
};
