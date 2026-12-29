'use strict';
// 播放地址解析流程（对应 TVBox ParseJob）：直链 / JSON 解析 / 网页嗅探 / 超级解析
const http = require('./http');
const sites = require('./sites');
const sniffer = require('./sniffer');
const proxy = require('./proxy');
const log = require('./log');

const AUTO = { name: '自动匹配', type: 5, url: '', flag: [], header: {}, click: '', auto: true };
const GOD = { name: '超级解析', type: 4, url: '', flag: [], header: {}, click: '', god: true };

function parsesOf(cfg) {
  if (!cfg || !cfg.parses || !cfg.parses.length) return [];
  return [AUTO, GOD].concat(cfg.parses);
}

// 各个平台在线路名、解析接口的 flag 里常见的写法
const PLATFORMS = [
  [/(^|\.)qq\.com$/, ['qq', 'vqq', 'tencent', '腾讯']],
  [/(^|\.)(iqiyi|iq)\.com$/, ['qiyi', 'iqiyi', '奇艺', '爱奇艺']],
  [/(^|\.)youku\.com$/, ['youku', '优酷']],
  [/(^|\.)mgtv\.com$/, ['mgtv', 'imgo', '芒果']],
  [/(^|\.)bilibili\.com$/, ['bilibili', 'bili', '哔哩', 'b站']],
  [/(^|\.)sohu\.com$/, ['sohu', '搜狐']],
  [/(^|\.)(le|letv)\.com$/, ['letv', 'le', '乐视']],
  [/(^|\.)pptv\.com$/, ['pptv', 'pp聚力']],
  [/(^|\.)1905\.com$/, ['m1905', '1905']],
  [/(^|\.)ixigua\.com$/, ['xigua', '西瓜']],
  [/(^|\.)miguvideo\.com$/, ['migu', '咪咕']],
  [/(^|\.)(cctv|cntv)\.(com|cn)$/, ['cctv', 'cntv', '央视']],
];

/** 这条线路是哪个平台的：先看地址的域名，再看线路名 */
function platformOf(webUrl, flag) {
  let host = '';
  try { host = new URL(webUrl).hostname.toLowerCase(); } catch { /* 不是网址 */ }
  const f = String(flag || '').toLowerCase();
  for (const [re, names] of PLATFORMS) if ((host && re.test(host)) || names.some((n) => f === n || (n.length > 2 && f.includes(n)))) return names;
  return f ? [f] : [];
}

let memo = null; // 平台 → 上次解析成功的接口名
let memoIO = { load: () => ({}), save: () => {} };
function setMemoStore(io) { memoIO = io; memo = null; }
const memoAll = () => memo || (memo = Object.assign({}, memoIO.load() || {}));

/** 界面告诉这边：这个接口解析出来的地址到底放没放出来。放不了的不再记着，下次不先用它 */
function feedback({ pk, from, ok } = {}) {
  if (!pk || !from) return false;
  const m = memoAll();
  if (ok) { if (m[pk] === from) return false; m[pk] = from; } else { if (m[pk] !== from) return false; delete m[pk]; }
  memoIO.save(memo);
  return true;
}

// 比这还短的多半是解析接口塞回来的提示片（「解析失败」「请升级」之类），不是正片
const CLIP = Number(process.env.EPHEMERA_CLIP_SECS) || 35;

/**
 * 解析接口给的地址先看一眼再用：打不开的、返回网页的直接不要；
 * 只是一小段视频的记成 weak（别的接口都不行时才拿它顶上，万一这一集本来就是预告）。
 */
