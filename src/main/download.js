'use strict';
// 离线缓存：mp4 等直链直接保存；m3u8 下载全部分片（支持 AES-128）并合并为 .ts
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('./http');
const log = require('./log');

const tasks = new Map();
let seq = 0;
let notify = () => {};

const safeName = (n) => String(n || 'video').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120);
const view = (t) => ({ id: t.id, name: t.name, file: t.file, state: t.state, progress: t.progress, done: t.done, total: t.total, bytes: t.bytes, error: t.error });
const push = (t) => notify(view(t));

async function fetchBuf(url, headers, signal, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const r = await http.request(url, { headers, timeout: 30000, signal, maxSize: 256 * 1024 * 1024 });
      if (r.code >= 400) throw new Error('HTTP ' + r.code);
      if (headers && headers.Range && r.code === 200) { const m = /bytes=(\d+)-(\d+)/.exec(headers.Range); return r.body.subarray(+m[1], +m[2] + 1); } // 服务器不认范围，给了整个文件
      return r.body;
    } catch (e) {
      if (i >= tries - 1 || (signal && signal.aborted) || (i >= 2 && /^HTTP 4(01|03|04|10)/.test(e.message))) throw e;
      if (tries > 3) await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** i))); // 网络断一下不至于整部重下
    }
  }
}

async function parseM3u8(url, headers, signal) {
  const text = (await fetchBuf(url, headers, signal)).toString('utf8');
  const lines = text.replace(/\r/g, '').split('\n');
  if (/#EXT-X-STREAM-INF/.test(text)) {
    let best = null;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const bw = parseInt((/BANDWIDTH=(\d+)/.exec(lines[i]) || [])[1] || '0', 10);
      const next = lines.slice(i + 1).find((l) => l && !l.startsWith('#'));
      if (next && (!best || bw > best.bw)) best = { bw, url: new URL(next, url).href };
    }
    if (!best) throw new Error('无法解析播放列表');
    return parseM3u8(best.url, headers, signal);
  }
  const segs = [];
  let key = null;
  let part = null;
  let tail = { url: '', end: 0 };
  let seqNo = parseInt((/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(text) || [])[1] || '0', 10);
  for (const line of lines) {
    if (line.startsWith('#EXT-X-KEY')) {
      const method = (/METHOD=([^,]+)/.exec(line) || [])[1];
      if (method === 'NONE') key = null;
      else if (method === 'AES-128') key = { uri: new URL((/URI="([^"]+)"/.exec(line) || [])[1], url).href, iv: (/IV=0x([0-9a-fA-F]+)/.exec(line) || [])[1] };
      else throw new Error('不支持的加密方式：' + method);
    } else if (line.startsWith('#EXT-X-MAP')) {
      const m = /BYTERANGE="(\d+)(?:@(\d+))?"/.exec(line);
      segs.push({ url: new URL((/URI="([^"]+)"/.exec(line) || [])[1], url).href, key: null, sn: -1, range: m ? `bytes=${+(m[2] || 0)}-${+(m[2] || 0) + +m[1] - 1}` : '' });
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      part = line.slice(17).split('@').map(Number);
    } else if (line && !line.startsWith('#')) {
      // 所有分片在同一个文件里、各占一段的写法：只取自己那一段
      const href = new URL(line.trim(), url).href;
      let range = '';
      if (part) { const from = part.length > 1 ? part[1] : tail.url === href ? tail.end : 0; range = `bytes=${from}-${from + part[0] - 1}`; tail = { url: href, end: from + part[0] }; part = null; }
      segs.push({ url: href, key, sn: seqNo++, range });
    }
  }
  if (!segs.length) throw new Error('播放列表中没有分片');
  return segs;
}

async function runM3u8(t) {
  const segs = await parseM3u8(t.url, t.headers, t.ac.signal);
  t.total = segs.length;
  const keys = new Map();
  const out = fs.createWriteStream(t.file);
  const results = new Array(segs.length);
  let next = 0;
  let written = 0;
  const flush = () => {
    while (results[written] !== undefined) { out.write(results[written]); results[written] = null; written++; }
  };
  const worker = async () => {
    while (next < segs.length && !t.ac.signal.aborted) {
      const i = next++;
      while (i - written > 24 && !t.ac.signal.aborted) await new Promise((r) => setTimeout(r, 50));
      const s = segs[i];
      let buf = await fetchBuf(s.url, s.range ? Object.assign({}, t.headers, { Range: s.range }) : t.headers, t.ac.signal, 7);
      if (s.key) {
        if (!keys.has(s.key.uri)) keys.set(s.key.uri, await fetchBuf(s.key.uri, t.headers, t.ac.signal));
        const iv = s.key.iv ? Buffer.from(s.key.iv.padStart(32, '0'), 'hex') : (() => { const b = Buffer.alloc(16); b.writeUInt32BE(s.sn, 12); return b; })();
        const d = crypto.createDecipheriv('aes-128-cbc', keys.get(s.key.uri).subarray(0, 16), iv);
        buf = Buffer.concat([d.update(buf), d.final()]);
      }
      results[i] = buf;
      t.done++;
      t.bytes += buf.length;
      t.progress = t.done / t.total;
      flush();
      push(t);
    }
  };
  try {
    await Promise.all(Array.from({ length: 6 }, worker));
    flush();
  } finally {
    await new Promise((r) => out.end(r));
  }
}

async function runFile(t) {
  const r = await http.stream(t.url, { headers: t.headers, timeout: 30000, signal: t.ac.signal });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  const len = parseInt(r.headers['content-length'] || '0', 10);
  const out = fs.createWriteStream(t.file);
  let last = 0;
  await new Promise((resolve, reject) => {
    r.res.on('data', (c) => {
      t.bytes += c.length;
      if (len) t.progress = t.bytes / len;
      if (Date.now() - last > 400) { last = Date.now(); push(t); }
    });
    r.res.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    r.res.pipe(out);
  });
}

function start({ name, url, headers, kind, dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const isHls = kind === 'hls' || /\.m3u8(\?|$)/i.test(url);
  const ext = isHls ? '.ts' : (/\.(mp4|flv|mkv|mp3|m4a|webm|mov)(\?|$)/i.exec(url) || [0, 'mp4'])[1].replace(/^\.?/, '.');
  let file = path.join(dir, safeName(name) + ext);
  for (let i = 1; fs.existsSync(file); i++) file = path.join(dir, `${safeName(name)}(${i})${ext}`);
  const t = { id: ++seq, name, url, headers: headers || {}, file, state: 'running', progress: 0, done: 0, total: 0, bytes: 0, error: '', ac: new AbortController() };
  tasks.set(t.id, t);
  push(t);
  (isHls ? runM3u8(t) : runFile(t)).then(() => { t.state = 'done'; t.progress = 1; }, (e) => {
    t.state = t.ac.signal.aborted ? 'canceled' : 'error';
    t.error = e.message;
    if (t.state === 'error') log.warn('下载', `${name}: ${e.message}`);
    fs.promises.unlink(t.file).catch(() => {});
  }).finally(() => push(t));
  return view(t);
}

function cancel(id) {
  const t = tasks.get(id);
  if (!t) return;
  if (t.state === 'running') t.ac.abort(); else tasks.delete(id);
}

module.exports = {
  start, cancel, list: () => [...tasks.values()].map(view).reverse(), setNotifier: (fn) => { notify = fn; },
};
