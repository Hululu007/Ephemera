'use strict';
// 规则型/接口型站点适配器：XBPQ、XYQ、AppYsV2（移植自 zyfun）、AppGet / AppQi / AppFox（apps.js）以及 T4 catvod、drpy(js0) 接口
const http = require('../http');
const log = require('../log');

const ZY = { xbpq: () => require('./zy/xbpq'), xyq: () => require('./zy/xyq'), appys: () => require('./zy/appys') };
const KINDS = new Set(['xbpq', 'xyq', 'appys', 'appget', 'appqi', 'appfox', 'catvod', 'drpy0', 'animeko']);
const cache = new Map();

async function getJson(url, opts = {}) {
  const r = await http.text(url, Object.assign({ timeout: 15000 }, opts));
  try { return JSON.parse(r.text); } catch { throw new Error('接口返回的不是 JSON（HTTP ' + r.code + '）'); }
}

class CatvodAdapter {
  constructor(src) { this.api = src.api.replace(/\/$/, ''); this.header = src.header; }
  post(path, data) { return getJson(this.api + path, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, this.header), body: JSON.stringify(data || {}) }); }
  async init() { await this.post('/init', {}).catch(() => {}); }
  home() { return this.post('/home', {}); }
  async homeVod() { return { list: [] }; }
  category({ tid, page, extend }) { return this.post('/category', { id: tid, page, filters: extend || {} }); }
  detail({ ids }) { return this.post('/detail', { id: ids }); }
  search({ wd, page }) { return this.post('/search', { wd, pg: page }); }
  async play({ flag, play }) {
    const r = await this.post('/play', { flag, id: play });
    return { url: r.url || '', headers: r.header || r.headers || {}, parse: r.parse || 0, jx: r.jx || 0 };
  }
}

class DrpyJs0Adapter {
  constructor(src) { this.api = src.api; this.header = src.header; }
  get(params) { return getJson(params ? http.withQuery(this.api, params) : this.api, { headers: this.header }); }
  async init() {}
  home() { return this.get(); }
  homeVod() { return this.get(); }
  category({ tid, page, extend }) { return this.get({ ac: 'videolist', t: tid, pg: page, f: JSON.stringify(extend || {}) }); }
  detail({ ids }) { return this.get({ ac: 'detail', ids }); }
  search({ wd, page }) { return this.get({ ac: 'detail', wd, pg: page }); }
  async play({ flag, play }) {
    const r = await this.get({ flag, play });
    return { url: r.url || '', headers: r.header || r.headers || {}, parse: r.parse || 0, jx: r.jx || 0 };
  }
}

function make(site) {
  const src = { id: site.key, key: site.key, name: site.name, api: site.api, ext: site.ext || '', categories: [], header: site.header || {} };
  if (site.kind === 'animeko') return new (require('./animeko').AnimekoAdapter)(src);
  if (site.kind === 'catvod') return new CatvodAdapter(src);
  if (site.kind === 'drpy0') return new DrpyJs0Adapter(src);
  if (site.kind === 'appget' || site.kind === 'appqi') return new (require('./apps').GetAppAdapter)(src, site.kind === 'appqi' ? 'qi' : 'get');
  if (site.kind === 'appfox') return new (require('./apps').FoxAdapter)(src);
  if (site.kind === 'appys' && !src.ext) src.ext = site.api;
  const Cls = ZY[site.kind]();
  return new Cls(src);
}

function get(site) {
  const k = [site.key, site.kind, site.api, site.ext].join('|');
  let e = cache.get(k);
  if (!e) {
    const inst = make(site);
    e = { inst, ready: Promise.resolve().then(() => inst.init()) };
    e.ready.catch((err) => { cache.delete(k); log.error(site.name, '初始化失败: ' + err.message); });
    cache.set(k, e);
    if (cache.size > 40) cache.delete(cache.keys().next().value);
  }
  return e;
}

async function call(site, method, doc) {
  const e = get(site);
  await e.ready;
  try {
    return await e.inst[method](doc);
  } catch (err) {
    log.error(site.name, `${method} 出错: ${err.message}`);
    throw err;
  }
}

module.exports = { has: (kind) => KINDS.has(kind), call, clear: () => cache.clear() };
