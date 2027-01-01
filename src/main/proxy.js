'use strict';
// 本地代理服务器（127.0.0.1）：
//  /m3u8   播放列表转发 + 改写 + 去广告
//  /seg    分片转发（自动剥离伪装成图片的分片头）
//  /stream 通用转发（支持 Range，mp4/flv 等）
//  /img    图片转发（支持 url@Referer=xx 写法）
//  /proxy  爬虫 proxy（do=js / do=py / do=live）
//  /parse  超级解析嗅探页（多个网页解析 iframe）
const httpServer = require('http');
const http = require('./http');
const M3U8 = require('./m3u8');
const log = require('./log');
const posters = require('./posters');
const ahead = require('./ahead');
const { b64e, b64d } = require('./util');

let server = null;
let port = 0;
let ctx = null;

function base() {
  return `http://127.0.0.1:${port}`;
}

function encHeaders(h) {
  const keys = Object.keys(h || {});
  return keys.length ? b64e(JSON.stringify(h)) : '';
}

function decHeaders(s) {
  if (!s) return {};
  try { return JSON.parse(b64d(s)); } catch { return {}; }
}

function mk(type, url, headers) {
  const h = encHeaders(headers);
  return `${base()}/${type}?u=${b64e(url)}${h ? '&h=' + h : ''}`;
}

/** 解析 TVBox 的 url@Header=Value@Header2=Value2 写法 */
function splitAtHeaders(url) {
  const headers = {};
  if (!url || !url.includes('@')) return { url, headers };
  const parts = url.split('@');
  let u = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    const k = p.indexOf('=');
    if (k > 0 && /^[A-Za-z-]+$/.test(p.slice(0, k))) headers[p.slice(0, k)] = p.slice(k + 1);
    else u += '@' + p;
  }
  return { url: u, headers: http.normalizeHeaders(headers) };
}

