'use strict';
// TVBox 配置加载：多仓、图片隐藏配置、2423 加密配置、相对路径修复、规范化
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL, fileURLToPath } = require('url');
const http = require('./http');
const { parseLoose, resolveUrl, b64d } = require('./util');

// 带参数的相对脚本地址（"./x.js?a=./b"）：开头补成完整地址，参数里的 ./ 原样留着。只在一个字符串里面找，不能跨到别的字段上去
const JS_URI = /"(\.|\.\.)\/[^"\n]*?\.js\?[^"\n]*"/g;

function isLocalPath(url) {
  return /^[a-zA-Z]:[\\/]/.test(url) || url.startsWith('/') || url.startsWith('\\\\');
}

function normalizeUrl(url) {
  url = String(url || '').trim();
  if (isLocalPath(url)) return pathToFileURL(url).href;
  if (url.startsWith('clan://localhost/')) return pathToFileURL(url.replace('clan://localhost/', '')).href;
  if (!/^[a-z]+:\/\//i.test(url) && /^[\w.-]+\.[a-z]{2,}/i.test(url)) return 'http://' + url;
  return url;
}

async function fetchRaw(url) {
  if (url.startsWith('file://')) return fs.readFileSync(fileURLToPath(url));
  const r = await http.request(url, { headers: { 'User-Agent': http.DEFAULT_UA }, timeout: 20000 });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  return r.body;
}

function hexToBuf(hex) {
  return Buffer.from(hex.replace(/[^0-9a-fA-F]/g, ''), 'hex');
}

function padEnd(key) {
  return (key + '0000000000000000').slice(0, Math.max(16, key.length));
}

function aesDecrypt(alg, keyStr, ivStr, data) {
  let key = Buffer.from(padEnd(keyStr), 'utf8');
  const size = key.length <= 16 ? 16 : key.length <= 24 ? 24 : 32;
  key = Buffer.concat([key, Buffer.alloc(32)]).subarray(0, size);
  const algo = `aes-${size * 8}-${alg}`;
  const iv = ivStr === null ? null : Buffer.concat([Buffer.from(padEnd(ivStr), 'utf8'), Buffer.alloc(16)]).subarray(0, 16);
  const d = crypto.createDecipheriv(algo, key, iv);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

function cbc(data) {
  data = data.replace(/\s+/g, '');
  const decode = hexToBuf(data).toString('utf8').toLowerCase();
  const key = decode.substring(decode.indexOf('$#') + 2, decode.indexOf('#$'));
  const iv = decode.substring(decode.length - 13);
  const body = data.substring(data.indexOf('2324') + 4, data.length - 26);
  return aesDecrypt('cbc', key, iv, hexToBuf(body));
}

function ecb(data, key) {
  return aesDecrypt('ecb', key, null, hexToBuf(data.trim()));
}

function extractBase64(text) {
  const m = /[A-Za-z0-9]{8}\*\*/.exec(text);
  if (!m) return '';
  return text.substring(m.index + 10);
}

function decodeData(buf, key) {
  let data = buf.toString('utf8');
  if (data.charCodeAt(0) === 0xfeff) data = data.slice(1);
  const trimmed = data.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return data;
  if (data.includes('**')) {
    const ex = extractBase64(buf.toString('latin1'));
    if (ex) data = Buffer.from(ex.replace(/[^A-Za-z0-9+/=_-]/g, ''), 'base64').toString('utf8');
  }
  if (data.trim().startsWith('2423')) data = cbc(data.trim());
  if (key && !/^\s*[{[]/.test(data)) data = ecb(data, key);
  return data;
}

function fix(url, data) {
  data = data.replace(JS_URI, (ext) => {
    let t = ext.replace('"./', '"' + resolveUrl(url, './')).replace('"../', '"' + resolveUrl(url, '../'));
    return t.replace(/\.\//g, '__JS1__').replace(/\.\.\//g, '__JS2__');
  });
  if (data.includes('../')) data = data.split('../').join(resolveUrl(url, '../'));
  if (data.includes('./')) data = data.split('./').join(resolveUrl(url, './'));
  data = data.split('__JS1__').join('./').split('__JS2__').join('../');
  return data;
}

/** 读取并解码配置，返回 {url, json}。 */
async function fetchConfig(input) {
  let url = String(input || '').trim();
  let key = '';
  if (url.includes(';')) {
    const parts = url.split(';');
    url = parts[0];
    if (parts.length >= 3) key = parts[2];
  }
  url = normalizeUrl(url);
  const buf = await fetchRaw(url);
  const data = fix(url, decodeData(buf, key));
  let json;
  try { json = parseLoose(data); } catch (e) {
    throw new Error('配置解析失败（不是有效的 TVBox 配置）：' + e.message.slice(0, 80));
  }
  return { url, json };
}

/** 手上已经有配置的原文（比如从镜像取回来的副本）：按它原本所在的地址解码、补全相对路径，返回 JSON */
function parseText(baseUrl, buf, key) {
  return parseLoose(fix(baseUrl, decodeData(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8'), key || '')));
}

// ---------- 规范化 ----------

function str(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function toInt(v, def) {
  if (v === undefined || v === null || v === '') return def;
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? def : n;
}

function headerMap(h) {
  return http.normalizeHeaders(h);
}

/** 判断站点由哪种引擎处理 */
const CSP_MAP = { csp_xbpq: 'xbpq', csp_xyqhiker: 'xyq', csp_xyq: 'xyq', csp_appysv2: 'appys', csp_appys: 'appys', csp_appget: 'appget', csp_appqi: 'appqi', csp_appqiji: 'appqi', csp_appfox: 'appfox' };
// 同一种格式在不同的 Jar 包里换了个类名（csp_HBPQ、csp_HBPQCAT 就是 XBPQ 规则，csp_AppGet2、csp_HBAppQiCAT 还是那套 App 接口……）：
// 去掉包名带的前缀 HB、后缀 CAT / Guard 再认，别把能跑的当成 Jar 滤掉
const CSP_BASE = { xbpq: 'xbpq', hbpq: 'xbpq', xyqhiker: 'xyq', xyqhikeral: 'xyq', xyq: 'xyq', appysv2: 'appys', appys: 'appys', appget: 'appget', appget2: 'appget', appqi: 'appqi', appqiji: 'appqi', appfox: 'appfox' };
function cspKind(clean) {
  if (CSP_MAP[clean]) return CSP_MAP[clean];
  if (!clean.startsWith('csp_')) return '';
  const n = clean.slice(4).replace(/(cat|guard)$/, '');
  return CSP_BASE[n] || CSP_BASE[n.replace(/^hb/, '')] || '';
}
/** csp_HBcms10CAT 这类：其实就是一个采集接口，地址写在 ext 里 */
const CMS_ALIAS = /^csp_hbcms\d*(cat)?$/i;

function spiderKind(site) {
  if (site.kind && site.kind !== 'auto') return site.kind;
  if (site.type === 0 || site.type === 1 || site.type === 2) return 'cms';
  if (site.type === 4) return 'remote';
  if (site.type === 3) {
    const api = site.api || '';
    const clean = api.split('?')[0].toLowerCase();
    if (cspKind(clean)) return cspKind(clean);
    if (clean.endsWith('.js') || clean.endsWith('.mjs') || /^js_/i.test(api)) return 'js';
    if (clean.endsWith('.py') || /^py_/i.test(api)) return 'py';
    if (/^csp_/i.test(api)) return 'jar';
    if (/^https?:\/\//.test(api) && /\.js/i.test(api)) return 'js';
    return 'jar';
  }
  return 'unknown';
}

const SUPPORTED = { cms: true, remote: true, js: true, py: true, xbpq: true, xyq: true, appys: true, appget: true, appqi: true, appfox: true, catvod: true, drpy0: true, animeko: true };

function normalizeSite(s, idx) {
  const site = {
    key: str(s.key || s.name || ('site' + idx)),
    name: str(s.name || s.key || ('站点' + idx)),
    type: toInt(s.type, 0),
    api: str(s.api).trim(),
    ext: str(s.ext),
    jar: str(s.jar),
    playUrl: str(s.playUrl),
    click: str(s.click),
    searchable: toInt(s.searchable, 1) !== 0,
    quickSearch: toInt(s.quickSearch, 1) !== 0,
    filterable: toInt(s.filterable, 1) !== 0,
    changeable: toInt(s.changeable, 1) !== 0,
    hide: toInt(s.hide, 0) === 1,
    timeout: toInt(s.timeout, 0),
    categories: Array.isArray(s.categories) ? s.categories.map(String) : [],
    header: headerMap(s.header),
    style: s.style && typeof s.style === 'object' ? s.style : null,
    kind: str(s.kind),
    group: str(s.group),
  };
  if (site.type === 3 && CMS_ALIAS.test(site.api) && /^https?:\/\//i.test(site.ext)) { site.type = 1; site.api = site.ext.trim(); site.ext = ''; }
  site.kind = spiderKind(site);
  site.supported = !!SUPPORTED[site.kind];
  return site;
}

function normalizeParse(p) {
  let ext = p.ext;
  if (typeof ext === 'string') { try { ext = JSON.parse(ext); } catch { ext = {}; } }
  ext = ext && typeof ext === 'object' ? ext : {};
  return {
    name: str(p.name),
    type: toInt(p.type, 0),
    url: str(p.url),
    flag: Array.isArray(ext.flag) ? ext.flag.map(String) : [],
    header: headerMap(ext.header || p.header),
    click: str(ext.click || p.click),
  };
}

function normalizeRule(r) {
  // 兼容旧格式 {host, rule, filter}
  const arr = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
  return {
    name: str(r.name),
    hosts: arr(r.hosts).concat(arr(r.host)),
    regex: arr(r.regex).concat(arr(r.rule)),
    script: arr(r.script),
    exclude: arr(r.exclude).concat(arr(r.filter)),
  };
}

function normalizeLives(lives, baseUrl) {
  const out = [];
  if (!Array.isArray(lives)) return out;
  for (const l of lives) {
    if (!l || typeof l !== 'object') continue;
    // 旧格式：{group:'redirect', channels:[{name, urls:['proxy://do=live&type=txt&ext=BASE64']}]}
    if (Array.isArray(l.channels)) {
      for (const ch of l.channels) {
        for (const u of ch.urls || []) {
          let url = String(u);
          const m = /ext=([^&]+)/.exec(url);
          if (url.startsWith('proxy://') && m) {
            let ext = decodeURIComponent(m[1]);
            if (!/^https?:\/\//.test(ext)) { try { ext = b64d(ext); } catch {} }
            url = ext;
          }
          out.push({ name: str(ch.name || l.group || '直播'), url: resolveUrl(baseUrl, url), type: 0, ua: '', header: {}, epg: '', logo: '' });
        }
      }
      continue;
    }
    out.push({
      name: str(l.name || '直播' + (out.length + 1)),
      url: str(l.url),
      api: str(l.api),
      ext: str(l.ext),
      type: toInt(l.type, 0),
      ua: str(l.ua),
      header: headerMap(l.header),
      referer: str(l.referer),
      origin: str(l.origin),
      epg: str(l.epg),
      logo: str(l.logo),
      timeout: toInt(l.timeout, 0),
      catchup: l.catchup || null,
    });
  }
  return out;
}

function normalizeConfig(url, json) {
  const sites = (Array.isArray(json.sites) ? json.sites : []).map(normalizeSite);
  // key 去重
  const seen = new Set();
  for (const s of sites) {
    let k = s.key;
    let i = 1;
    while (seen.has(k)) k = s.key + '_' + (i++);
    s.key = k;
    seen.add(k);
  }
  const parses = (Array.isArray(json.parses) ? json.parses : []).map(normalizeParse).filter((p) => p.name);
  return {
    url,
    spider: str(json.spider),
    wallpaper: str(json.wallpaper),
    logo: str(json.logo),
    notice: str(json.notice || json.warningText),
    sites,
    parses,
    flags: Array.isArray(json.flags) ? json.flags.map(String) : [],
    lives: normalizeLives(json.lives, url),
    rules: (Array.isArray(json.rules) ? json.rules : []).filter((r) => r && typeof r === 'object').map(normalizeRule),
    ads: Array.isArray(json.ads) ? json.ads.map(String) : [],
    headers: Array.isArray(json.headers) ? json.headers.map((h) => ({ host: str(h.host), header: headerMap(h.header) })) : [],
    hosts: Array.isArray(json.hosts) ? json.hosts.map(String) : [],
    doh: Array.isArray(json.doh) ? json.doh : [],
  };
}

/**
 * 解析输入：返回 {kind:'depot', urls:[{name,url}]} 或 {kind:'config', config}
 */
async function load(input) {
  const { url, json } = await fetchConfig(input);
  if (Array.isArray(json)) throw new Error('配置格式不正确');
  if (Array.isArray(json.storeHouse) && !json.sites) {
    return {
      kind: 'depot', url,
      urls: json.storeHouse.map((x) => ({ name: str(x.sourceName || x.name), url: resolveUrl(url, str(x.sourceUrl || x.url)) })).filter((x) => x.url),
    };
  }
  if (Array.isArray(json.urls) && !json.sites) {
    return {
      kind: 'depot', url,
      urls: json.urls.map((x) => ({ name: str(x.name), url: resolveUrl(url, str(x.url)) })).filter((x) => x.url),
    };
  }
  if (!Array.isArray(json.sites) && !Array.isArray(json.lives)) throw new Error('配置中没有 sites 或 lives 字段');
  return { kind: 'config', url, config: normalizeConfig(url, json) };
}

module.exports = { load, fetchConfig, fetchRaw, parseText, normalizeConfig, normalizeSite, normalizeParse, normalizeUrl, decodeData, fix, spiderKind, SUPPORTED };
