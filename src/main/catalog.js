'use strict';
// 片库：把各个影视源的内容汇总成一份按片名去重的目录。
// 界面上看到的是这份目录（类型、地区、年份，从新到旧）；源只负责提供数据和播放地址。
const fs = require('fs');
const path = require('path');
const log = require('./log');
const Q = require('./quality');
const { pool, withTimeout } = require('./util');
const fg = require('./fg');

const TYPES = [{ id: 'tv', name: '电视剧' }, { id: 'movie', name: '电影' }, { id: 'variety', name: '综艺' }, { id: 'anime', name: '动画' }];
const AREAS = [{ id: 'cn', name: '中国大陆' }, { id: 'jp', name: '日本' }, { id: 'kr', name: '韩国' }, { id: 'hmt', name: '港澳台' }, { id: 'west', name: '欧美' }, { id: 'other', name: '其他' }];
const TYPE_NAME = Object.fromEntries(TYPES.map((t) => [t.id, t.name]));
const MAX_ITEMS = 60000;
const REFRESH_EVERY = 30 * 60000;
const MOBILE = /^(android|ios)$/.test(process.platform);
const HEAVY_EVERY = 6 * 3600000; // 手机上脚本源隔这么久更新一次：一千多个全跑一遍要二十来分钟满负荷，半小时一轮等于一直不停
const heavy = (s) => s.kind === 'js' || s.kind === 'py';
const DAY = 86400000;

let deps = null; // { sites(), allKeys(), api, settings(), isAdult(), send(), file }
const items = new Map(); // id -> 条目
const byName = new Map(); // 归一化片名 -> [条目]
const byRef = new Map(); // 站点|影片 id -> 条目
const byStem = new Map(); // 去掉语言、画质后缀的片名 -> [条目]
const clsMaps = new Map(); // 站点 -> Map(分类 id -> 分类)
const tokens = new Map();
let siteState = {};
let sorted = null;
let ver = 0; // 片库的内容每变一次加一：排好的顺序、筛好的结果这些现成的东西跟着作废
let seq = 0;
let running = null;
let stopFlag = false;
let saveTimer = null;
let changeTimer = null;
let tick = null;
let dirty = false;
let loaded = false;

// ---------- 归类 ----------
const norm = (n) => String(n || '').toLowerCase().replace(/[\s　·•・:：,，.。!！?？'"“”‘’\-—_~～()（）[\]【】《》<>]/g, '');

// 短剧（现在大多是 AI 生成的）、漫剧、解说、预告这些不收录：首页、片库、推荐、联想、搜索里都不出现。
// 库里只留一个记号（类型记成 short），免得别的源换个分类名又把它当成正经剧集送进来
const SHORT = /短剧|微剧|微短|爽剧|爽文|漫剧|竖屏|竖短|(^|[^A-Za-z])AI([^A-Za-z]|$)|解说|预告|资讯|新闻|直播|写真|女频|男频|赘婿|战神|逆袭|重生|反转|脑洞|甜宠|虐恋|霸总|总裁|萌宝|神豪|闪婚|擦边|^(现代都市|年代穿越|古装仙侠|都市情感)$/;
// 单条记录上的标记只认最明确的几种写法，免得把正经剧集误伤了
const SHORT_ITEM = /短剧|微短剧|爽剧|漫剧|(^|[^A-Za-z])AI([^A-Za-z]|$)/;

/** 源自己的分类名 → 四个大类（外加不推送的 short）。认不出来返回空串 */
function typeOf(name) {
  const t = String(name || '');
  if (!t) return '';
  if (SHORT.test(t)) return 'short';
  if (/动漫|动画|番剧|新番|anime/i.test(t)) return 'anime';
  if (/综艺|真人秀|脱口秀|晚会|选秀/.test(t)) return 'variety';
  if (/纪录|记录|体育|赛事|音乐|演唱会|MV|少儿/i.test(t)) return 'other';
  if (/剧/.test(t.replace(/剧情|喜剧|悲剧|歌舞剧|戏剧|剧场/g, ''))) return 'tv';
  if (/电影|影片|片$|片库|院线|动作|喜剧|爱情|科幻|恐怖|剧情|战争|悬疑|犯罪|惊悚|奇幻|冒险|武侠|灾难/.test(t)) return 'movie';
  return '';
}

/** 地区文字 → 六个地区。空串表示不知道 */
function areaOf(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  if (/台湾|臺灣|台灣|香港|澳门|澳門|港台|港澳/.test(t)) return 'hmt';
  if (/大陆|内地|中国|国产|华语/.test(t)) return 'cn';
  if (/日本/.test(t)) return 'jp';
  if (/韩国|南韩/.test(t)) return 'kr';
  if (/美国|英国|法国|德国|意大利|西班牙|加拿大|澳大利亚|澳洲|新西兰|俄罗斯|苏联|欧美|欧洲|北美|瑞典|丹麦|荷兰|比利时|爱尔兰|挪威|芬兰|波兰|瑞士|奥地利|捷克|匈牙利|希腊|葡萄牙|冰岛|乌克兰/.test(t)) return 'west';
  return 'other';
}

/** 分类名里带的地区线索（国产剧、韩剧、港台剧、欧美动漫…）。日韩这种合在一起的分不出来 */
function areaHint(name) {
  const t = String(name || '');
  if (/港台|港澳台|台湾|台剧|台综|香港|港剧|港综|澳门/.test(t)) return 'hmt';
  if (/日韩/.test(t)) return '';
  if (/国产|大陆|内地|国漫|华语/.test(t)) return 'cn';
  if (/日本|日剧|日漫|日综/.test(t)) return 'jp';
  if (/韩国|韩剧|韩综|韩漫/.test(t)) return 'kr';
  if (/欧美|美剧|英剧|美漫|美国|英国/.test(t)) return 'west';
  if (/泰|印度|海外|其[他它]/.test(t)) return 'other';
  return '';
}

const GENRES = ['儿童', '少儿', '亲子', '恋爱', '西部', '剧情', '喜剧', '爱情', '动作', '科幻', '悬疑', '犯罪', '惊悚', '恐怖', '奇幻', '冒险', '战争', '历史', '古装', '武侠', '家庭', '青春', '校园', '都市', '言情', '谍战', '刑侦', '军旅', '年代', '农村', '职场', '传记', '歌舞', '灾难', '运动', '热血', '搞笑', '治愈', '玄幻', '仙侠', '真人秀', '脱口秀', '选秀', '美食', '旅行', '音乐', '纪录'];
/**
 * 按题材筛的时候，选的是这个题材，条目上写着它的近义说法也算（各家源用词不一样，豆瓣又是另一套）
 */
/** 选「其他」：源没给、资料库里也借不到类型的那些 */
const NO_GENRE = '其他';
const GENRE_SAME = { 爱情: ['言情', '恋爱'], 喜剧: ['搞笑'], 纪录片: ['纪录'], 儿童: ['少儿', '亲子'], 犯罪: ['刑侦'], 武侠: ['仙侠'], 奇幻: ['玄幻'] };
function genreHit(g, want) {
  if (!want) return true;
  const text = Array.isArray(g) ? g.join(' ') : String(g || '');
  if (!text) return false;
  return [want].concat(GENRE_SAME[want] || []).some((x) => text.includes(x));
}

/** 题材：源给的 vod_class（悬疑,犯罪…）加上分类名里带的（动作片 → 动作） */
function genresOf(v, cname) {
  const text = [v.vod_class, v.type_name, cname].filter(Boolean).join(',');
  if (!text) return [];
  return GENRES.filter((g) => text.includes(g)).slice(0, 6);
}

/** 主创：演员、导演的名字，搜索时可以按人名找 */
function castOf(v) {
  return [v.vod_actor, v.vod_director].filter(Boolean).join(',').replace(/[\s　]*[,，、\/|][\s　]*/g, ',').replace(/^,+|,+$/g, '').slice(0, 100);
}

function yearOf(v) {
  const m = /(19|20)\d{2}/.exec(String(v || ''));
  const y = m ? +m[0] : 0;
  return y >= 1900 && y <= new Date().getFullYear() + 1 ? y : 0;
}

function timeOf(v) {
  if (!v) return 0;
  let t = 0;
  if (/^\d{9,13}$/.test(v)) { t = +v; if (t < 1e12) t *= 1000; } else t = Date.parse(String(v).replace(/-/g, '/'));
  return Number.isFinite(t) && t > 0 ? Math.min(t, Date.now() + DAY) : 0;
}

function mapClasses(list) {
  const byId = new Map(list.map((c) => [c.type_id, c]));
  return list.filter((c) => c.type_id).map((c) => {
    const parent = c.type_pid && c.type_pid !== '0' ? byId.get(c.type_pid) : null;
    const pt = parent ? typeOf(parent.type_name) : '';
    // 挂在「短剧」下面的子分类不管叫什么都是短剧
    return { id: c.type_id, name: c.type_name, type: pt === 'short' ? 'short' : (typeOf(c.type_name) || pt), area: areaHint(c.type_name) };
  });
}

// ---------- 条目 ----------
// 只能搜、不能翻分类的源（推送、Animeko 的规则源）：片库不去翻它们
const SEARCH_ONLY = new Set(['push', 'animeko']);
const stateOf = (key) => siteState[key] || (siteState[key] = { cls: null, next: 2, pages: 0, cnext: {}, time: 0, err: '' });
const clsOf = (key, id) => { const m = clsMaps.get(key); return m && id ? m.get(id) : null; };
function setClasses(key, st, list) {
  st.cls = mapClasses(list || []);
  clsMaps.set(key, new Map(st.cls.map((c) => [c.id, c])));
}

function touch() {
  sorted = null;
  ver++;
  dirty = true;
  if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; saveSoon(); }, 45000);
  if (!changeTimer) changeTimer = setTimeout(notify, MOBILE && items.size > 300 ? 5000 : 900); // 手机上头几屏有了以后，别让首页一秒重取一回
}

