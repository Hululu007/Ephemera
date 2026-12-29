'use strict';
// JS 爬虫沙箱（运行在 worker_threads 中）：QuickJS(WASM) + 与 TVBox 兼容的全局函数。
// 网络请求通过 Atomics 同步桥交给主线程完成，从而让 drpy2 等同步脚本正常工作。
const { parentPort, workerData, receiveMessageOnPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fileURLToPath } = require('url');
const iconv = require('iconv-lite');
const { Parser, joinUrl } = require('./parser');
const C = require('./crypto');

const W = workerData;
const signal = new Int32Array(W.signal);
const sleepCell = new Int32Array(new SharedArrayBuffer(4));
let rid = 0;

function log(level, msg) {
  parentPort.postMessage({ op: 'log', level, msg: String(msg).slice(0, 4000) });
}

// ---------- 同步桥 ----------
function syncCall(payload, timeoutMs) {
  const id = ++rid;
  Atomics.store(signal, 0, 0);
  W.syncPort.postMessage(Object.assign({ rid: id }, payload));
  const until = Date.now() + timeoutMs;
  for (;;) {
    let msg;
    while ((msg = receiveMessageOnPort(W.syncPort))) {
      if (msg.message && msg.message.rid === id) return msg.message;
    }
    const left = until - Date.now();
    if (left <= 0) throw new Error('请求超时');
    Atomics.wait(signal, 0, 0, Math.min(left, 1000));
    Atomics.store(signal, 0, 0);
  }
}

function sleep(ms) {
  if (ms > 0) Atomics.wait(sleepCell, 0, 0, ms);
}

// ---------- HTTP ----------
function headerCharset(headers) {
  for (const k of Object.keys(headers || {})) {
    if (k.toLowerCase() === 'content-type') {
      const m = /charset=([\w-]+)/i.exec(String(headers[k]));
      if (m) return m[1];
    }
  }
  return 'utf-8';
}

function toForm(data) {
  if (data === null || data === undefined) return '';
  if (typeof data === 'string') return data;
  return Object.entries(data).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))).join('&');
}

