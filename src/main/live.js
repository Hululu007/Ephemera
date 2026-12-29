'use strict';
// 直播：txt / m3u / json 频道列表解析，节目单（JSON 模板或 XMLTV）
const zlib = require('zlib');
const fs = require('fs');
const { fileURLToPath } = require('url');
const http = require('./http');
const log = require('./log');

const cache = new Map();
const epgCache = new Map();

function extract(line, key) {
  const m = new RegExp(key + '="([^"]*)"').exec(line);
  return m ? m[1].trim() : '';
}

function splitHeaders(url) {
  // url|User-Agent=xx&Referer=yy
  const i = url.indexOf('|');
  if (i < 0) return { url: url.trim(), headers: {} };
  const headers = {};
  for (const kv of url.slice(i + 1).split('&')) {
    const k = kv.indexOf('=');
    if (k > 0) headers[kv.slice(0, k).trim()] = decodeURIComponent(kv.slice(k + 1).trim());
  }
  return { url: url.slice(0, i).trim(), headers: http.normalizeHeaders(headers) };
}

class Setting {
  constructor() { this.clear(); }
  clear() { this.ua = null; this.referer = null; this.origin = null; this.header = {}; }
  check(line) {
    const val = (s) => s.split('=').slice(1).join('=').trim().replace(/^"|"$/g, '');
    if (/^ua=|^ua:/i.test(line)) this.ua = val(line.replace(':', '='));
    else if (/^referer=/i.test(line)) this.referer = val(line);
    else if (/^origin=/i.test(line)) this.origin = val(line);
    else if (/^header=/i.test(line)) { try { Object.assign(this.header, JSON.parse(line.slice(7))); } catch {} }
    else if (line.startsWith('#EXTHTTP:')) { try { Object.assign(this.header, JSON.parse(line.slice(9))); } catch {} }
    else if (/^#EXTVLCOPT:http-user-agent=/i.test(line)) this.ua = val(line);
    else if (/^#EXTVLCOPT:http-referrer=/i.test(line)) this.referer = val(line);
    else if (/^#EXTVLCOPT:http-origin=/i.test(line)) this.origin = val(line);
    else if (/^#EXTVLCOPT:http-cookie=/i.test(line)) this.header.Cookie = val(line);
  }
  find(line) {
    return /^(ua[=:]|referer=|origin=|header=)/i.test(line) || line.startsWith('#EXTHTTP:') || line.startsWith('#EXTVLCOPT:');
  }
  headers() {
    const h = Object.assign({}, this.header);
    if (this.ua) h['User-Agent'] = this.ua;
    if (this.referer) h.Referer = this.referer;
    if (this.origin) h.Origin = this.origin;
    return http.normalizeHeaders(h);
  }
}

function makeGroup(groups, name) {
  name = name || '未分组';
  let g = groups.find((x) => x.name === name);
  if (!g) { g = { name, channels: [] }; groups.push(g); }
  return g;
}

function makeChannel(group, name) {
  let c = group.channels.find((x) => x.name === name);
  if (!c) { c = { name, urls: [], logo: '', tvgName: '', tvgId: '' }; group.channels.push(c); }
  return c;
}

function addUrl(ch, raw, setting, base) {
  let { url, headers } = splitHeaders(raw);
  let label = '';
  const d = url.lastIndexOf('$');
  if (d > 0 && !/\$\{/.test(url)) { label = url.slice(d + 1); url = url.slice(0, d); }
  ch.urls.push({ url, label, headers: Object.assign({}, base || {}, setting.headers(), headers) });
}

function parseM3u(text, live) {
  const groups = [];
  const setting = new Setting();
  let ch = null;
  let epg = '';
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (setting.find(line)) setting.check(line);
    else if (line.startsWith('#EXTM3U')) epg = extract(line, 'x-tvg-url') || extract(line, 'url-tvg') || extract(line, 'tvg-url');
    else if (line.startsWith('#EXTINF:')) {
      const name = (/,(.+?)$/.exec(line) || [])[1] || '频道';
      const g = makeGroup(groups, extract(line, 'group-title'));
      ch = makeChannel(g, name.trim());
      ch.logo = extract(line, 'tvg-logo') || ch.logo;
      ch.tvgName = extract(line, 'tvg-name') || ch.tvgName;
      ch.tvgId = extract(line, 'tvg-id') || ch.tvgId;
      const ua = extract(line, 'http-user-agent');
      if (ua) setting.ua = ua;
    } else if (!line.startsWith('#') && line.includes('://') && ch) {
      addUrl(ch, line, setting, live.baseHeaders);
      setting.clear();
    }
  }
  return { groups, epg };
}

function parseTxt(text, live) {
  const groups = [];
  const setting = new Setting();
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (setting.find(line)) { setting.check(line); continue; }
    const k = line.indexOf(',');
    if (line.includes('#genre#')) { setting.clear(); makeGroup(groups, line.slice(0, k > 0 ? k : line.length).trim()); continue; }
    if (k < 0) continue;
    const name = line.slice(0, k).trim();
    const urls = line.slice(k + 1).trim();
    if (!urls.includes('://')) continue;
    const g = groups.length ? groups[groups.length - 1] : makeGroup(groups, '未分组');
    const ch = makeChannel(g, name);
    for (const u of urls.split('#')) if (u.includes('://')) addUrl(ch, u, setting, live.baseHeaders);
  }
  return { groups, epg: '' };
}

function parseJson(text) {
  const arr = JSON.parse(text);
  const groups = [];
  for (const g of arr) {
    const group = makeGroup(groups, g.name || g.group);
    for (const c of g.channel || g.channels || []) {
      const ch = makeChannel(group, c.name);
      ch.logo = c.logo || '';
      for (const u of c.urls || []) ch.urls.push({ url: u, label: '', headers: {} });
    }
  }
  return { groups, epg: '' };
}

async function load(live, force) {
  const key = live.url + '|' + live.name;
  if (!force && cache.has(key)) return cache.get(key);
  const base = {};
  if (live.ua) base['User-Agent'] = live.ua;
  if (live.referer) base.Referer = live.referer;
  if (live.origin) base.Origin = live.origin;
  Object.assign(base, live.header || {});
  live.baseHeaders = http.normalizeHeaders(base);
  if (!live.url) throw new Error('该直播源没有地址（可能依赖爬虫，暂不支持）');
  const text = /^file:\/\//i.test(live.url) ? fs.readFileSync(fileURLToPath(live.url), 'utf8') : (await http.text(live.url, { headers: live.baseHeaders, timeout: 20000 })).text;
  let parsed;
  const t = text.trim();
  if (t.startsWith('[')) parsed = parseJson(t);
  else if (/#EXTM3U/.test(t.split('\n').find((l) => !l.includes('#genre#')) || '') || /^#EXTM3U/m.test(t)) parsed = parseM3u(text, live);
  else parsed = parseTxt(text, live);
  parsed.groups = parsed.groups.filter((g) => g.channels.length);
  let n = 0;
  for (const g of parsed.groups) for (const c of g.channels) c.number = ++n;
  const result = { groups: parsed.groups, epg: live.epg || parsed.epg || '', logo: live.logo || '' };
  cache.set(key, result);
  log.info('直播', `${live.name}：${parsed.groups.length} 个分组，${n} 个频道`);
  return result;
}

function today() {
  const d = new Date();
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function fmtTime(s) {
  // XMLTV: 20240101120000 +0800
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(s || '');
  if (!m) return null;
  const tz = m[7] ? `${m[7].slice(0, 3)}:${m[7].slice(3)}` : '+08:00';
  return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}${tz}`);
}

async function loadXmltv(url) {
  if (epgCache.has(url)) return epgCache.get(url);
  const p = (async () => {
    const r = await http.request(url, { timeout: 60000, maxSize: 200 * 1024 * 1024 });
    let buf = r.body;
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
    const xml = buf.toString('utf8');
    const names = new Map();
    const chRe = /<channel\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/g;
    let m;
    while ((m = chRe.exec(xml))) {
      const dn = /<display-name[^>]*>([^<]+)<\/display-name>/g;
      let d;
      while ((d = dn.exec(m[2]))) names.set(d[1].trim().toLowerCase(), m[1]);
    }
    const progs = new Map();
    const pRe = /<programme\s+([^>]+)>([\s\S]*?)<\/programme>/g;
    const now = Date.now();
    while ((m = pRe.exec(xml))) {
      const attrs = m[1];
      const ch = (/channel="([^"]+)"/.exec(attrs) || [])[1];
      const st = fmtTime((/start="([^"]+)"/.exec(attrs) || [])[1]);
      const en = fmtTime((/stop="([^"]+)"/.exec(attrs) || [])[1]);
      if (!ch || !st || !en) continue;
      if (en.getTime() < now - 12 * 3600e3 || st.getTime() > now + 24 * 3600e3) continue;
      const title = ((/<title[^>]*>([^<]*)<\/title>/.exec(m[2]) || [])[1] || '').trim();
      if (!progs.has(ch)) progs.set(ch, []);
      progs.get(ch).push({ start: st.getTime(), end: en.getTime(), title });
    }
    return { names, progs };
  })();
  epgCache.set(url, p);
  setTimeout(() => epgCache.delete(url), 3 * 3600e3);
  try { return await p; } catch (e) { epgCache.delete(url); throw e; }
}

function hm(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

async function epg(epgUrl, channel) {
  if (!epgUrl) return [];
  const name = channel.tvgName || channel.name;
  try {
    if (epgUrl.includes('{name}') || epgUrl.includes('{date}')) {
      const url = epgUrl.replace(/\{name\}/g, encodeURIComponent(name)).replace(/\{date\}/g, today());
      const j = await http.json(url, { timeout: 10000 });
      const list = j.epg_data || j.data || [];
      return list.map((x) => ({ start: x.start, end: x.end, title: x.title || x.name || '' }));
    }
    const data = await loadXmltv(epgUrl);
    const id = channel.tvgId || data.names.get(name.toLowerCase()) || data.names.get(channel.name.toLowerCase()) || name;
    const list = data.progs.get(id) || [];
    return list.sort((a, b) => a.start - b.start).map((x) => ({ start: hm(x.start), end: hm(x.end), title: x.title }));
  } catch (e) {
    log.warn('节目单', e.message);
    return [];
  }
}

function logoOf(template, channel) {
  if (channel.logo) return channel.logo;
  if (!template) return '';
  return template.replace(/\{name\}/g, encodeURIComponent(channel.tvgName || channel.name));
}

/** 测速：返回首包延迟（毫秒），失败返回 -1 */
async function delay(url, headers) {
  if (!/^https?:\/\//i.test(url)) return -1;
  const t = Date.now();
  try {
    const r = await http.stream(url, { headers: Object.assign({}, headers, { Range: 'bytes=0-1023' }), timeout: 5000 });
    r.res.destroy();
    return r.code < 400 ? Date.now() - t : -1;
  } catch { return -1; }
}

function clear() {
  cache.clear();
}

module.exports = { load, epg, logoOf, clear, delay, parseTxt, parseM3u };