/** 告诉界面片库的状态。changed 表示内容有变化，值得重新取一次；只是开始、结束更新时不带 */
function notify() {
  const changed = !!changeTimer;
  clearTimeout(changeTimer);
  changeTimer = null;
  deps.send('catalog:changed', Object.assign(stats(), { changed }));
}

const typeOk = (e, type) => e.t === type || ((e.t === 'other' || type === 'other') && e.t !== 'short' && type !== 'short');
const yearOk = (e, year) => !e.y || !year || Math.abs(e.y - year) <= 1;
const compatible = (e, type, year) => typeOk(e, type) && yearOk(e, year);

/**
 * 同名的条目里哪一个是这条记录说的那部片子。
 * 各个源写的年份经常对不上（长寿的剧集有的写开播那年，有的写最新一季），所以不同的源之间只要片名、类型相同就当作同一部；
 * 只有同一个源里出现两条同名、年份又差得远的记录，才说明确实是两部（翻拍、重制），分开收。
 */
function match(list, siteKey, id, type, year) {
  for (const x of list) if (x.s[siteKey] && x.s[siteKey].i === id) return x;
  let exact = null;
  let loose = null;
  for (const x of list) {
    if (!typeOk(x, type)) continue;
    if (x.s[siteKey]) { if (yearOk(x, year)) return x; continue; }
    if (yearOk(x, year)) exact = exact || x; else loose = loose || x;
  }
  return exact || loose;
}

function stemAdd(e) { const st = stemOf(e.n); const l = byStem.get(st); if (l) l.push(e); else byStem.set(st, [e]); }
function stemDrop(e) { const st = stemOf(e.n); const l = byStem.get(st); if (!l) return; const i = l.indexOf(e); if (i >= 0) l.splice(i, 1); if (!l.length) byStem.delete(st); }