function toMultipart(data) {
  const boundary = '--dio-boundary-' + Math.floor(Math.random() * 42949) + '' + Math.floor(Math.random() * 67296);
  const parts = [];
  for (const [k, v] of Object.entries(data || {})) {
    parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : v}\r\n`);
  }
  parts.push(`--${boundary}--\r\n`);
  return { body: parts.join(''), type: 'multipart/form-data; boundary=' + boundary };
}

function setHeader(headers, name, value) {
  for (const k of Object.keys(headers)) if (k.toLowerCase() === name.toLowerCase()) delete headers[k];
  headers[name] = value;
}

function hostReq(url, o) {
  o = o && typeof o === 'object' ? o : {};
  const method = String(o.method || 'get').toLowerCase();
  const headers = {};
  if (o.headers && typeof o.headers === 'object') {
    for (const [k, v] of Object.entries(o.headers)) if (v !== null && v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  let body;
  let httpMethod = 'GET';
  if (method === 'post' || method === 'put' || method === 'patch' || method === 'delete') {
    httpMethod = method.toUpperCase();
    const postType = o.postType || 'json';
    const ctype = Object.keys(headers).find((k) => k.toLowerCase() === 'content-type');
    if (o.data !== undefined && o.data !== null && postType === 'json') {
      body = typeof o.data === 'string' ? o.data : JSON.stringify(o.data);
      setHeader(headers, 'Content-Type', 'application/json; charset=utf-8');
    } else if (o.data !== undefined && o.data !== null && postType === 'form') {
      body = toForm(o.data);
      setHeader(headers, 'Content-Type', 'application/x-www-form-urlencoded');
    } else if (o.data !== undefined && o.data !== null && postType === 'form-data') {
      const mp = toMultipart(o.data);
      body = mp.body;
      setHeader(headers, 'Content-Type', mp.type);
    } else if (o.body !== undefined && o.body !== null && ctype) {
      body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
    } else if (o.body !== undefined && o.body !== null) {
      body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
    } else body = '';
  } else if (method === 'header' || method === 'head') {
    httpMethod = 'HEAD';
  }
  const timeout = parseInt(o.timeout, 10) > 0 ? parseInt(o.timeout, 10) : 10000;
  const redirect = o.redirect === undefined || o.redirect === null ? 1 : (o.redirect === false ? 0 : parseInt(o.redirect, 10));
  let r;
  try {
    if (/^file:\/\//i.test(String(url))) r = { code: 200, headers: {}, body: fs.readFileSync(fileURLToPath(String(url))) };
    else r = syncCall({ type: 'http', url: String(url), opts: { method: httpMethod, headers, body, timeout, redirect: redirect === 1 } }, timeout + 5000);
  } catch (e) {
    r = { error: e.message };
  }
  if (r.error) {
    log('warn', `req 失败 ${url}: ${r.error}`);
    return { headers: {}, content: '', code: '' };
  }
  const buf = Buffer.from(r.body || []);
  const buffer = parseInt(o.buffer, 10) || 0;
  let content;
  if (buffer === 1) content = Array.from(buf);
  else if (buffer === 2) content = buf.toString('base64');
  else {
    const cs = headerCharset(headers).toLowerCase();
    content = cs === 'utf-8' || cs === 'utf8' ? buf.toString('utf8') : iconv.decode(buf, cs);
  }
  return { code: r.code, headers: r.headers || {}, content, url: r.url };
}

// ---------- local 存储 ----------
function localFile(rule) {
  const name = crypto.createHash('md5').update(String(rule || '_')).digest('hex');
  return path.join(W.localDir, name + '.json');
}

function localOp(op, rule, key, value) {
  const f = localFile(rule);
  let data = {};
  try { data = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  if (op === 'get') return data[key] === undefined ? '' : data[key];
  if (op === 'set') data[key] = value === undefined || value === null ? '' : String(value);
  if (op === 'delete') delete data[key];
  try { fs.writeFileSync(f, JSON.stringify(data)); } catch (e) { log('warn', 'local 写入失败 ' + e.message); }
  return null;
}

// ---------- 简繁转换 ----------
let opencc = null;
function trans(text, toT) {
  try {
    if (!opencc) {
      const OpenCC = require('opencc-js');
      opencc = { s2t: OpenCC.Converter({ from: 'cn', to: 'tw' }), t2s: OpenCC.Converter({ from: 'tw', to: 'cn' }) };
    }
    return toT ? opencc.s2t(String(text ?? '')) : opencc.t2s(String(text ?? ''));
  } catch {
    return String(text ?? '');
  }
}

// ---------- 模块加载 ----------
const moduleCache = new Map();

function cacheFile(url) {
  return path.join(W.cacheDir, crypto.createHash('sha1').update(url).digest('hex') + '.js');
}

function fetchText(url, ua) {
  const r = syncCall({ type: 'http', url, opts: { method: 'GET', headers: { 'User-Agent': ua || 'Mozilla/5.0' }, timeout: 20000, redirect: true } }, 30000);
  if (r.error) throw new Error(r.error);
  if (!(r.code >= 200 && r.code < 300)) throw new Error('HTTP ' + r.code);
  return Buffer.from(r.body || []).toString('utf8');
}

function loadAsset(name) {
  let rel = name.replace(/^assets:\/\//, '');
  const candidates = [rel, rel.replace(/^js\/lib\//, ''), rel.replace(/^js\//, ''), path.basename(rel)];
  for (const dir of W.jslibDirs) {
    for (const c of candidates) {
      const f = path.join(dir, c);
      if (f.startsWith(dir) && fs.existsSync(f) && fs.statSync(f).isFile()) return fs.readFileSync(f, 'utf8');
    }
  }
  for (const m of W.mirrors || []) {
    if (!m) continue;
    try {
      const url = m.replace(/\/?$/, '/') + path.basename(rel);
      const text = fetchText(url);
      try { fs.writeFileSync(path.join(W.jslibDirs[0], path.basename(rel)), text); } catch {}
      return text;
    } catch { /* next */ }
  }
  throw new Error('缺少内置脚本库：' + name + '（可放到“数据目录/jslib”下）');
}

function loadSource(name) {
  if (moduleCache.has(name)) return moduleCache.get(name);
  let src;
  if (name.startsWith('assets://')) src = loadAsset(name);
  else if (/^https?:\/\//i.test(name)) {
    try {
      src = fetchText(name);
      try { fs.writeFileSync(cacheFile(name), src); } catch {}
    } catch (e) {
      const f = cacheFile(name);
      if (fs.existsSync(f)) { src = fs.readFileSync(f, 'utf8'); log('warn', `使用缓存脚本 ${name}（${e.message}）`); } else throw new Error(`加载脚本失败 ${name}: ${e.message}`);
    }
  } else if (name.startsWith('file://')) src = fs.readFileSync(fileURLToPath(name), 'utf8');
  else if (fs.existsSync(name)) src = fs.readFileSync(name, 'utf8');
  else throw new Error('无法加载模块：' + name);
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  if (src.startsWith('//bb')) throw new Error('该脚本是 QuickJS 字节码（//bb），桌面端无法运行');
  moduleCache.set(name, src);
  return src;
}

function normalizeModule(base, req) {
  if (req === 'catvod' || req === 'catvod:host') return 'assets://js/lib/' + req.replace(':', '_') + '.js';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(req)) return req;
  if (req.startsWith('lib/')) return 'assets://js/' + req;
  if (base && base.startsWith('assets://')) {
    const u = new URL(req, 'http://assets.local/' + base.slice('assets://'.length));
    return 'assets://' + decodeURIComponent(u.pathname.slice(1));
  }
  try { return new URL(req, base).href; } catch { return req; }
}

// ---------- QuickJS ----------
let QJS;
let rt;
let vm;
let jsonParse;
let spiderHandle;
let isCat = false;
let deadline = 0;
const parser = new Parser();

const PRELUDE = `
(function () {
  const g = globalThis;
  ['global', 'window', 'self'].forEach(function (n) {
    try { Object.defineProperty(g, n, { get: function () { return g; }, set: function () {}, configurable: true, enumerable: true }); } catch (e) {}
  });
  const fmt = function (a) {
    if (typeof a === 'string') return a;
    if (a instanceof Error) return a.message + (a.stack ? '\\n' + a.stack : '');
    try { return JSON.stringify(a); } catch (e) { return String(a); }
  };
  const mk = function (lv) { return function () { __host_log(lv, Array.prototype.map.call(arguments, fmt).join(' ')); }; };
  g.console = { log: mk('log'), info: mk('info'), warn: mk('warn'), error: mk('error'), debug: mk('debug'), trace: mk('debug') };
  g.print = g.console.log;
  g.req = function (url, options) { return __host_req(url, options || {}); };
  g._http = function (url, options) {
    options = options || {};
    var r = __host_req(url, options);
    if (typeof options.complete === 'function') { options.complete(r); return null; }
    return r;
  };
  g.http = function (url, options) {
    options = options || {};
    if (options.async === false) return g._http(url, options);
    return new Promise(function (resolve) { resolve(__host_req(url, options)); });
  };
  g.local = {
    get: function (r, k) { return __host_local('get', r, k); },
    set: function (r, k, v) { __host_local('set', r, k, v); },
    delete: function (r, k) { __host_local('delete', r, k); }
  };
  const timers = new Map(); let seq = 0;
  g.setTimeout = function (fn, ms) { var args = Array.prototype.slice.call(arguments, 2); var id = ++seq; timers.set(id, { fn: fn, args: args, at: Date.now() + (Number(ms) || 0), iv: 0 }); return id; };
  g.setInterval = function (fn, ms) { var args = Array.prototype.slice.call(arguments, 2); var id = ++seq; var iv = Math.max(10, Number(ms) || 0); timers.set(id, { fn: fn, args: args, at: Date.now() + iv, iv: iv }); return id; };
  g.clearTimeout = g.clearInterval = function (id) { timers.delete(id); };
  g.__nextTimer = function () { var min = -1; var now = Date.now(); timers.forEach(function (t) { var d = Math.max(0, t.at - now); if (min < 0 || d < min) min = d; }); return min; };
  g.__fireTimers = function () {
    var now = Date.now();
    Array.from(timers.entries()).forEach(function (e) {
      var id = e[0], t = e[1];
      if (t.at > now) return;
      if (t.iv) t.at = now + t.iv; else timers.delete(id);
      try { if (typeof t.fn === 'function') t.fn.apply(null, t.args); } catch (err) { console.error('timer error: ' + (err && err.message)); }
    });
  };
})();
`;

function toHandle(v) {
  if (v === undefined) return vm.undefined;
  if (v === null) return vm.null;
  if (typeof v === 'boolean') return v ? vm.true : vm.false;
  if (typeof v === 'number') return vm.newNumber(v);
  if (typeof v === 'string') return vm.newString(v);
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) v = Array.from(v);
  const s = vm.newString(JSON.stringify(v));
  const r = vm.callFunction(jsonParse, vm.undefined, s);
  s.dispose();
  return vm.unwrapResult(r);
}

function fromHandle(h) {
  if (!h) return undefined;
  const t = vm.typeof(h);
  if (t === 'string') return vm.getString(h);
  if (t === 'undefined') return undefined;
  if (t === 'function') return undefined;
  return vm.dump(h);
}

function def(name, fn, target) {
  const f = vm.newFunction(name, (...args) => {
    try {
      return toHandle(fn(...args.map(fromHandle)));
    } catch (e) {
      log('error', `${name} 出错: ${e.message}`);
      return vm.undefined;
    }
  });
  vm.setProp(target || vm.global, name, f);
  f.dispose();
}

function proxyBase() {
  return `http://127.0.0.1:${W.port}/proxy`;
}

