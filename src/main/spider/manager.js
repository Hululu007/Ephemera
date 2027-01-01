'use strict';
// JS 爬虫管理：每个站点一个 worker（QuickJS 沙箱），LRU 回收，主线程负责网络请求。
const path = require('path');
const fs = require('fs');
const { Worker, MessageChannel } = require('worker_threads');
const http = require('../http');
const log = require('../log');

const MAX_WORKERS = 6;

// drpy 引擎只会下载 http 地址的规则，本地规则文件要先读出来，把代码直接交给它
function localRule(site) {
  const e = site.ext;
  if (typeof e === 'string' && /^file:\/\//i.test(e) && /drpy2(\.min)?\.js/i.test(String(site.api))) {
    try { return require('fs').readFileSync(require('url').fileURLToPath(e), 'utf8'); } catch { /* 文件没了就按原样交给引擎报错 */ }
  }
  return e;
}

class SpiderWorker {
  constructor(site, opts) {
    this.site = site;
    this.opts = opts;
    this.pending = new Map();
    this.seq = 0;
    this.busy = 0;
    this.lastUsed = Date.now();
    this.dead = false;
    const sab = new SharedArrayBuffer(4);
    this.signal = new Int32Array(sab);
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.port.on('message', (m) => this.onSync(m));
    this.worker = new Worker(path.join(__dirname, 'worker.js'), {
      workerData: {
        siteKey: site.key,
        api: site.api,
        ext: localRule(site),
        port: opts.getPort(),
        signal: sab,
        syncPort: port2,
        jslibDirs: opts.jslibDirs,
        cacheDir: opts.cacheDir,
        localDir: opts.localDir,
        mirrors: opts.getMirrors(),
      },
      transferList: [port2],
      resourceLimits: { maxOldGenerationSizeMb: 512 },
      execArgv: typeof WebAssembly === 'undefined' ? ['--experimental-vm-modules', '--no-warnings'] : undefined, // 见 vm-engine.js
    });
    this.worker.on('message', (m) => this.onMessage(m));
    this.worker.on('error', (e) => this.fail(e));
    this.worker.on('exit', (code) => this.fail(new Error('爬虫进程已退出 (' + code + ')')));
    this.ready = this.send({ op: 'init' }, 120000);
    this.ready.catch(() => {});
  }

  async onSync(m) {
    let res;
    try {
      if (m.type === 'http') {
        const o = m.opts || {};
        const r = await http.request(m.url, {
          method: o.method, headers: o.headers, body: o.body, timeout: o.timeout, redirect: o.redirect !== false,
        });
        const headers = {};
        for (const [k, v] of Object.entries(r.headers)) headers[k.toLowerCase()] = v;
        res = { rid: m.rid, code: r.code, headers, body: r.body, url: r.url };
      } else {
        res = { rid: m.rid, error: '未知请求' };
      }
    } catch (e) {
      res = { rid: m.rid, error: e.message || String(e) };
    }
    if (this.dead) return;
    try {
      this.port.postMessage(res);
      Atomics.store(this.signal, 0, 1);
      Atomics.notify(this.signal, 0);
    } catch { /* worker 已关闭 */ }
  }

  onMessage(m) {
    if (m.op === 'log') {
      const level = m.level === 'error' ? 'error' : m.level === 'warn' ? 'warn' : 'info';
      log.add(level, this.site.name, m.msg);
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.ok) p.resolve(m.value);
    else {
      const e = new Error(m.error);
      e.stack = m.stack;
      p.reject(e);
    }
  }

  fail(e) {
    if (this.dead) return;
    this.dead = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); }
    this.pending.clear();
    try { this.port.close(); } catch {}
    if (this.opts.onDead) this.opts.onDead(this);
  }

  send(msg, timeout) {
    if (this.dead) return Promise.reject(new Error('爬虫已关闭'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('爬虫执行超时'));
        // 卡死的 worker 直接结束
        this.terminate();
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.worker.postMessage(Object.assign({ id }, msg));
    });
  }

  async call(method, args, timeout) {
    this.busy++;
    this.lastUsed = Date.now();
    try {
      await this.ready;
      return await this.send({ op: 'call', method, args, timeout }, timeout + 5000);
    } finally {
      this.busy--;
      this.lastUsed = Date.now();
    }
  }

  async proxy(params) {
    this.busy++;
    this.lastUsed = Date.now();
    this.hotUntil = Date.now() + 120000; // 正在给播放中转视频：别的源要地方时不收它，收了下一片就得重新启动
    try {
      await this.ready;
      const v = await this.send({ op: 'proxy', params }, 60000);
      v.body = Buffer.from(v.body || []);
      return v;
    } finally {
      this.busy--;
    }
  }

  terminate() {
    if (!this.dead) this.fail(new Error('爬虫已关闭'));
    this.worker.terminate().catch(() => {});
  }
}

const MOBILE = /^(android|ios)$/.test(process.platform);
const IDLE = Number(process.env.EPHEMERA_SPIDER_IDLE) || 90000; // 手机上内存紧：脚本源闲这么久就收掉，再用到时重新启动

class SpiderManager {
  constructor(opts) {
    this.opts = opts;
    this.workers = new Map();
    if (MOBILE) setInterval(() => this.reap(), Math.min(30000, IDLE / 2)).unref();
    fs.mkdirSync(opts.cacheDir, { recursive: true });
    fs.mkdirSync(opts.localDir, { recursive: true });
  }

  keyOf(site) {
    return site.key + '|' + site.api + '|' + site.ext;
  }

  get(site) {
    const k = this.keyOf(site);
    let w = this.workers.get(k);
    if (w && !w.dead) return w;
    this.evict();
    w = new SpiderWorker(site, Object.assign({}, this.opts, {
      onDead: (dw) => { if (this.workers.get(k) === dw) this.workers.delete(k); },
    }));
    this.workers.set(k, w);
    w.ready.catch((e) => log.error(site.name, '初始化失败: ' + e.message));
    return w;
  }

  reap() {
    const now = Date.now();
    for (const [k, w] of [...this.workers]) if (!w.busy && !(w.hotUntil > now) && now - w.lastUsed > IDLE) { this.workers.delete(k); w.terminate(); }
  }

  evict() {
    if (this.workers.size < MAX_WORKERS) return;
    const idle = [...this.workers.entries()].filter(([, w]) => !w.busy && !(w.hotUntil > Date.now())).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (this.workers.size >= MAX_WORKERS && idle.length) {
      const [k, w] = idle.shift();
      this.workers.delete(k);
      w.terminate();
    }
  }

  async call(site, method, args) {
    const timeout = site.timeout > 0 ? Math.max(site.timeout * 1000, 15000) : 60000;
    const w = this.get(site);
    try {
      const v = await w.call(method, args, timeout);
      if (v !== null && typeof v === 'object') return JSON.stringify(v);
      return v;
    } catch (e) {
      log.error(site.name, `${method} 出错: ${e.message}`);
      throw e;
    }
  }

  async proxy(site, params) {
    return this.get(site).proxy(params);
  }

  /** keep：这些源还在、也没变的留着 */
  reset(keep) {
    const on = new Set((keep || []).filter((s) => s.kind === 'js').map((s) => this.keyOf(s)));
    for (const [k, w] of [...this.workers]) if (!on.has(k)) { this.workers.delete(k); w.terminate(); }
  }
}

module.exports = { SpiderManager };