/** 把源里的一条记录并进片库。返回 1 新增条目、2 有更新、0 没变化 */
function upsert(site, v, hint = {}) {
  const name = String(v.vod_name || '').trim();
  const k = norm(name);
  if (!k || !v.vod_id || v.vod_tag === 'folder') return 0;
  const cls = clsOf(site.key, v.type_id);
  const cname = v.type_name || (cls && cls.name) || hint.cname || '';
  let type = (cls && cls.type) || typeOf(v.type_name) || hint.type || 'other';
  if (type !== 'short' && SHORT_ITEM.test([v.vod_class, v.vod_remarks].filter(Boolean).join(' ').replace(/AI ?(修复|画质|高清|增强|4K)/gi, ''))) type = 'short';
  if (type !== 'short' && /短剧|微短剧|漫剧|AI(短|漫|真人)?剧/.test(name)) type = 'short'; // 片名里自己写着的
  const at = String(v.vod_area || '').split(/[,，/|、\s]+/).filter(Boolean)[0] || '';
  const area = areaOf(at) || (cls && cls.area) || areaHint(v.type_name) || hint.area || '';
  const year = yearOf(v.vod_year);
  const real = timeOf(v.vod_time);
  const remarks = String(v.vod_remarks || '');
  let list = byName.get(k);
  // 已经认定是短剧的片名，别的源换个分类名送来也还是短剧
  if (type !== 'short' && list && list.length && list.every((x) => x.t === 'short')) type = 'short';
  let e = list && match(list, site.key, String(v.vod_id), type, year);
  let changed = 0;
  if (!e) {
    let id = k + '|' + type;
    if (items.has(id)) id += '|' + (year || ++seq);
    while (items.has(id)) id += '_';
    e = { id, n: name, k, p: v.vod_pic || '', t: type, a: area, at, y: year, r: remarks, ts: real || hint.ts || 0, h: 0, s: {}, o: ++seq };
    if (real) e.rt = 1;
    if (deps.isAdult(cname)) e.x = 1;
    const g0 = genresOf(v, cname);
    if (g0.length) e.g = g0;
    const c0 = castOf(v);
    if (c0) e.c = c0;
    items.set(id, e);
    if (!list) byName.set(k, list = []);
    list.push(e);
    stemAdd(e);
    changed = 1;
  } else {
    if (!e.p && v.vod_pic) { e.p = v.vod_pic; changed = 2; }
    if ((e.t === 'other' && type !== 'other') || (type === 'short' && e.t !== 'short' && e.s[site.key] && Object.keys(e.s).length === 1)) { e.t = type; changed = 2; }
    if (!e.g || e.g.length < 3) { const g = genresOf(v, cname); if (g.length) { const merged = [...new Set((e.g || []).concat(g))].slice(0, 6); if (merged.length !== (e.g || []).length) { e.g = merged; changed = changed || 2; } } }
    if ((!e.a || (e.a === 'other' && area === 'hmt')) && area) { e.a = area; e.at = at || e.at; changed = 2; }
    if (year > e.y) { e.y = year; changed = 2; }
    if (!e.c) { const c = castOf(v); if (c) { e.c = c; changed = changed || 2; } }
  }
  let ref = e.s[site.key];
  if (!ref) {
    ref = e.s[site.key] = { i: String(v.vod_id), r: remarks, t: real || hint.ts || 0 };
    changed = changed || 2;
  } else {
    // 同一个源里同名的另一条（比如重新上传的）：留更新的那条
    if (ref.i !== String(v.vod_id) && (real > ref.t || !ref.t)) { ref.i = String(v.vod_id); changed = changed || 2; }
    let t = real;
    if (!real && remarks && remarks !== ref.r && hint.ts) t = Date.now(); // 没有时间的源：备注变了就当作刚更新
    if (t > ref.t || (remarks && remarks !== ref.r)) { ref.t = Math.max(ref.t, t); ref.r = remarks || ref.r; changed = changed || 2; }
  }
  byRef.set(site.key + '|' + v.vod_id, e);
  // 排序用的时间：源给的真实更新时间优先；没有时间的源（多数爬虫）只在条目还没有真实时间时才用抓到它的时间顶上
  if (real) { if (!e.rt || real > e.ts) { e.ts = real; e.rt = 1; if (remarks) e.r = remarks; } } else if (!e.rt && ref.t >= e.ts) { e.ts = ref.t; if (ref.r) e.r = ref.r; }
  const hits = Number(v.vod_hits) || 0;
  if (hits > (e.h || 0)) e.h = hits;
  if (changed) touch();
  return changed;
}

// ---------- 查询 ----------
// 眼下能用的源。源库不变（还是同一份清单）就用上回算好的那一份，不用每次查询都把两千个源过一遍
let liveSrc = null;
let liveSet = new Set();
function liveKeys() {
  const list = deps.sites();
  if (list !== liveSrc) { liveSrc = list; liveSet = new Set(list.filter((s) => s.supported && !s.hide && !SEARCH_ONLY.has(s.kind)).map((s) => s.key)); }
  return liveSet;
}
const liveCount = (e, live) => { let n = 0; for (const k in e.s) if (live.has(k)) n++; return n; };

function sortedList() {
  if (!sorted) sorted = [...items.values()].sort((a, b) => (b.y - a.y) || (b.ts - a.ts) || (a.o - b.o));
  return sorted;
}

function visible(e, live, f, hideAdult) {
  if (hideAdult && e.x) return false;
  if (e.t === 'short') return false;
  if (f.site) { if (!e.s[f.site] || !live.has(f.site)) return false; } else if (!liveCount(e, live)) return false;
  if (f.type && e.t !== f.type) return false;
  if (f.area && e.a !== f.area) return false;
  if (f.year) { const r = yearRange(f); if (!e.y || e.y < r[0] || e.y > r[1]) return false; }
  if (f.genre) {
    // 多数源的列表里不带题材：用影视资料库里同一部片子的题材补上（只补一次，算出来的记在条目上）
    // 没借到的记下当时资料库有多大，资料库长大了再借一次
    if ((!e.g || !e.g.length) && deps.genresFor) { const st = deps.genreStamp(); if (st && e.gm !== st) { e.gm = st; const g = deps.genresFor(e); if (g) e.g = String(g).split(' ').filter(Boolean).slice(0, 6); } }
    if (f.genre === NO_GENRE) { if (e.g && e.g.length) return false; } // 「其他」：借过也还是没有类型的
    else if (!genreHit(e.g, f.genre)) return false;
  }
  if (f.q && !e.k.includes(f.q) && !(f.qc && e.c && e.c.toLowerCase().includes(f.qc))) return false;
  return true;
}

/** 年份条件：'2024'、'2000-2009'，或者 'older' 加 before（某一年以前） */
function yearRange(f) {
  const y = String(f.year || '');
  if (y === 'older') return [1, (f.before || 1) - 1];
  const m = /^(\d{4})(?:\s*-\s*(\d{4}))?$/.exec(y);
  if (!m) return [0, 9999];
  return [+m[1], +(m[2] || m[1])];
}

function view(e, live) {
  let q = 0;
  for (const k in e.s) if (live.has(k) && e.s[k].q > q) q = e.s[k].q;
  return {
    id: e.id, vod_id: e.id, vod_name: e.n, vod_pic: e.p, vod_remarks: e.r, vod_year: e.y ? String(e.y) : '', vod_area: e.at,
    type: e.t, type_name: TYPE_NAME[e.t] || '', area: e.a, genres: e.g || [], cast: e.c || '', sites: liveCount(e, live), ts: e.ts, quality: q ? Q.label(q) : '',
  };
}

