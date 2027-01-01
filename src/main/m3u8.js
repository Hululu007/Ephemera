'use strict';
// m3u8 处理：地址改写到本地代理、按配置规则去广告（移植 FongMi M3U8 逻辑）+ 智能去广告
const http = require('./http');

const TAG_DISCONTINUITY = '#EXT-X-DISCONTINUITY';
const TAG_MEDIA_DURATION = '#EXTINF';
const REGEX_X_DISCONTINUITY = /#EXT-X-DISCONTINUITY[\s\S]*?(?=#EXT-X-DISCONTINUITY|$)/g;
const REGEX_MEDIA_DURATION = /#EXTINF:([\d.]+)\b/g;

function javaRegex(src, extraFlags = 'g') {
  let flags = extraFlags;
  let s = String(src);
  const m = /^\(\?([imsux]+)\)/.exec(s);
  if (m) {
    s = s.slice(m[0].length);
    for (const f of m[1]) if ('ims'.includes(f) && !flags.includes(f)) flags += f;
  }
  s = s.replace(/\\Q([\s\S]*?)\\E/g, (_, t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(s, flags);
}

function isDouble(s) {
  return /^\d+(\.\d+)?$/.test(String(s).trim());
}

function ruleFor(rules, url) {
  if (!rules || !rules.length) return null;
  let host = '';
  let inner = '';
  try {
    const u = new URL(url);
    host = u.hostname;
    const q = u.searchParams.get('url');
    if (q) { try { inner = new URL(q).hostname; } catch {} }
  } catch { return null; }
  const hosts = [host, inner].filter(Boolean).join(',');
  for (const r of rules) {
    for (const h of r.hosts || []) {
      if (!h) continue;
      if (hosts.includes(h)) return r;
      try { if (new RegExp(h).test(hosts)) return r; } catch {}
    }
  }
  return null;
}

function scan(text, ads) {
  const groups = text.match(REGEX_X_DISCONTINUITY) || [];
  for (const group of groups) {
    let t = 0;
    let m;
    REGEX_MEDIA_DURATION.lastIndex = 0;
    while ((m = REGEX_MEDIA_DURATION.exec(group))) t += parseFloat(m[1]);
    const ts = String(Math.round(t * 1e6) / 1e6);
    for (const ad of ads) {
      if (isDouble(ad) && ts.startsWith(String(ad).trim())) {
        text = text.replace(group.replace('#EXT-X-ENDLIST', ''), '');
        break;
      }
    }
  }
  return text;
}

function cleanByRules(text, ads) {
  let doScan = false;
  for (const ad of ads) {
    if (ad.includes(TAG_DISCONTINUITY) || ad.includes(TAG_MEDIA_DURATION)) {
      try { text = text.replace(javaRegex(ad), ''); } catch { /* 无效正则 */ }
    } else if (isDouble(ad)) doScan = true;
  }
  return doScan ? scan(text, ads) : text;
}

function signature(url) {
  try {
    const u = new URL(url);
    const p = u.pathname;
    const dir = p.slice(0, p.lastIndexOf('/') + 1);
    const name = p.slice(p.lastIndexOf('/') + 1).replace(/\d/g, '#');
    return u.host + dir + '|' + name.length + '|' + name.replace(/#+/g, '#');
  } catch {
    return url;
  }
}

/** 智能去广告：按 DISCONTINUITY 分段，与主体分片特征不同且时长较短的段落视为广告 */
function smartClean(text) {
  const lines = text.split('\n');
  if (!lines.some((l) => l.startsWith(TAG_DISCONTINUITY))) return text;
  const sections = [[]];
  for (const line of lines) {
    if (line.startsWith(TAG_DISCONTINUITY)) sections.push([line]);
    else sections[sections.length - 1].push(line);
  }
  const info = sections.map((sec) => {
    let dur = 0;
    const segs = [];
    let pending = 0;
    for (const l of sec) {
      if (l.startsWith('#EXTINF:')) pending = parseFloat(l.slice(8)) || 0;
      else if (l && !l.startsWith('#')) { segs.push(l.trim()); dur += pending; pending = 0; }
    }
    return { sec, dur, segs };
  });
  const weight = new Map();
  let total = 0;
  for (const s of info) {
    total += s.dur;
    for (const u of s.segs) weight.set(signature(u), (weight.get(signature(u)) || 0) + s.dur / Math.max(1, s.segs.length));
  }
  let main = null;
  let best = -1;
  for (const [k, v] of weight) if (v > best) { best = v; main = k; }
  if (!main || total < 60) return text;
  let removed = 0;
  const kept = info.filter((s) => {
    if (!s.segs.length) return true;
    const matches = s.segs.filter((u) => signature(u) === main).length;
    const isAd = matches === 0 && s.dur > 0 && s.dur <= 60 && s.dur < total * 0.2;
    if (isAd) removed += s.dur;
    return !isAd;
  });
  if (!removed) return text;
  return kept.map((s) => s.sec.join('\n')).join('\n');
}

function resolve(base, u) {
  try { return new URL(u, base).href; } catch { return u; }
}

/**
 * 改写 m3u8。mk(type, absUrl) 返回代理地址；type: 'm3u8' | 'seg' | 'raw'
 */
function rewrite(text, baseUrl, mk, opts = {}) {
  text = text.replace(/\r\n?/g, '\n');
  const master = /#EXT-X-STREAM-INF/.test(text);
  // 先转成绝对地址（规则正则基于绝对地址匹配）
  const abs = text.split('\n').map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${resolve(baseUrl, u)}"`);
    }
    return resolve(baseUrl, t);
  }).join('\n');
  let cleaned = abs;
  if (!master) {
    if (opts.ads && opts.ads.length) cleaned = cleanByRules(cleaned, opts.ads);
    if (opts.smart) cleaned = smartClean(cleaned);
  }
  let dur = 0;
  return cleaned.split('\n').map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      if (opts.durs && t.startsWith('#EXTINF:')) dur = parseFloat(t.slice(8)) || 0;
      if (/^#EXT-X-(KEY|SESSION-KEY|MAP)/.test(t)) return line.replace(/URI="([^"]+)"/g, (_, u) => (/^(data|skd):/.test(u) ? `URI="${u}"` : `URI="${mk('raw', u)}"`));
      if (/^#EXT-X-(MEDIA|I-FRAME-STREAM-INF)/.test(t)) return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${mk('m3u8', u)}"`);
      return line;
    }
    if (master) return mk('m3u8', t);
    if (opts.durs && !/\.m3u8(\?|$)/i.test(t)) { opts.durs.push(dur); dur = 0; }
    return mk(/\.m3u8(\?|$)/i.test(t) ? 'm3u8' : 'seg', t);
  }).join('\n');
}

module.exports = { rewrite, ruleFor, cleanByRules, smartClean, javaRegex };
