'use strict';
// Python 爬虫：Windows 版和 Mac 版自带 Python 和常用依赖，装好就能用；别的系统用电脑上装的 Python 3。
// 脚本用到没带的模块时，自动用 pip 装到数据目录的 pylib 里再重试。
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const readline = require('readline');
const log = require('../log');

const MAX = 4;
const IDLE = Number(process.env.EPHEMERA_SPIDER_IDLE) || 90000; // 手机上闲这么久就收掉

/** 程序自带的 Python（打包时放进 resources/pyrt）：Windows x64、Mac（Apple 芯片和 Intel 各一份） */
function bundledPython(resDir, platform = process.platform, arch = process.arch) {
  if (!resDir) return null;
  if (platform === 'android' || platform === 'ios') return 'python'; // 编在安装包里，由 mobile/node/child_process.js 起
  let exe = '';
  if (platform === 'win32' && arch === 'x64') exe = path.join(resDir, 'pyrt', 'win-x64', 'python', 'python.exe');
  else if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) exe = path.join(resDir, 'pyrt', 'darwin-' + arch, 'python', 'bin', 'python3');
  return exe && fs.existsSync(exe) ? exe : null;
}

function works(cmd, pre) {
  try {
    return execFileSync(cmd, [...pre, '-c', 'import sys;print(sys.version_info[0])'], { timeout: 8000, windowsHide: true }).toString().trim() === '3';
  } catch { return false; }
}

/** 找一个能用的 Python：设置里填的 > 程序自带的 > 电脑上装的 */
function detectPython(custom, resDir) {
  if (custom && works(custom, [])) return { cmd: custom, pre: [] };
  const own = bundledPython(resDir);
  // -E -s：不受电脑上 PYTHONHOME / PYTHONPATH 和用户目录里的包影响
  // Mac 上再加 -B：不往程序包里写 __pycache__（程序包是签过名的，里面多出文件会被系统当成被改动过）
  const pre = process.platform === 'darwin' ? ['-E', '-s', '-B'] : ['-E', '-s'];
  if (own && works(own, pre)) return { cmd: own, pre, bundled: true };
  const cands = process.platform === 'win32' ? [['py', ['-3']], ['python', []], ['python3', []]]
    : [['python3', []], ['python', []], ['/opt/homebrew/bin/python3', []], ['/usr/local/bin/python3', []]];
  for (const [cmd, pre] of cands) if (works(cmd, pre)) return { cmd, pre };
  return null;
}

// 脚本里 import 的名字和 pip 包名不一样的
const PIP_NAME = { Crypto: 'pycryptodome', Cryptodome: 'pycryptodomex', bs4: 'beautifulsoup4', yaml: 'pyyaml', PIL: 'pillow', execjs: 'PyExecJS', google: 'protobuf', socks: 'PySocks', dateutil: 'python-dateutil', OpenSSL: 'pyOpenSSL', jwt: 'PyJWT' };
const PIP_INDEX = ['https://pypi.org/simple', 'https://pypi.tuna.tsinghua.edu.cn/simple'];

function pipInstall(py, pkgs, target) {
  return new Promise((resolve, reject) => {
    let i = 0;
    const next = (lastErr) => {
      if (i >= PIP_INDEX.length) return reject(lastErr || new Error('pip 安装失败'));
      const args = [...py.pre, '-m', 'pip', 'install', '--disable-pip-version-check', '--no-warn-script-location', '--no-cache-dir', '--timeout', '20', '--retries', '1', '-i', PIP_INDEX[i++]];
      if (target) args.push('--upgrade', '--target', target);
      let err = '';
      const p = spawn(py.cmd, [...args, ...pkgs], { windowsHide: true });
      p.stdout.on('data', (d) => log.info('pip', d.toString().trim()));
      p.stderr.on('data', (d) => { err = d.toString().trim() || err; log.warn('pip', d.toString().trim()); });
      p.on('error', (e) => next(e));
      p.on('exit', (code) => (code === 0 ? resolve(true) : next(new Error('pip 安装失败：' + (err.split('\n').pop() || code)))));
    };
    next();
  });
}

class PyProc {
  constructor(site, opts) {
    this.site = site;
    this.pending = new Map();
    this.seq = 0;
    this.dead = false;
    this.lastUsed = Date.now();
    const py = opts.python();
    if (!py) throw new Error('没有找到 Python 3：这个系统的版本没有自带 Python，请先安装 Python 3');
    const cacheDir = path.join(opts.cacheDir, crypto.createHash('md5').update(site.key + site.api).digest('hex').slice(0, 12));
    fs.mkdirSync(cacheDir, { recursive: true });
    // TVBox 的写法：api 是 py_名字，脚本地址放在 ext 里
    const viaExt = /^py_/i.test(String(site.api)) && typeof site.ext === 'string' && /^(https?|file):\/\//i.test(site.ext);
    const args = JSON.stringify({ api: viaExt ? site.ext : site.api, ext: viaExt ? '' : site.ext, siteKey: site.key, port: opts.getPort(), cacheDir, libDir: opts.libDir || '' });
    const env = Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' });
    if (py.bundled) { delete env.PYTHONHOME; delete env.PYTHONPATH; }
    this.proc = spawn(py.cmd, [...py.pre, '-u', path.join(opts.bridgeDir, 'bridge.py'), args], {
      windowsHide: true, env,
    });
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.ok) p.resolve(m.value); else { log.error(site.name, m.stack || m.error); p.reject(new Error(m.error)); }
    });
    readline.createInterface({ input: this.proc.stderr }).on('line', (line) => log.info(site.name, line));
    this.proc.on('exit', (code) => this.fail(new Error('Python 进程退出 (' + code + ')')));
    this.proc.on('error', (e) => this.fail(e));
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Python 爬虫初始化超时')), 60000);
      this.pending.set(0, { resolve, reject, timer });
    });
    this.ready.catch(() => {});
  }

  fail(e) {
    if (this.dead) return;
    this.dead = true;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(e); }
    this.pending.clear();
  }

  async call(method, args, timeout) {
    await this.ready;
    if (this.dead) throw new Error('Python 爬虫已关闭');
    this.lastUsed = Date.now();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Python 爬虫执行超时')); }, timeout || 60000);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ id, method, args }) + '\n');
    });
  }

  kill() {
    this.fail(new Error('已关闭'));
    try { this.proc.kill(); } catch {}
  }
}

