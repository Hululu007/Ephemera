'use strict';
// 手机版测试用：代替系统那一侧（安卓的 Java、iPhone 的 Objective-C），在电脑上运行手机版的主程序。
// Python 用电脑上的；隐藏网页不真的打开，由测试自己决定它请求了什么
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');

function startHost({ node = process.execPath, root = path.join(ROOT, 'mobile', 'build', 'stage'), os: sys = 'android', args = [], env = {}, handlers = {}, run, wait = true, onLog = () => {} } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-mobile-'));
  const token = crypto.randomBytes(8).toString('hex');
  const seen = [];
  const host = { base, seen, data: path.join(base, 'data'), downloads: path.join(base, 'Download'), ui: null, kids: new Map() };
  fs.mkdirSync(host.data);
  let sock = null;
  let seq = 0;
  const waiting = new Map();
  const write = (o) => sock.write(JSON.stringify(o) + '\n');
  host.notify = (m, p) => write({ m, p });
  host.ask = (m, p) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); write({ id, m, p }); });
  // iPhone：所有爬虫在同一个 Python 里（ios/python/host.py）
  let one = null;
  const single = (o) => {
    if (!one) {
      const code = `import sys, json; sys.path[:0] = [${JSON.stringify(path.join(ROOT, 'ios/python'))}]; real = sys.stderr; import host\nfor line in sys.stdin:\n  a = json.loads(line); getattr(host, a[0])(*a[1:])`;
      one = spawn('python3', ['-u', '-c', code], { stdio: ['pipe', 'pipe', 'pipe'] });
      for (const s of [one.stdout, one.stderr]) s.on('data', (d) => onLog('python: ' + d));
      host.kids.set('one', one);
    }
    one.stdin.write(JSON.stringify(o) + '\n');
  };
  const own = {
    network: () => ({ wlan0: [{ address: '192.168.1.23', family: 'IPv4', internal: false }] }),
    proxyFor: () => 'DIRECT',
    storage: () => true,
    copy: () => true,
    'cache.size': () => 0,
    ready: (p) => { host.ui = p; host.up(p); return null; },
    alert: (p) => { onLog('提示：' + p.title + ' ' + p.text); return null; },
    'py.start': ({ id, port, secret, args }) => {
      if (sys === 'ios') { single(['start', port, secret, id, JSON.stringify(args), base]); return true; }
      const code = `import sys; sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'android/app/src/main/python'))}); import run; sys.exit(run.main(${port}, ${JSON.stringify(secret)}, ${JSON.stringify(id)}, ${JSON.stringify(JSON.stringify(args))}, ${JSON.stringify(base)}))`;
      const kid = spawn('python3', ['-c', code], { stdio: ['ignore', 'pipe', 'pipe'] });
      for (const s of [kid.stdout, kid.stderr]) s.on('data', (d) => onLog('python: ' + d));
      kid.on('exit', () => { host.kids.delete(id); host.notify('py.gone', { id }); });
      host.kids.set(id, kid);
      return true;
    },
    'py.stop': ({ id }) => { if (sys === 'ios') { single(['stop', id]); return null; } const k = host.kids.get(id); if (k) k.kill('SIGKILL'); return null; },
  };
  const ready = new Promise((resolve) => { host.up = resolve; });
  const server = net.createServer((s) => {
    const lines = readline.createInterface({ input: s });
    lines.on('error', () => {}); // 主程序被收掉时连接会突然断开
    lines.on('line', async (line) => {
      const m = JSON.parse(line);
      if (m.token) { if (m.token === token) sock = s; else s.destroy(); return; }
      if (m.re) { const w = waiting.get(m.re); waiting.delete(m.re); if (w) w(m.r); return; }
      seen.push({ m: m.m, p: m.p });
      try {
        const fn = handlers[m.m] || own[m.m];
        const r = fn ? await fn(m.p || {}, host) : null;
        if (m.id) write({ re: m.id, r: r === undefined ? null : r });
      } catch (e) { if (m.id) write({ re: m.id, e: e.message }); }
    });
    s.on('error', () => {});
  });
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const boot = { port: server.address().port, token, root, data: host.data, downloads: host.downloads, dark: true, run, os: sys };
      host.child = spawn(node, [...args, path.join(root, 'mobile', 'boot.js')], { env: Object.assign({}, process.env, { EPHEMERA_MOBILE: JSON.stringify(boot), HOME: base }, env), stdio: ['ignore', 'pipe', 'pipe'] });
      for (const s of [host.child.stdout, host.child.stderr]) s.on('data', (d) => onLog(String(d).trimEnd()));
      host.gone = new Promise((r) => host.child.on('exit', (code) => { host.exit = code; r(code); reject(new Error('主程序退出了：' + code)); }));
      host.stop = () => { for (const k of host.kids.values()) k.kill('SIGKILL'); host.child.kill('SIGKILL'); server.close(); return host.gone.then(() => fs.rmSync(base, { recursive: true, force: true })); };
      if (wait) ready.then(() => resolve(host)); else resolve(host);
    });
  });
}

/** 和界面一样地调用主程序：POST /api 发请求，结果从 /events 回来 */
async function client(host) {
  const http = require('http');
  const { port, token } = host.ui;
  const headers = { Cookie: 'jzui=' + token };
  const wait = new Map();
  const events = [];
  let n = 0;
  await new Promise((resolve, reject) => {
    http.get({ port, host: '127.0.0.1', path: '/events', headers }, (res) => {
      let buf = '';
      res.on('error', () => {});
      res.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const part = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = (/^event: (.*)$/m.exec(part) || [])[1];
          const data = (/^data: (.*)$/m.exec(part) || [])[1];
          if (!ev) continue;
          const v = JSON.parse(data);
          if (ev === 'rpc') { const w = wait.get(v.n); wait.delete(v.n); if (w) { if (v.ok) w[0](v.data); else w[1](new Error(v.error)); } } else events.push({ ch: ev, data: v });
        }
      });
      resolve();
    }).on('error', reject);
  });
  const raw = (p, o = {}) => fetch(`http://127.0.0.1:${port}${p}`, o);
  const call = (name, ...args) => new Promise((resolve, reject) => {
    const id = 't' + (++n);
    wait.set(id, [resolve, reject]);
    raw('/api', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'X-JZ': '1' }, headers), body: JSON.stringify({ n: id, name, args }) }).then((r) => { if (!r.ok) reject(new Error('HTTP ' + r.status)); }, (e) => reject(new Error(e.message + '：' + ((e.cause && (e.cause.code || e.cause.message)) || ''))));
  });
  return { call, raw, events, headers };
}

module.exports = { startHost, client };
