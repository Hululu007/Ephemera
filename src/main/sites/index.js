'use strict';
// 站点接口统一调度：type 0/1 (苹果CMS)、type 3 (JS / Python 爬虫)、type 4 (远程 HTTP 爬虫)
const http = require('../http');
const R = require('./result');
const { pool } = require('../util');
const adapters = require('./adapters');

let spiders = null; // JS 爬虫管理器（延迟注入）
let pySpiders = null;
const extCache = new Map();

function setManagers(js, py) {
  spiders = js;
  pySpiders = py;
}

function timeoutOf(site) {
  return site.timeout > 0 ? site.timeout * 1000 : 15000;
}

function ac(type) {
  return type === 0 ? 'videolist' : 'detail';
}

async function fetchExt(site) {
  if (!site.ext.startsWith('http')) return site.ext;
  if (extCache.has(site.key)) return extCache.get(site.key);
  try {
    const r = await http.text(site.ext, { timeout: timeoutOf(site) });
    const v = r.text && r.code < 400 ? r.text : site.ext;
    extCache.set(site.key, v);
    return v;
  } catch {
    return site.ext;
  }
}

async function call(site, params, ext) {
  const p = Object.assign({}, params);
  const e = ext !== undefined ? ext : site.ext;
  if (e) p.extend = e;
  const headers = Object.assign({}, site.header);
  if (e && e.length > 1000) {
    const r = await http.text(site.api, {
      method: 'POST', headers: Object.assign(headers, { 'Content-Type': 'application/x-www-form-urlencoded' }),
      body: http.buildQuery(p), timeout: timeoutOf(site),
    });
    return r.text;
  }
  const r = await http.text(http.withQuery(site.api, p), { headers, timeout: timeoutOf(site) });
  if (r.code >= 400) throw new Error('接口返回 HTTP ' + r.code);
  return r.text;
}

function isSpider(site) {
  return site.type === 3;
}

function spiderOf(site) {
  if (site.kind === 'js') {
    if (!spiders) throw new Error('JS 运行时未就绪');
    return spiders;
  }
  if (site.kind === 'py') {
    if (!pySpiders) throw new Error('Python 运行时未就绪');
    return pySpiders;
  }
  throw new Error('该站点使用安卓 Jar 爬虫（' + site.api + '），桌面端无法运行');
}

function setTypes(site, result) {
  for (const c of result.class) {
    if (result.filters[c.type_id]) c.filters = result.filters[c.type_id];
  }
  if (site.categories.length) {
    const byName = new Map(result.class.map((c) => [c.type_name, c]));
    const types = site.categories.map((n) => byName.get(n)).filter(Boolean);
    if (types.length) result.class = types;
  }
  return result;
}

async function fetchPic(site, result) {
  if (site.type > 2 || !result.list.length || result.list[0].vod_pic) return result;
  const empty = !site.categories.length;
  const ids = result.list.filter((v) => empty || site.categories.includes(v.type_name)).map((v) => v.vod_id);
  if (!ids.length) { result.list = []; return result; }
  try {
    const text = await call(site, { ac: ac(site.type), ids: ids.join(',') }, '');
    const detail = R.fromType(site.type, text);
    if (detail.list.length) result.list = detail.list;
  } catch { /* 保留原列表 */ }
  return result;
}

async function homeContent(site) {
  if (!site.supported) throw new Error('不支持的站点类型：' + site.kind);
  if (adapters.has(site.kind)) {
    const home = R.fromJson(await adapters.call(site, 'home', {}));
    try { const list = R.fromJson(await adapters.call(site, 'homeVod', {})).list; if (list.length) home.list = list; } catch { /* 无推荐 */ }
    return setTypes(site, home);
  }
  if (isSpider(site)) {
    const sp = spiderOf(site);
    const home = await sp.call(site, 'home', [true]);
    let video = null;
    try { video = await sp.call(site, 'homeVod', []); } catch (e) { video = null; }
    const result = R.fromJson(home);
    const list = R.fromJson(video).list;
    if (list.length) result.list = list;
    return setTypes(site, result);
  }
  if (site.type === 4) {
    const ext = await fetchExt(site);
    const text = await call(site, { filter: 'true' }, ext);
    return setTypes(site, R.fromJson(text));
  }
  const r = await http.text(site.api, { headers: site.header, timeout: timeoutOf(site) });
  const result = R.fromType(site.type, r.text);
  await fetchPic(site, result);
  return setTypes(site, result);
}

async function categoryContent(site, tid, pg, filter, extend) {
  extend = extend || {};
  pg = String(pg || 1);
  if (adapters.has(site.kind)) return R.fromJson(await adapters.call(site, 'category', { tid: String(tid), page: parseInt(pg, 10), extend }));
  if (isSpider(site)) {
    const text = await spiderOf(site).call(site, 'category', [String(tid), pg, !!filter, extend]);
    return R.fromJson(text);
  }
  const params = {};
  if (site.type === 1 && Object.keys(extend).length) params.f = JSON.stringify(extend);
  if (site.type === 4) params.ext = Buffer.from(JSON.stringify(extend), 'utf8').toString('base64url');
  params.ac = ac(site.type);
  params.t = tid;
  params.pg = pg;
  const ext = site.type === 4 ? await fetchExt(site) : undefined;
  const text = await call(site, params, ext);
  return R.fromType(site.type, text);
}

