'use strict';
// 查域名和读写文件共用这些名额，默认只有 4 个：几个失效的源卡在查域名上，视频分片、海报就全得排队。要在第一次用到之前设
process.env.UV_THREADPOOL_SIZE = '32';
// 手机版（安卓、iPhone）的入口：接好和系统那一侧的连接，把桌面框架换成手机上的实现，然后运行主程序
const Module = require('module');
const net = require('net');
const os = require('os');
const path = require('path');

const BOOT = JSON.parse(process.env.EPHEMERA_MOBILE);
if (BOOT.os && process.platform !== BOOT.os) Object.defineProperty(process, 'platform', { value: BOOT.os }); // 在电脑上测试时
const native = require('./native');

const swap = { electron: path.join(__dirname, 'electron.js'), child_process: path.join(__dirname, 'child_process.js') };
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, parent, ...rest) {
  // 只换主程序自己用的，这个目录里的代码照用原来的
  if (swap[name] && !(parent && parent.filename && parent.filename.startsWith(__dirname + path.sep))) return swap[name];
  return resolve.call(this, name, parent, ...rest);
};

// 新版本的安卓不让程序自己列网卡：由系统那一侧告诉。网络会变，每隔一会儿重新问。iPhone 上 Node 自己列得出来，回的是空
let cards = null;
const own = os.networkInterfaces;
const ask = () => native.call('network', {}).then((r) => { cards = r; }).catch(() => {});
os.networkInterfaces = () => { if (!cards) return own.call(os); ask(); return cards; };

// 程序在后台停久了，系统会收走它开着的端口（iPhone 上很常见）。回到前台时挨个试一下，连不上的在原来的端口上重新打开
const servers = new Map();
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once('listening', () => { const a = this.address(); if (a && a.port) servers.set(this, { host: a.address, port: a.port }); });
  return listen.apply(this, args);
};
const reach = ({ host, port }, ms) => new Promise((resolve) => {
  const s = net.connect({ port, host: /^(0\.0\.0\.0|::)$/.test(host) ? '127.0.0.1' : host });
  const end = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(ms, () => end(null));
  s.on('connect', () => end(true)).on('error', () => end(false));
});
/** 被拒绝就是没了；没有回音可能只是手机正忙，多问两次 */
async function reachable(at) {
  for (const ms of [1500, 2500, 4000]) { const r = await reach(at, ms); if (r !== null) return r; }
  return false;
}
async function resume() {
  for (const [srv, at] of [...servers]) {
    if (!srv.listening) { servers.delete(srv); continue; } // 自己关掉的
    if (await reachable(at)) continue;
    await new Promise((done) => { if (srv.closeAllConnections) srv.closeAllConnections(); srv.close(done); setTimeout(done, 1500); });
    for (let i = 0; i < 10; i++) {
      const ok = await new Promise((r) => { const bad = () => r(false); srv.once('error', bad); srv.listen(at.port, at.host, () => { srv.removeListener('error', bad); r(true); }); });
      if (ok) break;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

(async () => {
  await native.connect(BOOT);
  await ask();
  setInterval(ask, 15000).unref();
  native.on('resume', resume);
  // 自动测试用：装作系统收走了端口和连接
  if (process.env.EPHEMERA_TEST) native.on('test.drop', () => { for (const srv of servers.keys()) { if (srv.closeAllConnections) srv.closeAllConnections(); if (srv._handle) srv._handle.close(); } });
  // 系统要收走程序时，先把没存的存好
  const { app } = require('./electron');
  native.on('save', () => { app.emit('mobile-save'); return true; });
  require(BOOT.run || path.join(BOOT.root, 'src/main/main.js')); // run：测试时换成测试脚本（test/mobile-test.js）
})().catch((e) => { console.error(e); native.notify('alert', { title: '启动失败', text: String((e && e.stack) || e) }); });