// 片库有几万部的时候，每取一页都把整个库筛一遍太慢（一次几十毫秒，翻页、回首页都要等）。
// 这里把筛好的结果留着：库没变、源没变、条件没变，就直接从留着的那份里切一页出来。
//  base 是「能出现在界面上的全部」（去掉短剧、去掉没有可用源的、按设置去掉成人内容），
//  filt 是在它上面再按站点、类型、地区、年份、题材、关键字筛过的最近一份
let baseC = null;
let filtC = null;
function baseList(live, hide) {
  if (baseC && baseC.ver === ver && baseC.live === live && baseC.hide === hide) return baseC.list;
  const list = sortedList().filter((e) => visible(e, live, {}, hide));
  baseC = { ver, live, hide, list };
  return list;
}
function filtered(live, hide, ff) {
  const base = baseList(live, hide);
  if (!ff.site && !ff.type && !ff.area && !ff.year && !ff.genre && !ff.q) return base;
  // 按题材筛的时候会到影视资料库里借题材，资料库长大了结果可能不一样：把它的大小也算进条件里
  const key = [ff.site, ff.type, ff.area, ff.year, ff.before, ff.genre, ff.q, ff.qc, ff.genre && deps.genreStamp ? deps.genreStamp() : ''].join('\u0001');
  if (filtC && filtC.key === key && filtC.ver === ver && filtC.base === base) return filtC.list;
  const list = base.filter((e) => visible(e, live, ff, hide));
  filtC = { key, ver, base, list };
  return list;
}

function query(f = {}) {
  const live = liveKeys();
  const hide = !!deps.settings().contentFilter;
  const size = Math.min(120, Math.max(1, f.size | 0 || 60));
  const start = f.offset > 0 ? f.offset | 0 : (Math.max(1, f.page | 0 || 1) - 1) * size;
  const qc = f.q ? String(f.q).trim().toLowerCase() : '';
  const ff = Object.assign({}, f, { q: f.q ? norm(f.q) : '', qc: qc.length >= 2 ? qc : '' });
  const all = filtered(live, hide, ff);
  const list = all.slice(start, start + size).map((e) => view(e, live));
  return { list, total: all.length, more: all.length > start + list.length };
}

/** 最近新剧：今年的片子里最近有更新的（年初把去年的也算上）；数据太少时退回成整个片库里最近更新的 */
function fresh(f = {}, limit = 18) {
  const live = liveKeys();
  const hide = !!deps.settings().contentFilter;
  const now = new Date();
  const from = now.getFullYear() - (now.getMonth() < 2 ? 1 : 0);
  const all = filtered(live, hide, { site: f.site, type: f.type });
  let list = all.filter((e) => e.y >= from && e.ts);
  if (list.length < 6) list = all.filter((e) => e.ts);
  if (list.length < 6) return all.slice(0, limit).map((e) => view(e, live));
  return list.sort((a, b) => b.ts - a.ts).slice(0, limit).map((e) => view(e, live));
}

/** 热播：近三周有更新的片子里，收录的源越多、源给的热度越高越靠前。只有一个源又没有热度数据时没有依据，不出这一栏 */
function hot(f = {}, limit = 14) {
  const live = liveKeys();
  const hide = !!deps.settings().contentFilter;
  const since = Date.now() - 21 * DAY;
  const from = new Date().getFullYear() - 1;
  const score = (e) => liveCount(e, live) * 1000 + Math.min(999, Math.log10(1 + (e.h || 0)) * 150);
  const list = filtered(live, hide, { site: f.site }).filter((e) => e.ts > since && e.y >= from);
  if (list.length < 6 || !list.some((e) => score(e) > 1000)) return [];
  return list.map((e) => [score(e), e]).sort((a, b) => (b[0] - a[0]) || (b[1].ts - a[1].ts)).slice(0, limit).map((x) => view(x[1], live));
}

/** 相关推荐：只推同一个大类的；题材重合越多越靠前，其次是同一个地区、年份接近 */
function related(doc = {}, limit = 12) {
  const live = liveKeys();
  const hide = !!deps.settings().contentFilter;
  const same = byName.get(norm(doc.name)) || [];
  const e = (doc.id && items.get(doc.id)) || (doc.siteKey && byRef.get(doc.siteKey + '|' + doc.vodId)) || same.find((x) => !doc.type || x.t === doc.type) || same[0];
  if (!e || e.t === 'other') return []; // 归不了类的不乱推
  const mine = new Set(e.g || []);
  const y = e.y || new Date().getFullYear();
  const scored = [];
  for (const x of sortedList()) {
    if (x === e || x.t !== e.t || x.k === e.k || !visible(x, live, { type: e.t }, hide)) continue;
    let overlap = 0;
    for (const g of x.g || []) if (mine.has(g)) overlap++;
    scored.push([overlap * 100 + (e.a && x.a === e.a ? 60 : 0) - Math.min(50, Math.abs((x.y || 0) - y) * 4), x]);
    if (scored.length >= 4000) break;
  }
  return scored.sort((a, b) => (b[0] - a[0]) || (b[1].ts - a[1].ts)).slice(0, limit).map((x) => view(x[1], live));
}

/** 比较片名用：去掉标点，把「第二季」统一成「第2季」 */
const cnNum = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const loose = (n) => norm(n).replace(/第([一二三四五六七八九十]{1,3})(季|部|期)/g, (m, c, u) => {
  let v = 0;
  if (c.length === 1) v = cnNum[c]; else if (c[0] === '十') v = 10 + (cnNum[c[1]] || 0); else v = cnNum[c[0]] * 10 + (cnNum[c[2]] || 0);
  return '第' + v + u;
});
/** 再去掉片名后面跟着的语言、画质说明（国语版、蓝光、4K…），剩下的才是片名本身 */
const TAIL = /(普通话版?|国语版?|粤语版?|沪语版?|闽南语版?|日语版?|英语版?|韩语版?|原声版?|中字|双语版?|未删减版?|完整版|高清版?|超清版?|蓝光版?|4k|1080p|hd)$/i;
function stemOf(name) {
  let x = loose(name);
  for (let i = 0; i < 4; i++) { const m = TAIL.exec(x); if (!m || m.index === 0) break; x = x.slice(0, m.index); }
  return x;
}
const sameTitle = (a, want) => { const w = stemOf(want); return !!w && stemOf(a) === w; };

/** 片库里有没有这部片子（博物馆用）。片名相同，或者只差语言、画质后缀、季数的写法；类型、年份对得上的优先 */
function find(doc = {}) {
  const list = byStem.get(stemOf(doc.name));
  if (!list || !list.length) return null;
  const live = liveKeys();
  const w = loose(doc.name);
  const y = yearOf(doc.year);
  let best = null;
  for (const e of list) {
    const n = liveCount(e, live);
    if (!n || e.t === 'short') continue;
    const score = (loose(e.n) === w ? 10 : 0) + (doc.type && e.t === doc.type ? 3 : 0) + (y && e.y ? (Math.abs(e.y - y) <= 1 ? 5 : -5) : 0) + n / 100;
    if (!best || score > best[0]) best = [score, e];
  }
  return best ? view(best[1], live) : null;
}

