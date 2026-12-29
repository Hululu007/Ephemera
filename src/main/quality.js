'use strict';
// 清晰度：先按片源自己的标注猜，能直接拿到视频地址的再读一小段数据量出真实的分辨率
const http = require('./http');

const LABELS = [[2000, '4K'], [1300, '2K'], [1000, '1080P'], [700, '720P'], [450, '480P'], [1, '标清']];

function label(h, cam) {
  if (cam) return '抢先版';
  for (const [min, name] of LABELS) if (h >= min) return name;
  return '未知';
}

/** 排序用的分数：量出来的分辨率 > 标注 > 没有标注 > 抢先版 */
function score(h, cam) {
  if (cam) return 100;
  return h > 0 ? h : 500;
}

const word = (re) => new RegExp('(^|[^a-z0-9])(' + re + ')([^a-z0-9]|$)', 'i');
const CAM = [/抢先|枪版|偷拍|尝鲜/, word('tc|ts|cam|hdcam|hdts|hdtc|tc版|ts版')];
const GUESS = [
  [2160, [/4k|2160p?|超高清/i, word('uhd')]],
  [1440, [/1440p?/i, word('2k')]],
  [1080, [/蓝光|1080|全高清|超清|blu-?ray/i, word('bd|fhd|bluray')]],
  [720, [/720|高清/i, word('hd')]],
  [480, [/480|标清/i, word('sd|dvd')]],
  [360, [/360|流畅/i]],
];

/** 从备注、线路名、站点名这些文字里猜清晰度。猜不出来返回 h = 0 */
function guess(texts) {
  const s = (Array.isArray(texts) ? texts : [texts]).filter(Boolean).join(' ');
  if (!s) return { h: 0, cam: false };
  if (CAM.some((re) => re.test(s))) return { h: 360, cam: true };
  for (const [h, res] of GUESS) if (res.some((re) => re.test(s))) return { h, cam: false };
  return { h: 0, cam: false };
}

// ---------- 读码流 ----------
class Bits {
  constructor(buf) { this.b = buf; this.p = 0; }
  get left() { return this.b.length * 8 - this.p; }
  u(n) { let v = 0; for (let i = 0; i < n; i++) { const byte = this.b[this.p >> 3]; if (byte === undefined) throw new Error('eof'); v = (v * 2) + ((byte >> (7 - (this.p & 7))) & 1); this.p++; } return v; }
  skip(n) { this.p += n; if (this.p > this.b.length * 8) throw new Error('eof'); }
  ue() { let z = 0; while (this.u(1) === 0) { if (++z > 32) throw new Error('bad'); } return z ? (2 ** z - 1) + this.u(z) : 0; }
  se() { const k = this.ue(); return k & 1 ? (k + 1) / 2 : -(k / 2); }
}

/** 去掉 NAL 里的防竞争字节（00 00 03 → 00 00） */
function rbsp(buf) {
  const out = [];
  for (let i = 0; i < buf.length; i++) {
    if (i >= 2 && buf[i] === 3 && buf[i - 1] === 0 && buf[i - 2] === 0) continue;
    out.push(buf[i]);
  }
  return Buffer.from(out);
}

