'use strict';
// 主程序用到的那一部分桌面框架接口，换成手机上的实现。主程序的代码和电脑版是同一份。
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const native = require('./native');
const ui = require('./ui-server');

const BOOT = JSON.parse(process.env.EPHEMERA_MOBILE || '{}');
const noop = () => {};

// ---------- 程序本身 ----------
const app = new EventEmitter();
let quitting = false;
let relaunch = false;
function leave() {
  if (quitting) return;
  quitting = true;
  app.emit('before-quit');
  app.emit('will-quit');
  native.notify(relaunch ? 'restart' : 'quit');
}
Object.assign(app, {
  isPackaged: true,
  commandLine: { appendSwitch: noop },
  whenReady: () => Promise.resolve(),
  getPath: (n) => (n === 'downloads' ? BOOT.downloads : BOOT.data),
  setPath: noop, setName: noop, setAppLogsPath: noop, disableHardwareAcceleration: noop, configureHostResolver: noop, setLoginItemSettings: noop,
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunch = true; },
  quit: leave,
  exit: leave,
});

// ---------- 嗅探用的隐藏网页 ----------
class Session {
  constructor(name) {
    this.name = name;
    this.before = null;
    this.after = null;
    this.webRequest = { onBeforeSendHeaders: (_f, fn) => { this.before = fn; }, onHeadersReceived: (_f, fn) => { this.after = fn; } };
    this.cookies = { set: (c) => native.call('cookie', { url: c.url, name: c.name, value: c.value, path: c.path || '/' }) };
  }
  setPermissionRequestHandler() {}
  setProxy(rules) { return native.call('proxy', rules).catch(noop); }
  // 返回和桌面版一样的写法：DIRECT、PROXY 主机:端口、SOCKS5 主机:端口
  resolveProxy(url) { return native.call('proxyFor', { url }).catch(() => 'DIRECT'); }
  clearCache() { return native.call('cache.clear', {}); }
  getCacheSize() { return native.call('cache.size', {}); }
}
const parts = new Map();
const session = {
  fromPartition: (n) => { if (!parts.has(n)) parts.set(n, new Session(n)); return parts.get(n); },
  defaultSession: new Session(''),
};

const pages = new Map();
let pageSeq = 0;
// 这些一看后缀就知道不是视频，不用去问它的类型
const PLAIN = /\.(js|mjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|json|html?|php|txt|xml|map|wasm)$/i;

class HiddenPage extends EventEmitter {
  constructor(opts) {
    super();
    this.id = ++pageSeq;
    this.ses = opts.webPreferences.session;
    this.gone = false;
    this.asked = new Set();
    const wc = new EventEmitter();
    Object.assign(wc, {
      id: this.id,
      setAudioMuted: noop,
      setWindowOpenHandler: noop,
      executeJavaScript: (code) => native.call('page.eval', { id: this.id, code }).catch(() => null),
    });
    this.webContents = wc;
    pages.set(this.id, this);
  }
  loadURL(url, o = {}) {
    const headers = {};
    if (o.httpReferrer) headers.Referer = o.httpReferrer;
    for (const line of String(o.extraHeaders || '').split('\n')) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
    return new Promise((resolve, reject) => { this.wait = { resolve, reject }; native.call('page.open', { id: this.id, url, ua: o.userAgent || '', headers }).catch(reject); });
  }
  isDestroyed() { return this.gone; }
  destroy() { if (this.gone) return; this.gone = true; pages.delete(this.id); native.notify('page.close', { id: this.id }); }

