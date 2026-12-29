'use strict';
// 源库：影视 / 解析 / 直播源的本地管理（导入 TVBox、CatVod、drpy 配置，增删改，启用，默认，分组）
const crypto = require('crypto');
const store = require('./store');
const config = require('./config');
const { resolveUrl } = require('./util');

const EMPTY = () => ({ sites: [], parses: [], lives: [], extra: { flags: [], rules: [], ads: [], headers: [], hosts: [] }, origins: [] });
const LIST = { site: 'sites', parse: 'parses', live: 'lives' };
let lib = null;

function data() {
  if (!lib) {
    lib = own(store.load('library', {}));
  }
  return lib;
}

/**
 * 这一版不带任何源，库里只放人自己加的。从带「内置源」的版本拿来的数据（整个 data 文件夹、备份文件、WebDAV 上的备份）里，
 * 那一版自带的源（origin 是 builtin:…）不收；其中人亲手添加、后来被归进去的那几个（was.origin 是 manual）照原样还给他
 */
function own(saved) {
  const d = Object.assign(EMPTY(), saved || {});
  for (const k of Object.values(LIST)) {
    d[k] = (d[k] || []).filter((x) => !fromBuiltin(x) || (x.was && x.was.origin === 'manual')).map((x) => {
      if (!fromBuiltin(x)) return x;
      const it = Object.assign({}, x, { origin: 'manual', name: x.was.name || x.name, folder: x.was.folder || '' });
      if (x.was.group !== undefined) it.group = x.was.group;
      delete it.sig;
      delete it.was;
      return it;
    });
  }
  for (const k of ['builtinGone', 'builtinKeep', 'builtinRev']) delete d[k];
  return d;
}
const fromBuiltin = (x) => typeof x.origin === 'string' && x.origin.startsWith('builtin:');

function persist() {
  store.save('library', lib);
}

const uid = () => crypto.randomBytes(6).toString('hex');

function uniqueKey(list, key) {
  const used = new Set(list.map((x) => x.key));
  let k = key;
  let i = 1;
  while (used.has(k)) k = `${key}_${i++}`;
  return k;
}

function mergeExtra(target, c) {
  const uniq = (a, b, keyOf) => {
    const seen = new Set(a.map(keyOf));
    for (const x of b) if (!seen.has(keyOf(x))) { a.push(x); seen.add(keyOf(x)); }
  };
  uniq(target.flags, c.flags || [], (x) => x);
  uniq(target.ads, c.ads || [], (x) => x);
  uniq(target.hosts, c.hosts || [], (x) => x);
  uniq(target.rules, c.rules || [], (x) => JSON.stringify(x));
  uniq(target.headers, c.headers || [], (x) => JSON.stringify(x));
}

function catvodToConfig(json, baseUrl) {
  const sites = ((json.video && json.video.sites) || []).map((s) => ({ key: s.key || s.name, name: s.name, type: 4, kind: 'catvod', api: resolveUrl(baseUrl, s.api), searchable: 1 }));
  return config.normalizeConfig(baseUrl, { sites });
}

/**
 * 这一条播放器用不用得了：
 *   影视源——类型要是电脑上能跑的（安卓 Jar 不行）；
 *   解析——只有 JSON 接口和网页嗅探两种，而且得是个网址（聚合、轮询那几种只是「把别的解析一起用」的开关，播放器自带自动匹配，用不着；占位的假地址也不要）；
 *   直播——只有频道列表这一种，而且得是个网址（要 Jar 爬虫的、占位的不要）。
 */
/** 写成「超级解析」「扩展」类型、地址却是个真网页解析的：按网页嗅探收 */
function fixParse(p) {
  if ((p.type === 2 || p.type === 4) && /^https?:\/\/\S+[?&=]/i.test(String(p.url || ''))) p.type = 0;
  return p;
}
function usable(kind, x) {
  if (kind === 'parse') fixParse(x);
  if (kind === 'site') return x.supported !== false;
  if (kind === 'parse') return (x.type === 0 || x.type === 1) && /^https?:\/\//i.test(String(x.url || ''));
  return (x.type || 0) === 0 && /^(https?|file):\/\//i.test(String(x.url || ''));
}