function installGlobals() {
  def('__host_log', (lv, msg) => { log(lv, msg); });
  def('__host_req', (url, o) => hostReq(url, o));
  def('__host_local', (op, r, k, v) => localOp(op, r, k, v));
  def('joinUrl', (a, b) => joinUrl(String(a ?? ''), String(b ?? '')));
  def('pdfh', (html, rule) => parser.parseDomForUrl(html, rule, ''));
  def('pd', (html, rule, base) => parser.parseDomForUrl(html, rule, base || ''));
  def('pdfa', (html, rule) => parser.parseDomForArray(html, rule));
  def('pdfl', (html, rule, texts, urls, urlKey) => parser.parseDomForList(html, rule, texts, urls, urlKey || ''));
  def('md5X', (t) => C.md5X(t));
  def('aesX', (...a) => C.aesX(...a));
  def('desX', (...a) => C.desX(...a));
  def('rsaX', (...a) => C.rsaX(...a));
  def('s2t', (t) => trans(t, true));
  def('t2s', (t) => trans(t, false));
  def('getPort', () => W.port);
  def('getProxy', (local) => `${proxyBase()}?do=js&siteKey=${encodeURIComponent(W.siteKey)}`);
  def('js2Proxy', (dynamic, siteType, siteKey, url, headers) => `${proxyBase()}?do=js&from=catvod&siteType=${siteType}&siteKey=${encodeURIComponent(siteKey || W.siteKey)}&header=${encodeURIComponent(JSON.stringify(headers || {}))}&url=${encodeURIComponent(url || '')}`);
  def('gbkDecode', (buf) => {
    const b = Array.isArray(buf) ? Buffer.from(buf) : Buffer.from(String(buf || ''), 'base64');
    return iconv.decode(b, 'gbk');
  });
  def('btoa', (s) => Buffer.from(String(s ?? ''), 'latin1').toString('base64'));
  def('atob', (s) => Buffer.from(String(s ?? ''), 'base64').toString('latin1'));
  vm.unwrapResult(vm.evalCode(PRELUDE, 'prelude.js')).dispose();
}