  /** 隐藏网页要发一个请求：问主程序放不放行 */
  ask(r) {
    const type = r.main ? 'mainFrame' : /text\/html/.test(r.headers.Accept || '') ? 'subFrame' : 'other';
    const details = { id: r.rid, webContentsId: this.id, url: r.url, resourceType: type, requestHeaders: Object.assign({}, r.headers) };
    if (!details.requestHeaders['User-Agent'] && r.ua) details.requestHeaders['User-Agent'] = r.ua;
    if (r.cookie && !details.requestHeaders.Cookie) details.requestHeaders.Cookie = r.cookie;
    if (!this.ses.before) return { cancel: false };
    return new Promise((resolve) => {
      this.ses.before(details, (o) => { const cancel = !!(o && o.cancel); resolve({ cancel }); if (!cancel && type === 'other') this.peek(details); });
    });
  }

  /** 系统的网页组件不告诉回应头：地址看不出是什么的，自己取开头一点看看它的类型 */
  async peek(d) {
    if (!this.ses.after || this.asked.size >= 16) return;
    let u;
    try { u = new URL(d.url); } catch { return; }
    if (!/^https?:$/.test(u.protocol) || PLAIN.test(u.pathname)) return;
    const key = u.origin + u.pathname;
    if (this.asked.has(key)) return;
    this.asked.add(key);
    try {
      const http = require(path.join(BOOT.root, 'src/main/http.js'));
      const ac = new AbortController();
      const r = await http.stream(d.url, { headers: Object.assign({}, d.requestHeaders, { Range: 'bytes=0-1' }), timeout: 8000, signal: ac.signal });
      const headers = r.headers;
      ac.abort();
      if (r.res) r.res.destroy();
      if (!this.gone) this.ses.after(Object.assign({}, d, { responseHeaders: headers }), noop);
    } catch { /* 问不到就算了，它自己的请求照常在走 */ }
  }
}
native.on('page.request', (r) => { const p = pages.get(r.id); return p ? p.ask(r) : { cancel: true }; });
native.on('page.event', ({ id, name, error }) => {
  const p = pages.get(id);
  if (!p) return;
  if (name === 'dom-ready') p.webContents.emit('dom-ready');
  else if (name === 'loaded') { p.webContents.emit('did-finish-load'); if (p.wait) p.wait.resolve(); } else if (name === 'failed') { if (p.wait) p.wait.reject(new Error(error)); } else if (name === 'gone') p.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
});

// ---------- 主窗口 ----------
let main = null;
const invokers = new Map();
let zoom = 1;
const alive = { lan: false, download: false, cast: false, awake: false };
/** 有事要在后台接着做的（局域网联动、下载、投屏）：让系统留着程序 */
function keep(k, on) {
  if (alive[k] === !!on) return;
  alive[k] = !!on;
  native.notify('alive', { on: Object.values(alive).some(Boolean), why: alive.download ? '正在下载' : alive.lan ? '局域网联动已开启' : alive.cast ? '正在投屏' : '' });
}
const downloading = new Set();

class MainWindow extends EventEmitter {
  constructor() {
    super();
    main = this;
    const wc = new EventEmitter();
    Object.assign(wc, {
      send: (ch, data) => {
        if (ch === 'lan:changed') keep('lan', data && data.running);
        if (ch === 'download:update' && data) { if (data.state === 'running') downloading.add(data.id); else downloading.delete(data.id); keep('download', downloading.size > 0); }
        ui.push(ch, data);
      },
      setZoomFactor: (z) => { if (z === zoom) return; zoom = z; ui.push('zoom', z); },
      setAudioMuted: noop, setWindowOpenHandler: noop, openDevTools: noop,
      reload: () => native.notify('ui.reload'),
      session: session.defaultSession,
    });
    this.webContents = wc;
  }
  async loadFile(file) {
    const page = fs.readFileSync(path.join(__dirname, 'page.js'), 'utf8');
    const at = await ui.start({
      dist: path.dirname(file),
      script: () => page.replace('__BOOT__', JSON.stringify({ zoom, os: BOOT.os || 'android' })),
      boot: async () => { const fn = invokers.get('api'); return { lib: await fn({}, 'lib.summary'), settings: await fn({}, 'settings.get') }; },
      invoke: async (name, args) => {
        if (name === 'ui.eval' && process.env.EPHEMERA_TEST) return native.call('ui.eval', { code: args[0] }, 60000); // 自动测试用
        const fn = invokers.get('api');
        const r = await fn({}, name, ...args);
        if (name === 'cast.play') keep('cast', true);
        if (name === 'cast.control' && args[1] === 'stop') keep('cast', false);
        return r;
      },
    });
    process.env.EPHEMERA_UI_ORIGIN = new URL(at.url).origin;
    this.emit('ready-to-show');
    native.notify('ready', at);
  }
  setTitleBarOverlay(o) { native.notify('bars', { light: o.symbolColor !== '#ffffff' }); }
  close() { leave(); }
  isDestroyed() { return false; }
  isVisible() { return true; }
  isMinimized() { return false; }
  isMaximized() { return false; }
  isFullScreen() { return false; }
}
for (const k of ['show', 'hide', 'focus', 'restore', 'minimize', 'maximize', 'unmaximize']) MainWindow.prototype[k] = noop;

