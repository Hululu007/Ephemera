'use strict';
// 浮生缀影录 - 主进程入口
// 编译缓存：第二次启动起不用重新编译脚本
try { require('node:module').enableCompileCache(); } catch { /* 老版本没有这个接口 */ }
// 查域名和读写文件共用这些名额，默认只有 4 个：几个失效的源卡在查域名上，视频分片、海报就全得排队。要在第一次用到之前设
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '32';
const { app, BrowserWindow, ipcMain, shell, Menu, dialog, clipboard, session, nativeTheme, globalShortcut, Tray, nativeImage, powerSaveBlocker, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

const store = require('./store');
const http = require('./http');
const configLoader = require('./config');
const library = require('./library');
const sites = require('./sites');
const proxy = require('./proxy');
const sniffer = require('./sniffer');
const player = require('./player');
const live = require('./live');
const rec = require('./rec');
const sync = require('./sync');
const download = require('./download');
const lab = require('./lab');
const deployer = require('./deploy');
const catalog = require('./catalog');
const cast = require('./cast');
const museum = require('./museum');
const posters = require('./posters');
const log = require('./log');
const { SpiderManager } = require('./spider/manager');
const { PyManager, detectPython, pipInstall } = require('./spider/py');
const { pool, withTimeout } = require('./util');

const ROOT = path.join(__dirname, '..', '..');
// 打包后 resources 目录在 asar 外面（Python 和爬虫线程要按普通文件读它）
const RES = path.join(ROOT, 'resources').replace('app.asar', 'app.asar.unpacked');
const PKG = require(path.join(ROOT, 'package.json'));
const APP_NAME = '浮生缀影录';
const MOBILE = /^(android|ios)$/.test(process.platform);

// 数据都存在项目文件夹的 data 里（见 datadir.js），浏览器内核的缓存、本地存储也放进去，不往系统别的地方写
const datadir = require('./datadir');
const fg = require('./fg');
const lan = require('./lan');
const WHERE = datadir.resolve(app, ROOT);
if (WHERE.local) { app.setPath('userData', path.join(WHERE.dir, 'chromium')); try { app.setPath('sessionData', path.join(WHERE.dir, 'chromium')); app.setPath('crashDumps', path.join(WHERE.dir, 'chromium', 'Crashpad')); app.setAppLogsPath(path.join(WHERE.dir, 'chromium', 'logs')); } catch { /* 旧内核没有这些路径就算了 */ } datadir.tidy(WHERE); app.whenReady().then(() => datadir.tidy(WHERE)); }
store.init(WHERE.dir);
if (WHERE.moved) log.info('数据', `以前存在系统目录里的数据已经${WHERE.moved === 'moved' ? '搬' : '复制'}到 ${WHERE.dir}`);
app.setName(APP_NAME);
if (!store.settings().hardwareAcceleration) app.disableHardwareAcceleration();
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// 界面内核自己的网页缓存封顶 80 MB、媒体缓存 64 MB
app.commandLine.appendSwitch('disk-cache-size', String(80 * 1024 * 1024));
app.commandLine.appendSwitch('media-cache-size', String(64 * 1024 * 1024));
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');
if (process.env.EPHEMERA_NO_SANDBOX) app.commandLine.appendSwitch('no-sandbox');

let win = null;
let tray = null;
let cfg = library.runtime();
let jsMgr = null;
let pyMgr = null;
let quitting = false;
const lastSpiderKey = { js: '', py: '' };
const searches = new Map();
const playCache = new Map();
const taps = new Set(); // 测试用：旁听发给界面的事件
let lanAwake = null; // 有手机连着时挡住系统休眠用的编号
const send = (ch, data) => { for (const fn of taps) fn(ch, data); if (win && !win.isDestroyed()) win.webContents.send(ch, data); lan.broadcast(ch, data); };

// ---------------- 源库 ----------------
const ADULT = /伦理|理论|福利|情色|成人|写真|三级|里番|激情|午夜|18\+|🔞/;
// 成人站整个是成人内容的源（Animeko 规则里标成成人的）：「内容过滤」开着时搜索、找片源都不用它
const { isAdultSite } = require('./sites/animeko');

function summary() {
  const s = store.settings();
  const visible = cfg.sites.filter((x) => !x.hide);
  return {
    notice: cfg.notice,
    sites: visible.map((x) => ({ key: x.key, name: x.name, kind: x.kind, supported: x.supported, searchable: x.searchable, group: x.group || '', style: x.style, api: x.api })),
    groups: [...new Set(visible.map((x) => x.group || '').filter(Boolean))],
    parses: player.parsesOf(cfg).map((p) => ({ name: p.name, type: p.type })),
    lives: cfg.lives.map((l) => ({ id: l.id, name: l.name })),
    homeSite: s.homeSite, parseName: s.parseName, stats: Object.assign(library.stats(), { bad: Object.values(siteHealth()).filter((h) => h.ok === false).length }),
  };
}

// 每个源眼下通不通：后台更新片库时的结果，和人手动点「检测」的结果，哪个新用哪个
const checks = new Map();
function siteHealth() {
  const out = catalog.health();
  const on = new Set(cfg.sites.filter((x) => x.supported && !x.hide).map((x) => x.key));
  for (const [k, c] of checks) { if (!on.has(k)) continue; if (!out[k] || c.t >= out[k].t) out[k] = c; }
  for (const k of Object.keys(out)) if (!on.has(k)) delete out[k];
  return out;
}
let droppedJar = 0; // 这一回整理源库时自动清掉了几个跑不了的源（给界面报一声用）

// soft：后台自动更新引起的。没变的脚本源接着跑，正在放的、正在搜的不受影响；人自己改了源才全部重新来
function rebuild(notify = true, soft = false) {
  // 电脑上跑不了的源（安卓 Jar 等）默认直接清掉，设置里可以关
  droppedJar = store.settings().autoDropJar !== false ? library.dropUnsupported() : 0;
  cfg = library.runtime();
  http.setHostRules(cfg.headers, cfg.hosts);
  if (jsMgr) jsMgr.reset(soft ? cfg.sites : null);
  if (pyMgr) pyMgr.reset(soft ? cfg.sites : null);
  sites.clearCache();
  live.clear();
  playCache.clear();
  const s = store.settings();
  if (!cfg.sites.find((x) => x.key === s.homeSite && x.supported)) {
    const first = cfg.sites.find((x) => x.supported && !x.hide && x.kind !== 'animeko'); // Animeko 的源只能搜，不能当首页
    store.setSettings({ homeSite: first ? first.key : '' });
  }
  const names = player.parsesOf(cfg).map((p) => p.name);
  if (names.length && !names.includes(store.settings().parseName)) store.setSettings({ parseName: names[0] });
  if (notify) send('lib:changed', summary());
  catalog.libraryChanged();
}

const PUSH_SITE = { key: 'push_agent', name: '链接播放', type: 99, kind: 'push', supported: true, api: '', ext: '', header: {}, categories: [], timeout: 0, playUrl: '', click: '', searchable: false };

function siteOf(key) {
  if (key === 'push_agent') return PUSH_SITE;
  const s = cfg.sites.find((x) => x.key === key);
  if (!s) throw new Error(cfg.sites.length ? '找不到站点：' + key : '还没有影视源，请先到「设置 → 数据」导入配置');
  return s;
}

function pics(list) {
  for (const v of list || []) v.pic = proxy.imageUrl(v.vod_pic);
  return list;
}

function filterAdult(result) {
  if (!store.settings().contentFilter) return result;
  if (result.class) result.class = result.class.filter((c) => !ADULT.test(c.type_name));
  if (result.list) result.list = result.list.filter((v) => !ADULT.test(v.type_name || ''));
  return result;
}

/** 没有另外指定的话，下载的视频也放在数据文件夹里 */
const defaultDownloadDir = () => (WHERE.local ? path.join(store.dataDir, 'downloads') : process.platform === 'ios' ? app.getPath('downloads') : path.join(app.getPath('downloads'), APP_NAME)); // iPhone 上「文件」里本来就有一个以程序名命名的文件夹

/** 首页两栏和博物馆第一屏的海报先取回来放在本机：界面要的时候直接就有（隔一阵最多做一次） */
let warmTimer = null;
function warmPosters() {
  if (warmTimer) return;
  warmTimer = setTimeout(() => {
    warmTimer = null;
    try {
      const r = museum.rails();
      const list = r.fresh.concat(r.hot, museum.query({ size: 60, peek: true }).list).map((v) => { const s = proxy.splitAtHeaders(v.pic ? v.pic + '@Referer=' + v.referer : ''); return [s.url, s.headers]; });
      posters.warm(list).catch(() => {});
    } catch (e) { log.warn('海报', e.message); }
  }, 5000);
  if (warmTimer.unref) warmTimer.unref();
}

/** 资料库里的一条 → 界面用的样子；顺手到片库里对一下能不能播 */
function museumView(v) {
  const hit = catalog.find({ name: v.name, year: v.year, type: v.type });
  return { id: v.id, vod_name: v.name, vod_year: v.year, vod_area: v.area, type: v.type, genres: v.genres, rate: v.rate, cast: v.cast, eps: v.eps, date: v.date, fresh: v.fresh, pic: proxy.imageUrl(v.pic ? v.pic + '@Referer=' + v.referer : ''), cid: hit ? hit.id : '', sites: hit ? hit.sites : 0 };
}

// ---------------- 搜索 ----------------
async function startSearch(wd, token, opts = {}) {
  const s = store.settings();
  const state = { stop: false };
  searches.set(token, state);
  store.addSearch(wd);
  const mode = opts.mode || s.searchMode || 'all';
  const cur = cfg.sites.find((x) => x.key === opts.siteKey);
  // 眼下连不上的源不去搜（每个都要白等一个超时）；指定只搜某个站的时候照搜
  let list = cfg.sites.filter((x) => x.supported && x.searchable && !x.hide && !catalog.failing(x.key) && !(s.contentFilter && isAdultSite(x)));
  if (mode === 'site' && cur) list = [cur];
  else if (mode === 'group' && cur) list = list.filter((x) => (x.group || '') === (cur.group || ''));
  const fast = list.filter((x) => x.kind !== 'js' && x.kind !== 'py');
  const slow = list.filter((x) => x.kind === 'js' || x.kind === 'py');
  let done = 0;
  const total = list.length;
  const run = async (site) => {
    if (state.stop) return;
    await fg.calm(2); // 手机上点开一部在放：剩下的先不搜，放完接着搜
    if (state.stop) return;
    try {
      const r = filterAdult(await withTimeout(sites.searchContent(site, wd, false, 1), (site.timeout || s.timeout || 15) * 1000 + 8000, '搜索超时'));
      if (r.list.length) catalog.absorb(site.key, r.list);
      r.list = r.list.filter((v) => !catalog.isShort(site.key, v.vod_id)); // 短剧不收录，搜索里也不出现
      if (!state.stop && r.list.length) send('search:result', { token, siteKey: site.key, siteName: site.name, list: pics(r.list) });
    } catch (e) {
      log.warn('搜索', `${site.name}: ${e.message}`);
    } finally {
      done++;
      send('search:progress', { token, done, total });
    }
  };
  await Promise.all([pool(fast, Math.max(4, s.searchConcurrency * 2), run), pool(slow, Math.max(2, Math.min(4, s.searchConcurrency)), run)]);
  searches.delete(token);
  send('search:done', { token });
}

// ---------------- 播放 ----------------
async function resolvePlay({ siteKey, flag, id, parseName, skip }) {
  const site = siteOf(siteKey);
  const s = store.settings();
  const key = [siteKey, flag, id, parseName || s.parseName, (skip || []).join(',')].join('|');
  const hit = playCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.promise;
  const promise = (async () => {
    const r = await withTimeout(player.resolvePlay({ site, cfg, settings: s }, { flag, id, parseName: parseName || s.parseName, skip }), (s.playTimeout || 30) * 1000 + 15000, '解析超时');
    const p = await player.playable(r.url, r.headers, siteKey);
    return Object.assign(p, { from: r.from, qualities: r.qualities, subs: r.subs, weak: !!r.weak, pk: r.pk || '', clip: player.CLIP });
  })();
  playCache.set(key, { promise, exp: Date.now() + 5 * 60000 });
  promise.catch(() => playCache.delete(key));
  if (playCache.size > 60) playCache.delete(playCache.keys().next().value);
  return promise;
}

function openExternal({ src, url, title }) {
  // 手机上弹出系统的「用哪个应用打开」。iPhone 切到别的应用后自己会停下来，转发不了，给的是原来的地址
  if (MOBILE) return shell.openVideo({ src: process.platform === 'ios' && url ? url : src, title: title || '' });
  const p = (store.settings().externalPlayer || '').trim();
  if (!p) throw new Error('还没有设置外部播放器，请到「设置 → 播放」选择 PotPlayer、VLC、mpv 或 IINA');
  let child;
  if (process.platform === 'darwin' && p.endsWith('.app')) child = spawn('open', ['-a', p, src], { detached: true, stdio: 'ignore' });
  else {
    const args = [src];
    if (/mpv/i.test(path.basename(p)) && title) args.push('--force-media-title=' + title);
    child = spawn(p, args, { detached: true, stdio: 'ignore' });
  }
  child.on('error', (e) => log.error('外部播放器', e.message));
  child.unref();
  return true;
}

// ---------------- 数据导入导出 ----------------
function exportPayload() {
  // 局域网联动的校验码只属于这台电脑，不跟着导出、备份走
  const settings = Object.assign({}, store.settings(), { windowBounds: null });
  delete settings.lan;
  return {
    app: 'ephemera', version: PKG.version, time: Date.now(),
    library: library.data(), settings,
    history: store.historyList(), favorites: store.favorites(), searches: store.searchHistory(),
  };
}

function importPayload(p, mode) {
  if (!p || !['ephemera', 'jiuzhou'].includes(p.app)) throw new Error('不是浮生缀影录的备份文件');
  if (p.library) {
    if (mode === 'append') {
      const d = library.data();
      const merge = (a, b, k) => { const seen = new Set(a.map((x) => x[k])); for (const x of b || []) if (!seen.has(x[k])) a.push(x); };
      merge(d.sites, p.library.sites, 'key');
      merge(d.parses, p.library.parses, 'id');
      merge(d.lives, p.library.lives, 'id');
      library.replaceAll(d);
    } else library.replaceAll(p.library);
  }
  if (p.settings && mode !== 'append') store.setSettings(Object.assign({}, p.settings, { windowBounds: store.settings().windowBounds, lan: store.settings().lan }));
  if (Array.isArray(p.history) && mode !== 'append') store.save('history', p.history);
  if (Array.isArray(p.favorites) && mode !== 'append') store.save('favorites', p.favorites);
  rebuild();
  applySystem();
}

// ---------------- 系统集成 ----------------
function applyNetwork() {
  const s = store.settings();
  http.setProxy(s.proxy, async (url) => http.pacToUrl(await session.defaultSession.resolveProxy(url)));
  http.setDoh(s.dns);
  const rules = s.proxy.type === 'custom' && s.proxy.url
    ? { mode: 'fixed_servers', proxyRules: s.proxy.url, proxyBypassRules: ['<local>', ...(s.proxy.bypass || '').split(/[,;\s]+/).filter(Boolean)].join(',') }
    : s.proxy.type === 'direct' ? { mode: 'direct' } : { mode: 'system' };
  for (const ses of [session.defaultSession, session.fromPartition('sniffer')]) ses.setProxy(rules).catch(() => {});
  try {
    if (/^https:\/\//.test(s.dns || '')) app.configureHostResolver({ secureDnsMode: 'automatic', secureDnsServers: [s.dns] });
    else app.configureHostResolver({ secureDnsMode: 'off' });
  } catch { /* 忽略 */ }
  sniffer.setUA(s.ua);
}

function toggleBoss() {
  if (!win) return;
  if (win.isVisible()) { win.webContents.setAudioMuted(true); send('boss:hide'); win.hide(); } else { win.show(); win.webContents.setAudioMuted(false); }
}

function applySystem() {
  const s = store.settings();
  nativeTheme.themeSource = s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system';
  if (win) win.webContents.setZoomFactor(Math.min(1.5, Math.max(0.8, Number(s.zoom) || 1)));
  globalShortcut.unregisterAll();
  if (s.bossKey) { try { globalShortcut.register(s.bossKey, toggleBoss); } catch (e) { log.warn('系统', '老板键注册失败：' + e.message); } }
  if (app.isPackaged) { try { app.setLoginItemSettings({ openAtLogin: !!s.autoLaunch }); } catch { /* 忽略 */ } }
  if (s.tray && !tray) createTray();
  if (!s.tray && tray) { tray.destroy(); tray = null; }
}

function createTray() {
  try {
    const img = nativeImage.createFromPath(path.join(ROOT, 'build', 'tray.png')).resize({ width: 18, height: 18 });
    tray = new Tray(img);
    tray.setToolTip(APP_NAME);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '打开 ' + APP_NAME, click: () => { if (win) { win.show(); win.focus(); } } },
      { label: '打开数据文件夹', click: () => shell.openPath(store.dataDir) },
      { type: 'separator' },
      { label: '退出', click: () => { quitting = true; app.quit(); } },
    ]));
    tray.on('click', () => { if (win) { win.show(); win.focus(); } });
  } catch (e) { log.warn('系统', '托盘创建失败：' + e.message); }
}