function errorFrom(h) {
  const e = vm.dump(h);
  if (e && typeof e === 'object') {
    const err = new Error(e.message || e.name || JSON.stringify(e));
    if (e.stack) err.stack = e.message + '\n' + e.stack;
    return err;
  }
  return new Error(String(e));
}

/** 等待 promise 完成（处理微任务与定时器） */
function settle(handle) {
  for (;;) {
    const jobs = rt.executePendingJobs(-1);
    if (jobs.error) { log('error', '异步任务出错: ' + JSON.stringify(vm.dump(jobs.error))); jobs.error.dispose(); }
    const st = vm.getPromiseState(handle);
    if (st.type === 'fulfilled') {
      if (st.notAPromise) return handle;
      handle.dispose();
      return st.value;
    }
    if (st.type === 'rejected') {
      const err = errorFrom(st.error);
      st.error.dispose();
      handle.dispose();
      throw err;
    }
    const nt = vm.unwrapResult(vm.evalCode('__nextTimer()'));
    const wait = vm.getNumber(nt);
    nt.dispose();
    if (wait < 0) { handle.dispose(); throw new Error('脚本的异步任务没有完成'); }
    if (Date.now() + wait > deadline) { handle.dispose(); throw new Error('脚本执行超时'); }
    sleep(wait);
    const fr = vm.evalCode('__fireTimers()');
    if (fr.error) fr.error.dispose(); else fr.value.dispose();
  }
}

function setDeadline(ms) {
  deadline = Date.now() + ms;
}

