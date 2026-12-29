'use strict';
// App 接口型站点：AppGet（getappapi）、AppQi（qijiappapi）、AppFox。
// 这三类在 TVBox 里靠 jar 里的 csp_AppGet / csp_AppQi / csp_AppFox 实现，这里按同样的接口协议用 JS 原生实现，
// 协议参考 drpy-node 里公开的 AppGet.py / AppFox.py。
const crypto = require('crypto');
const os = require('os');
const http = require('../http');

const VIDEO = /\.(m3u8|mp4|flv|mkv|mov|avi|webm|mpd|ts)(\?|#|$)/i;
const UA_OK = 'okhttp/3.14.9';
const UA_DALVIK = 'Dalvik/2.1.0 (Linux; U; Android 11; M2012K10C Build/RP1A.200720.011)';
const UA_WEBVIEW = 'Mozilla/5.0 (Linux; Android 12; SM-S9080 Build/V417IR; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/101.0.4951.61 Safari/537.36';

function md5(s) { return crypto.createHash('md5').update(String(s)).digest('hex'); }
function b64e(s) { return Buffer.from(String(s), 'utf8').toString('base64'); }
function b64d(s) { return Buffer.from(String(s), 'base64').toString('utf8'); }
function pick(o, ...names) {
  for (const n of names) if (o[n] !== undefined && o[n] !== null && String(o[n]).trim() !== '') return o[n];
  return '';
}

/** ext 可能是 JSON 对象、JSON 字符串、base64 包着的 JSON，或者就是一个网址 */
function readExt(ext) {
  if (ext && typeof ext === 'object') return ext;
  let s = String(ext || '').trim();
  if (!s) return {};
  // 常见的简写：地址|密钥（可以再跟一个 |向量）
  const bar = /^(https?:\/\/[^|\s]+)\|([^|\s]+)(?:\|([^|\s]+))?$/i.exec(s);
  if (bar) return { host: bar[1], key: bar[2], iv: bar[3] || '' };
  if (/^https?:\/\//i.test(s)) return { host: s };
  for (let i = 0; i < 2; i++) {
    try { const o = JSON.parse(s); if (o && typeof o === 'object') return o; } catch { /* 不是 JSON */ }
    if (!/^[A-Za-z0-9+/=_-]{16,}$/.test(s)) break;
    s = b64d(s.replace(/-/g, '+').replace(/_/g, '/')).trim();
  }
  if (/^https?:\/\//i.test(s)) return { host: s };
  return {};
}

function cleanHost(h) { return String(h || '').trim().replace(/\/+$/, ''); }
function isRoot(h) { return /^https?:\/\/[^/]+$/i.test(h); }

async function getText(url, opts) {
  const r = await http.text(url, Object.assign({ timeout: 15000 }, opts));
  return r.text;
}
async function getJson(url, opts) {
  const t = await getText(url, opts);
  try { return JSON.parse(t); } catch { throw new Error('接口返回的不是 JSON'); }
}

function aesKey(k) {
  const b = Buffer.from(String(k), 'utf8');
  if (b.length !== 16 && b.length !== 24 && b.length !== 32) throw new Error('站点配置里的密钥长度不对（应为 16 位）');
  return b;
}

// ---------------------------------------------------------------- AppGet / AppQi

const FILTER_NAMES = { class: '类型', area: '地区', lang: '语言', year: '年份', sort: '排序' };
const FLAVORS = {
  get: { path: '/api.php/getappapi', init: 'initV119', detail: 'vodDetail' },
  qi: { path: '/api.php/qijiappapi', init: 'initV120', detail: 'vodDetail2' },
};

class GetAppAdapter {
  constructor(src, prefer) {
    this.src = src;
    this.prefer = prefer === 'qi' ? 'qi' : 'get';
  }

  async init() {
    const c = readExt(this.src.ext);
    const key = pick(c, 'key', 'dataKey', 'datakey', 'aesKey', 'aes_key');
    if (!key) throw new Error('站点配置里缺少密钥（ext.key / ext.dataKey）');
    this.key = aesKey(key);
    const iv = pick(c, 'iv', 'dataIv', 'dataiv', 'aesIv', 'aes_iv');
    this.iv = iv ? Buffer.from(String(iv), 'utf8') : this.key;
    if (this.iv.length !== 16) this.iv = this.key.subarray(0, 16);
    this.version = String(pick(c, 'version', 'versionCode', 'ver') || '210');
    this.deviceId = String(pick(c, 'deviceId', 'device_id') || md5('ephemera|' + os.hostname() + '|' + this.src.key));
    this.ua = String(pick(c, 'ua', 'userAgent') || UA_OK); // 配置里指定了就照它的来
    this.playUa = pick(c, 'playUa');
    const ph = c.playheaders || c.playHeaders;
    this.playHeaders = ph && typeof ph === 'object' ? ph : {};
    this.token = String(pick(c, 'token') || '');

    let host = cleanHost(pick(c, 'host', 'url', 'site', 'api'));
    if (!host) throw new Error('站点配置里缺少接口地址（ext.host / ext.url）');
    // 地址带路径的是“发布页”，里面写着真正的接口域名
    if (!isRoot(host)) {
      const t = (await getText(host, { headers: { 'User-Agent': UA_DALVIK } })).trim();
      const m = /https?:\/\/[^\s"'<>]+/.exec(t);
      if (!m) throw new Error('没能从发布页拿到接口地址');
      host = cleanHost(m[0]);
    }
    this.host = host;

    // 确定是 getappapi 还是 qijiappapi：配置写了就用配置，没写先试本类型，再试另一种
    const type = String(pick(c, 'get_type', 'getType', 'type') || '');
    const first = type ? (type === '2' || /qi/i.test(type) ? 'qi' : 'get') : this.prefer;
    const order = first === 'qi' ? ['qi', 'get'] : ['get', 'qi'];
    const path = cleanHost(pick(c, 'path')).replace(/\.index$/, '');
    let lastErr;
    for (const name of order) {
      const f = Object.assign({}, FLAVORS[name]);
      if (path) f.path = path.startsWith('/') ? path : '/' + path;
      if (pick(c, 'init')) f.init = String(pick(c, 'init'));
      this.flavor = f;
      this.qi = name === 'qi';
      try { this.home0 = await this.data('/' + f.init); return; } catch (e) { lastErr = e; }
      if (path) break;
    }
    throw lastErr || new Error('接口没有响应');
  }

  enc(text) {
    const c = crypto.createCipheriv('aes-' + this.key.length * 8 + '-cbc', this.key, this.iv);
    return Buffer.concat([c.update(String(text), 'utf8'), c.final()]).toString('base64');
  }

  dec(text) {
    const d = crypto.createDecipheriv('aes-' + this.key.length * 8 + '-cbc', this.key, this.iv);
    return Buffer.concat([d.update(Buffer.from(String(text), 'base64')), d.final()]).toString('utf8');
  }

  headers() {
    const t = String(Math.floor(Date.now() / 1000));
    const h = {
      'User-Agent': this.ua,
      'app-version-code': this.version,
      'app-ui-mode': 'light',
      'app-api-verify-time': t,
      'app-user-device-id': this.deviceId,
      'app-api-verify-sign': this.enc(t),
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    };
    if (this.token) h['app-user-token'] = this.token;
    return h;
  }

  async data(path, body) {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(body || {})) form.append(k, v === undefined || v === null ? '' : String(v));
    const r = await getJson(this.host + this.flavor.path + '.index' + path, { method: 'POST', headers: this.headers(), body: form.toString() });
    const d = r && r.data;
    if (typeof d === 'string' && d) {
      let plain;
      try { plain = this.dec(d); } catch { throw new Error('接口数据解不开，站点配置里的密钥可能已失效'); }
      try { return JSON.parse(plain); } catch { throw new Error('接口数据格式不对'); }
    }
    if (d && typeof d === 'object' && !Array.isArray(d)) return d;
    throw new Error((r && r.msg) || '接口没有返回数据');
  }

  async home() {
    const d = this.home0 || await this.data('/' + this.flavor.init);
    this.home0 = null;
    const cls = [];
    const filters = {};
    const list = [].concat(d.banner_list || []);
    for (const t of d.type_list || []) {
      if (!t || ['全部', '直播'].includes(t.type_name)) continue;
      cls.push({ type_id: String(t.type_id), type_name: t.type_name });
      list.push(...(t.recommend_list || []));
      let ex = t.type_extend;
      if (typeof ex === 'string') { try { ex = JSON.parse(ex); } catch { ex = {}; } }
      ex = Object.assign({}, ex && typeof ex === 'object' ? ex : {}, { sort: '最新,最热,最赞' });
      const fs = [];
      for (const k of Object.keys(FILTER_NAMES)) {
        const vals = String(ex[k] || '').split(',').map((x) => x.trim()).filter(Boolean);
        if (vals.length) fs.push({ key: k, name: FILTER_NAMES[k], value: vals.map((v) => ({ n: v, v })) });
      }
      if (fs.length > 1) filters[String(t.type_id)] = fs;
    }
    const seen = new Set();
    this.rec = list.filter((v) => v && v.vod_id && !seen.has(v.vod_id) && seen.add(v.vod_id));
    return { class: cls, filters, list: this.rec };
  }

  async homeVod() { return { list: this.rec || [] }; }

  async category({ tid, page, extend }) {
    const e = extend || {};
    const d = await this.data('/typeFilterVodList', {
      area: e.area || '全部', year: e.year || '全部', type_id: tid, page: page || 1,
      sort: e.sort || '最新', lang: e.lang || '全部', class: e.class || '全部',
    });
    const list = d.recommend_list || [];
    return { list, page: page || 1, pagecount: list.length ? (page || 1) + 1 : (page || 1), limit: list.length, total: 0 };
  }

  async detail({ ids }) {
    const id = String(ids).split(',')[0];
    const d = await this.data('/' + this.flavor.detail, { vod_id: id });
    const vod = Object.assign({}, d.vod || {});
    const names = [];
    const plays = [];
    const used = new Map();
    for (const line of d.vod_play_list || []) {
      const info = line.player_info || {};
      const eps = (line.urls || []).map((u) => {
        const it = Object.assign({}, u, { vid: id, user_agent: info.user_agent || '', parse: info.parse || '', hd: info.headers && typeof info.headers === 'object' ? info.headers : null });
        return String(u.name || '').replace(/[#$]/g, ' ') + '$' + b64e(JSON.stringify(it));
      });
      if (!eps.length) continue;
      let name = String(info.show || info.from || '线路').replace(/\$/g, ' ');
      const n = (used.get(name) || 0) + 1;
      used.set(name, n);
      if (n > 1) name += ' ' + n;
      names.push(name);
      plays.push(eps.join('#'));
    }
    vod.vod_play_from = names.join('$$$');
    vod.vod_play_url = plays.join('$$$');
    delete vod.vod_down_url;
    return { list: [vod] };
  }

  async search({ wd, page }) {
    try {
      const d = await this.data('/searchList', { keywords: wd, type_id: 0, page: page || 1 });
      return { list: d.search_list || [], page: page || 1 };
    } catch (e) {
      // 不少站的搜索要先输图形验证码，或者干脆没开这个接口：当作没搜到，不打断全网搜索
      return { list: [], page: page || 1, msg: /验证|verify|code/i.test(e.message) ? '这个站搜索要输验证码，暂时搜不了' : '这个站搜不了：' + e.message };
    }
  }

  async play({ play }) {
    let it;
    try { it = JSON.parse(b64d(play)); } catch { it = { url: String(play) }; }
    const raw = String(it.url || '');
    const api = String(it.parse_api_url || '');
    const ua = it.user_agent || this.playUa || '';
    const headers = Object.assign({}, this.playHeaders);
    for (const [k, v] of Object.entries(it.hd || {})) if (typeof v === 'string' && v.trim()) headers[k] = v.trim(); // 线路自己要求的播放请求头
    if (ua) headers['User-Agent'] = ua;
    if (/^https?:/i.test(raw) && VIDEO.test(raw)) return { url: raw, parse: 0, headers };
    let why = '';
    try {
      let url = '';
      if (/^https?:.*url=/i.test(api)) {
        const r = await getJson(api, { headers: { 'User-Agent': ua || UA_OK }, timeout: 12000 });
        url = (r && (r.url || (r.data && r.data.url))) || '';
      } else {
        // 加密后的地址，有的服务端要原样的，有的要再转义一遍的，两种都试
        const e = this.enc(raw);
        for (const u of [e, encodeURIComponent(e)]) {
          try {
            const d = await this.data('/vodParse', { parse_api: it.parse || api.replace(raw, ''), url: u, token: it.token || '' });
            let j = d.json;
            if (typeof j === 'string') j = JSON.parse(j);
            url = (j && j.url) || '';
          } catch (err) { url = ''; why = err.message; }
          if (/^https?:/i.test(url)) break;
        }
      }
      if (!/^https?:/i.test(url)) throw new Error(why || '解析没有给出地址');
      return { url, parse: 0, headers };
    } catch (err) {
      // 站内解析不通：有解析页就交给嗅探；是官方页面地址的交给播放器的自动解析；都不是就如实报错，让播放器换线路、换片源
      if (/^https?:/i.test(api)) return { url: api.includes(raw) ? api : api + raw, parse: 1, headers };
      if (/^https?:/i.test(raw)) return { url: raw, parse: 1, jx: 1, headers };
      throw new Error('这条线路解析不出来' + (why || err.message ? '：' + (why || err.message) : ''));
    }
  }
}

// ---------------------------------------------------------------- AppFox

class FoxAdapter {
  constructor(src) { this.src = src; this.h = { 'User-Agent': UA_WEBVIEW, 'Accept-Language': 'zh-CN,zh;q=0.8', 'Cache-Control': 'no-cache' }; }

  get(path) { return getJson(this.host + '/api.php/Appfox/' + path, { headers: this.h }); }

  async init() {
    const c = readExt(this.src.ext);
    let host = cleanHost(pick(c, 'host', 'url', 'site', 'api'));
    if (!host) throw new Error('站点配置里缺少接口地址（ext.host）');
    this.from = String(pick(c, 'from') || '');
    this.customParses = c.parse && typeof c.parse === 'object' ? c.parse : {};
    this.customFirst = String(c.custom_first || '') === '1';
    if (!isRoot(host)) {
      const r = await getJson(host, { headers: this.h });
      host = cleanHost(r && (r.apiDomain || r.host || r.url));
      if (!host) throw new Error('没能从发布页拿到接口地址');
    }
    this.host = host;
    this.parses = {};
    this.players = null;
    this.found = new Map();
  }

  async home() {
    const r = await this.get('init');
    const types = (r.data && r.data.type_list) || [];
    return { class: types.filter((t) => t && t.type_name !== '全部').map((t) => ({ type_id: String(t.type_id), type_name: t.type_name })) };
  }

  async homeVod() {
    const r = await this.get('index');
    const list = [];
    for (const blk of Array.isArray(r.data) ? r.data : []) {
      list.push(...(blk.banner || []));
      for (const c of blk.categories || []) list.push(...(c.videos || []));
    }
    const seen = new Set();
    return { list: list.filter((v) => v && v.vod_id && !seen.has(v.vod_id) && seen.add(v.vod_id)) };
  }

  async category({ tid, page, extend }) {
    const e = extend || {};
    const q = http.buildQuery({ type_id: tid, class: e.class || '全部', area: e.area || '全部', lang: e.lang || '全部', year: e.year || '全部', sort: e.sort || '最新', page: page || 1 });
    const r = await this.get('vodList?' + q);
    const list = (r.data && r.data.recommend_list) || [];
    return { list, page: page || 1, pagecount: list.length ? (page || 1) + 1 : (page || 1) };
  }

  async search({ wd, page }) {
    if ((page || 1) > 1) return { list: [] };
    const r = await this.get('vod?' + http.buildQuery(Object.assign({ ac: 'detail', wd }, this.from ? { from: this.from } : {})));
    const list = Array.isArray(r.list) ? r.list : [];
    for (const v of list) this.found.set(String(v.vod_id), v);
    if (this.found.size > 400) this.found.clear();
    return { list };
  }

  async config() {
    if (this.players) return;
    try {
      const r = await this.get('config');
      const d = r.data || {};
      this.players = new Map((d.playerList || []).map((p) => [String(p.playerCode), p]));
      for (const p of d.jiexiDataList || []) if (/^http/.test(p.url || '')) this.parses[String(p.playerCode)] = p.url;
    } catch { this.players = new Map(); }
  }

  async detail({ ids }) {
    const id = String(ids).split(',')[0];
    let vod = this.found.get(id);
    if (!vod) {
      const r = await this.get('vod?' + http.buildQuery({ ac: 'detail', ids: id }));
      vod = r.list && r.list[0];
    }
    if (!vod) return { list: [] };
    vod = Object.assign({}, vod);
    await this.config();
    const from = String(vod.vod_play_from || '').split('$$$');
    const urls = String(vod.vod_play_url || '').split('$$$');
    const outFrom = [];
    const outUrls = [];
    from.forEach((code, i) => {
      if (!urls[i]) return;
      const p = this.players.get(code);
      outFrom.push(p && p.playerName && p.playerName !== code ? p.playerName + ' (' + code + ')' : code);
      outUrls.push(urls[i].split('#').map((x) => {
        const k = x.indexOf('$');
        return k < 0 ? '$' + code + '@' + x : x.slice(0, k + 1) + code + '@' + x.slice(k + 1);
      }).join('#'));
    });
    vod.vod_play_from = outFrom.join('$$$');
    vod.vod_play_url = outUrls.join('$$$');
    return { list: [vod] };
  }

  async play({ play }) {
    const s = String(play);
    const k = s.indexOf('@');
    const code = k < 0 ? '' : s.slice(0, k);
    const raw = k < 0 ? s : s.slice(k + 1);
    if (/^https?:/i.test(raw) && VIDEO.test(raw)) return { url: raw, parse: 0, headers: {} };
    await this.config();
    const groups = this.customFirst ? [this.customParses, this.parses] : [this.parses, this.customParses];
    for (const g of groups) {
      for (const [key, val] of Object.entries(g || {})) {
        if (!code || !String(key).includes(code)) continue;
        for (const p of Array.isArray(val) ? val : [val]) {
          if (typeof p !== 'string' || !p) continue;
          if (p.startsWith('parse:')) return { url: p.slice(6) + raw, parse: 1, headers: {} };
          try {
            const r = await getJson(p + raw, { headers: this.h, timeout: 12000 });
            if (r && /^http/.test(r.url || '')) return { url: r.url, parse: 0, headers: {} };
          } catch { /* 换下一个 */ }
        }
      }
    }
    // 站内解析都不通，交给播放器的自动解析
    return { url: raw, parse: 0, jx: 1, headers: {} };
  }
}

module.exports = { GetAppAdapter, FoxAdapter, readExt };
