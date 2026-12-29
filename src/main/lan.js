'use strict';
// 局域网联动：让同一个网络里的手机、平板用浏览器打开这台电脑上的播放器。
//  界面文件、一部分接口（影视、搜索、播放、观看记录、收藏）、事件推送、视频的转发走一个端口，海报另走一个端口
//  （浏览器对同一个地址同时只开几条连接，海报多的时候会把接口堵在后面，分开以后互不耽误）。
//  直播、源管理、设置、下载这些只留在电脑上，这里一律不开放。
//  默认关闭；打开后要校验码，只接受局域网里的地址，不做外网访问。
const httpServer = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const dgram = require('dgram');
const crypto = require('crypto');
const { promisify } = require('util');
const log = require('./log');

const gzip = promisify(zlib.gzip);
const DEFAULT_PORT = 9980;
const COOKIE = 'jz_lan';

// 手机上用得到的接口。不在这张表里的（源管理、直播、设置、下载、实验室、窗口……）一律拒绝
const ALLOW = new Set([
  'lib.summary', 'settings.get', 'settings.set',
  'site.detail',
  'search.start', 'search.stop', 'search.history', 'search.clear',
  'catalog.query', 'catalog.home', 'catalog.more', 'catalog.refresh', 'catalog.stats', 'catalog.suggest', 'catalog.related', 'catalog.sources', 'catalog.stopSources', 'catalog.learn',
  'museum.query', 'museum.rails', 'museum.stats', 'museum.sync', 'museum.locate',
  'rec.barrage',
  'play.resolve', 'play.preload', 'play.feedback', 'play.playable',
  'history.list', 'history.add', 'history.remove', 'fav.list', 'fav.toggle', 'fav.check', 'fav.seen',
]);
// 打开首页要用的那几个：手机隔着网络，这几步让后台更新先让一让，别让人对着空页面等
const FRONT = new Set(['lib.summary', 'settings.get', 'catalog.home', 'catalog.query', 'museum.rails', 'museum.query', 'museum.stats', 'history.list', 'fav.list']);
// 推给手机的事件
const EVENTS = new Set(['search:result', 'search:progress', 'search:done', 'lib:changed', 'catalog:changed', 'museum:changed', 'sources:item', 'sources:known', 'sources:done']);
// 转给本机代理的路径：播放列表、分片、整段视频、海报、爬虫代理
const MEDIA = new Set(['/m3u8', '/seg', '/stream', '/img', '/proxy']);
// 手机能看到的设置：外观和播放相关的那几项。同步账号、网络代理、校验码这些不给
const SETTINGS_READ = ['theme', 'accent', 'glassRefraction', 'reduceMotion', 'museum', 'autoNext', 'preloadNext', 'loop', 'skipIntro', 'skipOutro', 'adFilter', 'smartAdFilter', 'volume', 'showUnsupported', 'disclaimerAgreed', 'contentFilter'];
// 手机能改的设置：只有播放页里那几个开关
const SETTINGS_WRITE = { loop: 'boolean', smartAdFilter: 'boolean', skipIntro: 'number', skipOutro: 'number' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json' };

let ctx = null;
let server = null; // 界面、接口、视频
let imgServer = null; // 海报
let port = 0;
let imgPort = 0;
let wanted = 0;
let error = '';
let primary = ''; // 上网用的那块网卡的地址：手机多半和它在一个网段
const clients = new Set(); // 正连着的事件通道
const files = new Map(); // 界面文件读进内存，连同压缩好的一份
const fails = new Map(); // 输错校验码的次数，按来访地址记
let notifyTimer = 0;

// ---------- 地址 ----------
const VIRTUAL = /^bridge\d|^awdl|^llw|^anpi|vEthernet|VMware|VirtualBox|vboxnet|Hyper-V|WSL|Loopback|docker|br-|veth|TAP|tun\d|utun|ZeroTier|Tailscale|Bluetooth|蓝牙/i;
const ipNum = (s) => s.split('.').reduce((n, x) => (n * 256) + (+x), 0) >>> 0;
function isPrivate(ip) {
  ip = String(ip || '').replace(/^::ffff:/i, '');
  if (ip === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(ip) || /^fe[89ab][0-9a-f]:/i.test(ip)) return true; // IPv6 的内网、链路本地
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return false;
  const n = ipNum(ip);
  const inNet = (base, bits) => (n >>> (32 - bits)) === (ipNum(base) >>> (32 - bits));
  return inNet('10.0.0.0', 8) || inNet('172.16.0.0', 12) || inNet('192.168.0.0', 16) || inNet('127.0.0.0', 8) || inNet('169.254.0.0', 16) || inNet('100.64.0.0', 10);
}
function rank(a) {
  let s = 0;
  if (a.address === primary) s += 100;
  if (VIRTUAL.test(a.name)) s -= 50;
  if (/^192\.168\./.test(a.address)) s += 3; else if (/^10\./.test(a.address)) s += 2; else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) s += 1;
  return s;
}
/** 这台电脑在局域网里的地址，最可能对的排在最前面 */
function addresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && isPrivate(a.address)) out.push({ name, address: a.address });
  }
  if (process.env.EPHEMERA_LAN_ADDR) out.push({ name: '测试', address: process.env.EPHEMERA_LAN_ADDR }); // 测试环境里没有局域网网卡
  return out.sort((x, y) => rank(y) - rank(x));
}
/** 问一下系统：往外走的时候用哪个地址（只是查路由，不发包） */
function findPrimary() {
  return new Promise((resolve) => {
    let done = false;
    let s = null;
    const fin = (v) => { if (done) return; done = true; try { s && s.close(); } catch { /* 忽略 */ } resolve(v || ''); };
    try {
      s = dgram.createSocket('udp4');
      s.on('error', () => fin(''));
      s.connect(53, '223.5.5.5', () => { try { fin(s.address().address); } catch { fin(''); } });
    } catch { fin(''); }
    setTimeout(() => fin(''), 600);
  });
}