async function init() {
  setDeadline(120000);
  if (typeof WebAssembly === 'undefined') QJS = require('./vm-engine'); // iPhone 上没有
  else {
    const RELEASE_SYNC = require('@jitl/quickjs-wasmfile-release-sync');
    QJS = await require('quickjs-emscripten-core').newQuickJSWASMModuleFromVariant(RELEASE_SYNC.default || RELEASE_SYNC);
  }
  rt = QJS.newRuntime();
  rt.setMemoryLimit(1024 * 1024 * 1024);
  rt.setInterruptHandler(() => Date.now() > deadline);
  rt.setModuleLoader((name) => {
    try {
      let src = loadSource(name);
      if (name === W.api) src = src.replace(/__JS_SPIDER__/g, 'globalThis.__JS_SPIDER__');
      return src;
    } catch (e) {
      log('error', e.message);
      return { error: e };
    }
  }, (base, req) => normalizeModule(base, req));
  vm = rt.newContext();
  jsonParse = vm.unwrapResult(vm.evalCode('(function (s) { return JSON.parse(s); })'));
  installGlobals();

  setDeadline(120000);
  const content = loadSource(W.api);
  isCat = content.includes('__jsEvalReturn');
  const wrapper = `import * as spider from ${JSON.stringify(W.api)};
if (!globalThis.__JS_SPIDER__) {
  if (spider.__jsEvalReturn) {
    globalThis.req = http;
    globalThis.__JS_SPIDER__ = spider.__jsEvalReturn();
    globalThis.__JS_SPIDER__.is_cat = true;
  } else if (spider.default) {
    globalThis.__JS_SPIDER__ = typeof spider.default === 'function' ? spider.default() : spider.default;
  }
}`;
  const r = vm.evalModule ? await vm.evalModule(wrapper, W.api + '#spider') : vm.evalCode(wrapper, W.api + '#spider', { type: 'module' });
  if (r.error) { const e = errorFrom(r.error); r.error.dispose(); throw e; }
  const v = settle(r.value);
  v.dispose();
  spiderHandle = vm.getProp(vm.global, '__JS_SPIDER__');
  if (vm.typeof(spiderHandle) !== 'object') throw new Error('脚本没有导出爬虫对象');

  // 调用 init
  let ext = W.ext;
  let extVal = ext;
  const t = (ext || '').trim();
  if (t.startsWith('{') && t.endsWith('}')) { try { extVal = JSON.parse(t); } catch {} }
  if (isCat) extVal = { stype: 3, skey: W.siteKey, ext: extVal };
  callRaw('init', [extVal]);
}

function callRaw(method, args, timeoutMs) {
  const fn = vm.getProp(spiderHandle, method);
  if (vm.typeof(fn) !== 'function') { fn.dispose(); return undefined; }
  setDeadline(timeoutMs || 120000);
  const hs = args.map(toHandle);
  const r = vm.callFunction(fn, spiderHandle, ...hs);
  fn.dispose();
  for (const h of hs) if (h.alive && h !== vm.undefined && h !== vm.null && h !== vm.true && h !== vm.false) h.dispose();
  if (r.error) { const e = errorFrom(r.error); r.error.dispose(); throw e; }
  const v = settle(r.value);
  const out = fromHandle(v);
  if (v.alive) v.dispose();
  return out;
}

function toBuffer(body, base64) {
  if (body === null || body === undefined) return Buffer.alloc(0);
  if (Array.isArray(body)) return Buffer.from(body);
  if (typeof body === 'object') return Buffer.from(JSON.stringify(body));
  let s = String(body);
  if (base64) {
    if (s.includes('base64,')) s = s.split('base64,')[1];
    return Buffer.from(s, 'base64');
  }
  return Buffer.from(s, 'utf8');
}

function proxy(params) {
  if (params.from === 'catvod') {
    const segs = String(params.url || '').split('/');
    let header = {};
    try { header = JSON.parse(params.header || '{}'); } catch {}
    let res = callRaw('proxy', [segs, header]);
    if (typeof res === 'string') { try { res = JSON.parse(res); } catch { res = { content: res }; } }
    res = res || {};
    const headers = res.headers || {};
    const ct = headers['Content-Type'] || headers['content-type'] || 'application/octet-stream';
    return { code: res.code || 200, mime: ct, body: toBuffer(res.content || '', res.buffer === 2), headers };
  }
  const arr = callRaw('proxy', [params]);
  if (!Array.isArray(arr)) throw new Error('proxy 返回格式错误');
  let headers = arr[3];
  if (typeof headers === 'string') { try { headers = JSON.parse(headers); } catch { headers = null; } }
  const b64 = arr.length > 4 && parseInt(arr[4], 10) === 1;
  return { code: parseInt(arr[0], 10) || 200, mime: String(arr[1] || 'text/plain'), body: toBuffer(arr[2], b64), headers: headers || {} };
}

let ready = null;
parentPort.on('message', async (msg) => {
  const { id, op } = msg;
  try {
    if (op === 'init') {
      if (!ready) ready = init();
      await ready;
      parentPort.postMessage({ id, ok: true, value: null });
      return;
    }
    await ready;
    if (op === 'call') {
      const value = callRaw(msg.method, msg.args || [], msg.timeout);
      parentPort.postMessage({ id, ok: true, value });
    } else if (op === 'proxy') {
      const value = proxy(msg.params || {});
      parentPort.postMessage({ id, ok: true, value });
    }
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: e.message || String(e), stack: e.stack });
  }
});