async function detailContent(site, id) {
  let result;
  if (site.kind === 'push') {
    const vod = { vod_id: id, vod_name: id.length > 60 ? id.slice(0, 60) + '…' : id, vod_pic: '', vod_play_from: '推送', vod_play_url: '播放$' + id, vod_content: '直接播放或嗅探链接：' + id };
    vod.flags = R.parseEpisodes(vod);
    return vod;
  }
  if (adapters.has(site.kind)) result = R.fromJson(await adapters.call(site, 'detail', { ids: String(id) }));
  else if (isSpider(site)) {
    result = R.fromJson(await spiderOf(site).call(site, 'detail', [String(id)]));
  } else {
    const ext = site.type === 4 ? await fetchExt(site) : undefined;
    result = R.fromType(site.type, await call(site, { ac: ac(site.type), ids: id }, ext));
  }
  const vod = result.list[0];
  if (!vod) throw new Error('没有获取到详情');
  if (!vod.vod_id) vod.vod_id = String(id);
  vod.flags = R.parseEpisodes(vod);
  return vod;
}

/** 片库用：标准采集接口（type 0/1）可以按更新时间一页页往回翻 */
function isCms(site) {
  return (site.type === 0 || site.type === 1) && !adapters.has(site.kind) && site.kind !== 'push';
}

/** 片库用：站点的分类。采集接口只取分类，不取列表；其余站点顺带把首页推荐带回来 */
async function classes(site) {
  if (!isCms(site)) { const h = await homeContent(site); return { class: h.class, list: h.list }; }
  const r = await http.text(site.api, { headers: site.header, timeout: timeoutOf(site) });
  if (r.code >= 400) throw new Error('接口返回 HTTP ' + r.code);
  return { class: setTypes(site, R.fromType(site.type, r.text)).class, list: [] };
}

/** 片库用：采集接口按更新时间倒序的第 pg 页（带完整字段），tid 不为空时只取这个分类 */
async function latest(site, pg, tid) {
  const params = { ac: ac(site.type), pg: String(pg || 1) };
  if (tid) params.t = tid;
  return R.fromType(site.type, await call(site, params, ''));
}

async function searchContent(site, wd, quick, pg) {
  pg = String(pg || 1);
  let result;
  if (adapters.has(site.kind)) result = R.fromJson(await adapters.call(site, 'search', { wd, page: parseInt(pg, 10) }));
  else if (isSpider(site)) {
    const args = pg === '1' ? [wd, !!quick] : [wd, !!quick, pg];
    result = R.fromJson(await spiderOf(site).call(site, 'search', args));
  } else {
    const params = { wd, quick: String(!!quick), extend: '' };
    if (pg !== '1') params.pg = pg;
    const ext = site.type === 4 ? await fetchExt(site) : undefined;
    // extend 参数由 call 统一追加
    delete params.extend;
    const text = await call(site, params, ext !== undefined ? ext : site.ext || '');
    result = await fetchPic(site, R.fromType(site.type, text));
  }
  return result;
}

const VIDEO_EXT = /\.(m3u8|mp4|flv|mkv|avi|mov|wmv|webm|ts|m4v|mpd|mp3|m4a|aac)(\?|$|#)/i;

async function playerContent(site, flag, id, vipFlags) {
  if (site.kind === 'push') {
    const direct = VIDEO_EXT.test(id) || require('../util').SNIFFER.test(id) || /^(rtmp|rtsp):/i.test(id);
    return { url: id, flag, header: {}, playUrl: '', parse: direct ? 0 : 1, jx: 0, qualities: null, click: '', subs: [], msg: '' };
  }
  if (adapters.has(site.kind)) {
    const p = await adapters.call(site, 'play', { flag, play: id });
    const r = R.playResult({ url: p.url, parse: p.parse, jx: p.jx, header: p.headers, click: p.script && p.script.runScript });
    if (Array.isArray(p.quality) && p.quality.length > 1) r.qualities = p.quality;
    r.flag = flag;
    r.header = Object.assign({}, site.header, http.normalizeHeaders(r.header));
    if (!r.url) throw new Error('没有获取到播放地址');
    return r;
  }
  if (isSpider(site)) {
    const text = await spiderOf(site).call(site, 'play', [flag, id, vipFlags || []]);
    const r = R.playResult(text);
    if (!r.flag) r.flag = flag;
    r.header = Object.assign({}, site.header, http.normalizeHeaders(r.header));
    if (!r.url && !r.qualities) throw new Error(r.msg || '爬虫没有返回播放地址');
    return r;
  }
  if (site.type === 4) {
    const ext = await fetchExt(site);
    const text = await call(site, { play: id, flag }, ext);
    const r = R.playResult(text);
    if (!r.flag) r.flag = flag;
    r.header = Object.assign({}, site.header, http.normalizeHeaders(r.header));
    return r;
  }
  const isVideo = VIDEO_EXT.test(id) || require('../util').SNIFFER.test(id);
  return {
    url: id, flag, header: Object.assign({}, site.header), playUrl: site.playUrl,
    parse: isVideo && !site.playUrl ? 0 : 1, jx: 0, qualities: null, click: site.click, subs: [], msg: '',
  };
}

async function proxy(site, params) {
  return spiderOf(site).proxy(site, params);
}

async function sniffer(site) {
  if (!isSpider(site)) return false;
  try { return !!(await spiderOf(site).call(site, 'sniffer', [])); } catch { return false; }
}

async function isVideo(site, url) {
  if (!isSpider(site)) return false;
  try { return !!(await spiderOf(site).call(site, 'isVideo', [url])); } catch { return false; }
}

function clearCache() {
  extCache.clear();
  adapters.clear();
}

module.exports = {
  setManagers, homeContent, categoryContent, detailContent, searchContent, playerContent, proxy, sniffer, isVideo,
  clearCache, pool, VIDEO_EXT, isCms, classes, latest,
};