function suggest(kw, limit = 10) {
  const q = norm(kw);
  if (!q) return [];
  const qc = String(kw).trim().toLowerCase();
  const live = liveKeys();
  const hide = !!deps.settings().contentFilter;
  const byTitle = [];
  const byCast = [];
  const seen = new Set();
  for (const e of sortedList()) {
    const inName = e.k.includes(q);
    const inCast = !inName && qc.length >= 2 && e.c && e.c.toLowerCase().includes(qc);
    if ((!inName && !inCast) || seen.has(e.n) || !visible(e, live, {}, hide)) continue;
    seen.add(e.n);
    (inName ? byTitle : byCast).push(e);
    if (byTitle.length >= 40) break;
  }
  byTitle.sort((a, b) => (a.k.indexOf(q) - b.k.indexOf(q)) || (b.y - a.y));
  // 片名对得上的在前；按人名找到的跟在后面，注明是谁演的
  return byTitle.concat(byCast).slice(0, limit).map((e) => ({ vod_name: e.n, vod_year: e.y ? String(e.y) : '', type_name: TYPE_NAME[e.t] || '', by: byCast.includes(e) ? String(kw).trim() : '' }));
}

/** 每个源最近一次更新是通了还是没通：{ key: { ok, t, msg } }（还没试过的不在里面） */
function health() {
  const out = {};
  for (const k of liveKeys()) {
    const st = siteState[k];
    if (!st) continue;
    if (st.err) out[k] = { ok: false, t: st.et || st.tried || st.time || 0, msg: st.err };
    else if (st.time) out[k] = { ok: true, t: st.time, msg: '' };
  }
  return out;
}
const failing = (key) => { const st = siteState[key]; return !!st && !!st.err; };

let totalC = null; // 总数也留着：库和源都没变就不用再数一遍
function stats() {
  const live = liveKeys();
  if (!totalC || totalC.ver !== ver || totalC.live !== live) {
    let n = 0;
    for (const e of items.values()) if (e.t !== 'short' && liveCount(e, live)) n++;
    totalC = { ver, live, n };
  }
  const total = totalC.n;
  const states = [...live].map((k) => siteState[k]).filter(Boolean);
  return { total, sites: live.size, done: states.filter((s) => s.time).length, failed: states.filter((s) => s.err).length, updating: !!running, time: Math.max(0, ...states.map((s) => s.time || 0)) };
}

// ---------- 抓取 ----------
async function crawlCms(site, st, mode, f, w) {
  if (!st.cls || !clsMaps.has(site.key)) setClasses(site.key, st, (await deps.api.classes(site)).class);
  if (mode === 'refresh') {
    const first = !st.time;
    for (let pg = 1; pg <= (first ? 5 : 3) && !stopFlag; pg++) {
      await fg.idle();
      const r = await deps.api.latest(site, pg);
      if (r.pagecount) st.pages = r.pagecount;
      let changed = 0;
      for (const v of r.list) if (upsert(site, v)) changed++;
      if (!r.list.length || (!first && !changed) || (r.pagecount && pg >= r.pagecount)) break;
    }
    return;
  }
  // 往更早的内容翻：有类型条件时优先翻对得上的分类，否则整站接着往后翻
  const fit = f && f.type ? st.cls.filter((c) => c.type === f.type && (!f.area || !c.area || c.area === f.area) && st.cnext[c.id] !== -1) : [];
  // 按题材筛的：名字就是这个题材的分类（动作片、悬疑剧…）先抓
  if (f && f.genre && f.genre !== NO_GENRE) fit.sort((a, b) => genreHit(b.name, f.genre) - genreHit(a.name, f.genre));
  const classes = fit.slice(0, 3);
  if (classes.length) {
    for (const c of classes) {
      if (stopFlag) break;
      const pg = st.cnext[c.id] || 1;
      w.n++;
      await fg.idle();
      const r = await deps.api.latest(site, pg, c.id);
      for (const v of r.list) upsert(site, v);
      st.cnext[c.id] = r.list.length && (!r.pagecount || pg < r.pagecount) ? pg + 1 : -1;
    }
    return;
  }
  for (let i = 0; i < 2 && !stopFlag; i++) {
    const pg = st.next || 2;
    if (st.pages && pg > st.pages) break;
    w.n++;
    await fg.idle();
    const r = await deps.api.latest(site, pg);
    if (r.pagecount) st.pages = r.pagecount;
    for (const v of r.list) upsert(site, v);
    st.next = pg + 1;
    if (!r.list.length) { st.pages = pg - 1; break; }
  }
}

async function crawlSpider(site, st, mode, f, w) {
  const now = Date.now();
  if (mode === 'refresh' || !st.cls || !clsMaps.has(site.key)) {
    const r = await deps.api.classes(site);
    setClasses(site.key, st, r.class);
    (r.list || []).forEach((v, i) => upsert(site, v, { ts: now - i * 1000 }));
  }
  let classes = st.cls.filter((c) => c.type && c.type !== 'other' && c.type !== 'short');
  if (!classes.length) classes = st.cls.slice(0, 6);
  if (mode !== 'refresh') classes = classes.filter((c) => st.cnext[c.id] !== -1 && (!f || !f.type || c.type === f.type));
  for (const c of classes.slice(0, mode === 'refresh' ? 8 : 4)) {
    if (stopFlag) break;
    const pg = mode === 'refresh' ? 1 : (st.cnext[c.id] || 2);
    w.n++;
    try {
      await fg.idle();
      const r = await deps.api.categoryContent(site, c.id, pg, true, {});
      let changed = 0;
      r.list.forEach((v, i) => { if (upsert(site, v, { type: c.type || 'other', area: c.area, cname: c.name, ts: now - 60000 - i * 1000 })) changed++; });
      // 有的站点翻过头以后一直返回同一页：这一页没有任何新东西就当作翻完了
      if (mode !== 'refresh') st.cnext[c.id] = changed && pg < 60 && (!r.pagecount || pg < r.pagecount) ? pg + 1 : -1;
    } catch (e) { if (mode !== 'refresh') st.cnext[c.id] = -1; log.warn('片库', `${site.name} · ${c.name}: ${e.message}`); }
  }
}