// ---------- 校验码 ----------
function conf() { return Object.assign({ enabled: false, port: DEFAULT_PORT, password: '', secret: '' }, ctx.conf() || {}); }
function newCode() { return String(crypto.randomInt(0, 10000)).padStart(4, '0'); }
/** 输对校验码以后记在手机浏览器里的凭证：由校验码和一段只有这台电脑知道的随机数算出来，换了校验码就全部失效 */
function tokenOf(c) { return crypto.createHmac('sha256', String(c.secret)).update('lan:' + c.password).digest('hex').slice(0, 40); }
function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function cookieOf(req) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([0-9a-f]+)').exec(String(req.headers.cookie || ''));
  return m ? m[1] : '';
}
function authed(req) { const c = conf(); return !!c.password && !!c.secret && same(cookieOf(req), tokenOf(c)); }
// 校验码只有四位，输错太多次先歇一会儿：同一个地址 6 次、所有地址加起来 40 次，停 10 分钟
function blocked(ip) {
  const now = Date.now();
  for (const k of [ip, '*']) { const f = fails.get(k); if (f && f.until > now) return true; }
  return false;
}
function strike(ip) {
  const now = Date.now();
  for (const [k, max] of [[ip, 6], ['*', 40]]) {
    let f = fails.get(k);
    if (!f || now - f.first > 600000) f = { n: 0, first: now, until: 0 };
    f.n++;
    if (f.n >= max) { f.until = now + 600000; f.n = 0; f.first = now; log.warn('局域网', k === '*' ? '校验码连续输错太多次，暂停校验 10 分钟' : `${ip} 校验码连续输错，暂停它校验 10 分钟`); }
    fails.set(k, f);
  }
}
function checkCode(ip, code) {
  const c = conf();
  if (blocked(ip)) return 'wait';
  if (c.password && same(String(code || '').trim(), c.password)) { fails.delete(ip); return 'ok'; }
  strike(ip);
  return 'bad';
}

// ---------- 回应 ----------
function send(res, code, body, headers) {
  if (res.headersSent) { try { res.destroy(); } catch { /* 忽略 */ } return; }
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body || ''));
  res.writeHead(code, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, headers || {}));
  res.end(buf);
}
const json = (res, code, obj, headers) => send(res, code, JSON.stringify(obj), Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, headers || {}));
/** 大一点的文字内容压一下再发：源多的时候一份清单有几百 KB，压完只剩一成 */
async function sendText(req, res, code, text, type) {
  const headers = { 'Content-Type': type };
  let body = Buffer.from(text);
  if (body.length > 1400 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    try { body = await gzip(body, { level: 5 }); headers['Content-Encoding'] = 'gzip'; headers.Vary = 'Accept-Encoding'; } catch { /* 压不了就原样发 */ }
  }
  send(res, code, body, headers);
}
function setCookie(c) { return `${COOKIE}=${tokenOf(c)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`; }
function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('请求太大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// ---------- 给手机的数据：去掉用不着、也不该出电脑的东西 ----------
function slimLib(s) {
  if (!s || !Array.isArray(s.sites)) return s;
  return { notice: '', sites: s.sites.map((x) => ({ key: x.key, name: x.name, kind: x.kind, supported: x.supported, searchable: x.searchable, group: x.group, style: x.style })), groups: s.groups || [], parses: [], lives: [], homeSite: s.homeSite || '', parseName: '', stats: s.stats || {} };
}
function slimSettings(s) {
  const out = {};
  for (const k of SETTINGS_READ) if (s && s[k] !== undefined) out[k] = s[k];
  const b = (s && s.barrage) || {};
  out.barrage = { enabled: b.enabled !== false, opacity: b.opacity, area: b.area, speed: b.speed };
  out.navLive = false;
  out.navLab = false;
  return out;
}
function cleanPatch(patch) {
  const out = {};
  for (const [k, t] of Object.entries(SETTINGS_WRITE)) {
    const v = patch && patch[k];
    if (typeof v !== t) continue;
    out[k] = t === 'number' ? Math.max(0, Math.min(3600, Math.round(v))) : v;
  }
  return out;
}

// ---------- 主题：校验码页和打开时的等待画面，颜色跟电脑上的设置走 ----------
const DARK = '--jz-bg:#000;--jz-fg:#f5f5f7;--jz-dim:rgba(235,235,245,.34);--jz-fill:rgba(255,255,255,.08);--jz-line:rgba(255,255,255,.1);--jz-ring:rgba(245,245,247,.62);--jz-bad:#ff453a;--jz-a:rgba(96,78,255,.17);--jz-b:rgba(0,176,196,.12);--jz-c:rgba(220,64,148,.11);--jz-d:rgba(220,156,48,.08)';
const LIGHT = '--jz-bg:#f6f5f7;--jz-fg:#1d1d1f;--jz-dim:rgba(60,60,67,.42);--jz-fill:rgba(0,0,0,.05);--jz-line:rgba(0,0,0,.08);--jz-ring:rgba(29,29,31,.62);--jz-bad:#e5271c;--jz-a:rgba(255,158,196,.26);--jz-b:rgba(120,196,255,.28);--jz-c:rgba(178,156,255,.24);--jz-d:rgba(255,214,140,.26)';
function look() {
  const l = (ctx.look && ctx.look()) || {};
  const theme = l.theme === 'light' || l.theme === 'auto' ? l.theme : 'dark';
  const accent = /^#[0-9a-f]{6}$/i.test(l.accent || '') ? l.accent : '';
  const vars = theme === 'auto' ? `:root{${DARK}}@media (prefers-color-scheme:light){:root{${LIGHT}}}` : `:root{${theme === 'light' ? LIGHT : DARK}}`;
  return { theme, accent, css: vars + (accent ? `:root{--jz-ring:${accent}}` : ''), bar: theme === 'light' ? '#f6f5f7' : '#000000' };
}
const SPIN = '@keyframes jz-spin{to{transform:rotate(360deg)}}.jz-spin{display:inline-block;width:20px;height:20px;border-radius:50%;border:2.5px solid var(--jz-line);border-color:color-mix(in srgb,var(--jz-fg) 22%,transparent);border-top-color:var(--jz-fg);animation:jz-spin .8s linear infinite}';

// ---------- 界面文件 ----------
function loadFile(rel) {
  if (files.has(rel)) return files.get(rel);
  let entry = null;
  try {
    const buf = fs.readFileSync(path.join(ctx.dist, rel));
    const ext = path.extname(rel).toLowerCase();
    const text = /\.(html|js|css|json|svg|map)$/.test(ext);
    entry = { buf, gz: text ? zlib.gzipSync(buf) : null, type: MIME[ext] || 'application/octet-stream', etag: '"' + crypto.createHash('md5').update(buf).digest('hex').slice(0, 16) + '"' };
  } catch { entry = null; }
  files.set(rel, entry);
  return entry;
}
function serveFile(req, res, rel) {
  const f = loadFile(rel);
  if (!f) return send(res, 404, '没有这个文件');
  const headers = { 'Content-Type': f.type, ETag: f.etag, 'Cache-Control': 'public, max-age=31536000, immutable' };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, headers); return res.end(); }
  const gz = f.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  const body = gz ? f.gz : f.buf;
  if (gz) headers['Content-Encoding'] = 'gzip';
  headers.Vary = 'Accept-Encoding';
  headers['Content-Length'] = body.length;
  headers['X-Content-Type-Options'] = 'nosniff';
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  res.end(body);
}
function hasUi() { return !!loadFile('index.html'); }
/** 首页用到的脚本和样式：人还在输校验码的时候就先取下来，输对了马上能用 */
function preloads() {
  const f = loadFile('index.html');
  if (!f) return '';
  const html = f.buf.toString('utf8');
  const out = [];
  for (const m of html.matchAll(/(?:src|href)="\.?\/?(assets\/[\w.-]+\.(js|css))"/g)) {
    out.push(m[2] === 'js' ? `<link rel="modulepreload" crossorigin href="/${m[1]}">` : `<link rel="preload" as="style" crossorigin href="/${m[1]}">`);
  }
  return [...new Set(out)].join('');
}