function imageUrl(url) {
  if (!url) return '';
  if (/^(data|blob|file):/.test(url) || url.startsWith(base())) return url;
  const s = splitAtHeaders(url);
  if (!/^https?:\/\//i.test(s.url)) return '';
  return mk('img', s.url, s.headers);
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Content-Type');
}

function fail(res, code, msg) {
  if (res.headersSent) { try { res.destroy(); } catch {} return; }
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(msg || '');
}

const PASS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag', 'location'];

async function passthrough(req, res, url, headers, opts = {}) {
  const h = Object.assign({}, headers);
  if (req.headers.range) h.Range = req.headers.range;
  const ac = new AbortController();
  req.on('close', () => ac.abort());
  const t = opts.ahead && req.method === 'GET' && !req.headers.range ? ahead.take(url, opts.hkey || '') : null;
  let r = null;
  if (t && t.piece) { t.plan(); r = await t.piece.open().catch(() => null); } // 提前取好了的；那一回没取成就照常去取
  const direct = !r;
  if (r) {
    const { res: src } = r;
    res.on('close', () => { if (!res.writableFinished) t.drop(); src.destroy(); });
  } else {
    if (t) { t.begin(); t.plan(); }
    try {
      // 人暂停了、播放器暂时不收：不算超时，连接留着，接着放的时候不用重新连
      const go = () => http.stream(url, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers: h, timeout: 30000, signal: ac.signal, hold: () => res.writableNeedDrain });
      r = await go();
      if (t && r.code >= 400 && t.yield()) { r.res.on('error', () => {}); r.res.destroy(); await new Promise((ok) => setTimeout(ok, 300)); r = await go(); }
    } catch (e) { if (t) t.end(false); throw e; }
    if (t) r.res.on('data', (c) => t.count(c.length));
  }
  if (t) {
    // 下一片要等这一片真的给完了再安排
    res.on('finish', () => t.end(r.code === 200, direct));
    res.on('close', () => { if (!res.writableFinished) t.end(false, direct); });
  }
  const out = {};
  for (const k of PASS) if (r.headers[k] !== undefined && k !== 'location') out[k] = r.headers[k];
  if (opts.cache) out['cache-control'] = 'max-age=86400';
  if (!out['content-type'] && opts.type) out['content-type'] = opts.type;
  const enc = r.headers['content-encoding'];
  if (enc && enc !== 'identity') {
    // 媒体一般不压缩，若压缩则解压后转发
    delete out['content-length'];
    const zlib = require('zlib');
    const de = /gzip/.test(enc) ? zlib.createGunzip() : /br/.test(enc) ? zlib.createBrotliDecompress() : zlib.createInflate();
    res.writeHead(r.code, out);
    r.res.pipe(de).pipe(res);
    return;
  }
  if (opts.strip && r.code === 200 && !req.headers.range) {
    // 处理伪装成图片的 TS 分片：缓冲开头，找到 TS 同步字节
    const chunks = [];
    let size = 0;
    let done = false;
    const flush = (final) => {
      if (done) return;
      const buf = Buffer.concat(chunks);
      if (!final && buf.length < 8192) return;
      done = true;
      let start = 0;
      const isImg = buf.length > 8 && ((buf[0] === 0x89 && buf[1] === 0x50) || (buf[0] === 0xff && buf[1] === 0xd8) || (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) || (buf[0] === 0x42 && buf[1] === 0x4d));
      if (isImg) {
        for (let i = 0; i + 376 < buf.length; i++) {
          if (buf[i] === 0x47 && buf[i + 188] === 0x47 && buf[i + 376] === 0x47) { start = i; break; }
        }
      }
      if (start > 0) {
        delete out['content-length'];
        out['content-type'] = 'video/mp2t';
      }
      res.writeHead(r.code, out);
      res.write(buf.subarray(start));
      if (final) res.end();
      else r.res.pipe(res);
    };
    r.res.on('data', (c) => {
      if (done) return;
      chunks.push(c);
      size += c.length;
      if (size >= 8192) { r.res.pause(); flush(false); r.res.resume(); }
    });
    r.res.on('end', () => { if (!done) flush(true); });
    r.res.on('error', () => fail(res, 502, 'upstream error'));
    return;
  }
  res.writeHead(r.code, out);
  if (req.method === 'HEAD') { r.res.resume(); res.end(); return; }
  r.res.pipe(res);
  r.res.on('error', () => { try { res.destroy(); } catch {} });
}