async function verify(r, signal) {
  const url = String(r.url || '');
  const headers = Object.assign({}, r.headers || {});
  const hls = /\.m3u8(\?|#|$)|[?&]type=m3u8/i.test(url);
  let res;
  try {
    res = await http.request(url, { headers: hls ? headers : Object.assign({ Range: 'bytes=0-4095' }, headers), timeout: 9000, maxSize: hls ? 4 << 20 : 256 << 10, signal });
  } catch (e) {
    if (/响应过大/.test(e.message)) return r; // 不认 Range、把整个文件发过来了：至少是个大文件
    throw new Error(`${r.from}: 地址打不开（${e.message}）`);
  }
  if (res.code >= 400) throw new Error(`${r.from}: 地址打不开（HTTP ${res.code}）`);
  const ct = String(res.headers['content-type'] || '').toLowerCase();
  const head = res.body.subarray(0, 600).toString('latin1');
  if (!/mpegurl/.test(ct) && !head.includes('#EXTM3U')) {
    if (/text\/html|application\/json/.test(ct) || /^\s*(<!doctype|<html|\{)/i.test(head)) throw new Error(`${r.from}: 返回的不是视频`);
    return r;
  }
  let body = res.body.toString('utf8');
  if (/#EXT-X-STREAM-INF/.test(body)) {
    const lines = body.split(/\r?\n/).map((l) => l.trim());
    const next = lines.slice(lines.findIndex((l) => l.startsWith('#EXT-X-STREAM-INF')) + 1).find((l) => l && !l.startsWith('#'));
    if (!next) throw new Error(`${r.from}: 播放列表是空的`);
    try {
      const v = await http.request(new URL(next, res.url || url).href, { headers, timeout: 8000, maxSize: 4 << 20, signal });
      if (v.code >= 400) throw new Error('HTTP ' + v.code);
      body = v.body.toString('utf8');
    } catch (e) { throw new Error(`${r.from}: 播放列表打不开（${e.message}）`); }
  }
  if (!/#EXTINF/.test(body)) throw new Error(`${r.from}: 播放列表是空的`);
  if (/#EXT-X-ENDLIST/.test(body)) {
    let total = 0;
    for (const m of body.matchAll(/#EXTINF:\s*([\d.]+)/g)) total += parseFloat(m[1]) || 0;
    if (total > 0 && total < CLIP) return Object.assign(r, { weak: true, secs: Math.round(total) });
  }
  return r;
}

/** JSON 解析，外加上面那一步检查 */
async function checkedParse(parse, webUrl, signal, opts) {
  const r = await verify(await jsonParse(parse, webUrl, signal), signal);
  if (!r.weak) return r;
  if (opts && opts.weak) opts.weak.push(r);
  throw new Error(`${parse.name}: 返回的只是一小段视频（${r.secs} 秒）`);
}

/**
 * 自动匹配：先用这个平台上次成功的接口；不行就让 flag 对得上的接口一起试；再不行换其余的接口。
 * skip 里是这次不要再用的接口（上一回解析出来的地址放不了，界面自动排除后再来）。
 */
async function autoParse(ctx, webUrl, flag, opts) {
  const skip = opts.skip || [];
  const all = (ctx.cfg.parses || []).filter((p) => !skip.includes(p.name) && !(p.type === 0 && skip.includes('网页解析')));
  if (!all.length) throw new Error(skip.length ? '所有解析接口都试过了' : '没有可用的解析');
  const names = platformOf(webUrl, flag);
  const key = names[0] || '*';
  const last = all.find((p) => p.name === memoAll()[key]);
  const done = (r) => { r.pk = key; if (r.from && !r.weak && all.some((p) => p.name === r.from) && memoAll()[key] !== r.from) { memoAll()[key] = r.from; memoIO.save(memo); } return r; };
  if (last) {
    try { return done(await doParse(ctx, last, webUrl, flag, opts)); } catch (e) { log.info('播放', `上次用的「${last.name}」这次不行：${e.message}`); }
  }
  const fits = (p) => (p.flag || []).some((f) => { const x = String(f).toLowerCase(); return names.some((n) => x === n || (n.length > 2 && x.includes(n))); });
  const matched = all.filter((p) => p !== last && fits(p));
  const rest = all.filter((p) => p !== last && !matched.includes(p));
  let err = null;
  for (const group of [matched, rest]) {
    if (!group.length) continue;
    try { return done(await race(ctx, group, webUrl, opts)); } catch (e) { err = e; }
  }
  for (const w of opts.weak || []) w.pk = key;
  throw err || new Error('没有可用的解析');
}

/** 一组接口一起试，谁先解析出地址用谁 */
async function race(ctx, group, webUrl, opts) {
  const ac = new AbortController();
  const timeout = (ctx.settings.sniffTimeout || 20);
  try {
    const tasks = group.filter((p) => p.type === 1).map((p) => checkedParse(p, webUrl, ac.signal, opts));
    const webs = group.filter((p) => p.type === 0 && p.url);
    if (webs.length === 1) tasks.push(sniff(ctx.settings, webs[0].url + webUrl, { headers: webs[0].header, click: opts.click, timeout, signal: ac.signal, extraCheck: opts.extraCheck }).then((r) => Object.assign(r, { from: webs[0].name })));
    else if (webs.length) {
      const page = `${proxy.base()}/parse?jxs=${encodeURIComponent(webs.map((w) => w.url).join(';'))}&url=${encodeURIComponent(webUrl)}`;
      tasks.push(sniffer.sniff(page, { timeout, signal: ac.signal, extraCheck: opts.extraCheck }).then((r) => Object.assign(r, { from: '网页解析' })));
    }
    return await firstSuccess(tasks);
  } finally { ac.abort(); }
}

function parsesByType(cfg, type, flag) {
  const items = (cfg.parses || []).filter((p) => p.type === type);
  const filtered = items.filter((p) => p.flag.includes(flag));
  return filtered.length ? filtered : items;
}

function pickParse(cfg, name) {
  const list = parsesOf(cfg);
  if (!list.length) return null;
  return list.find((p) => p.name === name) || list[0];
}

function jsonHeaders(obj, fallback) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === null || typeof v === 'object') continue;
    const lk = k.toLowerCase();
    if (lk === 'user-agent' || lk === 'ua') out['User-Agent'] = String(v);
    else if (lk === 'referer') out.Referer = String(v);
    else if (lk === 'cookie') out.Cookie = String(v);
  }
  if (obj && obj.header && typeof obj.header === 'object') Object.assign(out, http.normalizeHeaders(obj.header));
  if (obj && obj.headers && typeof obj.headers === 'object') Object.assign(out, http.normalizeHeaders(obj.headers));
  return Object.keys(out).length ? out : (fallback || {});
}

async function jsonParse(parse, webUrl, signal) {
  const r = await http.text(parse.url + webUrl, { headers: parse.header, timeout: 15000, signal });
  let obj;
  try { obj = JSON.parse(r.text.trim()); } catch { throw new Error(`${parse.name}: 返回的不是 JSON`); }
  let url = typeof obj.url === 'string' ? obj.url : '';
  if (!url && obj.data && typeof obj.data === 'object') url = obj.data.url || '';
  if (!url || !/^https?:\/\//.test(url) || url.length < 15) throw new Error(`${parse.name}: 没有返回有效地址`);
  return { url, headers: jsonHeaders(obj, parse.header), from: parse.name };
}

function firstSuccess(promises) {
  return new Promise((resolve, reject) => {
    let left = promises.length;
    const errors = [];
    if (!left) return reject(new Error('没有可用的解析'));
    for (const p of promises) {
      p.then(resolve, (e) => { errors.push(e.message); if (--left === 0) reject(new Error('全部解析失败：' + errors.slice(0, 4).join('；'))); });
    }
  });
}

/** 嗅探：内置浏览器，或设置里配置的第三方嗅探接口 */
async function sniff(settings, pageUrl, opts) {
  const sn = settings.sniffer || {};
  if (sn.type === 'thirdParty' && /^https?:\/\//.test(sn.url || '')) {
    const j = await http.json(http.withQuery(sn.url, { url: pageUrl, script: opts.click || undefined }), { timeout: (settings.sniffTimeout || 20) * 1000 + 5000, signal: opts.signal });
    const d = j.data && typeof j.data === 'object' ? j.data : j;
    if (!d.url) throw new Error('第三方嗅探没有返回地址');
    return { url: d.url, headers: http.normalizeHeaders(d.headers || d.header || {}) };
  }
  return sniffer.sniff(pageUrl, opts);
}

async function doParse(ctx, parse, webUrl, flag, opts) {
  if (parse.auto) return autoParse(ctx, webUrl, flag, opts);
  const { cfg, settings, site } = ctx;
  const ac = new AbortController();
  const signal = ac.signal;
  const timeout = (settings.sniffTimeout || 20);
  const extraCheck = opts.extraCheck;
  try {
    switch (parse.type) {
      case 0:
        return Object.assign(await sniff(settings, parse.url + webUrl, { headers: parse.header, click: opts.click, timeout, signal, extraCheck }), { from: parse.name || '嗅探' });
      case 1:
        return await checkedParse(parse, webUrl, signal, opts);
      default: {
        // 2 JSON扩展 / 3 JSON聚合 / 4 超级解析：并发所有 JSON 解析 + 网页解析
        const json = parsesByType(cfg, 1, flag);
        const webs = parse.type === 4 ? parsesByType(cfg, 0, flag) : [];
        const tasks = json.map((p) => checkedParse(p, webUrl, signal, opts));
        if (webs.length) {
          const page = `${proxy.base()}/parse?jxs=${encodeURIComponent(webs.map((w) => w.url).join(';'))}&url=${encodeURIComponent(webUrl)}`;
          tasks.push(sniffer.sniff(page, { timeout, signal, extraCheck }).then((r) => Object.assign(r, { from: '网页解析' })));
        }
        if (!tasks.length) tasks.push(sniff(settings, webUrl, { timeout, signal, click: opts.click, extraCheck }).then((r) => Object.assign(r, { from: '嗅探' })));
        return await firstSuccess(tasks);
      }
    }
  } finally {
    ac.abort();
  }
}

const VIDEO_RE = /\.(m3u8|mp4|flv|mkv|avi|mov|wmv|webm|m4v|mpd|mp3|m4a|aac|ts)(\?|$|#)/i;

/**
 * 解析播放：返回 {url, headers, from, qualities, msg}
 */
async function resolvePlay(ctx, { flag, id, parseName, skip }) {
  const { site, cfg } = ctx;
  const r = await sites.playerContent(site, flag, id, cfg.flags);
  const headers = http.normalizeHeaders(r.header);
  log.info('播放', `${site.name} parse=${r.parse} jx=${r.jx} url=${r.url}${r.playUrl ? ' playUrl=' + r.playUrl : ''}`);
  if (/^(magnet|thunder|ed2k|ftp):/i.test(r.url)) throw new Error('暂不支持磁力/迅雷链接：' + r.url.slice(0, 60));
  let extraCheck = null;
  if (site.kind === 'js' && await sites.sniffer(site).catch(() => false)) extraCheck = (u) => sites.isVideo(site, u);
  if (r.parse === 0 && r.jx === 0) {
    return { url: convertUrl(r.url), headers, from: '', qualities: r.qualities, subs: r.subs, danmaku: r.danmaku, format: r.format };
  }
  const useParse = (!r.playUrl && cfg.flags.includes(flag)) || r.jx === 1;
  let parse = null;
  if (useParse) parse = pickParse(cfg, parseName);
  if (r.playUrl.startsWith('json:')) parse = { name: 'JSON', type: 1, url: r.playUrl.slice(5), header: {}, flag: [] };
  else if (r.playUrl.startsWith('parse:')) parse = (cfg.parses || []).find((p) => p.name === r.playUrl.slice(6)) || parse;
  // 上一回用的接口放不了（skip 里点了名）：改成在剩下的接口里自动匹配
  const skipped = Array.isArray(skip) ? skip : [];
  const have = (cfg.parses || []).length > 0;
  if (parse && skipped.length && !parse.auto && (parse.god || skipped.includes(parse.name))) {
    if (!have) throw new Error('这条线路的解析放不了，也没有别的解析接口可换');
    parse = AUTO;
  }
  if (!parse || (parse.type === 0 && !parse.url)) {
    if (!skipped.includes('嗅探')) parse = { name: '嗅探', type: 0, url: r.playUrl, header: {}, flag: [] };
    else if (have && /^https?:\/\//.test(r.url)) parse = AUTO;
    else throw new Error('这条线路没有别的办法可试了');
  }
  parse = Object.assign({}, parse, { header: Object.keys(parse.header || {}).length ? parse.header : headers });
  const click = site.click || r.click;
  log.info('播放', `使用解析：${parse.name}（type ${parse.type}）`);
  const weak = [];
  let res;
  try {
    res = await doParse(ctx, parse, r.url, flag, { click, extraCheck, skip: skipped, weak });
  } catch (e) {
    // 能用的一个都没有，但有接口给了一小段视频：先放它（这一集可能本来就是预告、花絮）
    if (!weak.length) throw e;
    res = weak[0];
    log.info('播放', `别的接口都不行，先用「${res.from}」给的这一小段（${res.secs} 秒）`);
  }
  return { url: res.url, headers: http.normalizeHeaders(res.headers), from: res.from, qualities: null, subs: r.subs, weak: !!res.weak, pk: res.pk || '' };
}

function convertUrl(url) {
  if (url.startsWith('proxy://')) return proxy.base() + '/proxy?' + url.slice('proxy://'.length);
  return url;
}

/** 判断媒体类型 */
async function detectKind(url, headers) {
  if (/^(rtmp|rtsp|rtp|udp|mms):/i.test(url)) return 'external';
  const clean = url.split('#')[0];
  if (/\.m3u8(\?|$)|\/m3u8\b|[?&]type=m3u8/i.test(clean)) return 'hls';
  if (/\.flv(\?|$)/i.test(clean)) return 'flv';
  if (/\.(mp4|m4v|webm|mov|mkv|mp3|m4a|aac|ogg)(\?|$)/i.test(clean)) return 'native';
  if (/\.mpd(\?|$)/i.test(clean)) return 'dash';
  // 探测
  try {
    const h = Object.assign({}, headers, { Range: 'bytes=0-2047' });
    const r = await http.request(url, { headers: h, timeout: 10000, maxSize: 4 * 1024 * 1024 });
    const ct = String(r.headers['content-type'] || '').toLowerCase();
    const head = r.body.subarray(0, 2048).toString('latin1');
    if (/mpegurl/.test(ct) || head.includes('#EXTM3U')) return 'hls';
    if (head.startsWith('FLV') || /x-flv/.test(ct)) return 'flv';
    if (/dash\+xml/.test(ct) || head.includes('<MPD')) return 'dash';
    return 'native';
  } catch {
    return 'native';
  }
}

/** 生成播放器可用的地址（经本地代理，附带请求头、去广告） */
async function playable(url, headers, siteKey) {
  const kind = await detectKind(url, headers);
  let src = url;
  if (kind === 'hls') src = proxy.mk('m3u8', url, headers) + (siteKey ? '&k=' + encodeURIComponent(siteKey) : '');
  else if (kind === 'flv' || kind === 'native' || kind === 'dash') src = proxy.mk('stream', url, headers);
  return { kind, src, url, headers };
}

module.exports = { resolvePlay, playable, parsesOf, detectKind, GOD, AUTO, sniff, jsonParse, setMemoStore, platformOf, feedback, verify, CLIP };
