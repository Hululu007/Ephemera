'use strict';
// 简单的 JSON 文件存储：设置、历史、收藏、配置记录
const fs = require('fs');
const path = require('path');

let dataDir = '';
const cache = {};
const timers = {};

const DEFAULT_SETTINGS = {
  // 外观
  theme: 'auto', accent: '', glassRefraction: true, reduceMotion: false, zoom: 1,
  // 影视
  homeSite: '', parseName: '', liveId: '', searchMode: 'all', contentFilter: true,
  searchConcurrency: 6, showUnsupported: false, timeout: 15, navLive: false, navLab: false,
  // 播放器
  autoNext: true, preloadNext: true, loop: false, skipIntro: 0, skipOutro: 0, adFilter: true, smartAdFilter: true, externalPlayer: '', volume: 1,
  playTimeout: 30, sniffTimeout: 20, sniffer: { type: 'builtin', url: '' },
  barrage: { enabled: true, url: '', id: 'name', key: 'danmuku', support: ['youku', 'qq', 'iqiyi', 'qiyi', 'letv', 'leshi', 'sohu', 'tudou', 'pptv', 'mgtv', 'imgo'], start: 0, type: 1, color: 2, text: 4, opacity: 0.85, area: 0.5, speed: 1 },
  // 直播
  liveEpg: 'https://epg.112114.eu.org/?ch={name}&date={date}', liveLogo: 'https://epg.112114.eu.org/logo/{name}.png', liveDelay: false, liveIpMark: true,
  // 网络与安全
  proxy: { type: 'system', url: '', bypass: 'localhost,127.0.0.1,::1' }, ua: '', dns: '', proxyPort: 9978,
  // 系统
  bossKey: '', autoLaunch: false, rememberWindow: true, hardwareAcceleration: true, debug: false, tray: true, closeToTray: false, windowBounds: null,
  // 同步
  sync: { url: 'https://dav.jianguoyun.com/dav/', username: '', password: '', auto: false },
  // 源：电脑上跑不了的（安卓 Jar 等）自动清掉
  autoDropJar: true,
  // 局域网联动：默认关着；校验码（password）和 secret 第一次打开时生成
  lan: { enabled: false, port: 9980, password: '', secret: '' },
  downloadDir: '', disclaimerAgreed: false, jsLibMirror: '', pythonPath: '', labEngine: '', uiVersion: 6, museum: true,
};

function init(dir) {
  dataDir = dir;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'local'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'jslib'), { recursive: true });
}

function file(name) {
  return path.join(dataDir, name + '.json');
}

// 每个文件旁边留着上一回存下来的那一份（.bak）。
// 存到一半断电、磁盘出毛病，正在用的那份可能读不出来：这时候用上一份，顶多丢最后一次改动，
// 不至于设置、片源、观看记录一下子全没了。读不出来的那份另存成 .broken，不会被悄悄盖掉
const sound = {}; // 正在用的那份是好的（读出来过，或者这回自己写的）
const sameKind = (v, def) => v !== null && v !== undefined && typeof v === typeof def && Array.isArray(v) === Array.isArray(def);
function load(name, def) {
  if (cache[name] !== undefined) return cache[name];
  const main = file(name);
  const read = (f) => {
    let v;
    try { v = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; }
    // 能读出来、但不是该有的样子（比如成了一个 null）：照样算坏的，不然后面一用就出错、每回启动都起不来
    return def !== undefined && !sameKind(v, def) ? undefined : v;
  };
  let v = read(main);
  if (v !== undefined) sound[name] = true;
  else {
    try { if (fs.statSync(main).size > 0) fs.copyFileSync(main, main + '.broken'); } catch { /* 本来就没有这个文件 */ }
    v = read(main + '.bak');
  }
  cache[name] = v === undefined ? def : v;
  return cache[name];
}

function save(name, value, immediate) {
  cache[name] = value;
  clearTimeout(timers[name]);
  const write = () => {
    try {
      const f = file(name);
      const tmp = f + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(value, null, 1));
      // 正在用的那份是好的，才把它留作上一份；它要是坏的，上一份（.bak）比它可靠，不能拿它去盖
      if (sound[name]) { try { fs.renameSync(f, f + '.bak'); } catch { /* 还没有这个文件 */ } }
      fs.renameSync(tmp, f);
      sound[name] = true;
    } catch (e) { console.error('save', name, e); }
  };
  if (immediate) write(); else timers[name] = setTimeout(write, 300);
}

function flush() {
  for (const name of Object.keys(timers)) {
    clearTimeout(timers[name]);
    if (cache[name] !== undefined) save(name, cache[name], true);
  }
}

