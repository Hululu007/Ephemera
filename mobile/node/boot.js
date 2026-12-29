'use strict';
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

// iPhone 上程序在后台停久了，系统会收走它开着的端口。回到前台时挨个试一下，连不上的在原来的端口上重新打开
const servers = new Map();
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once('listening', () => { const a = this.address(); if (a && a.port) servers.set(this, { host: a.address, port: a.port }); });
  return listen.apply(this, args);
};
const reachable = ({ host, port }) => new Promise((resolve) => {
  const s = net.connect({ port, host: /^(0\.0\.0\.0|::)$/.test(host) ? '127.0.0.1' : host });
  const end = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(1500, () => end(false));
  s.on('connect', () => end(true)).on('error', () => end(false));
});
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
  // 系统要收走程序时，先把没存的存好
  const { app } = require('./electron');
  native.on('save', () => { app.emit('mobile-save'); return true; });
  require(BOOT.run || path.join(BOOT.root, 'src/main/main.js')); // run：测试时换成测试脚本（test/mobile-test.js）
})().catch((e) => { console.error(e); native.notify('alert', { title: '启动失败', text: String((e && e.stack) || e) }); });
