'use strict';
// 手机版测试：在电脑上用 Node 运行手机版的主程序，系统那一侧由 mobile-host.js 代替，隐藏网页用真的浏览器窗口代替。
// 先运行 node scripts/mobile-stage.js，再运行 electron test/mobile-test.js。
// EPHEMERA_NODE 指定用哪个 Node（手机上是 18）；EPHEMERA_OS=android|ios；EPHEMERA_PART=main|engine|ui 只跑一部分
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, session } = require('electron');
const { startHost, client } = require('./mobile-host');

const NODE = process.env.EPHEMERA_NODE || 'node';
const OS = process.env.EPHEMERA_OS || 'android';
// iPhone 不让程序自己生成机器码：Node 用不带编译的方式运行，也就没有 WebAssembly
const ARGS = OS === 'ios' ? ['-r', path.join(__dirname, 'mobile-fetch.js'), '--jitless', '--experimental-vm-modules', '--no-warnings'] : [];
const STAGE = path.join(__dirname, '..', 'mobile', 'build', 'stage');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-certificate-errors');
app.on('window-all-closed', () => {});

/** 和 Pages.java 做同样的事：开一个看不见的网页，它的每个请求都先问主程序 */
function pages() {
  const open = new Map();
  let rid = 0;
  return {
    async 'page.open'({ id, url, ua, headers }, host) {
      const ses = session.fromPartition('hidden');
      const w = new BrowserWindow({ show: false, width: 1024, height: 640, webPreferences: { session: ses } });
      open.set(id, w);
      w.webContents.setAudioMuted(true);
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      const say = (name, error) => host.notify('page.event', { id, name, error });
      ses.webRequest.onBeforeSendHeaders(async (d, cb) => {
        const page = [...open].find(([, x]) => !x.isDestroyed() && x.webContents.id === d.webContentsId);
        if (!page || !/^http/.test(d.url)) return cb({});
        const main = d.resourceType === 'mainFrame';
        const h = Object.assign({}, d.requestHeaders);
        if (main || d.resourceType === 'subFrame') h.Accept = 'text/html,*/*'; // 系统的网页组件给的请求头里带着 Accept
        const r = await host.ask('page.request', { id: page[0], rid: ++rid, url: d.url, main, headers: h, ua });
        cb({ cancel: !!(r && r.cancel) });
      });
      w.webContents.on('dom-ready', () => say('dom-ready'));
      w.webContents.on('did-finish-load', () => say('loaded'));
      w.webContents.on('did-fail-load', (_e, _c, desc, _u, main) => { if (main) say('failed', desc); });
      const o = { userAgent: ua || undefined, extraHeaders: Object.entries(headers || {}).filter(([k]) => !/^referer$/i.test(k)).map(([k, v]) => `${k}: ${v}`).join('\n') };
      if (headers && headers.Referer) o.httpReferrer = headers.Referer;
      w.loadURL(url, o).catch(() => {});
      return null;
    },
    'page.eval': ({ id, code }) => { const w = open.get(id); return w && !w.isDestroyed() ? w.webContents.executeJavaScript(code, true).then((v) => JSON.stringify(v === undefined ? null : v)).catch(() => 'null') : null; },
    'page.close': ({ id }) => { const w = open.get(id); open.delete(id); if (w && !w.isDestroyed()) w.destroy(); return null; },
    cookie: ({ url, name, value, path: p }) => session.fromPartition('hidden').cookies.set({ url, name, value, path: p }).then(() => true),
  };
}

/** 主程序的接口测试（main-test.js）原样在手机版的主程序里跑一遍 */
async function mainPart() {
  console.log(`# 接口测试，在手机版（${OS}）的主程序里运行`);
  let text = '';
  let quit;
  const done = new Promise((r) => { quit = r; });
  const host = await startHost({
    node: NODE, root: STAGE, os: OS, args: ARGS, run: path.join(__dirname, 'main-test.js'), env: { EPHEMERA_APP: STAGE },
    handlers: Object.assign(pages(), { quit: () => quit(), ready: () => null }),
    onLog: (l) => { text += l + '\n'; if (process.env.EPHEMERA_VERBOSE) console.log(l); else for (const x of l.split('\n')) if (/^\s*[✓✗#]|异常|^\s+at |全部通过|失败/.test(x)) console.log(x); },
    wait: false,
  });
  await Promise.race([done, host.gone, sleep(600000)]);
  await sleep(300);
  await host.stop(); // 等它真的退了，端口才空出来给下一段用
  ok(/全部通过/.test(text), '接口测试全部通过');
}

/** 各类源、嗅探、Python 挨个跑一遍（和 android-check.js、ios-check.js 用的是同一份） */
async function enginePart() {
  process.env.MOCK_PORT = '18080';
  require('./mock-server');
  const host = await startHost({ node: NODE, root: STAGE, os: OS, args: ARGS, env: require('./mobile-ui').ENV, handlers: pages(), onLog: (l) => { if (process.env.EPHEMERA_VERBOSE) console.log(l); } });
  try { await require('./mobile-engine')({ c: await client(host), ok, put: async (f) => f }); } finally { await host.stop(); }
}

process.on('uncaughtException', (e) => { console.log('  ✗ 异常 ' + e.stack); app.exit(1); }); // 不弹窗口等人点

app.whenReady().then(async () => {
  const only = process.env.EPHEMERA_PART;
  try {
    if (!only || only === 'main') await mainPart();
    if (!only || only === 'engine') await enginePart();
    if (!only || only === 'ui') await require('./mobile-ui').desktop({ startHost, client, pages, ok, sleep, NODE, STAGE, OS, ARGS });
  } catch (e) { failed++; console.log('  ✗ 异常 ' + e.stack); }
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  app.exit(failed ? 1 : 0);
});