/** 导入配置。mode: override | append；type: tvbox | catvod | drpy */
async function importConfig(url, opts = {}) {
  const mode = opts.mode || 'override';
  const type = opts.type || 'tvbox';
  let c;
  let origin;
  if (type === 'catvod') {
    const r = await config.fetchConfig(url);
    if (!r.json || !r.json.video) throw new Error('不是 CatVod 配置（缺少 video.sites）');
    c = catvodToConfig(r.json, r.url);
    origin = r.url;
  } else {
    const r = await config.load(url);
    if (r.kind === 'depot') return { kind: 'depot', urls: r.urls };
    c = r.config;
    origin = r.url;
    if (type === 'drpy') for (const s of c.sites) if (s.type !== 3) { s.type = 4; s.kind = 'drpy0'; s.supported = true; }
  }
  const d = data();
  if (mode === 'override') { d.sites = []; d.parses = []; d.lives = []; d.extra = EMPTY().extra; d.origins = []; }
  const group = opts.name || (type === 'tvbox' ? '' : type);
  let added = 0;
  let dropped = 0;
  // 电脑上跑不了的源（安卓 Jar 等）默认不导入，设置里可以关
  const drop = store.settings().autoDropJar !== false;
  // 同一份配置再导入一遍时，已经有的站点不重复添加
  const ext = (v) => JSON.stringify(v ?? '');
  for (const s of c.sites) {
    if (drop && s.supported === false) { dropped++; continue; }
    if (mode !== 'override' && d.sites.some((x) => x.origin === origin && x.name === s.name && x.api === s.api && ext(x.ext) === ext(s.ext))) continue;
    s.key = uniqueKey(d.sites, s.key);
    d.sites.push(Object.assign(s, { id: s.key, enabled: true, origin, group: s.group || group }));
    added++;
  }
  for (const p of c.parses) {
    if (drop && !usable('parse', p)) continue;
    if (d.parses.some((x) => x.name === p.name && x.url === p.url)) continue;
    d.parses.push(Object.assign(p, { id: uid(), enabled: true, origin }));
  }
  for (const l of c.lives) {
    if (drop && !usable('live', l)) continue;
    if (d.lives.some((x) => x.url === l.url && x.name === l.name)) continue;
    d.lives.push(Object.assign(l, { id: uid(), enabled: true, origin }));
  }
  mergeExtra(d.extra, c);
  d.origins = [origin].concat((d.origins || []).filter((x) => x !== origin)).slice(0, 20);
  d.meta = { wallpaper: c.wallpaper, notice: c.notice, logo: c.logo };
  persist();
  return { kind: 'config', added, dropped, origin, stats: stats() };
}

function stats() {
  const d = data();
  const count = (k) => d.sites.filter((s) => s.kind === k).length;
  return {
    sites: d.sites.length, supported: d.sites.filter((s) => s.supported).length, jar: count('jar'),
    js: count('js'), py: count('py'), rule: count('xbpq') + count('xyq') + count('appys') + count('appget') + count('appqi') + count('appfox'),
    parses: d.parses.length, lives: d.lives.length,
  };
}

/** 引擎使用的运行时视图 */
function runtime() {
  const d = data();
  return {
    url: (d.origins || [])[0] || '',
    notice: (d.meta && d.meta.notice) || '', wallpaper: (d.meta && d.meta.wallpaper) || '',
    sites: d.sites.filter((s) => s.enabled !== false),
    parses: d.parses.filter((p) => p.enabled !== false),
    lives: d.lives.filter((l) => l.enabled !== false),
    flags: d.extra.flags, rules: d.extra.rules, ads: d.extra.ads, headers: d.extra.headers, hosts: d.extra.hosts,
  };
}

function list(kind) {
  return data()[LIST[kind]] || [];
}

const KIND_TYPE = { cms: 1, 'cms-xml': 0, remote: 4, catvod: 4, drpy0: 4, js: 3, py: 3, xbpq: 3, xyq: 3, appys: 3, appget: 3, appqi: 3, appfox: 3, jar: 3 };

function save(kind, item) {
  const d = data();
  const arr = d[LIST[kind]];
  let next;
  if (kind === 'site') {
    const raw = Object.assign({}, item);
    let k = raw.kind || 'auto';
    if (k === 'cms-xml') { raw.type = 0; k = 'cms'; } else if (k !== 'auto') raw.type = KIND_TYPE[k] ?? raw.type;
    raw.kind = k;
    raw.searchable = raw.searchable === false ? 0 : 1;
    raw.categories = typeof raw.categories === 'string' ? raw.categories.split(/[,，]/).map((x) => x.trim()).filter(Boolean) : raw.categories;
    next = config.normalizeSite(raw, arr.length);
    next.group = raw.group || '';
  } else if (kind === 'parse') {
    next = config.normalizeParse({ name: item.name, type: item.type, url: item.url, ext: { flag: item.flag || [], header: item.header || {} } });
  } else {
    next = { name: String(item.name || '直播'), url: String(item.url || ''), epg: String(item.epg || ''), logo: String(item.logo || ''), ua: String(item.ua || ''), referer: String(item.referer || ''), header: item.header || {}, type: 0 };
  }
  const idx = item.id ? arr.findIndex((x) => x.id === item.id) : -1;
  if (idx >= 0) {
    next.id = arr[idx].id;
    if (kind === 'site') next.key = arr[idx].key;
    next.enabled = item.enabled !== false;
    next.origin = arr[idx].origin;
    next.folder = userFolder(item.folder !== undefined ? item.folder : arr[idx].folder);
    arr[idx] = next;
  } else {
    if (kind === 'site') { next.key = uniqueKey(arr, next.key); next.id = next.key; } else next.id = uid();
    next.enabled = true;
    next.origin = 'manual';
    next.folder = userFolder(item.folder);
    arr.unshift(next);
  }
  persist();
  return next;
}