function labSite({ kind, api, ext }) {
  const key = '__lab_' + crypto.createHash('md5').update([kind, api, ext].join('|')).digest('hex').slice(0, 10);
  return configLoader.normalizeSite({ key, name: '调试源', kind: kind || 'auto', type: { cms: 1, remote: 4, catvod: 4, drpy0: 4 }[kind] ?? 3, api: api || '', ext: ext || '', searchable: 1 }, 0);
}

// ---------------- IPC 接口 ----------------
const api = {
  // 源库
  'lib.summary': () => { catalog.warm(); return summary(); },
  'lib.import': async (url, opts) => {
    const r = await library.importConfig(String(url || '').trim(), opts || {});
    if (r.kind === 'config') { rebuild(); r.summary = summary(); }
    return r;
  },
  'lib.list': (kind) => library.list(kind),
  'lib.save': (kind, item) => { const r = library.save(kind, item); rebuild(); return r; },
  'lib.remove': (kind, ids) => { library.remove(kind, ids); rebuild(); return true; },
  'lib.enable': (kind, ids, enabled) => { library.setEnabled(kind, ids, enabled); rebuild(); return true; },
  'lib.clear': (kinds) => { library.clear(kinds); rebuild(); return true; },
  'lib.origins': () => library.data().origins || [],
  // 每个源眼下通不通（按源的标识），和失效的一共几个
  'lib.health': () => { const h = siteHealth(); return { sites: h, bad: Object.values(h).filter((x) => x.ok === false).length }; },
  // 文件夹：源管理里收纳用的（只是归类，不影响源怎么用，所以不用重建运行时）
  'lib.folders': () => library.folders(),
  'lib.folderAdd': (name) => { library.addFolder(name); return library.folders(); },
  'lib.folderRename': (from, to) => { library.renameFolder(from, to); return library.folders(); },
  'lib.folderRemove': (name) => ({ moved: library.removeFolder(name), folders: library.folders() }),
  'lib.move': (kind, ids, folder) => library.moveTo(kind, ids || [], folder),
  // 自动部署：链接或本地文件 → 判断类型 → 加进源库 → 检测能不能用
  'lib.deploy': async (input, opts) => {
    const r = await deployer.deploy(input, opts || {});
    if (r.kind !== 'depot') { rebuild(); if (droppedJar) { r.dropped = (r.dropped || 0) + droppedJar; r.message += `；${droppedJar} 个安卓 Jar 源${MOBILE ? '这台设备' : '电脑'}上跑不了，已自动清除`; } }
    if (r.kind === 'site' && !r.existed && r.item.supported !== false) {
      r.check = await api['lib.check'](r.item.id);
      if (!r.check.ok) r.message += `，但检测没通过：${r.check.msg}`;
    }
    r.summary = summary();
    return r;
  },
  'lib.check': async (id) => {
    const site = library.list('site').find((x) => x.id === id);
    if (!site) throw new Error('找不到站点');
    const t = Date.now();
    try {
      // Animeko 的源只能搜、没有首页：试着搜一次，连得上、读得出来就算能用
      if (site.kind === 'animeko') {
        const r = await withTimeout(sites.searchContent(site, '海贼王', false, 1), 20000, '超时');
        const res = { ok: true, ms: Date.now() - t, msg: `能搜，试搜到 ${r.list.length} 部`, t: Date.now() };
        checks.set(site.key, res);
        return res;
      }
      const r = await withTimeout(sites.homeContent(site), 20000, '超时');
      const res = { ok: r.class.length > 0 || r.list.length > 0, ms: Date.now() - t, msg: `${r.class.length} 个分类`, t: Date.now() };
      checks.set(site.key, res);
      return res;
    } catch (e) { const res = { ok: false, ms: Date.now() - t, msg: e.message, t: Date.now() }; checks.set(site.key, res); return res; }
  },
  'lib.pickDir': async () => {
    const r = await dialog.showOpenDialog(win, { title: '选择要扫描的文件夹', properties: ['openDirectory'] });
    return r.canceled ? '' : r.filePaths[0];
  },
  'lib.pickFile': async () => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: '源文件', extensions: ['json', 'js', 'py', 'txt', 'm3u', 'm3u8'] }, { name: '全部', extensions: ['*'] }], properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  },
  'data.export': async () => {
    const r = await dialog.showSaveDialog(win, { defaultPath: `ephemera-backup-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled) return '';
    fs.writeFileSync(r.filePath, JSON.stringify(exportPayload(), null, 1));
    return r.filePath;
  },
  'data.import': async (mode) => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
    if (r.canceled) return false;
    importPayload(JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')), mode);
    return true;
  },
  'data.backup': async () => sync.backup(store.settings().sync, exportPayload()),
  'data.restore': async () => { importPayload(await sync.restore(store.settings().sync), 'override'); return true; },
  'data.clear': (what) => {
    if (what.includes('history')) store.save('history', []);
    if (what.includes('favorites')) store.save('favorites', []);
    if (what.includes('searches')) store.clearSearch();
    if (what.includes('catalog')) catalog.clear();
    const kinds = what.filter((k) => ['site', 'parse', 'live', 'extra'].includes(k));
    if (kinds.length) { library.clear(kinds); rebuild(); }
    return true;
  },
  'data.factoryReset': async () => {
    store.flush();
    for (const f of fs.readdirSync(store.dataDir)) {
      if (/\.json(\.tmp|\.bak|\.broken|\.part)?$/.test(f) || ['cache', 'local'].includes(f)) { try { fs.rmSync(path.join(store.dataDir, f), { recursive: true, force: true }); } catch { /* 忽略 */ } }
    }
    quitting = true;
    app.relaunch();
    app.exit(0);
  },

  // 站点
  'site.home': async (key) => {
    const r = filterAdult(await sites.homeContent(siteOf(key)));
    pics(r.list);
    store.setSettings({ homeSite: key });
    return r;
  },
  'site.category': async (key, tid, pg, extend) => {
    const r = filterAdult(await sites.categoryContent(siteOf(key), tid, pg, true, extend || {}));
    pics(r.list);
    return r;
  },
  'site.detail': async (key, id) => {
    const vod = await sites.detailContent(siteOf(key), id);
    vod.pic = proxy.imageUrl(vod.vod_pic);
    vod.favorite = store.isFavorite(key, id);
    vod.history = store.getHistory(key, id);
    return vod;
  },
  'search.start': (wd, token, opts) => { startSearch(wd, token, opts).catch((e) => log.error('搜索', e.message)); return true; },
  'search.stop': (token) => { const s = searches.get(token); if (s) s.stop = true; return true; },
  'search.history': () => store.searchHistory(),
  'search.clear': () => store.clearSearch(),

  // 片库
  'catalog.query': (f) => { const r = catalog.query(f || {}); pics(r.list); return r; },
  'catalog.home': (f) => ({ fresh: pics(catalog.fresh(f || {})), hot: pics(catalog.hot(f || {})), stats: catalog.stats() }),
  'catalog.more': (f) => catalog.more(f || {}),
  'catalog.refresh': () => { catalog.refresh(true).catch(() => {}); return true; },
  'catalog.stats': () => catalog.stats(),
  'catalog.suggest': (kw) => catalog.suggest(kw),
  'catalog.related': (doc) => pics(catalog.related(doc || {})),
  'catalog.sources': (req) => { fg.run(() => catalog.sources(req)).catch((e) => log.warn('片源', e.message)); return true; },
  'catalog.stopSources': (token) => { catalog.stopSources(token); return true; },
  'catalog.learn': (doc) => catalog.learn(doc || {}),
  'catalog.reset': () => { catalog.clear(); catalog.refresh(true).catch(() => {}); return true; },

  // 剧集博物馆：本机存着的一份影视资料库，立刻就能取；能不能播点开时再到源里找
  'museum.query': (f) => {
    const r = museum.query(f || {});
    r.list = r.list.map(museumView);
    return r;
  },
  // 首页的「最近新剧」「热播」：同步自影视资料接口的榜单，和你的源里有什么无关
  'museum.rails': () => { const r = museum.rails(); return { fresh: r.fresh.map(museumView), hot: r.hot.map(museumView), at: r.at }; },
  'museum.stats': () => museum.stats(),
  'museum.sync': () => museum.sync(),
  'museum.reset': () => museum.reset(),
  'museum.locate': async (doc) => { const hit = await catalog.locate(doc || {}); return hit ? pics([hit])[0] : null; },

  // 投屏
  'cast.discover': () => cast.discover(),
  'cast.play': (doc) => cast.play(Object.assign({}, doc, { headers: http.normalizeHeaders((doc && doc.headers) || {}) })),
  'cast.control': (id, action, value) => cast.control(id, action, value),
  'cast.state': (id) => cast.state(id),

  // 弹幕
  'rec.barrage': (id) => { const b = store.settings().barrage; return b.enabled ? rec.barrage(id, b) : []; },

  // 播放
  'play.resolve': (doc) => resolvePlay(doc),
  'play.preload': (doc) => { resolvePlay(doc).catch(() => {}); return true; },
  // 解析出来的地址到底放没放出来：放不了的接口不再优先用
  'play.active': (level) => { fg.play(level); return true; },
  'play.feedback': (doc) => player.feedback(doc || {}),
  'play.playable': (url, headers, siteKey) => player.playable(url, http.normalizeHeaders(headers || {}), siteKey),
  'play.external': (info) => openExternal(info),
  'play.setParse': (name) => { store.setSettings({ parseName: name }); return true; },
  'live.load': async (id, force) => {
    const l = cfg.lives.find((x) => x.id === id) || cfg.lives[0];
    if (!l) throw new Error('还没有直播源');
    const s = store.settings();
    const r = await live.load(l, force);
    const logo = r.logo || s.liveLogo;
    for (const g of r.groups) for (const c of g.channels) c.logoUrl = proxy.imageUrl(live.logoOf(logo, c));
    store.setSettings({ liveId: l.id });
    return { id: l.id, groups: r.groups };
  },
  'live.epg': async (id, channel) => {
    const l = cfg.lives.find((x) => x.id === id);
    if (!l) return [];
    const r = await live.load(l);
    return live.epg(r.epg || store.settings().liveEpg, channel);
  },
  'live.delay': (items) => pool(items || [], 8, (it) => live.delay(it.url, it.headers)),

  // 局域网联动：同一个网络里的手机、平板用浏览器打开
  'lan.state': () => lan.refresh(),
  'lan.set': (patch) => lan.set(patch || {}),

  // 设置
  'settings.get': () => store.settings(),
  'settings.set': (patch) => {
    const s = store.setSettings(patch);
    const keys = Object.keys(patch || {});
    if (keys.some((k) => ['proxy', 'ua', 'dns'].includes(k))) applyNetwork();
    if (keys.some((k) => ['theme', 'zoom', 'bossKey', 'autoLaunch', 'tray'].includes(k))) applySystem();
    if (keys.includes('pythonPath')) pyMgr.resetPython();
    if (keys.includes('autoDropJar') && s.autoDropJar !== false) rebuild();
    if (keys.includes('contentFilter') || keys.includes('adFilter')) playCache.clear();
    return s;
  },

  // 恢复默认设置：只动设置，源、记录、收藏、缓存都不碰
  'settings.reset': () => {
    const s = store.resetSettings(['disclaimerAgreed', 'uiVersion', 'windowBounds', 'sync', 'homeSite', 'parseName', 'liveId']);
    applyNetwork();
    applySystem();
    pyMgr.resetPython();
    playCache.clear();
    rebuild();
    lan.apply();
    if (s.museum !== false) museum.sync();
    return s;
  },

  // 历史与收藏
  'history.list': () => store.historyList().map((h) => Object.assign({}, h, { pic: proxy.imageUrl(h.vodPic) })),
  'history.add': (item) => store.addHistory(item),
  'history.remove': (siteKey, vodId) => store.removeHistory(siteKey, vodId),
  'fav.list': () => store.favorites().map((h) => Object.assign({}, h, { pic: proxy.imageUrl(h.vodPic) })),
  'fav.toggle': (item) => store.toggleFavorite(item),
  'fav.check': async () => {
    const favs = store.favorites();
    let updated = 0;
    await pool(favs, 4, async (f) => {
      const site = cfg.sites.find((x) => x.key === f.siteKey && x.supported);
      if (!site) return;
      const vod = await withTimeout(sites.detailContent(site, f.vodId), 20000);
      const count = vod.flags.reduce((n, fl) => Math.max(n, fl.episodes.length), 0);
      const sign = `${vod.vod_remarks}|${count}`;
      if (f.sign && f.sign !== sign) { f.hasUpdate = true; updated++; }
      f.sign = sign;
      f.remarks = vod.vod_remarks;
    });
    store.save('favorites', favs);
    return updated;
  },
  'fav.seen': (siteKey, vodId) => {
    const favs = store.favorites();
    const f = favs.find((x) => x.siteKey === siteKey && x.vodId === vodId);
    if (f && f.hasUpdate) { f.hasUpdate = false; store.save('favorites', favs); }
    return true;
  },

  // 下载
  'download.start': async ({ name, siteKey, flag, id, url, headers, kind }) => {
    let target = { url, headers: headers || {}, kind };
    if (!url) { const p = await resolvePlay({ siteKey, flag, id }); target = { url: p.url, headers: p.headers, kind: p.kind }; }
    const dir = store.settings().downloadDir || defaultDownloadDir();
    return download.start({ name, url: target.url, headers: target.headers, kind: target.kind, dir });
  },
  'download.list': () => download.list(),
  'download.cancel': (id) => { download.cancel(id); return true; },
  'download.reveal': (file) => { shell.showItemInFolder(file); return true; },


  // 实验室
  'lab.algorithms': () => lab.algorithms(),
  'lab.codec': (doc) => lab.codec(doc),
  'lab.hash': (doc) => lab.hash(doc),
  'lab.cipher': (doc) => lab.cipher(doc),
  'lab.rsa': (doc) => lab.rsa(doc),
  'lab.rule': (doc) => lab.rule(doc),
  'lab.sniff': async (doc) => {
    const t = Date.now();
    const r = await sniffer.sniff(doc.url, { headers: http.normalizeHeaders(doc.headers || {}), timeout: doc.timeout || store.settings().sniffTimeout, initScript: doc.initScript, runScript: doc.runScript, customRegex: doc.customRegex, snifferExclude: doc.snifferExclude });
    return Object.assign(r, { ms: Date.now() - t });
  },
  'lab.debug': async ({ kind, api: a, ext, method, args = {} }) => {
    const site = labSite({ kind, api: a, ext });
    if (!site.supported) throw new Error('不支持的类型：' + site.kind);
    switch (method) {
      case 'home': return sites.homeContent(site);
      case 'category': return sites.categoryContent(site, args.tid, args.pg || 1, true, args.extend || {});
      case 'detail': return sites.detailContent(site, args.id);
      case 'search': return sites.searchContent(site, args.wd, false, args.pg || 1);
      case 'play': return sites.playerContent(site, args.flag || '', args.id, cfg.flags);
      default: throw new Error('未知方法');
    }
  },

  // 应用
  'log.all': () => log.all(),
  'log.clear': () => log.clear(),
  'app.info': () => ({
    name: APP_NAME, version: PKG.version, dataDir: store.dataDir, dataLocal: WHERE.local, downloadDir: defaultDownloadDir(), port: proxy.port, platform: process.platform,
    electron: process.versions.electron, chrome: process.versions.chrome, python: pyMgr.info(), pythonBundled: pyMgr.bundled(),
  }),
  'app.openDataDir': () => shell.openPath(store.dataDir),
  'app.openUrl': (url) => (/^https?:\/\//.test(url) ? shell.openExternal(url) : false),
  'app.copy': (text) => { clipboard.writeText(String(text || '')); return true; },
  'app.pickPlayer': async () => {
    const r = await dialog.showOpenDialog(win, { filters: process.platform === 'win32' ? [{ name: '程序', extensions: ['exe'] }] : [], properties: ['openFile'] });
    return r.canceled ? '' : r.filePaths[0];
  },
  'app.pickDir': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? '' : r.filePaths[0];
  },
  'app.clearCache': async () => {
    jsMgr.reset();
    pyMgr.reset();
    sites.clearCache();
    live.clear();
    playCache.clear();
    const dir = path.join(store.dataDir, 'cache');
    for (const f of fs.readdirSync(dir)) { try { fs.rmSync(path.join(dir, f), { recursive: true, force: true }); } catch { /* 忽略 */ } }
    await posters.clear();
    if (win) await win.webContents.session.clearCache();
    return true;
  },
  // 现在缓存占了多少：脚本和接口缓存、海报、界面内核的网页缓存
  'app.cacheSize': async () => {
    const walk = async (d) => {
      let n = 0;
      let names = [];
      try { names = await fs.promises.readdir(d, { withFileTypes: true }); } catch { return 0; }
      for (const e of names) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) n += await walk(p);
        else { try { n += (await fs.promises.stat(p)).size; } catch { /* 刚被删了 */ } }
      }
      return n;
    };
    const script = await walk(path.join(store.dataDir, 'cache'));
    const poster = await posters.size();
    let web = 0;
    try { if (win) web = await win.webContents.session.getCacheSize(); } catch { /* 取不到就算 0 */ }
    return { script, posters: poster.bytes, posterFiles: poster.files, web, total: script + poster.bytes + web };
  },
  'app.installPyDeps': async () => {
    const py = detectPython(store.settings().pythonPath, RES);
    if (!py) throw new Error('没有找到 Python 3');
    if (py.bundled) return true; // 自带的 Python 已经带齐常用依赖
    await pipInstall(py, ['requests', 'lxml', 'pyquery', 'pycryptodome', 'beautifulsoup4', 'ujson', 'cachetools']);
    return true;
  },
  'app.relaunch': () => { quitting = true; app.relaunch(); app.exit(0); },
  'win.minimize': () => win && win.minimize(),
  'win.maximize': () => { if (win) (win.isMaximized() ? win.unmaximize() : win.maximize()); return win && win.isMaximized(); },
  'win.close': () => win && win.close(),
  'win.overlay': (dark) => {
    if (win && process.platform !== 'darwin' && win.setTitleBarOverlay) { try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#ffffff' : '#1d1d1f', height: 56 }); } catch { /* 忽略 */ } }
    return true;
  },
};

let ready = Promise.resolve();
const FOREGROUND = new Set(['site.detail', 'play.resolve', 'play.playable', 'museum.locate']);
// 界面（电脑上的窗口、局域网里的手机）发来的请求都从这里走
async function dispatch(name, args) {
  const fn = api[name];
  if (!fn) throw new Error('未知接口: ' + name);
  await ready;
  // 点开片子要用的这几步优先：做的时候后台更新先让路
  if (FOREGROUND.has(name)) return fg.run(() => fn(...args));
  return fn(...args);
}
ipcMain.handle('api', async (event, name, ...args) => {
  try {
    return await dispatch(name, args);
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (!/已取消/.test(msg)) log.warn('接口', `${name}: ${msg}`);
    throw new Error(msg);
  }
});

log.bus.on('line', (line) => send('log:line', line));
download.setNotifier((t) => send('download:update', t));

// 记录最近使用的爬虫（用于没有 siteKey 的 proxy 请求）
for (const fn of ['homeContent', 'categoryContent', 'detailContent', 'playerContent']) {
  const orig = sites[fn];
  sites[fn] = function (site, ...args) {
    if (site && (site.kind === 'js' || site.kind === 'py')) lastSpiderKey[site.kind] = site.key;
    return orig.call(this, site, ...args);
  };
}
// 「解析」页：把任意页面地址交给解析接口处理

// ---------------- 窗口 ----------------
/**
 * 窗口该开在哪儿、多大。记着的位置只有还落在某块屏幕里才用：
 * 上回开在外接显示器上、这回显示器拔了，照旧的坐标开出来就是一个看不见、也拖不回来的窗口。
 * 屏幕小（或者系统缩放调得大）到放不下平常的最小尺寸时，尺寸跟着屏幕收小，不让窗口下半截伸到屏幕外面去
 */
function windowPlace(b) {
  const out = { width: b.width || 1360, height: b.height || 860, x: b.x, y: b.y, minWidth: 1040, minHeight: 660 };
  try {
    const all = screen.getAllDisplays();
    const has = Number.isFinite(out.x) && Number.isFinite(out.y);
    const hit = has ? all.find((d) => {
      const a = d.workArea;
      const w = Math.min(out.x + out.width, a.x + a.width) - Math.max(out.x, a.x);
      const h = Math.min(out.y + out.height, a.y + a.height) - Math.max(out.y, a.y);
      // 标题栏那一条至少有一截在屏幕里，才抓得住、拖得动
      return w >= 160 && h >= 80 && out.y >= a.y - 8 && out.y <= a.y + a.height - 48;
    }) : null;
    if (!hit) { delete out.x; delete out.y; }
    const area = (hit || screen.getPrimaryDisplay()).workArea;
    out.minWidth = Math.min(out.minWidth, area.width);
    out.minHeight = Math.min(out.minHeight, area.height);
    out.width = Math.max(out.minWidth, Math.min(out.width, area.width));
    out.height = Math.max(out.minHeight, Math.min(out.height, area.height));
  } catch { /* 问不到屏幕就按原样开 */ }
  if (!Number.isFinite(out.x) || !Number.isFinite(out.y)) { delete out.x; delete out.y; }
  return out;
}

let crashes = []; // 界面那边最近几次崩掉的时刻
function createWindow() {
  const s = store.settings();
  const b = s.rememberWindow && s.windowBounds ? s.windowBounds : {};
  const mac = process.platform === 'darwin';
  win = new BrowserWindow({
    ...windowPlace(b),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#000000' : '#f5f5f7',
    title: APP_NAME,
    icon: path.join(ROOT, 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    ...(mac ? { trafficLightPosition: { x: 18, y: 20 } } : { titleBarOverlay: { color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#ffffff' : '#1d1d1f', height: 56 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => applySystem());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  // 界面是单页的，不允许跳到别处（比如把文件拖进窗口时浏览器默认会打开它）
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // 界面那边要是崩了（显卡驱动出毛病、内存不够），窗口会剩下一片空白，人只能关掉重开：这里自己把界面重新载入。
  // 一分钟里连着崩三回就不再试了，免得没完没了地闪
  win.webContents.on('render-process-gone', (_e, d) => {
    if (!win || quitting || !d || d.reason === 'clean-exit') return;
    log.error('界面', `界面进程没了（${d.reason}${d.exitCode ? '，' + d.exitCode : ''}）`);
    const now = Date.now();
    crashes = crashes.filter((t) => now - t < 60000);
    crashes.push(now);
    if (crashes.length > 3) return;
    setTimeout(() => { try { if (win && !win.isDestroyed()) win.webContents.reload(); } catch { /* 忽略 */ } }, 300);
  });
  win.loadFile(path.join(ROOT, 'dist', 'renderer', 'index.html'));
  win.on('close', (e) => {
    const st = store.settings();
    if (st.rememberWindow && !win.isMinimized()) store.setSettings({ windowBounds: Object.assign(win.getNormalBounds(), { maximized: win.isMaximized() }) });
    if (!quitting && st.tray && tray && process.platform !== 'darwin' && st.closeToTray) { e.preventDefault(); win.hide(); }
  });
  win.on('closed', () => { win = null; });
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, () => send('win:state', { maximized: win.isMaximized(), fullscreen: win.isFullScreen() }));
  if (process.env.EPHEMERA_DEVTOOLS || s.debug) win.webContents.openDevTools({ mode: 'detach' });
}

function buildMenu() {
  const edit = { label: '编辑', submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }] };
  const view = { label: '视图', submenu: [{ role: 'reload', label: '重新加载' }, { role: 'toggleDevTools', label: '开发者工具' }, { type: 'separator' }, { role: 'togglefullscreen', label: '全屏' }] };
  Menu.setApplicationMenu(Menu.buildFromTemplate(process.platform === 'darwin' ? [{ role: 'appMenu' }, edit, view, { role: 'windowMenu' }] : [edit, view]));
}

async function init() {
  const s = store.settings();
  jsMgr = new SpiderManager({
    jslibDirs: [path.join(store.dataDir, 'jslib'), path.join(RES, 'jslib')],
    cacheDir: path.join(store.dataDir, 'cache', 'js'), localDir: path.join(store.dataDir, 'local'),
    getPort: () => proxy.port, getMirrors: () => (store.settings().jsLibMirror || '').split(/[\s,;]+/).filter(Boolean),
  });
  pyMgr = new PyManager({ bridgeDir: path.join(RES, 'python'), resDir: RES, libDir: path.join(store.dataDir, 'pylib'), cacheDir: path.join(store.dataDir, 'cache', 'py'), getPort: () => proxy.port, getPythonPath: () => store.settings().pythonPath });
  sites.setManagers(jsMgr, pyMgr);
  await proxy.start({
    config: () => cfg,
    settings: () => store.settings(),
    spiderSite: (key, kind) => cfg.sites.find((x) => x.key === (key || lastSpiderKey[kind]) && x.kind === kind) || cfg.sites.find((x) => x.kind === kind && x.key === lastSpiderKey[kind]) || null,
  }, s.proxyPort);
  sniffer.setup(() => cfg);
  cast.setProxyBase(() => proxy.base());
  player.setMemoStore({ load: () => store.load('parsememo', {}), save: (m) => store.save('parsememo', m) });
  catalog.init({
    file: path.join(store.dataDir, 'catalog.json'), api: sites, send,
    sites: () => cfg.sites, allKeys: () => library.list('site').map((x) => x.key),
    settings: () => store.settings(), isAdult: (name) => ADULT.test(name || ''), isAdultSite,
    // 片库条目的题材，源没给的从影视资料库里借；资料库还没读进来时返回 null（下次再试）
    genresFor: (e) => museum.genresOf(e.k, e.y, e.t),
    genreStamp: () => (museum.isReady() ? museum.size() : 0),
  });
  setTimeout(() => catalog.refresh(false).catch(() => {}), process.env.EPHEMERA_HEADLESS ? 0 : 1200);
  posters.init(path.join(store.dataDir, 'posters'));
  museum.init({ file: path.join(store.dataDir, 'museum.db'), legacy: path.join(store.dataDir, 'museum.json'), send: (ch, data) => { send(ch, data); if (ch === 'museum:changed' && data && (data.rails || data.added)) warmPosters(); }, norm: catalog.norm, areaOf: catalog.areaOf, genreHit: catalog.genreHit, enabled: () => store.settings().museum !== false && !process.env.EPHEMERA_MUSEUM_OFF, has: (e) => !!catalog.find({ name: e.n, year: e.y, type: e.t }) });
  applyNetwork();
  rebuild(false);
  lan.init({
    dist: path.join(ROOT, 'dist', 'renderer'), icon: path.join(ROOT, 'build', 'icon.png'), appName: APP_NAME,
    proxyBase: () => proxy.base(),
    // 手机打开首页要用的那几步：做的时候后台更新先让路
    front: (fn) => fg.run(fn),
    // 校验码页和等待画面的颜色跟着这里的主题走
    look: () => { const st = store.settings(); return { theme: st.theme, accent: st.accent }; },
    invoke: async (name, args) => {
      try { return await dispatch(name, args); } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        if (!/已取消/.test(msg)) log.warn('接口', `${name}（局域网）: ${msg}`);
        throw new Error(msg);
      }
    },
    conf: () => store.settings().lan, saveConf: (patch) => store.setSettings({ lan: Object.assign({}, store.settings().lan, patch) }),
    notify: (st) => {
      // 有手机连着的时候不让电脑自己睡过去（屏幕可以灭），都断开了就恢复
      const on = st.running && st.devices > 0;
      if (on && lanAwake === null) lanAwake = powerSaveBlocker.start('prevent-app-suspension');
      else if (!on && lanAwake !== null) { try { powerSaveBlocker.stop(lanAwake); } catch { /* 忽略 */ } lanAwake = null; }
      send('lan:changed', st);
    },
  });
  lan.apply();
  if (s.sync.auto && s.sync.username) sync.backup(s.sync, exportPayload()).catch((e) => log.warn('同步', e.message));
}

// 主进程里没接住的错误（多半是某条网络连接半路断了）：记到日志里接着跑。
// 不接的话系统会弹出一个满是英文的报错框把人打断，点掉以后其实也是照常运行
process.on('uncaughtException', (e) => { try { log.error('主进程', '没接住的错误：' + ((e && e.stack) || e)); } catch { /* 忽略 */ } });
process.on('unhandledRejection', (e) => { try { log.warn('主进程', '没接住的失败：' + ((e && e.stack) || e)); } catch { /* 忽略 */ } });

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  app.whenReady().then(() => {
    // 窗口先出来，本地代理、爬虫管理器这些放到后面初始化；界面发来的请求会等初始化完成
    buildMenu();
    if (!process.env.EPHEMERA_HEADLESS) createWindow();
    ready = init().catch((e) => { log.error('启动', e.message); dialog.showErrorBox(APP_NAME, '启动失败：' + e.message); });
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => { globalShortcut.unregisterAll(); store.flush(); catalog.save(); museum.save(); cast.stopRelay(); lan.stop(); });
  app.on('mobile-save', () => { store.flush(); catalog.save(); museum.save(); }); // 切到后台时系统随时可能收走程序：先把没存的存好
  app.on('window-all-closed', () => {
    if (process.env.EPHEMERA_HEADLESS) return;
    store.flush();
    catalog.save();
    museum.save();
    if (jsMgr) jsMgr.reset();
    if (pyMgr) pyMgr.reset();
    app.quit();
  });
  app.on('activate', () => { if (!win) createWindow(); else win.show(); });
}

module.exports = { api, whenReady: () => app.whenReady().then(() => ready), tap: (fn) => { taps.add(fn); return () => taps.delete(fn); }, _test: { windowPlace } };