/** 首页：界面本身，加上打开就要用的东西（源的清单、设置），省得界面起来以后再来回问一趟；数据到之前先转个圈 */
async function serveIndex(req, res, o) {
  const f = loadFile('index.html');
  if (!f) return send(res, 503, '电脑端的界面文件还没准备好');
  let boot = null;
  try {
    const run = ctx.front || ((fn) => fn());
    const [lib, settings] = await run(() => Promise.all([ctx.invoke('lib.summary', []), ctx.invoke('settings.get', [])]));
    boot = { lib: slimLib(lib), settings: slimSettings(settings) };
  } catch { /* 拿不到就让界面自己再问 */ }
  const lk = look();
  // 手机上当成一个独立的应用：图标、主题色、可以加到主屏幕
  const extra = `<link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="${lk.bar}"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black">`
    + `<style>${lk.css}html{background:var(--jz-bg)}.jz-wait{position:fixed;inset:0;display:grid;place-items:center;padding-bottom:14vh;background:var(--jz-bg)}.jz-wait .jz-spin{position:relative;z-index:1}${SPIN}</style>`;
  let html = f.buf.toString('utf8').replace('</head>', extra + '</head>')
    .replace(/<div id="app"><\/div>/, `<div id="app"><div class="jz-wait">${BACKDROP}<i class="jz-spin"></i></div></div>` + (boot ? `<script type="application/json" id="jz-boot">${JSON.stringify(boot).replace(/</g, '\\u003c')}</script>` : ''));
  if (lk.theme !== 'auto') html = html.replace(/<html([^>]*)>/, `<html$1 data-theme="${lk.theme}">`);
  return sendText(req, res, 200, outward(html, ctx.proxyBase(), o), 'text/html; charset=utf-8');
}