function run(mode, list, f) {
  if (running) return running;
  stopFlag = false;
  const before = items.size;
  const w = { n: 0 };
  running = (async () => {
    notify();
    const work = async (site) => {
      if (stopFlag) return;
      await fg.calm(); // 手机上在放片子：放完再接着抓
      if (stopFlag) return;
      await fg.idle(); // 人正点开一部片子：等这一下忙完再去更新片库
      const st = stateOf(site.key);
      try {
        await withTimeout((deps.api.isCms(site) ? crawlCms : crawlSpider)(site, st, mode, f, w), 90000, '超时');
        st.err = '';
        st.fails = 0;
        if (mode === 'refresh' && !stopFlag) st.time = Date.now(); // 中途被打断的不算更新过，下一轮重新来
      } catch (e) {
        st.err = e.message;
        st.et = Date.now();
        st.fails = (st.fails || 0) + 1;
        if (mode === 'refresh' && !st.time) st.tried = Date.now();
        log.warn('片库', `${site.name}: ${e.message}`);
      }
    };
    // 脚本源（JS、Python）一个要花的处理器时间是普通接口的几十倍：手机上同时最多两个，普通接口另走一路，不用排在它们后面
    if (MOBILE) await Promise.all([pool(list.filter((s) => !heavy(s)), 5, work), pool(list.filter(heavy), 2, work)]);
    else await pool(list, 5, work);
    return { added: items.size - before, work: w.n };
  })().finally(() => { running = null; dirty = true; if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; saveSoon(); }, 45000); notify(); });
  return running;
}

/** 更新：新加的源马上抓，其余的隔一阵才重新看一眼最新的几页 */
function refresh(force) {
  if (!loaded) return Promise.resolve({ added: 0 });
  prune();
  const now = Date.now();
  const list = deps.sites().filter((s) => s.supported && !s.hide && !SEARCH_ONLY.has(s.kind)).filter((s) => {
    const st = siteState[s.key];
    if (force || !st) return true;
    // 连不上的源隔得越来越久才再试（5 分钟、10 分钟、20 分钟……最长 6 小时），不让一堆失效的源拖着后台空转
    if (st.err) return now - (st.et || st.tried || 0) > Math.min(6 * 3600000, 150000 * 2 ** Math.min(st.fails || 1, 8));
    if (!st.time) return now - (st.tried || 0) > 60000;
    return now - st.time > (MOBILE && heavy(s) ? HEAVY_EVERY : REFRESH_EVERY) - 60000;
  });
  if (!list.length) return Promise.resolve({ added: 0 });
  return run('refresh', list);
}

/**
 * 翻到头了：往更早的内容里再找。一轮没找到符合条件的就接着下一轮，直到找到、各个源都翻完了、或者超过十来秒。
 * 返回新增了多少；pending 表示时间到了但源还没翻完，后台有了新内容会再通知界面。
 */
async function more(f = {}) {
  if (!loaded) return { added: 0 };
  const total = () => query(Object.assign({}, f, { page: 1, size: 1, offset: 0 })).total;
  const before = total(); // 正好赶上后台在更新的话，更新带来的也算新增
  const t0 = Date.now();
  if (running) await running.catch(() => {});
  for (;;) {
    const list = deps.sites().filter((s) => s.supported && !s.hide && !SEARCH_ONLY.has(s.kind) && (!f.site || s.key === f.site));
    const r = await run('deepen', list, f).catch(() => ({ work: 0 }));
    const filled = await enrich(f);
    const added = total() - before;
    if (added > 0 || !(r.work + filled)) return { added, pending: false };
    if (Date.now() - t0 > 12000) return { added: 0, pending: true };
  }
}

/** 有些源的列表里没有地区、年份、题材：按这些筛的时候，去详情里把它们补上 */
async function enrich(f) {
  const genre = f.genre === NO_GENRE ? '' : f.genre; // 找「其他」的时候不去补类型
  if (!f.area && !f.year && !genre) return 0;
  const live = new Map(deps.sites().filter((s) => s.supported && !s.hide).map((s) => [s.key, s]));
  const todo = [];
  for (const e of sortedList()) {
    if (e.d || ((!f.area || e.a) && (!f.year || e.y) && (!genre || (e.g && e.g.length))) || (f.type && e.t !== f.type)) continue;
    const k = Object.keys(e.s).find((x) => live.has(x) && (!f.site || x === f.site));
    if (k) todo.push([e, live.get(k)]);
    if (todo.length >= 24) break;
  }
  await pool(todo, 4, async ([e, site]) => {
    e.d = 1;
    try { learnDetail(e, await withTimeout(deps.api.detailContent(site, e.s[site.key].i), 12000)); } catch { /* 补不上就算了 */ }
  });
  return todo.length;
}

function learnDetail(e, vod) {
  let changed = false;
  const at = String(vod.vod_area || '').split(/[,，/|、\s]+/).filter(Boolean)[0] || '';
  const area = areaOf(at);
  if (!e.a && area) { e.a = area; e.at = at; changed = true; }
  const y = yearOf(vod.vod_year);
  if (!e.y && y) { e.y = y; changed = true; }
  if (!e.p && vod.vod_pic) { e.p = vod.vod_pic; changed = true; }
  if (e.t === 'other' && typeOf(vod.type_name)) { e.t = typeOf(vod.type_name); changed = true; }
  if (!e.g || e.g.length < 3) { const g = genresOf(vod, ''); const merged = [...new Set((e.g || []).concat(g))].slice(0, 6); if (merged.length !== (e.g || []).length) { e.g = merged; changed = true; } }
  if (changed) touch();
}