async function handleM3u8(req, res, url, headers, siteKey) {
  const r = await http.text(url, { headers, timeout: 20000 });
  if (r.code >= 400) return fail(res, r.code, 'upstream ' + r.code);
  const text = r.text;
  if (!/#EXTM3U/.test(text.slice(0, 1024)) && !/#EXTINF/.test(text)) {
    // 不是 m3u8，原样返回
    res.writeHead(r.code, { 'Content-Type': r.headers['content-type'] || 'application/octet-stream' });
    return res.end(r.body);
  }
  const cfg = ctx.config();
  const settings = ctx.settings();
  let ads = [];
  if (settings.adFilter && cfg) {
    const rule = M3U8.ruleFor(cfg.rules, r.url) || M3U8.ruleFor(cfg.rules, url);
    if (rule) ads = rule.regex || [];
  }
  const h = encHeaders(headers);
  const segs = [];
  const make = (type, u) => { if (type === 'seg') segs.push(u); return `${base()}/${type === 'raw' ? 'stream' : type}?u=${b64e(u)}${h ? '&h=' + h : ''}${type === 'm3u8' && siteKey ? '&k=' + encodeURIComponent(siteKey) : ''}`; };
  const durs = [];
  const out = M3U8.rewrite(text, r.url, make, { ads, smart: settings.adFilter && settings.smartAdFilter, durs });
  // 点播的分片按顺序记下来，慢的时候好提前取（ahead.js）；直播、按字节范围切的不算
  if (/#EXT-X-ENDLIST/.test(text) && !/#EXT-X-BYTERANGE/.test(text) && segs.length === durs.length) ahead.remember(h + '|' + r.url, segs.map((u, i) => ({ url: u, dur: durs[i] })), headers);
  res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-cache' });
  res.end(out);
}

async function handleSpiderProxy(req, res, params) {
  const kind = params.do;
  if (kind === 'live') {
    let ext = params.ext || '';
    if (!/^https?:\/\//.test(ext)) { try { ext = b64d(ext); } catch {} }
    const r = await http.request(ext, { timeout: 20000 });
    res.writeHead(r.code, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(r.body);
  }
  const site = ctx.spiderSite(params.siteKey, kind === 'py' ? 'py' : 'js');
  if (!site) return fail(res, 404, '找不到对应的爬虫站点');
  const result = await require('./sites').proxy(site, params);
  const headers = Object.assign({}, result.headers || {});
  const hasType = Object.keys(headers).some((k) => k.toLowerCase() === 'content-type');
  if (!hasType) headers['Content-Type'] = result.mime || 'application/octet-stream';
  for (const k of Object.keys(headers)) if (/^(content-length|transfer-encoding)$/i.test(k)) delete headers[k];
  res.writeHead(result.code || 200, headers);
  res.end(result.body);
}

function parsePage(params) {
  const jxs = String(params.jxs || '').split(';').filter(Boolean);
  const url = params.url || '';
  const frames = jxs.map((j) => `<iframe src="${(j + url).replace(/"/g, '&quot;')}" allow="autoplay; fullscreen" referrerpolicy="no-referrer-when-downgrade"></iframe>`).join('\n');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>parse</title><style>iframe{width:640px;height:360px;border:0}</style></head><body>${frames}</body></html>`;
}

async function handler(req, res) {
  cors(res);
  // 安全：只接受本机访问，拒绝网页跨域调用（防止被网页当作开放代理）
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) return fail(res, 403, 'forbidden');
  const origin = req.headers.origin; // 电脑版的界面是 file://；手机版的界面在本机的另一个端口上，由 mobile/node/electron.js 写进环境变量
  if (origin && origin !== 'null' && !origin.startsWith('file://') && !origin.startsWith(base()) && origin !== process.env.EPHEMERA_UI_ORIGIN) return fail(res, 403, 'forbidden origin');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = new URL(req.url, base());
  const q = Object.fromEntries(u.searchParams);
  const path = u.pathname;
  try {
    if (path === '/m3u8') return await handleM3u8(req, res, b64d(q.u), decHeaders(q.h), q.k);
    if (path === '/seg') return await passthrough(req, res, b64d(q.u), decHeaders(q.h), { strip: true, type: 'video/mp2t', ahead: true, hkey: q.h || '' });
    if (path === '/stream') return await passthrough(req, res, b64d(q.u), decHeaders(q.h), {});
    if (path === '/img') return await posters.serve(req, res, b64d(q.u), decHeaders(q.h)); // 海报走本机缓存
    if (path === '/proxy') return await handleSpiderProxy(req, res, q);
    if (path === '/parse') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(parsePage(q));
    }
    if (path === '/ping') { res.writeHead(200); return res.end('pong'); }
    fail(res, 404, 'not found');
  } catch (e) {
    if (!/已取消|aborted/i.test(e.message)) log.warn('代理', `${path} ${e.message}`);
    fail(res, 502, e.message);
  }
}

function start(context, preferred) {
  ctx = context;
  return new Promise((resolve) => {
    const tryListen = (p) => {
      server = httpServer.createServer((req, res) => { handler(req, res); });
      server.keepAliveTimeout = 30000;
      server.once('error', (e) => {
        if (p !== 0) { log.warn('代理', `端口 ${p} 被占用，改用随机端口`); tryListen(0); } else resolve(0);
      });
      server.listen(p, '127.0.0.1', () => {
        port = server.address().port;
        log.info('代理', '本地代理已启动 ' + base());
        resolve(port);
      });
    };
    tryListen(preferred || 0);
  });
}

module.exports = {
  start, base, mk, imageUrl, splitAtHeaders, encHeaders,
  get port() { return port; },
};