function BrowserWindow(opts) { return opts.webPreferences && opts.webPreferences.session ? new HiddenPage(opts) : new MainWindow(); }

// ---------- 其余 ----------
const MIME = { json: 'application/json', js: '*/*', py: '*/*', txt: 'text/*', m3u: '*/*', m3u8: '*/*' };
const dialog = {
  async showOpenDialog(_w, o = {}) {
    const props = o.properties || [];
    const list = await native.call('pick', { dir: props.includes('openDirectory'), many: props.includes('multiSelections'), mime: ((o.filters || [])[0] || {}).extensions === undefined ? '*/*' : MIME[o.filters[0].extensions[0]] && o.filters[0].extensions.length === 1 ? MIME[o.filters[0].extensions[0]] : '*/*' }, 0);
    return { canceled: !list || !list.length, filePaths: list || [] };
  },
  // 导出的备份直接放进系统的「下载」里
  async showSaveDialog(_w, o = {}) {
    const dir = BOOT.os === 'ios' ? BOOT.downloads : path.join(BOOT.downloads, '浮生缀影录');
    await native.call('storage', {}, 0);
    fs.mkdirSync(dir, { recursive: true });
    return { canceled: false, filePath: path.join(dir, path.basename(o.defaultPath || 'backup.json')) };
  },
  showErrorBox: (title, text) => native.notify('alert', { title, text }),
};

let theme = 'system';
const nativeTheme = {
  get themeSource() { return theme; },
  set themeSource(v) { theme = v; native.notify('theme', { mode: v }); },
  get shouldUseDarkColors() { return theme === 'dark' || (theme === 'system' && !!BOOT.dark); },
};

let blocker = 0;
class Tray extends EventEmitter { setToolTip() {} setContextMenu() {} destroy() {} }
const image = { resize: () => image };
const DISPLAY = { workArea: { x: 0, y: 0, width: 1280, height: 800 } };

module.exports = {
  app, BrowserWindow, session, dialog, nativeTheme, Tray,
  ipcMain: { handle: (ch, fn) => invokers.set(ch, fn) },
  shell: {
    openExternal: (url) => native.call('open', { url }),
    openPath: () => Promise.resolve(''),
    showItemInFolder: (file) => native.notify('open.file', { file }),
    openVideo: (o) => native.call('open.video', o),
  },
  clipboard: { writeText: (text) => native.notify('copy', { text }) },
  Menu: { setApplicationMenu: noop, buildFromTemplate: () => ({}) },
  globalShortcut: { register: noop, unregisterAll: noop },
  nativeImage: { createFromPath: () => image },
  powerSaveBlocker: { start: () => { keep('awake', true); return ++blocker; }, stop: () => keep('awake', false) },
  screen: { getAllDisplays: () => [DISPLAY], getPrimaryDisplay: () => DISPLAY },
  _keep: keep,
};
