'use strict';
// Animeko 数据源：订阅里的「网页规则」（web-selector）和「接口规则」（json-api）两种。
// 规则怎么用，照 Animeko（open-ani/animeko，AGPL-3.0）里 SelectorMediaSourceEngine、SelectorSubjectFormat、
// SelectorChannelFormat、JsonApiMediaSourceEngine 的做法重写成 JS：
//   网页规则：按关键词打开搜索页 → 用 CSS 选择器（或 JSONPath）挑出条目名和链接 → 打开条目页挑出线路和各集 →
//            播放时在隐藏的浏览器里打开那一集的网页，按这个源自己的正则认出视频地址（matchVideo）
//   接口规则：搜索、条目、播放三步都是请求一个 JSON 接口，用 JSONPath 取字段
// 这些源只能搜，不能翻分类，所以没有首页内容。
const http = require('../http');
const log = require('../log');

let cheerio = null;
const load = (html) => (cheerio || (cheerio = require('cheerio'))).load(String(html || ''));

// ---------- 小工具 ----------

/** Java 正则转成 JS：开头的 (?i)(?s)(?m) 这类写法 JS 不认，换成标志位 */
function toRegex(src) {
  if (typeof src !== 'string' || !src) return null;
  let s = src;
  let flags = '';
  const m = /^\(\?([imsux]+)\)/.exec(s);
  if (m) {
    s = s.slice(m[0].length);
    for (const f of m[1]) if ('ims'.includes(f) && !flags.includes(f)) flags += f;
  }
  try { return new RegExp(s, flags); } catch { return null; }
}

/** 正则找到了：有这个名字的分组就取分组，没有就取整段文字；没找到返回 null（Animeko 的 findGroupOrFullText） */
function groupOrText(re, text, name) {
  const m = re.exec(text);
  if (!m) return null;
  if (m.groups && m.groups[name] !== undefined) return m.groups[name];
  return text;
}