// ---------- 校验码页 ----------
// 用的就是播放器自己的那份样式（同一套颜色、同一块毛玻璃、同一个流光的背景），所以看上去和播放器是一个东西：
// 背景和首页一样，正中间一颗玻璃胶囊，里面是输入框——和播放器右上角点开的搜索框是同一种做法。
// 页面上只有这一个输入框：输满四位自动校验；不对的时候胶囊晃一下，底下像播放器里那样弹一条提示
const BACKDROP = '<div class="backdrop"><div class="veil"></div><i class="iris a"></i><i class="iris b"></i><i class="iris c"></i><i class="iris d"></i></div>';
function appCss() {
  const f = loadFile('index.html');
  const m = f && /href="\.?\/?(assets\/[\w.-]+\.css)"/.exec(f.buf.toString('utf8'));
  return m ? '/' + m[1] : '';
}
/** 页面一开头就把深浅定下来（「跟随系统」时看手机自己的），强调色也带上，和播放器里的做法一致 */
function themeHead(lk) {
  const accent = lk.accent ? `document.documentElement.style.setProperty('--accent','${lk.accent}');` : '';
  const pick = lk.theme === 'auto' ? "(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark')" : `'${lk.theme}'`;
  return `<script>document.documentElement.dataset.theme=${pick};document.documentElement.classList.add('no-lens','web');${accent}</script>`;
}
function loginPage(msg) {
  const lk = look();
  const css = appCss();
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1"><meta name="theme-color" content="${lk.bar}"><link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png"><title>${ctx.appName || '浮生缀影录'}</title>
<style>${lk.css}html{background:var(--jz-bg)}</style>${themeHead(lk)}${css ? `<link rel="stylesheet" crossorigin href="${css}">` : ''}${preloads()}
<style>
.jz-code{position:fixed;inset:0;z-index:1;display:grid;place-items:center;padding-bottom:14vh}
/* 胶囊：进来时浮上来；输满了里面换成转圈；对了以后玻璃化开只剩那个圈，接着就是播放器（那边的等待画面在同一个位置转着同一个圈） */
.jz-cap{position:relative;width:min(252px,calc(100vw - 88px));height:54px;padding:5px;border-radius:999px;animation:jz-fade var(--t-view) var(--fade) both,jz-rise var(--t-rise) var(--flow) both;transition:background var(--t-view) var(--fade),box-shadow var(--t-view) var(--fade)}
.jz-cap::before{transition:opacity var(--t-view) var(--fade)}
/* 和播放器里换界面是同一套：透明度走平缓的那条曲线（看得出是淡进来的），位移先快后慢地停稳 */
@keyframes jz-fade{from{opacity:0}}
@keyframes jz-rise{from{transform:translateY(var(--rise)) scale(.97)}}
.jz-field{position:relative;width:100%;height:100%;border-radius:999px;background:var(--g-fill-thin);transition:background var(--t-view) var(--fade),opacity var(--t-view) var(--fade),transform var(--t-rise) var(--flow)}
.jz-field.focus{background:var(--g-hover)}
/* 真正接字的输入框铺满整格、自己不显示字；看到的数字是下面一格一格画的，每个数字才能有自己的动画 */
.jz-field input{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;outline:0;border-radius:999px;background:transparent;color:transparent;-webkit-text-fill-color:transparent;caret-color:transparent;text-align:center;font-size:16px}
.jz-field input::selection{background:transparent}
.jz-ph{position:absolute;inset:0;display:grid;place-items:center;color:var(--text-3);font:500 15px/1 var(--font);letter-spacing:.08em;pointer-events:none;transition:opacity var(--t-fast) var(--flow),transform var(--t-view) var(--flow)}
.jz-field.typed .jz-ph{opacity:0;transform:scale(.92)}
.jz-slots{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
/* 每输一位，这一位从下面弹上来、由小变大；删掉时原路退回去。
   四个格子和光标事先各占一层（will-change）：放大、挪动都是手机的显卡在摆弄现成的图，不用每一帧把字重画一遍。
   以前没占层，字每放大一点就得按新的大小重画，手机上一帧画不完就掉帧，看着一卡一卡的 */
.jz-slots b{width:30px;text-align:center;font:700 22px/1 var(--display);color:var(--text);opacity:0;transform:translateY(12px) scale(.55);transition:opacity 220ms var(--fade),transform 440ms var(--flow);will-change:transform,opacity}
.jz-slots b.on{opacity:1;transform:none}
.jz-caret{position:absolute;top:50%;left:50%;width:2px;height:22px;margin-top:-11px;border-radius:2px;background:var(--accent);opacity:0;transform:translateX(-59px);transition:transform 220ms var(--flow);will-change:transform}
.jz-field.focus.typed .jz-caret{opacity:1;animation:jz-blink 1.1s steps(1) infinite}
@keyframes jz-blink{50%{opacity:0}}
.jz-cap .spinner{position:absolute;left:50%;top:50%;margin:-10px 0 0 -10px;opacity:0;transform:scale(.5);transition:opacity var(--t-view) var(--fade),transform var(--t-rise) var(--flow)}
.jz-cap.busy .jz-field{opacity:0;transform:scale(.9)}
.jz-cap.busy .spinner{opacity:1;transform:none}
.jz-cap.ok{background:transparent;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
.jz-cap.ok::before{opacity:0}
.jz-cap.bad{animation:jz-shake 380ms var(--flow)}
@keyframes jz-shake{20%{transform:translateX(-9px)}45%{transform:translateX(7px)}70%{transform:translateX(-4px)}}
.jz-tip{position:fixed;z-index:900;left:0;right:0;bottom:28px;display:flex;justify-content:center;pointer-events:none}
.jz-tip .toast{opacity:0;transform:translateY(16px) scale(.96);transition:opacity var(--t-view) var(--fade),transform var(--t-rise) var(--flow)}
.jz-tip .toast.on{opacity:1;transform:none}
.jz-tip .toast span{display:inline-block}
</style></head><body>
${BACKDROP}
<main class="jz-code"><form id="f" class="glass jz-cap" autocomplete="off" novalidate>
<div class="jz-field" id="b"><span class="jz-ph">校验码</span><span class="jz-slots"><b></b><b></b><b></b><b></b></span><i class="jz-caret"></i>
<input id="p" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" aria-label="校验码" autocomplete="off" autofocus></div>
<span class="spinner"></span>
</form></main>
<div class="jz-tip"><div id="e" class="toast glass strong error" role="alert"><span id="t">${msg || ''}</span></div></div>
<script>
(function(){var $=function(i){return document.getElementById(i)},f=$('f'),b=$('b'),p=$('p'),e=$('e'),t=$('t'),cells=f.querySelectorAll('.jz-slots b'),caret=f.querySelector('.jz-caret'),going=false,timer=0,cv=null;
// 提示里的字要落在气泡的正中间。字在一行里坐得高还是低，各家手机的字体不一样（中文没有往下伸的笔画，常常显得偏上），
// 光靠上下留一样的空对不齐：量出这几个字实际画出来的上下边界，把它挪到正中
function center(){t.style.transform='';if(!t.textContent)return;try{var cs=getComputedStyle(t);cv=cv||document.createElement('canvas').getContext('2d');cv.font=cs.fontStyle+' '+cs.fontWeight+' '+cs.fontSize+' '+cs.fontFamily;var m=cv.measureText(t.textContent),up=m.actualBoundingBoxAscent,dn=m.actualBoundingBoxDescent;if(!(up+dn>0)||t.getClientRects().length>1)return;
var k=document.createElement('span');k.style.cssText='display:inline-block;width:0;height:0;vertical-align:baseline';t.appendChild(k);var base=k.getBoundingClientRect().bottom;t.removeChild(k);var r=e.getBoundingClientRect(),d=r.top+r.height/2-(base+(dn-up)/2);if(Math.abs(d)<8)t.style.transform='translateY('+(Math.round(d*2)/2)+'px)'}catch(x){}}
function tip(s,ms){t.textContent=s;center();e.classList.add('on');clearTimeout(timer);timer=setTimeout(function(){e.classList.remove('on')},ms||3200)}
function paint(){var v=p.value,n=v.length;for(var i=0;i<4;i++){if(i<n){if(cells[i].textContent!==v.charAt(i))cells[i].textContent=v.charAt(i);cells[i].classList.add('on')}else cells[i].classList.remove('on')}
b.classList.toggle('typed',n>0);caret.style.transform='translateX('+(n*30-59)+'px)'}
function go(){if(going||p.value.length!==4)return;going=true;f.classList.add('busy');e.classList.remove('on');
fetch('/login',{method:'POST',headers:{'Content-Type':'application/json','X-JZ':'1'},body:JSON.stringify({code:p.value}),credentials:'same-origin'})
.then(function(r){return r.json()}).then(function(d){if(d&&d.ok){f.classList.add('ok');location.replace('/')}else{fail((d&&d.error)||'校验码不对')}})
.catch(function(){fail('连不上电脑上的播放器')})}
function fail(s){going=false;f.classList.remove('busy');f.classList.remove('bad');void f.offsetWidth;f.classList.add('bad');p.value='';paint();tip(s);p.focus()}
// 全角的数字（中文输入法打出来的）也认，换成普通数字
p.addEventListener('input',function(){var v=p.value.replace(/[\uFF10-\uFF19]/g,function(c){return String.fromCharCode(c.charCodeAt(0)-65248)}).replace(/\\D/g,'').slice(0,4);if(v!==p.value)p.value=v;paint();if(v.length===4)go()});
// 从播放器按「返回」退回到这一页时，浏览器可能把上回转着圈的样子原样搬回来：恢复成能输入的样子
window.addEventListener('pageshow',function(ev){if(ev.persisted){going=false;f.classList.remove('busy');f.classList.remove('ok');p.value='';paint()}});
p.addEventListener('focus',function(){b.classList.add('focus')});p.addEventListener('blur',function(){b.classList.remove('focus')});
f.addEventListener('submit',function(ev){ev.preventDefault();go()});
if(document.activeElement===p)b.classList.add('focus');paint();
${msg ? "(document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve()).then(function(){tip(t.textContent,4200)});" : ''}})();
</script></body></html>`;
}
const LOGIN_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'";

// ---------- 地址改写 ----------
// 本机代理的地址只在电脑上有效：给手机的数据里换成手机连过来用的地址（海报换到海报那个端口），手机传回来的再换回去
function targetIsLocal(u) {
  try {
    const raw = Buffer.from(String(u).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const h = new URL(raw).hostname.replace(/^\[|\]$/g, '');
    return h === 'localhost' || h === '::1' || /^127\./.test(h) || h === '0.0.0.0';
  } catch { return false; }
}
// 转发的目标如果就在这台电脑上（比如电脑上自己搭的源），不能谁想取就取：
// 只有播放器自己给出去的地址才放行。给出去之前在地址后面盖一个章（&s=），收到时验章；指向外面的地址不用章
const stamp = (u) => crypto.createHmac('sha256', String(conf().secret)).update('u:' + u).digest('hex').slice(0, 20);
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 手机还会把拿到的地址原样传回来（点哪一集、记观看记录）。其中直接写着本机地址的，只认播放器给出去过的那些，
// 自己编一个本机地址让播放器去取是不行的。给出去过的记在这里（只有电脑上自己搭了源才会有，平时是空的）
const issued = new Map();
const LOCAL_URL = /https?:\/\/(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|\[::1\])(?::\d+)?[^"\\\s]*/gi;
const HINT = /127\.|localhost|\[::1\]|0\.0\.0\.0/i;
/** 这次来访用的两个地址：界面和接口的、海报的 */
function originsOf(req, onImg) {
  const host = String(req.headers.host || '');
  const name = host.replace(/:\d+$/, '');
  const origin = onImg ? `http://${name}:${port}` : 'http://' + host;
  return { origin, img: imgPort ? `http://${name}:${imgPort}` : origin };
}
const mine = (u, local, o) => u.startsWith(o.origin) || u.startsWith(o.img) || u.startsWith(local);
function remember(text, local, o) {
  if (!HINT.test(text)) return;
  for (const m of text.matchAll(LOCAL_URL)) {
    const u = m[0];
    if (mine(u, local, o)) continue; // 转发地址另有盖章那一套管
    issued.delete(u);
    issued.set(u, 1);
  }
  while (issued.size > 20000) issued.delete(issued.keys().next().value);
}
/** 给手机的内容：换好地址，给指向本机的转发地址盖章，顺手记下里面直接写着的本机地址 */
function outward(text, local, o) {
  let out = text;
  if (local && text.includes(local)) {
    if (o.img !== o.origin) out = out.split(local + '/img?').join(o.img + '/img?');
    out = out.split(local).join(o.origin);
    const re = new RegExp('(?:' + esc(o.origin) + '|' + esc(o.img) + ')/(?:m3u8|seg|stream|img)\\?u=([A-Za-z0-9_-]+)', 'g');
    out = out.replace(re, (all, u) => (targetIsLocal(u) ? `${all}&s=${stamp(u)}` : all));
  }
  remember(out, local, o);
  return out;
}
/** 手机传回来的内容：先验，再把地址换回本机的、章去掉（存下来的记录和电脑上自己存的一样） */
function inward(text, local, o) {
  const deny = () => { throw new Error('这个地址只能在电脑上打开'); };
  // 转发地址：目标在本机的，必须是播放器给出去的那个样子，带着对的章
  if (text.includes('?u=')) {
    const re = new RegExp('(' + [o.origin, o.img, local].map(esc).join('|') + ')/(?:m3u8|seg|stream|img)\\?u=([A-Za-z0-9_-]+)(?:&s=([0-9a-f]{20}))?', 'g');
    for (const m of text.matchAll(re)) if (targetIsLocal(m[2]) && !(m[1] !== local && m[3] && same(m[3], stamp(m[2])))) deny();
  }
  // 直接写着的本机地址：必须是给出去过的
  if (HINT.test(text)) for (const m of text.matchAll(LOCAL_URL)) if (!mine(m[0], local, o) && !issued.has(m[0])) deny();
  let out = text;
  if (o.img !== o.origin && out.includes(o.img)) out = out.split(o.img).join(local);
  if (out.includes(o.origin)) out = out.split(o.origin).join(local);
  return out.replace(/(\/(?:m3u8|seg|stream|img)\?u=[A-Za-z0-9_-]+)&s=[0-9a-f]{20}/g, '$1');
}

// ---------- 接口 ----------
async function handleApi(req, res, name, o) {
  if (req.method !== 'POST') return json(res, 405, { ok: false, error: '只接受 POST' });
  if (req.headers['x-jz'] !== '1') return json(res, 403, { ok: false, error: '请求来源不对' });
  if (!ALLOW.has(name)) return json(res, 403, { ok: false, error: '这个功能只能在电脑上用' });
  const local = ctx.proxyBase();
  let args = [];
  try {
    const text = inward(await readBody(req), local, o);
    args = text ? JSON.parse(text) : [];
    if (!Array.isArray(args)) throw new Error('参数格式不对');
  } catch (e) { return json(res, /只能在电脑上/.test(e.message) ? 403 : 400, { ok: false, error: e.message }); }
  try {
    const run = FRONT.has(name) && ctx.front ? ctx.front : (fn) => fn();
    let data;
    if (name === 'settings.set') {
      const patch = cleanPatch(args[0]);
      data = slimSettings(Object.keys(patch).length ? await ctx.invoke('settings.set', [patch]) : await ctx.invoke('settings.get', []));
    } else {
      data = await run(() => ctx.invoke(name, args));
      if (name === 'settings.get') data = slimSettings(data);
      else if (name === 'lib.summary') data = slimLib(data);
    }
    await sendText(req, res, 200, outward(JSON.stringify({ ok: true, data: data === undefined ? null : data }), local, o), 'application/json; charset=utf-8');
  } catch (e) {
    json(res, 200, { ok: false, error: e && e.message ? e.message : String(e) });
  }
}

function handleEvents(req, res, o, ip) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const c = { res, o, ip, ping: setInterval(() => { try { res.write(': ping\n\n'); } catch { /* 忽略 */ } }, 25000) };
  clients.add(c);
  notifySoon();
  res.on('close', () => { clearInterval(c.ping); clients.delete(c); notifySoon(); });
}

/** 把主程序发给界面的事件也推给手机 */
function broadcast(ch, data) {
  if (!clients.size || !EVENTS.has(ch)) return;
  let text;
  try { text = JSON.stringify(ch === 'lib:changed' ? slimLib(data) : data === undefined ? null : data); } catch { return; }
  const local = ctx.proxyBase();
  for (const c of clients) {
    try { c.res.write(`event: ${ch}\ndata: ${outward(text, local, c.o)}\n\n`); } catch { /* 这个连接断了，等它自己关 */ }
  }
}

// ---------- 视频、海报：转给本机代理 ----------
function forward(req, res, o, u, onImg) {
  const local = ctx.proxyBase();
  const m = /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(local);
  if (!m) return send(res, 503, '本机代理还没准备好');
  // 不让手机借这条路去碰电脑自己的服务：指向本机的目标要有播放器盖的章
  const target = u.searchParams.get('u');
  if (target && targetIsLocal(target) && !same(u.searchParams.get('s') || '', stamp(target))) return send(res, 403, '不允许');
  const headers = { host: `127.0.0.1:${m[1]}` };
  for (const k of ['range', 'accept', 'if-none-match', 'if-modified-since', 'if-range']) if (req.headers[k]) headers[k] = req.headers[k];
  const up = httpServer.request({ host: '127.0.0.1', port: +m[1], method: req.method === 'HEAD' ? 'HEAD' : 'GET', path: req.url.replace(/&s=[0-9a-f]{20}(?=&|$)/, ''), headers }, (r) => {
    const out = Object.assign({}, r.headers);
    for (const k of Object.keys(out)) if (/^(access-control-|connection$|keep-alive$|transfer-encoding$)/i.test(k)) delete out[k];
    // 海报走的是旁边这个端口，对页面来说算「别的地址」。页面要把海报算成一张小虚化图当背景（省得手机每一帧现算虚化），
    // 得读得到图的内容：只许播放器自己那个页面读（就是同一台电脑的主端口），别的网页一概不行。
    // 主端口上本来就有同一个 /img，页面读它不用任何许可，这里没有多给出去什么
    if (onImg) { out['access-control-allow-origin'] = o.origin; out['access-control-allow-credentials'] = 'true'; }
    if (out.location) out.location = outward(String(out.location), local, o);
    const type = String(out['content-type'] || '');
    const len = +out['content-length'] || 0;
    // 播放列表这类文字内容里写着本机代理的地址，要换成手机连过来的这个；视频分片、图片原样转
    if (/mpegurl|^text\/|json/i.test(type) && len <= 8 * 1024 * 1024 && req.method !== 'HEAD') {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        const body = Buffer.from(outward(Buffer.concat(chunks).toString('utf8'), local, o));
        out['content-length'] = body.length;
        res.writeHead(r.statusCode, out);
        res.end(body);
      });
      r.on('error', () => send(res, 502, '取不到'));
      return;
    }
    res.writeHead(r.statusCode, out);
    r.pipe(res);
    r.on('error', () => { try { res.destroy(); } catch { /* 忽略 */ } });
  });
  up.on('error', () => send(res, 502, '取不到'));
  res.on('close', () => up.destroy());
  up.end();
}