// 界面改版后，旧版本存下来的外观设置（蓝色强调色、氛围背景等）不再沿用
const UI_VERSION = 6;
function migrate(saved) {
  if (!Object.keys(saved).length || saved.uiVersion >= UI_VERSION) return saved;
  const next = Object.assign({}, saved, { uiVersion: UI_VERSION });
  if (!(saved.uiVersion >= 2)) Object.assign(next, { theme: 'auto', accent: '' });
  delete next.wallpaper;
  delete next.ai;
  delete next.hotProvider;
  delete next.suggestProvider;
  next.accent = ''; // 强调色的选项去掉了，统一用中性色
  if (!(saved.uiVersion >= 5)) next.parseName = ''; // 解析改成默认自动匹配
  if (next.sync) { next.sync = Object.assign({}, next.sync); delete next.sync.type; }
  save('settings', next);
  return next;
}

function settings() {
  const saved = migrate(load('settings', {}));
  const out = Object.assign({}, DEFAULT_SETTINGS, saved);
  for (const k of ['barrage', 'proxy', 'sync', 'sniffer', 'lan']) out[k] = Object.assign({}, DEFAULT_SETTINGS[k], saved[k] || {});
  // 玻璃的折射和各处的动效是这个播放器本来的样子，不再有开关：以前存下来的「关掉折射」「减少动效」不再作数
  out.glassRefraction = true;
  out.reduceMotion = false;
  // 量出真实清晰度、预载下一集、自动连播也是播放器一直带着的功能，没有关掉的选项
  out.probeQuality = true;
  out.preloadNext = true;
  out.autoNext = true;
  return out;
}

/** 恢复默认设置：各项设置改回默认值。keep 里的几项不动（已同意的声明、窗口位置、同步账号、当前选的站点这些不算“设置”） */
function resetSettings(keep = []) {
  const cur = settings();
  const next = Object.assign({}, DEFAULT_SETTINGS);
  for (const k of keep) if (cur[k] !== undefined) next[k] = cur[k];
  save('settings', JSON.parse(JSON.stringify(next)), true);
  return settings();
}

function setSettings(patch) {
  const s = Object.assign(settings(), patch || {});
  save('settings', s);
  return s;
}

// ---------- 配置记录 ----------
function configHistory() {
  return load('configs', []);
}

function addConfigHistory(url, name) {
  const list = configHistory().filter((x) => x.url !== url);
  list.unshift({ url, name: name || '', time: Date.now() });
  save('configs', list.slice(0, 30));
}

function removeConfigHistory(url) {
  save('configs', configHistory().filter((x) => x.url !== url));
}

// ---------- 播放历史 ----------
function historyList() {
  return load('history', []);
}

function historyKey(siteKey, vodId) {
  return siteKey + '@@' + vodId;
}

function addHistory(item) {
  if (!item || !item.siteKey || !item.vodId) return;
  const key = historyKey(item.siteKey, item.vodId);
  const list = historyList().filter((x) => historyKey(x.siteKey, x.vodId) !== key);
  list.unshift(Object.assign({}, item, { time: Date.now() }));
  save('history', list.slice(0, 300));
}

function getHistory(siteKey, vodId) {
  const key = historyKey(siteKey, vodId);
  return historyList().find((x) => historyKey(x.siteKey, x.vodId) === key) || null;
}

function findHistoryByName(name) {
  return historyList().find((x) => x.vodName === name) || null;
}

function removeHistory(siteKey, vodId) {
  if (!siteKey) return save('history', []);
  const key = historyKey(siteKey, vodId);
  save('history', historyList().filter((x) => historyKey(x.siteKey, x.vodId) !== key));
}

// ---------- 收藏 ----------
function favorites() {
  return load('favorites', []);
}

function isFavorite(siteKey, vodId) {
  const key = historyKey(siteKey, vodId);
  return favorites().some((x) => historyKey(x.siteKey, x.vodId) === key);
}

function toggleFavorite(item) {
  const key = historyKey(item.siteKey, item.vodId);
  const list = favorites();
  const exists = list.some((x) => historyKey(x.siteKey, x.vodId) === key);
  if (exists) save('favorites', list.filter((x) => historyKey(x.siteKey, x.vodId) !== key));
  else { list.unshift(Object.assign({}, item, { time: Date.now() })); save('favorites', list); }
  return !exists;
}

// ---------- 搜索记录 ----------
function searchHistory() {
  return load('searches', []);
}

function addSearch(wd) {
  if (!wd) return;
  const list = searchHistory().filter((x) => x !== wd);
  list.unshift(wd);
  save('searches', list.slice(0, 30));
}

function clearSearch() {
  save('searches', []);
}

module.exports = {
  DEFAULT_SETTINGS, file,
  init, get dataDir() { return dataDir; }, load, save, flush,
  settings, setSettings, resetSettings,
  configHistory, addConfigHistory, removeConfigHistory,
  historyList, addHistory, getHistory, findHistoryByName, removeHistory,
  favorites, isFavorite, toggleFavorite,
  searchHistory, addSearch, clearSearch,
};