// ---------- 片源 ----------
/** 一部片子有哪些源能播：先看片库里记着的，再到其余的源里按片名搜。每找到一个就发给界面，量出清晰度后再发一次 */
async function sources(req) {
  const state = { stop: false };
  tokens.set(req.token, state);
  const emit = (source) => { if (!state.stop) deps.send('sources:item', { token: req.token, source }); };
  // 找片源要连只能搜的 Animeko 源一起找（推送不算源）
  const hideAdult = !!deps.settings().contentFilter && typeof deps.isAdultSite === 'function';
  const live = new Map(deps.sites().filter((s) => s.supported && !s.hide && s.kind !== 'push' && !(hideAdult && deps.isAdultSite(s))).map((s) => [s.key, s]));
  const want = norm(req.name);
  const same = byName.get(want) || [];
  const e = (req.id && items.get(req.id)) || same.find((x) => compatible(x, req.type || 'other', yearOf(req.year))) || same[0];
  const seen = new Set();
  const sitesDone = new Set();
  const probing = [];
  let active = 0;
  const waiting = [];
  // 量清晰度要多读一段数据，同时最多两个
  const probe = (fn) => new Promise((done) => {
    const go = () => { active++; fn().catch(() => {}).finally(() => { active--; done(); const next = waiting.shift(); if (next) next(); }); };
    if (active < 2) go(); else waiting.push(go);
  });
  const add = async (site, vodId) => {
    const key = site.key + '|' + vodId;
    if (seen.has(key) || state.stop) return;
    seen.add(key);
    let vod;
    try { vod = await withTimeout(deps.api.detailContent(site, vodId), 15000); } catch { return; }
    const flags = (vod.flags || []).filter((x) => x.episodes.length);
    if (!flags.length || state.stop || sitesDone.has(site.key)) return;
    sitesDone.add(site.key); // 一个源只列一条
    const entry = byRef.get(key) || e;
    if (entry) learnDetail(entry, vod);
    const ref = entry && entry.s[site.key] && entry.s[site.key].i === String(vodId) ? entry.s[site.key] : null;
    const g = Q.guess([vod.vod_remarks, flags.map((x) => x.flag).join(' '), site.name]);
    const src = {
      siteKey: site.key, siteName: site.name, vodId: String(vodId), name: vod.vod_name, remarks: vod.vod_remarks || '',
      lines: flags.length, eps: Math.max(...flags.map((x) => x.episodes.length)), h: (ref && ref.q) || g.h, cam: g.cam, sure: !!(ref && ref.q),
    };
    src.label = Q.label(src.h, src.cam);
    src.score = Q.score(src.h, src.cam);
    emit(src);
    if (src.sure || src.cam) return;
    const ep = flags.map((x) => x.episodes[0]).find((x) => /^https?:\/\/[^\s]+\.(m3u8|mp4)(\?|$)/i.test(x.url));
    if (ep) probing.push(probe(async () => {
      if (state.stop) return;
      const h = await Q.probe(ep.url, site.header || {});
      if (!h || state.stop) return;
      if (ref) { ref.q = h; touch(); }
      emit(Object.assign(src, { h, sure: true, label: Q.label(h), score: Q.score(h) }));
    }));
  };
  try {
    const known = [];
    if (e) for (const [k, r] of Object.entries(e.s)) if (live.has(k)) known.push([live.get(k), r.i]);
    for (const r of req.refs || []) if (live.has(r.siteKey)) known.push([live.get(r.siteKey), String(r.vodId)]);
    if (MOBILE) known.sort(([x], [y]) => heavy(x) - heavy(y)); // 手机上先问快的接口，脚本源起得慢，排后面
    await pool(known, 4, async ([site, id]) => { await fg.calm(2); return add(site, id); });
    deps.send('sources:known', { token: req.token });
    // 眼下连不上的源不去搜（白等一个超时）；它恢复了，下一轮更新片库时会重新算进来
    const rest = [...live.values()].filter((s) => s.searchable && !failing(s.key) && !known.some(([x]) => x.key === s.key));
    const search = async (site) => {
      if (state.stop) return;
      await fg.calm(2); // 手机上已经放起来了：剩下的源先不找，停下或放不了的时候接着找
      if (state.stop) return;
      try {
        const r = await withTimeout(deps.api.searchContent(site, req.name, false, 1), (site.timeout || 15) * 1000 + 5000, '搜索超时');
        // 片名完全相同的才算；一个源里有好几条同名的，年份对得上的排前面
        const y = yearOf(req.year) || (e && e.y) || 0;
        const hits = r.list.filter((v) => norm(v.vod_name) === want || sameTitle(v.vod_name, req.name)).sort((a, b) => Math.abs((yearOf(a.vod_year) || y) - y) - Math.abs((yearOf(b.vod_year) || y) - y));
        for (const v of hits.slice(0, 2)) { upsert(site, v); await add(site, v.vod_id); }
      } catch { /* 这个源搜不到 */ }
    };
    await Promise.all([pool(rest.filter((s) => s.kind !== 'js' && s.kind !== 'py'), 6, search), pool(rest.filter((s) => s.kind === 'js' || s.kind === 'py'), 2, search)]);
    await Promise.all(probing);
  } finally {
    tokens.delete(req.token);
    if (!state.stop) deps.send('sources:done', { token: req.token });
  }
}

/**
 * 博物馆里的一部片子能不能播：片库里有就直接用；没有就到各个源里按片名搜，有一个源搜到就算找到。
 * 返回片库里的条目，或者 null（暂无片源）。
 */
async function locate(doc = {}, wait = 15000) {
  let hit = find(doc);
  if (hit || !doc.name) return hit;
  const list = deps.sites().filter((s) => s.supported && !s.hide && !SEARCH_ONLY.has(s.kind) && s.searchable);
  if (!list.length) return null;
  let done = false;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, wait);
    const search = async (site) => {
      if (done) return;
      try {
        const r = await withTimeout(deps.api.searchContent(site, doc.name, false, 1), Math.min(wait, (site.timeout || 15) * 1000), '搜索超时');
        const hits = r.list.filter((v) => sameTitle(v.vod_name, doc.name));
        for (const v of hits.slice(0, 3)) upsert(site, v);
        if (hits.length && !done && find(doc)) { done = true; clearTimeout(timer); resolve(); }
      } catch { /* 这个源搜不到 */ }
    };
    Promise.all([pool(list.filter((s) => s.kind !== 'js' && s.kind !== 'py'), 8, search), pool(list.filter((s) => s.kind === 'js' || s.kind === 'py'), 3, search)]).then(() => { clearTimeout(timer); resolve(); });
  });
  done = true;
  hit = find(doc);
  return hit;
}

function stopSources(token) { const s = tokens.get(token); if (s) s.stop = true; }

/** 实际播放时看到的分辨率比猜的准：记下来，下次直接用 */
function learn({ siteKey, vodId, h }) {
  const e = byRef.get(siteKey + '|' + vodId);
  const ref = e && e.s[siteKey];
  if (!ref || !(h > 0) || ref.q === h) return false;
  ref.q = h;
  touch();
  return true;
}

/** 把搜索结果也收进片库 */
/** 源里的这一条是不是已经认定成短剧了（搜索结果里要把它们拿掉） */
function isShort(siteKey, vodId) { const e = byRef.get(siteKey + '|' + vodId); return !!e && e.t === 'short'; }

function absorb(siteKey, list) {
  const site = deps.sites().find((s) => s.key === siteKey);
  if (site) for (const v of list || []) upsert(site, v);
}