// ---------- 入口 ----------
function hostOk(host) {
  const h = String(host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!h) return false;
  if (h === 'localhost' || isPrivate(h)) return true;
  const me = os.hostname().toLowerCase();
  return h === me || h === me + '.local' || h === me.replace(/\.local$/, '');
}
/** 两个端口共用的门：只接受局域网里的来访，也只认用局域网地址（或这台电脑的名字）找上门的请求 */
function gate(req, res, onImg) {
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/i, '');
  if (!isPrivate(ip)) { send(res, 403, '只能在局域网里访问'); return null; }
  if (!hostOk(req.headers.host)) { send(res, 403, '请用电脑在局域网里的地址访问'); return null; }
  const o = originsOf(req, onImg);
  // 别的网页不能替用户发请求
  const from = req.headers.origin;
  if (from && from !== o.origin) { send(res, 403, '请求来源不对'); return null; }
  let u;
  try { u = new URL(req.url, o.origin); } catch { send(res, 400, '地址不对'); return null; }
  return { ip, o, u };
}

async function handle(req, res) {
  const g = gate(req, res, false);
  if (!g) return;
  const { ip, o, u } = g;
  const p = u.pathname;
  const c = conf();
  const get = req.method === 'GET' || req.method === 'HEAD';

  if (p === '/icon.png') {
    try { return send(res, 200, fs.readFileSync(ctx.icon), { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }); } catch { return send(res, 404, ''); }
  }
  if (p === '/manifest.webmanifest') {
    const name = ctx.appName || '浮生缀影录';
    const bar = look().bar;
    return json(res, 200, { name, short_name: name, start_url: '/', display: 'standalone', background_color: bar, theme_color: bar, icons: [{ src: '/icon.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }] }, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  }
  // 界面的脚本和样式不是什么秘密（就是这个开源播放器的界面），不用校验码也给：输校验码的时候就能先取下来
  const asset = /^\/assets\/([\w.-]+)$/.exec(p);
  if (asset && get && !asset[1].includes('..')) return serveFile(req, res, 'assets/' + asset[1]);
  if (p === '/login') {
    if (req.method === 'POST') {
      if (req.headers['x-jz'] !== '1') return json(res, 403, { ok: false, error: '请求来源不对' });
      let code = '';
      try { code = (JSON.parse(await readBody(req, 4096)) || {}).code; } catch { /* 当成空的 */ }
      const r = checkCode(ip, code);
      if (r === 'ok') { log.info('局域网', `${ip} 校验通过，已连上`); return json(res, 200, { ok: true }, { 'Set-Cookie': setCookie(c) }); }
      return json(res, 200, { ok: false, error: r === 'wait' ? '输错太多次了，过 10 分钟再试' : '校验码不对' });
    }
    if (authed(req)) { res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }); return res.end(); }
    return send(res, 200, loginPage(u.searchParams.get('e') ? '校验码已经换了，请输入电脑上现在显示的' : ''), { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': LOGIN_CSP });
  }
  // 扫二维码进来的：地址里带着校验码，验过就记住这台设备，然后换成干净的地址
  if ((p === '/' || p === '/index.html') && u.searchParams.has('k')) {
    if (authed(req)) { res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }); return res.end(); }
    const r = checkCode(ip, u.searchParams.get('k'));
    if (r === 'ok') { log.info('局域网', `${ip} 扫码连上`); res.writeHead(302, { Location: '/', 'Set-Cookie': setCookie(c), 'Cache-Control': 'no-store' }); return res.end(); }
    res.writeHead(302, { Location: '/login?e=1', 'Cache-Control': 'no-store' });
    return res.end();
  }

  if (!authed(req)) {
    if (get && (p === '/' || p === '/index.html')) { res.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' }); return res.end(); }
    return json(res, 401, { ok: false, error: '需要先输入校验码' });
  }

  if (p.startsWith('/api/')) return handleApi(req, res, decodeURIComponent(p.slice(5)), o);
  if (!get) return send(res, 405, '不支持');
  if (p === '/events') return handleEvents(req, res, o, ip);
  if (MEDIA.has(p)) return forward(req, res, o, u);
  if (p === '/' || p === '/index.html') return serveIndex(req, res, o);
  send(res, 404, '没有这个地址');
}

/** 海报的端口：只转海报，别的一概没有 */
async function handleImg(req, res) {
  const g = gate(req, res, true);
  if (!g) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, '不支持');
  if (!authed(req)) return send(res, 401, '需要先输入校验码');
  if (g.u.pathname !== '/img') return send(res, 404, '没有这个地址');
  forward(req, res, g.o, g.u, true);
}

function listen(tries, handler) {
  return new Promise((resolve) => {
    const next = () => {
      const p = tries.shift();
      const s = httpServer.createServer((req, res) => { handler(req, res).catch((e) => { log.warn('局域网', e.message); send(res, 500, '出错了'); }); });
      s.keepAliveTimeout = 30000;
      s.once('error', (e) => {
        if (tries.length) return next();
        resolve({ server: null, error: e.message });
      });
      s.listen(p, '0.0.0.0', () => resolve({ server: s, port: s.address().port }));
    };
    next();
  });
}

// ---------- 对外 ----------
function init(context) { ctx = context; }

function state() {
  const c = conf();
  const running = !!server;
  const list = addresses();
  return {
    enabled: !!c.enabled, running, port: running ? port : c.port, imgPort: running ? imgPort : 0, password: c.password || '', error,
    ui: hasUi(),
    urls: running ? list.map((a) => ({ name: a.name, address: a.address, url: `http://${a.address}:${port}`, qr: `http://${a.address}:${port}/?k=${c.password}` })) : [],
    devices: new Set([...clients].map((x) => x.ip)).size,
  };
}
function notifySoon() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => { if (ctx && ctx.notify) ctx.notify(state()); }, 300);
}

function close(s) {
  return new Promise((resolve) => { s.close(() => resolve()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(resolve, 800); });
}
async function stopServer() {
  for (const c of clients) { clearInterval(c.ping); try { c.res.destroy(); } catch { /* 忽略 */ } }
  clients.clear();
  const list = [server, imgServer].filter(Boolean);
  server = null;
  imgServer = null;
  port = 0;
  imgPort = 0;
  if (list.length) {
    await Promise.all(list.map(close));
    log.info('局域网', '局域网联动已关闭');
  }
}

let busy = Promise.resolve();
/** 按设置里的开关把服务开起来或者关掉 */
function apply() {
  busy = busy.then(async () => {
    const c = conf();
    if (!c.enabled) { await stopServer(); error = ''; return; }
    primary = await findPrimary();
    const want = c.port || DEFAULT_PORT;
    if (server && wanted === want) return;
    await stopServer();
    files.clear();
    // 每次打开联动（包括播放器重新启动后自动打开）都换一个四位的校验码：之前连过的设备要重新输一次，或者重新扫码
    const patch = { password: newCode() };
    if (!c.secret) patch.secret = crypto.randomBytes(24).toString('hex'); // 一段只留在这台电脑上的随机数
    ctx.saveConf(patch);
    const r = await listen([want, want + 2, want + 4, want + 6, 0], handle);
    if (!r.server) { error = '端口开不了：' + r.error; log.warn('局域网', error); return; }
    server = r.server;
    port = r.port;
    wanted = want; // 想要的端口被占用时会换一个，记下当初要的是哪个，免得每次都重开
    // 海报的端口紧挨着；开不了也不要紧，海报就和别的走同一个端口
    const im = await listen([port + 1, 0], handleImg);
    imgServer = im.server;
    imgPort = im.server ? im.port : 0;
    error = '';
    log.info('局域网', `局域网联动已打开：${addresses().map((a) => `http://${a.address}:${port}`).join('、') || '端口 ' + port}`);
  }).catch((e) => { error = e.message; log.warn('局域网', e.message); });
  return busy.then(() => state());
}

/** 界面上的操作：开关、改端口 */
async function set(patch) {
  const next = {};
  if (patch && typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  if (patch && Number.isInteger(patch.port) && patch.port >= 1024 && patch.port <= 65535) next.port = patch.port;
  if (Object.keys(next).length) ctx.saveConf(next);
  const s = await apply();
  notifySoon();
  return s;
}

async function refresh() { primary = await findPrimary(); return state(); }
function stop() { clearTimeout(notifyTimer); return stopServer(); }

module.exports = { init, apply, set, state, refresh, stop, broadcast, ALLOW, _test: { isPrivate, hostOk, slimLib, slimSettings, cleanPatch, targetIsLocal, tokenOf, stamp, issued } };