function h264Sps(nal) {
  const r = new Bits(rbsp(nal.subarray(1)));
  const profile = r.u(8);
  r.skip(16);
  r.ue();
  let chroma = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    chroma = r.ue();
    if (chroma === 3) r.skip(1);
    r.ue(); r.ue(); r.skip(1);
    if (r.u(1)) {
      for (let i = 0; i < (chroma !== 3 ? 8 : 12); i++) {
        if (!r.u(1)) continue;
        const size = i < 6 ? 16 : 64;
        let last = 8; let next = 8;
        for (let j = 0; j < size; j++) { if (next !== 0) next = (last + r.se() + 256) % 256; last = next === 0 ? last : next; }
      }
    }
  }
  r.ue();
  const poc = r.ue();
  if (poc === 0) r.ue();
  else if (poc === 1) { r.skip(1); r.se(); r.se(); const n = r.ue(); for (let i = 0; i < n; i++) r.se(); }
  r.ue(); r.skip(1);
  const wMbs = r.ue() + 1;
  const hMap = r.ue() + 1;
  const frameOnly = r.u(1);
  if (!frameOnly) r.skip(1);
  r.skip(1);
  let cl = 0; let cr = 0; let ct = 0; let cb = 0;
  if (r.u(1)) { cl = r.ue(); cr = r.ue(); ct = r.ue(); cb = r.ue(); }
  const cx = chroma === 0 || chroma === 3 ? 1 : 2;
  const cy = (chroma === 1 ? 2 : 1) * (2 - frameOnly);
  const w = wMbs * 16 - (cl + cr) * cx;
  const h = (2 - frameOnly) * hMap * 16 - (ct + cb) * cy;
  return w > 0 && h > 0 && w <= 16384 && h <= 16384 ? { w, h } : null;
}

function h265Sps(nal) {
  const r = new Bits(rbsp(nal.subarray(2)));
  r.skip(4);
  const sub = r.u(3);
  r.skip(1);
  r.skip(88); // general profile_tier_level
  const prof = []; const lvl = [];
  for (let i = 0; i < sub; i++) { prof.push(r.u(1)); lvl.push(r.u(1)); }
  if (sub > 0) r.skip(2 * (8 - sub));
  for (let i = 0; i < sub; i++) { if (prof[i]) r.skip(88); if (lvl[i]) r.skip(8); }
  r.ue();
  const chroma = r.ue();
  if (chroma === 3) r.skip(1);
  let w = r.ue(); let h = r.ue();
  if (r.u(1)) {
    const l = r.ue(); const rt = r.ue(); const t = r.ue(); const b = r.ue();
    const sx = chroma === 1 || chroma === 2 ? 2 : 1; const sy = chroma === 1 ? 2 : 1;
    w -= (l + rt) * sx; h -= (t + b) * sy;
  }
  return w > 0 && h > 0 && w <= 16384 && h <= 16384 ? { w, h } : null;
}

/** 在一段码流里找序列参数集，读出画面尺寸 */
function fromStream(buf) {
  for (let i = 0; i + 6 < buf.length; i++) {
    if (buf[i] !== 0 || buf[i + 1] !== 0 || buf[i + 2] !== 1) continue;
    const b = buf[i + 3];
    try {
      if ((b & 0x9f) === 0x07 || (b & 0x9f) === 0x27 || (b & 0x9f) === 0x47 || (b & 0x9f) === 0x67) { const r = h264Sps(buf.subarray(i + 3, i + 3 + 256)); if (r) return r; }
      if ((b & 0x81) === 0 && ((b >> 1) & 0x3f) === 33) { const r = h265Sps(buf.subarray(i + 3, i + 3 + 256)); if (r) return r; }
    } catch { /* 这一处不是，继续找 */ }
  }
  return null;
}

/** MP4：在样本描述里找视频轨的宽高 */
function fromMp4(buf) {
  if (buf.indexOf('ftyp', 0, 'latin1') !== 4) return null;
  for (const tag of ['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09', 'encv']) {
    let i = -1;
    while ((i = buf.indexOf(tag, i + 1, 'latin1')) >= 0) {
      if (i + 32 > buf.length) break;
      const w = buf.readUInt16BE(i + 4 + 24); const h = buf.readUInt16BE(i + 4 + 26);
      if (w >= 160 && h >= 90 && w <= 16384 && h <= 16384 && w / h < 4 && h / w < 4) return { w, h };
    }
  }
  return null;
}