class PyManager {
  constructor(opts) {
    this.opts = opts;
    this.procs = new Map();
    if (/^(android|ios)$/.test(process.platform)) setInterval(() => this.reap(), Math.min(30000, IDLE / 2)).unref();
    this._py = undefined;
    opts.python = () => {
      if (this._py === undefined) this._py = detectPython(opts.getPythonPath(), opts.resDir);
      return this._py;
    };
  }

  reap() {
    const now = Date.now();
    for (const [k, p] of [...this.procs]) if (p.dead || (!p.pending.size && !(p.hotUntil > now) && now - p.lastUsed > IDLE)) { this.procs.delete(k); p.kill(); }
  }

  resetPython() { this._py = undefined; }

  get(site) {
    const k = site.key + '|' + site.api;
    let p = this.procs.get(k);
    if (p && !p.dead) return p;
    if (this.procs.size >= MAX) {
      // 只关闲着的：正在干活的、刚给播放中转过视频的不动（都在忙就先多开一个，下回再收）
      const now = Date.now();
      const idle = [...this.procs.entries()].filter(([, x]) => x.dead || (!x.pending.size && !(x.hotUntil > now))).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      while (this.procs.size >= MAX && idle.length) { const [key, old] = idle.shift(); old.kill(); this.procs.delete(key); }
    }
    p = new PyProc(site, this.opts);
    this.procs.set(k, p);
    return p;
  }

  /** 脚本缺模块时自动补装，再重来；缺好几个就一个个补 */
  async run(site, method, args, timeout, tried = []) {
    const p = this.get(site);
    try {
      return await p.call(method, args, timeout);
    } catch (e) {
      // 同时有别的调用发现缺模块，补装好把进程换掉了：在新的进程上再来
      if (p.replaced && tried.length < 8) return this.run(site, method, args, timeout, tried.concat(''));
      const m = /No module named ['"]([A-Za-z0-9_]+)/.exec(e.message || '');
      if (!m || tried.includes(m[1]) || tried.length >= 8 || !(await this.addModule(m[1]))) throw e;
      const k = site.key + '|' + site.api;
      const old = this.procs.get(k);
      if (old && old === p) { old.replaced = true; old.kill(); this.procs.delete(k); }
      return this.run(site, method, args, timeout, tried.concat(m[1]));
    }
  }

  addModule(name) {
    if (!this.mods) this.mods = new Map();
    if (this.mods.has(name)) return this.mods.get(name);
    const py = this.opts.python();
    const dir = this.opts.libDir;
    const job = (async () => {
      if (!py || !dir) return false;
      try {
        fs.mkdirSync(dir, { recursive: true });
        log.info('Python', '脚本用到的模块 ' + name + ' 还没有，正在自动安装…');
        await pipInstall(py, [PIP_NAME[name] || name], dir);
        log.info('Python', '模块 ' + name + ' 装好了');
        return true;
      } catch (e) {
        log.warn('Python', '模块 ' + name + ' 自动安装失败：' + e.message);
        setTimeout(() => this.mods.delete(name), 30000).unref(); // 可能只是一时没有网络：过一会儿可以再试
        return false;
      }
    })();
    this.mods.set(name, job);
    return job;
  }

  async call(site, method, args) {
    const v = await this.run(site, method, args, site.timeout > 0 ? site.timeout * 1000 : 60000);
    if (v !== null && typeof v === 'object') return JSON.stringify(v);
    return v;
  }

  async proxy(site, params) {
    this.get(site).hotUntil = Date.now() + 120000;
    const v = await this.run(site, 'proxy', [params], 60000);
    return { code: v.code, mime: v.mime, body: Buffer.from(v.body || '', 'base64'), headers: v.headers || {} };
  }

  info() {
    const py = this.opts.python();
    if (!py) return '';
    return py.bundled ? '程序自带' : [py.cmd, ...py.pre].join(' ');
  }

  bundled() { const py = this.opts.python(); return !!(py && py.bundled); }

  /** keep：这些源还在、也没变的留着 */
  reset(keep) {
    const on = new Map((keep || []).filter((s) => s.kind === 'py').map((s) => [s.key + '|' + s.api, s.ext]));
    for (const [k, p] of [...this.procs]) if (!on.has(k) || on.get(k) !== p.site.ext) { this.procs.delete(k); p.kill(); }
  }
}

module.exports = { PyManager, detectPython, pipInstall, bundledPython };