function remove(kind, ids) {
  const d = data();
  const set = new Set(ids);
  d[LIST[kind]] = d[LIST[kind]].filter((x) => !set.has(x.id));
  persist();
}

// ---------- 文件夹：源管理里收纳用的，不影响源怎么用 ----------
/** 人自己建的文件夹里，这个名字还在不在（不在就当没放进文件夹） */
function userFolder(name) {
  const n = String(name || '').trim();
  return n && (data().folders || []).includes(n) ? n : '';
}
function folders() {
  const d = data();
  const names = [];
  for (const n of d.folders || []) if (n && !names.includes(n)) names.push(n);
  const count = (k, n) => d[k].filter((x) => (x.folder || '') === n).length;
  return names.map((name) => ({ name, sites: count('sites', name), parses: count('parses', name), lives: count('lives', name) }));
}
function folderName(name, except) {
  const n = String(name || '').trim();
  if (!n) throw new Error('文件夹要有个名字');
  if (n.length > 24) throw new Error('名字太长了，最多 24 个字');
  if (n !== except && (data().folders || []).includes(n)) throw new Error('已经有一个叫「' + n + '」的文件夹了');
  return n;
}
function addFolder(name) {
  const d = data();
  const n = folderName(name);
  d.folders = (d.folders || []).concat(n);
  persist();
  return n;
}
function renameFolder(from, to) {
  const d = data();
  if (!(d.folders || []).includes(from)) throw new Error('找不到这个文件夹');
  const n = folderName(to, from);
  d.folders = d.folders.map((x) => (x === from ? n : x));
  for (const k of Object.values(LIST)) for (const x of d[k]) if (x.folder === from) x.folder = n;
  persist();
  return n;
}
/** 删掉文件夹：里面的源不删，挪回外面 */
function removeFolder(name) {
  const d = data();
  let moved = 0;
  for (const k of Object.values(LIST)) for (const x of d[k]) if (x.folder === name) { x.folder = ''; moved++; }
  d.folders = (d.folders || []).filter((x) => x !== name);
  persist();
  return moved;
}
/** 把几个源放进文件夹（folder 为空就是拿出来） */
function moveTo(kind, ids, folder) {
  const d = data();
  const to = String(folder || '').trim();
  if (to && !(d.folders || []).includes(to)) throw new Error('找不到这个文件夹');
  const set = new Set(ids);
  const out = { moved: 0 };
  for (const x of d[LIST[kind]] || []) {
    if (!set.has(x.id)) continue;
    x.folder = to;
    out.moved++;
  }
  if (out.moved) persist();
  return out;
}

/** 电脑上跑不了的源（安卓 Jar 等）：直接清掉，返回清了几个 */
function dropUnsupported() {
  const d = data();
  const before = d.sites.length;
  const others = d.parses.length + d.lives.length;
  d.sites = d.sites.filter((x) => usable('site', x));
  d.parses = d.parses.filter((x) => usable('parse', x));
  d.lives = d.lives.filter((x) => usable('live', x));
  const n = before - d.sites.length;
  if (n || others !== d.parses.length + d.lives.length) persist();
  return n;
}

function setEnabled(kind, ids, enabled) {
  const set = new Set(ids);
  for (const x of list(kind)) if (set.has(x.id)) x.enabled = !!enabled;
  persist();
}

function clear(kinds) {
  const d = data();
  for (const k of kinds) {
    if (LIST[k]) d[LIST[k]] = [];
    if (k === 'extra') d.extra = EMPTY().extra;
  }
  persist();
}

function replaceAll(next) {
  lib = own(next);
  persist();
}

module.exports = { data, runtime, importConfig, list, save, remove, setEnabled, clear, stats, replaceAll, dropUnsupported, usable, fixParse, folders, addFolder, renameFolder, removeFolder, moveTo };