/** jsoup 认、cheerio 不认的写法：属性值没加引号又带着 # 之类的字符（a[href^=#playlist]） */
function fixCss(sel) {
  return String(sel || '').replace(/\[\s*([\w:-]+)\s*([~|^$*]?=)\s*([^\]'"\s][^\]]*?)\s*\]/g, (all, k, op, v) => `[${k}${op}"${v.replace(/"/g, '\\"')}"]`);
}

function pick($, root, sel) {
  if (!sel || !String(sel).trim()) return null;
  try { return root ? $(root).find(fixCss(sel)) : $(fixCss(sel)); } catch { return null; }
}

/** 规则里用到的那一点 JSONPath：$、.键、[*]、[数字]、['键','键'] */
function jsonPath(root, path) {
  const p = String(path || '').trim();
  if (!p.startsWith('$')) return [];
  const tokens = [];
  const re = /\.([A-Za-z_$][\w$-]*)|\[\s*\*\s*\]|\.\*|\[\s*(-?\d+)\s*\]|\[\s*((?:'[^']*'|"[^"]*")(?:\s*,\s*(?:'[^']*'|"[^"]*"))*)\s*\]/y;
  re.lastIndex = 1;
  while (re.lastIndex < p.length) {
    const m = re.exec(p);
    if (!m) return [];
    if (m[1] !== undefined) tokens.push({ key: [m[1]] });
    else if (m[2] !== undefined) tokens.push({ index: parseInt(m[2], 10) });
    else if (m[3] !== undefined) tokens.push({ key: m[3].match(/'[^']*'|"[^"]*"/g).map((x) => x.slice(1, -1)) });
    else tokens.push({ all: true });
  }
  let cur = [root];
  for (const t of tokens) {
    const next = [];
    for (const n of cur) {
      if (n == null || typeof n !== 'object') continue;
      if (t.all) next.push(...(Array.isArray(n) ? n : Object.values(n)));
      else if (t.index !== undefined) { if (Array.isArray(n)) { const v = n[t.index < 0 ? n.length + t.index : t.index]; if (v !== undefined) next.push(v); } }
      else for (const k of t.key) if (!Array.isArray(n) && Object.prototype.hasOwnProperty.call(n, k)) next.push(n[k]);
    }
    cur = next;
  }
  return cur;
}
/** 取一个字符串：数组取第一个，对象取第一个值（Animeko 的 getSingleStringValueOrNull） */
function str1(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.length ? str1(v[0]) : null;
  if (typeof v === 'object') { const vs = Object.values(v); return vs.length ? str1(vs[0]) : null; }
  return String(v);
}
const jp1 = (root, path) => { const r = jsonPath(root, path); return r.length ? str1(r[0]) : null; };

/** 搜索用的关键词：只取第一个词（「葬送的芙莉莲 第二季」→「葬送的芙莉莲」），和 Animeko 的 getSearchKeyword 一样 */
const SUFFIX = /^(\d+(st|nd|rd|th)?|I{2,3}|IV|VI{0,3}|IX|S\d+|season\d*|part\d*|vol|volume|movie|animation|第.{1,3}[季期部章]分?)$/i;
const LATIN = /^[a-z0-9À-ɏ]+$/i;
function keywordOf(name, onlyFirst, removeSpecial) {
  let s = String(name || '').trim();
  if (removeSpecial) s = s.replace(/[\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~！？。，、；：“”‘’（）《》【】「」『』…·～—]+/g, ' ').trim();
  if (!onlyFirst) return s;
  const words = s.split(/[ \t　]+/).filter(Boolean);
  let prefix = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (prefix !== null && (w.length < 2 || SUFFIX.test(w))) return prefix;
    if (LATIN.test(w)) {
      if (w.length >= 4) return w;
      let end = i + 1;
      while (end < words.length && LATIN.test(words[end]) && !SUFFIX.test(words[end])) end++;
      return words.slice(i, end).join(' ');
    }
    if (w.length >= 2) return w;
    prefix = w;
  }
  return prefix || s;
}

/** 规则没写站点地址时，按搜索地址猜：协议 + 域名 */
function baseOf(searchUrl) {
  try { const u = new URL(searchUrl); return u.origin; } catch { return ''; }
}
/** 相对地址补全；同一个站点的 https 页面里写着 http 的链接，换回 https（Animeko 的 computeSelectorUrl） */
function absUrl(base, raw) {
  let abs;
  try { abs = new URL(String(raw || '').trim(), base).href; } catch { return String(raw || ''); }
  try {
    const b = new URL(base);
    const t = new URL(abs);
    const host = (h) => h.replace(/^www\./, '').toLowerCase();
    if (b.protocol === 'https:' && t.protocol === 'http:' && host(b.hostname) === host(t.hostname) && !t.port) { t.protocol = 'https:'; return t.href; }
  } catch { /* 照原样 */ }
  return abs;
}

/** 链接旁边的海报：链接本身、它里面、往外三层里第一张像样的图（规则里不写海报，搜索结果没图不好认） */
const IMG_ATTRS = ['data-original', 'data-src', 'data-lazy-src', 'data-echo', 'data-bg', 'data-background', 'src'];
function imgOf($, el) {
  const one = (x) => {
    for (const a of IMG_ATTRS) {
      const v = String($(x).attr(a) || '').trim();
      if (v && !/^data:/i.test(v) && !/(loading|lazy|blank|placeholder|nopic)\.(gif|png|jpe?g|svg)/i.test(v)) return v;
    }
    const st = String($(x).attr('style') || '');
    const m = /background(?:-image)?\s*:\s*url\(\s*['"]?([^'")]+)/i.exec(st);
    return m ? m[1] : '';
  };
  let cur = el;
  for (let depth = 0; depth < 4 && cur && cur.length; depth++) {
    const own = one(cur);
    if (own && (depth === 0 || cur.is('img, [data-original], [data-src]'))) return own;
    const inner = cur.find('img, [data-original], [data-src], [data-bg]').toArray();
    for (const x of inner) { const v = one(x); if (v) return v; }
    cur = cur.parent();
  }
  return '';
}

const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
/** 片名和集名里不能有 $ 和 #（播放列表用它们分隔） */
const safe = (s) => clean(s).replace(/[$#]/g, ' ').trim();

// 条目的标识：网址或接口 id，后面带上片名（详情页不一定好认片名）
const ID_SEP = '#ak:';
const packId = (payload, name) => payload + ID_SEP + encodeURIComponent(name || '');
function unpackId(id) {
  const s = String(id || '');
  const i = s.lastIndexOf(ID_SEP);
  if (i < 0) return { payload: s, name: '' };
  let name = '';
  try { name = decodeURIComponent(s.slice(i + ID_SEP.length)); } catch { name = ''; }
  return { payload: s.slice(0, i), name };
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const unb64 = (s) => { try { return JSON.parse(Buffer.from(String(s), 'base64url').toString('utf8')); } catch { return null; } };

/** 人机验证页（Cloudflare 之类）：这时候拿到的不是内容 */
function isChallenge(code, text) {
  if (code === 403 || code === 503 || code === 429) return /cf-chl|challenge-platform|Just a moment|cf_captcha|attention required|hcaptcha|turnstile/i.test(text || '') || code === 429;
  return /<title>\s*(Just a moment|Attention Required)/i.test(text || '');
}

// ---------- 网页规则 ----------

class SelectorSource {
  constructor(id, name, cfg) {
    this.id = id;
    this.name = name;
    this.cfg = cfg || {};
    this.mv = this.cfg.matchVideo || {};
    this.base = this.cfg.rawBaseUrl || baseOf(this.cfg.searchUrl || '');
    this.gap = Math.max(0, Math.min(10000, Number(this.cfg.requestInterval) || 0));
    this.next = 0;
  }

  get ua() { return clean(this.cfg.userAgent) || http.CHROME_UA; }

  /** 同一个站点两次请求之间至少隔开规则里写的时间，免得被封 */
  async wait() {
    if (!this.gap) return;
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  async get(url, accept) {
    await this.wait();
    const r = await http.text(url, { headers: { 'User-Agent': this.ua, Accept: accept || 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9' }, timeout: 15000 });
    if (isChallenge(r.code, r.text)) throw new Error('这个站点要求人机验证，暂时搜不了');
    if (r.code === 404) return null;
    if (r.code >= 400) throw new Error('站点返回 HTTP ' + r.code);
    return r;
  }

  subjects(text) {
    const fmt = this.cfg.subjectFormatId || 'a';
    const out = [];
    const add = (name, href, el, $) => {
      name = clean(name);
      href = String(href || '').trim();
      if (!name || !href) return;
      const conf = fmt === 'indexed' ? this.cfg.selectorSubjectFormatIndexed : fmt === 'json-path-indexed' ? this.cfg.selectorSubjectFormatJsonPathIndexed : this.cfg.selectorSubjectFormatA;
      const tpl = conf && conf.linkTemplate;
      const link = tpl ? String(tpl).replace('{value}', href) : href;
      out.push({ name, url: absUrl(this.base, link), pic: el && $ ? imgOf($, el) : '' });
    };
    if (fmt === 'json-path-indexed') {
      const c = this.cfg.selectorSubjectFormatJsonPathIndexed || {};
      let json;
      try { json = JSON.parse(text); } catch { try { json = JSON.parse(load(text).root().text()); } catch { return out; } }
      const urls = jsonPath(json, c.selectLinks).map(str1).filter((x) => x && x.trim());
      const names = jsonPath(json, c.selectNames).map(str1).filter((x) => x && x.trim());
      // 海报：条目那一层里常见的图片字段（苹果 CMS 的联想接口带 pic）
      const itemsPath = String(c.selectNames || '').replace(/(\.[\w$-]+|\[\s*(?:'[^']*'|"[^"]*")(?:\s*,\s*(?:'[^']*'|"[^"]*"))*\s*\])$/, '');
      const items = itemsPath && itemsPath !== c.selectNames ? jsonPath(json, itemsPath) : [];
      for (let i = 0; i < Math.min(urls.length, names.length); i++) {
        add(names[i], urls[i]);
        const it = items[i];
        if (it && typeof it === 'object' && out.length) {
          const p = it.pic || it.vod_pic || it.cover || it.image || it.img || it.poster || '';
          if (p && typeof p === 'string') out[out.length - 1].pic = p;
        }
      }
      return out;
    }
    const $ = load(text);
    if (fmt === 'indexed') {
      const c = this.cfg.selectorSubjectFormatIndexed || {};
      const names = (pick($, null, c.selectNames) || $([])).toArray().map((x) => clean($(x).text())).filter(Boolean);
      const links = (pick($, null, c.selectLinks) || $([])).toArray().filter((x) => String($(x).attr('href') || '').trim());
      for (let i = 0; i < Math.min(names.length, links.length); i++) add(names[i], $(links[i]).attr('href'), $(links[i]), $);
      return out;
    }
    const c = this.cfg.selectorSubjectFormatA || {};
    for (const a of (pick($, null, c.selectLists) || $([])).toArray()) {
      const el = $(a);
      add(clean(el.attr('title')) || el.text(), el.attr('href'), el, $);
    }
    return out;
  }

  async search(wd) {
    const am = this.cfg.autoMatch || {};
    const onlyFirst = am.searchUseOnlyFirstWord !== undefined ? am.searchUseOnlyFirstWord : this.cfg.searchUseOnlyFirstWord !== false;
    const removeSpecial = am.searchRemoveSpecial !== undefined ? am.searchRemoveSpecial : this.cfg.searchRemoveSpecial !== false;
    const kw = keywordOf(wd, onlyFirst, removeSpecial) || String(wd || '').trim();
    const url = String(this.cfg.searchUrl || '').replace(/\{keyword\}/g, encodeURIComponent(kw));
    if (!/^https?:\/\//i.test(url)) throw new Error('规则里没有搜索地址');
    const json = this.cfg.subjectFormatId === 'json-path-indexed';
    const r = await this.get(url, json ? 'application/json, text/html;q=0.9' : '');
    if (!r) return [];
    const seen = new Set();
    return this.subjects(r.text).filter((s) => !seen.has(s.url) && seen.add(s.url));
  }

  /** 条目页：线路和各集 */
  channels(text, pageUrl) {
    const $ = load(text);
    const fmt = this.cfg.channelFormatId || 'no-channel';
    const groups = [];
    if (fmt === 'index-grouped') {
      const c = this.cfg.selectorChannelFormatFlattened || {};
      const nameRe = c.matchChannelName ? toRegex(c.matchChannelName) : null;
      if (c.matchChannelName && !nameRe) return groups;
      const labels = (pick($, null, c.selectChannelNames) || $([])).toArray().map((x) => {
        const t = clean($(x).text());
        if (!t) return null;
        return nameRe ? groupOrText(nameRe, t, 'ch') : t;
      });
      const lists = (pick($, null, c.selectEpisodeLists) || $([])).toArray();
      for (let i = 0; i < Math.min(labels.length, lists.length); i++) {
        if (!labels[i]) continue;
        groups.push({ name: clean(labels[i]), eps: this.episodes($, lists[i], c.selectEpisodesFromList, c.selectEpisodeLinksFromList, pageUrl) });
      }
    } else {
      const c = this.cfg.selectorChannelFormatNoChannel || {};
      groups.push({ name: '', eps: this.episodes($, null, c.selectEpisodes, c.selectEpisodeLinks, pageUrl) });
    }
    return groups.filter((g) => g.eps.length);
  }

  episodes($, root, selEps, selLinks, pageUrl) {
    const els = (pick($, root, selEps) || $([])).toArray();
    const links = selLinks && String(selLinks).trim() ? (pick($, root, selLinks) || $([])).toArray().map((x) => String($(x).attr('href') || '').trim()).filter(Boolean) : null;
    const out = [];
    els.forEach((a, i) => {
      const href = (links && links[i]) || String($(a).attr('href') || '').trim();
      const name = safe($(a).text());
      if (!href || /^javascript:/i.test(href)) return;
      out.push({ name: name || '第' + (out.length + 1) + '集', url: absUrl(pageUrl, href) });
    });
    return out;
  }

  async detail(id) {
    const { payload: url, name } = unpackId(id);
    const r = await this.get(url);
    if (!r) throw new Error('条目页打不开了（404）');
    const groups = this.channels(r.text, r.url || url);
    const $ = load(r.text);
    const meta = (k) => clean($(`meta[property="${k}"], meta[name="${k}"]`).first().attr('content'));
    let pic = meta('og:image');
    if (!pic) {
      const el = $('.module-item-pic img, .myui-content__thumb img, .stui-content__thumb img, .detail-pic img, .fed-deta-images, .hl-dc-pic .hl-item-thumb, .vod-img img, .video-cover img, .anthology-header img, .detail-poster img').first();
      if (el.length) pic = imgOf($, el);
    }
    const title = name || meta('og:title') || clean($('h1').first().text()) || clean($('title').text());
    const used = new Map();
    const from = [];
    const urls = [];
    groups.forEach((g, i) => {
      let flag = safe(g.name) || (groups.length > 1 ? '线路' + (i + 1) : this.name);
      const n = (used.get(flag) || 0) + 1;
      used.set(flag, n);
      if (n > 1) flag += n;
      from.push(flag);
      urls.push(g.eps.map((e) => `${e.name}$${e.url}`).join('#'));
    });
    return {
      vod_id: id, vod_name: safe(title), vod_pic: pic ? absUrl(r.url || url, pic) : '',
      vod_content: meta('og:description') || meta('description'),
      vod_remarks: groups.length ? `${groups[0].eps.length} 集` : '',
      vod_play_from: from.join('$$$'), vod_play_url: urls.join('$$$'),
    };
  }

  /** 在隐藏的浏览器里打开这一集的网页，按规则认视频地址 */
  async play(pageUrl) {
    const nested = this.mv.enableNestedUrl !== false ? toRegex(this.mv.matchNestedUrl || '^.+(m3u8|vip|xigua\\.php).+\\?') : null;
    const video = toRegex(this.mv.matchVideoUrl || '(^http(s)?:\\/\\/(?!.*http(s)?:\\/\\/).+((\\.mp4)|(\\.mkv)|(m3u8)).*(\\?.+)?)|(akamaized)|(bilivideo.com)');
    if (!video) throw new Error('规则里认视频地址的写法有误');
    const pickUrl = (u) => {
      if (nested && nested.test(u)) return null; // 套着别的播放页的地址：让它照常加载，等里面再发出视频请求
      const m = video.exec(u);
      if (!m) return null;
      const v = m.groups && m.groups.v;
      return v || u;
    };
    const sniffer = require('../sniffer');
    const r = await sniffer.sniff(pageUrl, { timeout: 25, pick: pickUrl, cookies: this.mv.cookies || '', headers: { 'User-Agent': this.ua } });
    const headers = Object.assign({}, r.headers);
    const ref = this.mv.addHeadersToVideo && clean(this.mv.addHeadersToVideo.referer);
    if (ref) headers.Referer = ref;
    return { url: r.url, headers, parse: 0, jx: 0 };
  }
}

// ---------- 接口规则 ----------

const TYPE_PREFIX = { MainStory: '', SP: 'SP', OVA: 'OVA', OAD: 'OAD', OP: 'OP', ED: 'ED', PV: 'PV', MAD: 'MAD', Other: '' };
function headerLines(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (k) out.push([k, v]);
  }
  return out;
}
const fill = (tpl, vars, esc) => String(tpl || '').replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, k) => (vars[k] === undefined ? all : esc ? esc(String(vars[k])) : String(vars[k])));
const jsonEsc = (s) => JSON.stringify(s).slice(1, -1);

class JsonApiSource {
  constructor(id, name, cfg) {
    this.id = id;
    this.name = name;
    this.cfg = cfg || {};
    this.gap = Math.max(0, Math.min(10000, Number(this.cfg.requestInterval) || 0));
    this.next = 0;
  }

  async wait() { return SelectorSource.prototype.wait.call(this); }

  async request(req, vars) {
    if (!req || !String(req.url || '').trim()) throw new Error('规则里缺少接口地址');
    let url = fill(String(req.url).trim(), vars, encodeURIComponent);
    if (!/^https?:\/\//i.test(url)) {
      if (!this.cfg.baseUrl) throw new Error('规则里缺少接口地址');
      url = new URL(url, String(this.cfg.baseUrl).trim()).href;
    }
    const merged = new Map();
    for (const [k, v] of headerLines(this.cfg.headers).concat(headerLines(req.headers))) merged.set(k.toLowerCase(), [k, fill(v, vars)]);
    const headers = { 'User-Agent': clean(this.cfg.userAgent) || http.CHROME_UA, Accept: 'application/json' };
    let contentType = '';
    for (const [k, v] of merged.values()) {
      if (/^user-agent$/i.test(k)) continue;
      if (/^content-type$/i.test(k)) { contentType = v; continue; }
      headers[k] = v;
    }
    const method = String(req.method || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
    let body;
    if (method !== 'GET' && String(req.body || '').trim()) {
      body = fill(req.body, vars, jsonEsc);
      headers['Content-Type'] = contentType || 'application/json';
    }
    await this.wait();
    const r = await http.text(url, { method, headers, body, timeout: 15000 });
    if (r.code === 404) return null;
    if (r.code === 429) throw new Error('请求太频繁，被站点限制了');
    if (r.code >= 400) throw new Error('接口返回 HTTP ' + r.code);
    try { return JSON.parse(r.text); } catch { throw new Error('接口返回的不是 JSON'); }
  }

  async search(wd) {
    const s = this.cfg.search || {};
    const json = await this.request(s.request, { keyword: String(wd || '').trim(), page: '1', pageSize: String(s.pageSize || 20) });
    if (!json) return [];
    const out = [];
    for (const it of jsonPath(json, s.selectItems)) {
      const id = clean(jp1(it, s.selectId));
      const name = clean(jp1(it, s.selectName));
      if (!id || !name) continue;
      const pic = it && typeof it === 'object' ? (it.cover || it.pic || it.poster || it.image || it.img || it.cover_url || it.poster_url || '') : '';
      out.push({ id, name, url: fill(s.subjectUrlTemplate || '', { id }), pic: typeof pic === 'string' ? pic : '' });
    }
    return out;
  }

  parseEpisodes(json, f, subject, channel) {
    const types = {};
    for (const line of String(f.typeMapping || '').split(/\r?\n/)) {
      const i = line.indexOf('=');
      if (i > 0) types[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
    const sortRe = f.matchEpisodeSortFromName ? toRegex(f.matchEpisodeSortFromName) : null;
    const seen = new Set();
    const out = [];
    for (const e of jsonPath(json, f.selectEpisodes)) {
      const id = clean(jp1(e, f.selectId));
      if (!id) continue;
      const rawName = clean(jp1(e, f.selectName));
      const type = f.selectType ? types[String(jp1(e, f.selectType) || '').trim().toLowerCase()] : null;
      const prefix = type ? TYPE_PREFIX[type] || '' : '';
      let sort = f.selectSort ? clean(jp1(e, f.selectSort)) : '';
      if (!sort && rawName && sortRe) { const m = sortRe.exec(rawName); if (m) sort = (m.groups && m.groups.ep) || m[0]; }
      if (sort && prefix && !sort.toUpperCase().startsWith(prefix)) sort = prefix + sort;
      let name = f.nameTemplate ? clean(fill(f.nameTemplate, { name: rawName, sort, id })) : rawName;
      if (!name) name = id;
      if (seen.has(name)) name = `${name} (${id})`;
      seen.add(name);
      const videoUrl = f.selectVideoUrl ? clean(jp1(e, f.selectVideoUrl)) : '';
      out.push({
        name: safe(name),
        play: 'ak1:' + b64({ i: id, n: name, u: fill(f.episodeUrlTemplate || '', { id, subjectId: subject.id }), si: subject.id, su: subject.url, sn: subject.name, c: channel ? channel.name : null, cm: channel ? channel.match : null, v: /^https?:\/\//i.test(videoUrl) ? videoUrl : '' }),
      });
    }
    return out;
  }

  async detail(id) {
    const { payload: sid, name } = unpackId(id);
    const s = this.cfg.subject || {};
    const subject = { id: sid, name, url: fill((this.cfg.search || {}).subjectUrlTemplate || '', { id: sid }) };
    const json = await this.request(s.request, { id: sid, url: subject.url, name });
    if (!json) throw new Error('条目不存在了（404）');
    const f = s.episodes || {};
    let channels = [];
    if (s.channelFormatId === 'grouped') {
      const g = s.channelFormatGrouped || {};
      for (const cj of jsonPath(json, g.selectChannels)) {
        const cn = clean(jp1(cj, g.selectChannelName));
        if (!cn) continue;
        const ch = { name: cn, match: cn };
        channels.push(Object.assign(ch, { eps: this.parseEpisodes(cj, f, subject, ch) }));
      }
    } else if (s.channelFormatId === 'declared') {
      for (const d of ((s.channelFormatDeclared || {}).channels || [])) {
        if (!d || !d.name) continue;
        const ch = { name: d.name, match: d.match || d.name };
        channels.push(Object.assign(ch, { eps: this.parseEpisodes(json, f, subject, ch) }));
      }
    } else channels.push({ name: '', match: null, eps: this.parseEpisodes(json, f, subject, null) });
    channels = channels.filter((c) => c.eps.length);
    const used = new Map();
    const from = channels.map((c, i) => {
      let flag = safe(c.name) || (channels.length > 1 ? '线路' + (i + 1) : this.name);
      const n = (used.get(flag) || 0) + 1;
      used.set(flag, n);
      return n > 1 ? flag + n : flag;
    });
    const pic = json && typeof json === 'object' ? (json.cover || json.pic || json.poster || json.image || (json.data && (json.data.cover || json.data.pic)) || '') : '';
    const content = json && typeof json === 'object' ? (json.summary || json.description || json.intro || json.desc || '') : '';
    return {
      vod_id: id, vod_name: safe(name || (json && (json.title || json.name)) || ''), vod_pic: typeof pic === 'string' ? pic : '',
      vod_content: typeof content === 'string' ? clean(content) : '',
      vod_remarks: channels.length ? `${channels[0].eps.length} 集` : '',
      vod_play_from: from.join('$$$'), vod_play_url: channels.map((c) => c.eps.map((e) => `${e.name}$${e.play}`).join('#')).join('$$$'),
    };
  }

  async play(token) {
    const e = unb64(String(token).replace(/^ak1:/, ''));
    if (!e) throw new Error('这一集的信息不完整');
    const p = this.cfg.play || {};
    const headers = { 'User-Agent': clean(this.cfg.userAgent) || http.CHROME_UA };
    if (clean(p.referer)) headers.Referer = clean(p.referer);
    if (e.v) return { url: e.v, headers, parse: 0, jx: 0 };
    const vars = { id: e.i, url: e.u, name: e.n, subjectId: e.si, subjectUrl: e.su, subjectName: e.sn };
    if (e.c != null) vars.channel = e.c;
    if (e.cm != null) vars.channelMatch = e.cm;
    const json = await this.request(p.request, vars);
    if (!json) throw new Error('这一集没有播放地址了（404）');
    let url = '';
    if (!String(p.selectCandidates || '').trim()) url = clean(jp1(json, p.selectVideoUrl));
    else {
      const cands = jsonPath(json, p.selectCandidates).map((c) => ({ url: clean(jp1(c, p.selectVideoUrl)), match: p.selectCandidateChannel ? clean(jp1(c, p.selectCandidateChannel)) : null })).filter((c) => /^https?:\/\//i.test(c.url));
      let hit = null;
      if (e.cm == null || !p.selectCandidateChannel) hit = cands[0];
      else hit = cands.find((c) => String(c.match || '').toLowerCase() === String(e.cm).toLowerCase()) || (p.fallbackToFirstCandidate ? cands[0] : null);
      url = hit ? hit.url : '';
    }
    if (!/^https?:\/\//i.test(url)) throw new Error('接口没有给出播放地址');
    return { url, headers, parse: 0, jx: 0 };
  }
}

// ---------- 订阅 ----------

/** 成人站（hanime1 这类）：照收，标上 adult；「内容过滤」开着时搜索和找片源都不碰它们，搜出的片子也标成「里番」让原有的过滤挡住。
 *  BT 类（要种子下载，播放器没有 BT 引擎）不在 web-selector / json-api 里，不收 */
const ADULT = /hanime|hentai|里番|18\+|成人/i;
const FACTORIES = new Set(['web-selector', 'json-api']);

/**
 * 把一份 Animeko 订阅变成浮生缀影录的源（配置里 sites 的写法）。
 * 订阅里的 mediaSources 是完整的那份；exportedMediaSourceDataList 是给旧版客户端的子集，前者没有时才用它。
 * @returns {{ sites: object[], dropped: number, schema: number }}
 */
function fromSubscription(json) {
  if (!json || typeof json !== 'object') throw new Error('订阅内容不对');
  const list = Array.isArray(json.mediaSources) ? json.mediaSources
    : json.exportedMediaSourceDataList && Array.isArray(json.exportedMediaSourceDataList.mediaSources) ? json.exportedMediaSourceDataList.mediaSources : null;
  if (!list) throw new Error('订阅里没有数据源');
  const sites = [];
  let dropped = 0;
  const seen = new Set();
  for (const m of list) {
    const a = m && m.arguments;
    const id = m && String(m.id || '').trim();
    if (!id || !a || !FACTORIES.has(m.factoryId) || seen.has(id)) { dropped++; continue; }
    const cfg = a.searchConfig || {};
    const name = clean(a.name) || id;
    const hosts = [cfg.searchUrl, cfg.baseUrl, cfg.rawBaseUrl, (cfg.search && cfg.search.request && cfg.search.request.url) || ''].join(' ');
    const adult = ADULT.test(name) || ADULT.test(id) || ADULT.test(hosts);
    if (m.factoryId === 'web-selector' && !/^https?:\/\//i.test(String(cfg.searchUrl || ''))) { dropped++; continue; }
    if (m.factoryId === 'json-api' && !(cfg.search && cfg.search.request && cfg.search.request.url)) { dropped++; continue; }
    seen.add(id);
    sites.push({
      key: 'ak_' + id, name, type: 3, api: 'animeko:' + id, kind: 'animeko',
      searchable: 1, quickSearch: 1, filterable: 0, changeable: 0,
      ext: JSON.stringify(Object.assign({ factoryId: m.factoryId, version: m.version || 1, tier: Number(a.tier) || 0 }, adult ? { adult: true } : {}, { searchConfig: cfg })),
    });
  }
  sites.sort((x, y) => JSON.parse(x.ext).tier - JSON.parse(y.ext).tier);
  return { sites, dropped, schema: Number(json.schemaVersion) || 0 };
}

// ---------- 适配器（和 sites/adapters.js 里别的适配器同一套接口） ----------

class AnimekoAdapter {
  constructor(src) {
    let ext = src.ext;
    if (typeof ext === 'string') { try { ext = JSON.parse(ext); } catch { ext = null; } }
    if (!ext || !ext.searchConfig) throw new Error('Animeko 规则写坏了');
    const id = String(src.api || '').replace(/^animeko:/, '') || src.key;
    this.src = ext.factoryId === 'json-api' ? new JsonApiSource(id, src.name, ext.searchConfig) : new SelectorSource(id, src.name, ext.searchConfig);
    this.pics = new Map(); // 搜索结果里的海报：条目页上不一定找得到，详情就用它
    this.adult = !!ext.adult;
  }
  async init() {}
  async home() { return { class: [], list: [] }; }
  async homeVod() { return { list: [] }; }
  async category() { return { list: [], page: 1, pagecount: 1 }; }
  async search({ wd, page }) {
    if (page > 1) return { list: [], page, pagecount: 1 };
    const list = await this.src.search(wd);
    const out = list.map((s) => Object.assign({ vod_id: packId(this.src instanceof JsonApiSource ? s.id : s.url, s.name), vod_name: safe(s.name), vod_pic: s.pic ? (this.src.base ? absUrl(this.src.base, s.pic) : s.pic) : '', vod_remarks: '' }, this.adult ? { type_name: '里番' } : {}));
    for (const v of out) if (v.vod_pic) this.pics.set(v.vod_id, v.vod_pic);
    if (this.pics.size > 500) this.pics.delete(this.pics.keys().next().value);
    return { page: 1, pagecount: 1, list: out };
  }
  async detail({ ids }) {
    const id = String(ids);
    const vod = await this.src.detail(id);
    if (!vod.vod_pic && this.pics.has(id)) vod.vod_pic = this.pics.get(id);
    if (this.adult) vod.type_name = '里番';
    return { list: [vod] };
  }
  async play({ play }) { return this.src.play(play); }
}

/** 这个源是不是成人站（订阅里认出来的，记在 ext 里） */
const isAdultSite = (site) => !!site && site.kind === 'animeko' && /"adult":true/.test(String(site.ext || ''));

module.exports = { AnimekoAdapter, isAdultSite, fromSubscription, SelectorSource, JsonApiSource, jsonPath, toRegex, keywordOf, fixCss, absUrl, imgOf, load, log };