// ---------- 存取 ----------
function index(e) {
  items.set(e.id, e);
  const list = byName.get(e.k);
  if (list) list.push(e); else byName.set(e.k, [e]);
  stemAdd(e);
  for (const k in e.s) byRef.set(k + '|' + e.s[k].i, e);
}

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(deps.file, 'utf8'));
    if (d && d.v === 2) {
      seq = d.seq || 0;
      siteState = d.sites || {};
      for (const [k, st] of Object.entries(siteState)) if (st.cls) clsMaps.set(k, new Map(st.cls.map((c) => [c.id, c])));
      for (const e of d.items || []) {
        if (!e || !e.id || !e.k || !e.s) continue;
        // 「台湾」并进了「港澳台」；以前记成「其他」的香港、澳门也挪过来
        if (e.a === 'tw' || (e.a === 'other' && /香港|澳门|澳門/.test(e.at || ''))) e.a = 'hmt';
        index(e);
      }
    }
  } catch { /* 没有或者坏了：重新抓 */ }
  sorted = null;
  ver++;
  loaded = true;
}

/** 去掉已经不在源库里的站点留下的记录；条目太多时丢掉最旧的 */
function prune() {
  const keep = new Set(deps.allKeys());
  let changed = false;
  for (const k of Object.keys(siteState)) if (!keep.has(k)) { delete siteState[k]; clsMaps.delete(k); changed = true; }
  const drop = (e) => { items.delete(e.id); stemDrop(e); const l = byName.get(e.k); if (l) { const i = l.indexOf(e); if (i >= 0) l.splice(i, 1); if (!l.length) byName.delete(e.k); } };
  for (const e of [...items.values()]) {
    for (const k of Object.keys(e.s)) if (!keep.has(k)) { byRef.delete(k + '|' + e.s[k].i); delete e.s[k]; changed = true; }
    if (!Object.keys(e.s).length) drop(e);
  }
  if (items.size > MAX_ITEMS) { for (const e of sortedList().slice(MAX_ITEMS)) { for (const k in e.s) byRef.delete(k + '|' + e.s[k].i); drop(e); } changed = true; }
  if (changed) { sorted = null; ver++; dirty = true; }
}

/** 平时存盘：不卡界面（异步写）；人正点开片子的时候往后放一放 */
let saving = false;
let saveRun = 0; // 每开始存一次加一：慢慢写的那一回写到一半，要是又有一回立刻存盘（退出、清空片库），它就认得出自己过时了
async function saveSoon() {
  if (!dirty || !loaded || saving) return;
  if (fg.busy()) { if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; saveSoon(); }, 5000); return; }
  saving = true;
  dirty = false;
  const run = ++saveRun;
  // 几万部一口气转成文字要卡住上百毫秒（这期间界面发来的请求都得等着）：分批转、分批写，每批之间让别的事情先走
  const tmp = deps.file + '.part';
  try {
    const all = [...items.values()];
    const out = fs.createWriteStream(tmp, { encoding: 'utf8' });
    const failed = new Promise((res, rej) => out.on('error', rej));
    failed.catch(() => {});
    const write = (text) => Promise.race([new Promise((res, rej) => { out.write(text, (err) => (err ? rej(err) : res())); }), failed]);
    await write(`{"v":2,"seq":${seq},"sites":${JSON.stringify(siteState)},"items":[`);
    for (let i = 0; i < all.length; i += 2000) {
      await write((i ? ',' : '') + all.slice(i, i + 2000).map((e) => JSON.stringify(e)).join(','));
      await new Promise((r) => setImmediate(r));
    }
    await write(']}');
    await Promise.race([new Promise((res) => out.end(res)), failed]);
    // 这期间有过一次立刻存盘：盘上已经是更新的内容了，这一份旧的不能再盖上去
    if (run !== saveRun) { await fs.promises.rm(tmp, { force: true }); return; }
    await fs.promises.rename(tmp, deps.file);
  } catch (e) { dirty = true; fs.promises.rm(tmp, { force: true }).catch(() => {}); log.warn('片库', '保存失败：' + e.message); } finally { saving = false; }
}

function save() {
  // 慢慢写的那一回还没写完也算没存好：退出时它来不及写完，这里要照现在的样子存一份
  if ((!dirty && !saving) || !loaded) return;
  dirty = false;
  saveRun++;
  try {
    const tmp = deps.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ v: 2, seq, sites: siteState, items: [...items.values()] }));
    fs.renameSync(tmp, deps.file);
  } catch (e) { log.warn('片库', '保存失败：' + e.message); }
}

function clear() {
  stopFlag = true;
  items.clear(); byName.clear(); byRef.clear(); byStem.clear(); clsMaps.clear();
  siteState = {}; sorted = null; ver++; seq = 0; dirty = true;
  save();
  changeTimer = changeTimer || setTimeout(notify, 0);
}

/** 片库几万部的时候读进来要一会儿：让界面先出来，紧跟着就读（见 warm）；在那之前谁要用就当场读 */
function ensure() { if (!loaded && deps) load(); }
let warmTimer = null;
/** 界面已经来要第一样东西了：留一点时间把页面和脚本发出去，然后就读 */
function warm(ms = 150) { if (loaded) return; clearTimeout(warmTimer); warmTimer = setTimeout(ensure, ms); }
function init(d) {
  deps = d;
  loaded = false;
  items.clear(); byName.clear(); byRef.clear(); byStem.clear(); clsMaps.clear();
  siteState = {};
  warm(process.env.EPHEMERA_HEADLESS ? 0 : 1000);
  if (tick) clearInterval(tick);
  tick = setInterval(() => refresh(false).catch(() => {}), 5 * 60000);
  if (tick.unref) tick.unref();
}

/** 源库变了：正在抓的停下，稍后按新的源重新来 */
let libTimer = null;
function libraryChanged(delay = 2500) {
  if (!loaded) return;
  stopFlag = true;
  sorted = null;
  ver++;
  clearTimeout(libTimer);
  libTimer = setTimeout(async () => { if (running) await running.catch(() => {}); refresh(false).catch(() => {}); }, delay);
}

const on = (fn) => (...a) => { ensure(); return fn(...a); };
module.exports = {
  init, refresh: on(refresh), more: on(more), query: on(query), fresh: on(fresh), hot: on(hot), related: on(related), suggest: on(suggest), stats: on(stats), failing: on(failing), sources: on(sources), learn: on(learn), absorb: on(absorb), isShort: on(isShort), clear: on(clear), find: on(find), locate: on(locate),
  warm, health, stopSources, save, saveSoon, libraryChanged, // 这几个不用等：还没读进来就是还没有
  TYPES, AREAS, norm, typeOf, areaOf, areaHint, genreHit, sameTitle, loose, stemOf,
};