/** MPEG-TS 里一个包 188 字节，参数集可能被包头隔开：把视频负载拼起来再找 */
function fromTs(buf) {
  let off = 0;
  while (off < buf.length && off < 1024 && !(buf[off] === 0x47 && buf[off + 188] === 0x47)) off++;
  if (buf[off] !== 0x47) return fromStream(buf);
  const byPid = new Map();
  for (let p = off; p + 188 <= buf.length; p += 188) {
    if (buf[p] !== 0x47) break;
    const pid = ((buf[p + 1] & 0x1f) << 8) | buf[p + 2];
    const afc = (buf[p + 3] >> 4) & 3;
    if (!(afc & 1) || pid === 0 || pid === 0x1fff) continue;
    let start = p + 4;
    if (afc & 2) start += 1 + buf[p + 4];
    if (start >= p + 188) continue;
    const list = byPid.get(pid) || [];
    if (list.size === undefined) { list.size = 0; byPid.set(pid, list); }
    if (list.size < 96 * 1024) { list.push(buf.subarray(start, p + 188)); list.size += p + 188 - start; }
  }
  for (const list of byPid.values()) { const r = fromStream(Buffer.concat(list)); if (r) return r; }
  return null;
}

const resolveUrl = (base, u) => { try { return new URL(u, base).href; } catch { return ''; } };

async function head(url, headers, bytes, timeout) {
  const r = await http.request(url, { headers: Object.assign({}, headers, { Range: 'bytes=0-' + (bytes - 1) }), timeout, maxSize: bytes * 4 });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  return r;
}

/** 量一个视频地址的画面高度；量不出来返回 0。只读播放列表和开头一小段数据 */
async function probe(url, headers = {}, timeout = 7000) {
  const deadline = Date.now() + timeout;
  const left = () => Math.max(1500, deadline - Date.now());
  try {
    let cur = url;
    for (let depth = 0; depth < 3; depth++) {
      const r = await http.request(cur, { headers: Object.assign({}, headers, { Range: 'bytes=0-524287' }), timeout: left(), maxSize: 4 * 1024 * 1024 });
      if (r.code >= 400) return 0;
      const text = r.body.subarray(0, 1024 * 1024).toString('utf8');
      if (!text.includes('#EXTM3U')) { const d = fromMp4(r.body) || (r.body[0] === 0x47 ? fromTs(r.body) : null); return d ? shortSide(d) : 0; }
      if (text.includes('#EXT-X-STREAM-INF')) {
        const lines = text.split(/\r?\n/);
        let best = 0; let first = '';
        for (let i = 0; i < lines.length; i++) {
          if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
          const m = /RESOLUTION=(\d+)x(\d+)/i.exec(lines[i]);
          if (m) best = Math.max(best, shortSide({ w: +m[1], h: +m[2] }));
          const next = lines.slice(i + 1).find((l) => l.trim() && !l.startsWith('#'));
          if (!first && next) first = next.trim();
        }
        if (best) return best;
        if (!first) return 0;
        cur = resolveUrl(r.url || cur, first);
        continue;
      }
      const map = /#EXT-X-MAP:[^\n]*URI="([^"]+)"/.exec(text);
      if (map) { const d = fromMp4((await head(resolveUrl(r.url || cur, map[1]), headers, 256 * 1024, left())).body); return d ? shortSide(d) : 0; }
      if (/#EXT-X-KEY:[^\n]*METHOD=(?!NONE)/.test(text)) return 0;
      const seg = text.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'));
      if (!seg) return 0;
      const d = fromTs((await head(resolveUrl(r.url || cur, seg.trim()), headers, 384 * 1024, left())).body);
      return d ? shortSide(d) : 0;
    }
  } catch { /* 量不出来 */ }
  return 0;
}

/** 竖屏视频按短边算，免得 1080×1920 被当成 4K */
function shortSide(d) { return Math.min(d.w, d.h) >= 64 ? (d.w >= d.h ? d.h : d.w) : 0; }

module.exports = { label, score, guess, probe, fromStream, fromTs, fromMp4 };
