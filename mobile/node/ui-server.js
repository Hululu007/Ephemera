'use strict';
// 界面走的本机网页服务：只监听 127.0.0.1，凭启动时随机生成的口令访问。
// 请求用 POST /api，马上回一个「收到」，结果和各种事件一起从 /events 这条推送通道回去——
// 浏览器对同一个地址同时只开六条连接，这样一百个请求同时在等也不会互相堵住。
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const KEEP = 400; // 推送通道断开重连时，最近这么多条可以补发
const token = crypto.randomBytes(24).toString('hex');
let port = 0;
let clients = [];
let seq = 0;
let recent = [];
const done = new Set(); // 最近收到过的请求：连接断在半路时界面会再发一次，不能做两遍
let opts = {};

function push(ch, data) {
  const item = { id: ++seq, text: `id: ${seq}\nevent: ${ch}\ndata: ${JSON.stringify(data === undefined ? null : data)}\n\n` };
  recent.push(item);
  if (recent.length > KEEP) recent = recent.slice(-KEEP);
  for (const c of clients) c.write(item.text);
}

function allowed(req) {
  const host = String(req.headers.host || '');
  if (host !== `127.0.0.1:${port}`) return false;
  if (req.headers.origin && req.headers.origin !== `http://127.0.0.1:${port}`) return false;
  const m = /(?:^|;\s*)jzui=([0-9a-f]+)/.exec(req.headers.cookie || '');
  return !!m && m[1].length === token.length && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(token));
}

function body(req) {
  return new Promise((resolve, reject) => {
    const list = [];
    req.on('data', (c) => list.push(c));
    req.on('end', () => resolve(Buffer.concat(list).toString('utf8')));
    req.on('error', reject);
  });
}

async function handle(req, res) {
  const send = (code, type, data, extra) => { res.writeHead(code, Object.assign({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }, extra)); res.end(data); };
  if (!allowed(req)) return send(403, 'text/plain; charset=utf-8', '');
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 300\n\n');
    const last = Number(req.headers['last-event-id'] || new URL(req.url, 'http://x').searchParams.get('last') || 0);
    if (last) for (const x of recent) if (x.id > last) res.write(x.text);
    clients.push(res);
    req.on('close', () => { clients = clients.filter((c) => c !== res); });
    return undefined;
  }
  if (p === '/api' && req.method === 'POST') {
    if (req.headers['x-jz'] !== '1') return send(403, 'text/plain', '');
    let m;
    try { m = JSON.parse(await body(req)); } catch { return send(400, 'text/plain', ''); }
    send(200, 'application/json', '{}');
    if (done.has(m.n)) return undefined;
    done.add(m.n);
    if (done.size > 2000) for (const x of [...done].slice(0, 1000)) done.delete(x);
    opts.invoke(m.name, m.args || []).then((r) => push('rpc', { n: m.n, ok: true, data: r === undefined ? null : r }), (e) => push('rpc', { n: m.n, ok: false, error: String((e && e.message) || e) }));
    return undefined;
  }
  if (req.method !== 'GET') return send(405, 'text/plain', '');
  if (p === '/mobile.js') return send(200, MIME['.js'], opts.script());
  const file = path.join(opts.dist, p === '/' ? 'index.html' : p);
  if (!file.startsWith(opts.dist + path.sep)) return send(404, 'text/plain', '');
  let data;
  try { data = await fs.promises.readFile(file); } catch { return send(404, 'text/plain', ''); }
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  if (path.basename(file) === 'index.html') {
    // 源的清单和设置直接带在页面里：界面一出来就是完整的，不用再等一个来回
    const boot = await opts.boot().catch(() => null);
    const tail = boot ? `<div id="app"></div>\n  <script type="application/json" id="jz-boot">${JSON.stringify(boot).replace(/</g, '\\u003c')}</script>` : '<div id="app"></div>';
    return send(200, type, data.toString('utf8').replace('<head>', '<head><script src="/mobile.js"></script>').replace('<div id="app"></div>', () => tail));
  }
  return send(200, type, data, { 'Cache-Control': 'private, max-age=31536000' });
}

/** 端口尽量固定：界面存在本地的东西是按「地址 + 端口」分开放的 */
function start(o) {
  opts = o;
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => { handle(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch { /* 已经回过了 */ } }); });
    srv.keepAliveTimeout = 0; // 闲着的连接不主动关：程序在后台停一阵再回来时，界面正好用上一条刚被关掉的，请求就丢了
    const list = [9977, 9976, 9975, 9974, 0];
    const next = () => { const n = list.shift(); if (n === undefined) { reject(new Error('没有可用的端口')); return; } srv.once('error', next); srv.listen(n, '127.0.0.1', () => { srv.removeListener('error', next); port = srv.address().port; resolve({ port, token, url: `http://127.0.0.1:${port}/` }); }); };
    next();
  });
}

module.exports = { start, push, clients: () => clients.length };
