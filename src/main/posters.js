'use strict';
// 海报缓存：图片第一次取回来就存在本机，之后直接从硬盘给，卡片不再受网络快慢的影响。
// 取的时候排队（同时最多几张）、取不到自己再试；豆瓣的图有好几台镜像机器，这台不行换一台。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('./http');
const log = require('./log');
const fg = require('./fg');

const MAX = 8; // 同时最多取几张
const LIMIT = 300 * 1024 * 1024; // 缓存超过这么大就清掉最久没动过的
const KEEP = 200 * 1024 * 1024;
let dir = '';
let active = 0;
const waiting = [];
const pending = new Map(); // 地址 → 正在取的那一次

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fileOf = (url) => { const h = crypto.createHash('sha1').update(url).digest('hex'); return path.join(dir, h.slice(0, 2), h.slice(2)); };

/** 看开头几个字节认出是什么图片 */
function typeOf(buf) {
  if (buf.length < 4) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 12 && buf.toString('latin1', 4, 8) === 'ftyp') return 'image/avif';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  const head = buf.toString('utf8', 0, Math.min(buf.length, 300)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return '';
}

// 豆瓣的图片：img1 / img2 / img3 / img9 是同一份内容的几台机器
function mirrors(url) {
  const m = /^(https?:\/\/img)(\d)(\.doubanio\.com\/.*)$/.exec(url);
  return m ? [url].concat(['1', '2', '3', '9'].filter((n) => n !== m[2]).map((n) => m[1] + n + m[3])) : [url, url];
}

async function fetchOne(url, headers) {
  const r = await http.request(url, { headers, timeout: 15000, maxSize: 10 * 1024 * 1024 });
  if (r.code !== 200) throw new Error('HTTP ' + r.code);
  const type = typeOf(r.body);
  if (!type) throw new Error('取回来的不是图片');
  return r.body;
}

async function download(url, headers) {
  const list = mirrors(url).slice(0, 3);
  let err;
  for (let i = 0; i < list.length; i++) {
    try { return await fetchOne(list[i], headers); } catch (e) { err = e; if (i < list.length - 1) await sleep(350 * (i + 1)); }
  }
  throw err;
}

function slot() {
  if (active < MAX) { active++; return Promise.resolve(); }
  return new Promise((res) => waiting.push(res));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else active--;
}

/** 这张图在本机的文件（没有就去取）。取不到抛错 */
function get(url, headers) {
  if (!dir) return Promise.reject(new Error('缓存还没准备好'));
  const file = fileOf(url);
  const old = pending.get(url);
  if (old) return old;
  const job = (async () => {
    try { const st = await fs.promises.stat(file); if (st.size > 0) return file; } catch { /* 还没有 */ }
    await slot();
    try {
      const body = await download(url, headers || {});
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const tmp = file + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp';
      await fs.promises.writeFile(tmp, body);
      await fs.promises.rename(tmp, file);
      return file;
    } finally { release(); }
  })();
  pending.set(url, job);
  job.then(() => pending.delete(url), () => pending.delete(url));
  return job;
}

/** 给界面发图片：本机有就直接给 */
async function serve(req, res, url, headers) {
  const file = await get(url, headers);
  const fd = await fs.promises.open(file, 'r');
  try {
    const st = await fd.stat();
    const head = Buffer.alloc(Math.min(320, st.size));
    await fd.read(head, 0, head.length, 0);
    res.writeHead(200, { 'Content-Type': typeOf(head) || 'image/jpeg', 'Content-Length': st.size, 'Cache-Control': 'max-age=2592000, immutable' });
    if (req.method === 'HEAD') return res.end();
    await new Promise((resolve, reject) => { const s = fd.createReadStream({ start: 0, autoClose: false }); s.on('error', reject); s.on('end', resolve); res.on('close', resolve); s.pipe(res); });
  } finally { fd.close().catch(() => {}); }
}

/** 先把一批图片取回来放着（首页两栏、博物馆第一屏），界面要的时候就已经在本机了 */
let warmGen = 0;
async function warm(list) {
  const gen = ++warmGen;
  let n = 0;
  const run = async () => { while (n < list.length && gen === warmGen) { const [url, headers] = list[n++]; await fg.calm(); await fg.idle(8000); if (url && gen === warmGen) await get(url, headers).catch(() => {}); } };
  await Promise.all([run(), run(), run(), run()]);
}

/** 缓存太大了：把最久没动过的清掉 */
async function prune() {
  try {
    const all = [];
    let total = 0;
    for (const d of await fs.promises.readdir(dir)) {
      const sub = path.join(dir, d);
      let names;
      try { names = await fs.promises.readdir(sub); } catch { continue; }
      for (const f of names) { try { const st = await fs.promises.stat(path.join(sub, f)); all.push([path.join(sub, f), st.size, st.mtimeMs]); total += st.size; } catch { /* 刚被删了 */ } }
      await sleep(0);
    }
    if (total <= LIMIT) return;
    all.sort((a, b) => a[2] - b[2]);
    for (const [f, size] of all) { if (total <= KEEP) break; await fs.promises.rm(f, { force: true }); total -= size; }
    log.info('海报', '缓存清理完了');
  } catch (e) { log.warn('海报', '清理缓存出错：' + e.message); }
}

/** 现在缓存了多少：{ bytes, files } */
async function size() {
  let bytes = 0;
  let files = 0;
  try {
    for (const d of await fs.promises.readdir(dir)) {
      let names;
      try { names = await fs.promises.readdir(path.join(dir, d)); } catch { continue; }
      for (const f of names) { try { bytes += (await fs.promises.stat(path.join(dir, d, f))).size; files++; } catch { /* 刚被删了 */ } }
      await sleep(0);
    }
  } catch { /* 还没有缓存 */ }
  return { bytes, files };
}

/** 全部清掉；之后用到哪张再取哪张 */
async function clear() {
  warmGen++;
  try { for (const d of await fs.promises.readdir(dir)) await fs.promises.rm(path.join(dir, d), { recursive: true, force: true }); } catch { /* 没有就算了 */ }
}

function init(d) {
  dir = d;
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 建不了就不缓存 */ }
  const t = setTimeout(prune, 90000);
  if (t.unref) t.unref();
}

module.exports = { init, get, serve, warm, typeOf, size, clear };
