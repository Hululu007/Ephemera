'use strict';
// 自动部署：给一个链接或本地文件，判断它是什么（配置、接口、爬虫脚本、直播列表、解析接口），然后加进源库
const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const config = require('./config');
const library = require('./library');
const store = require('./store');
const { parseLoose } = require('./util');

const HERE = /^(android|ios)$/.test(process.platform) ? '这台设备' : '电脑';

// 内置的 drpy 引擎；单独的 drpy 规则文件靠它运行
const DRPY_ENGINE = 'assets://js/lib/drpy2.min.js';
const LABEL = { cms: 'CMS 接口', 'cms-xml': 'CMS 接口', remote: 'T4 接口', js: 'JS 源', py: 'Python 源', xbpq: 'XBPQ 规则', xyq: 'XYQ 规则', spider: 'JS 源', rule: 'drpy 规则' };

const hostName = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const baseName = (p) => { let n = path.basename(String(p).split(/[?#]/)[0]); try { n = decodeURIComponent(n); } catch { /* 原样 */ } return n.replace(/\.[^.]+$/, ''); };

/** 判断一段 JS 是 drpy 规则还是独立的爬虫脚本 */
function sniffJs(text) {
  if (/__jsEvalReturn|export\s+default|export\s+(async\s+)?function\s+(init|home)\b|__JS_SPIDER__/.test(text)) return 'spider';
  if (/(^|[\s;])(var|let|const)\s+rule\s*=|Object\.assign\(\s*muban|^\s*rule\s*=/m.test(text)) return 'rule';
  if (/function\s+(init|home|homeVod|category|detail|play|search)\s*\(/.test(text)) return 'spider';
  return '';
}

/** 看内容认类型：config / catvod / cms / cms-xml / remote / live / py / rule / spider */
function classify(text, name) {
  const t = text.replace(/^﻿/, '').trim();
  const ext = path.extname(String(name).split(/[?#;]/)[0]).toLowerCase();
  if (t.startsWith('{') || t.startsWith('[')) {
    let j = null;
    try { j = parseLoose(t); } catch { /* 不是 JSON */ }
    if (j && typeof j === 'object' && !Array.isArray(j)) {
      if (j.video && Array.isArray(j.video.sites)) return 'catvod';
      if (Array.isArray(j.sites) || Array.isArray(j.lives) || Array.isArray(j.urls) || Array.isArray(j.storeHouse)) return 'config';
      if (Array.isArray(j.class) || Array.isArray(j.list)) return j.filters || !('pagecount' in j || 'total' in j || 'code' in j) ? 'remote' : 'cms';
      // 规则型：XBPQ 和 XYQ 的规则都是中文键名的 JSON
      if (j['分类url'] || j['主页url'] || j['搜索url'] && j['数组']) return 'xbpq';
      if (j['规则名'] && (j['首页推荐链接'] || j['分类链接'])) return 'xyq';
    }
    if (Array.isArray(j) && j.length && j[0] && j[0].channels) return 'live';
  }
  if (/^<\?xml|^<rss/i.test(t)) return 'cms-xml';
  if (/^#EXTM3U/.test(t) || /,\s*#genre#/.test(t)) return 'live';
  if (ext === '.py' || /class\s+Spider\s*\(/.test(t)) return 'py';
  const js = sniffJs(t);
  if (js) return js;
  return '';
}

function ruleTitle(text) {
  const m = /\btitle\s*:\s*(['"`])([^'"`\n]{1,40})\1/.exec(text);
  return m ? m[2] : '';
}

function addSite(item) {
  const extKey = (e) => (e && typeof e === 'object' ? JSON.stringify(e) : String(e || ''));
  const same = library.list('site').find((s) => s.api === item.api && extKey(s.ext) === extKey(item.ext));
  if (same) return { item: same, existed: true };
  return { item: library.save('site', Object.assign({ searchable: true, group: '' }, item)), existed: false };
}

/** 把本地文件收进数据目录，返回 file:// 地址（之后原文件挪走也不影响） */
function adopt(file) {
  const dir = path.join(store.dataDir, 'local', 'sources');
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(file);
  const stem = path.basename(file, ext).replace(/[^\w一-龥.-]+/g, '_') || 'source';
  let dest = path.join(dir, stem + ext);
  for (let i = 2; fs.existsSync(dest) && !fs.readFileSync(dest).equals(fs.readFileSync(file)); i++) dest = path.join(dir, `${stem}_${i}${ext}`);
  if (path.resolve(dest) !== path.resolve(file)) fs.copyFileSync(file, dest);
  return pathToFileURL(dest).href;
}

async function importAs(src, mode, type) {
  const r = await library.importConfig(src, { mode, type });
  if (r.kind === 'depot') return { kind: 'depot', urls: r.urls, message: `这是多仓配置，里面有 ${r.urls.length} 个仓库` };
  const jar = r.dropped ? `；另有 ${r.dropped} 个安卓 Jar 源${HERE}上跑不了，没有导入` : '';
  if (!r.added && mode !== 'override') return { kind: 'config', added: 0, existed: true, dropped: r.dropped, stats: r.stats, message: '这份配置已经导入过了，没有新的影视源' };
  return { kind: 'config', added: r.added, dropped: r.dropped, stats: r.stats, message: `导入了配置：${r.added} 个影视源${jar}` };
}

/**
 * @param {string} input 链接或本地文件路径
 * @param {{mode?: 'append'|'override', keep?: boolean}} opts mode 是配置文件的导入方式，默认追加；
 *   keep 为真时本地文件留在原处引用（扫描文件夹时用，脚本之间的相对引用才不会断），否则复制进数据目录
 * @returns {Promise<{kind: string, item?: object, existed?: boolean, message: string, urls?: object[]}>}
 */
async function deploy(input, opts = {}) {
  let src = String(input || '').trim().replace(/^["']+|["']+$/g, '');
  if (!src) throw new Error('请输入链接，或把文件拖进来');
  const mode = opts.mode === 'override' ? 'override' : 'append';
  if (/^file:\/\//i.test(src)) src = fileURLToPath(src);
  const isUrl = /^https?:\/\//i.test(src);
  if (!isUrl && fs.existsSync(src) && fs.statSync(src).isDirectory()) return scan(src, opts);
  const take = (file) => (opts.keep ? pathToFileURL(file).href : adopt(file));
  if (!isUrl && !(fs.existsSync(src) && fs.statSync(src).isFile())) {
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(src)) return deploy('http://' + src, opts);
    throw new Error('这既不是 http 链接，也不是一个存在的文件');
  }

  // 以 = 结尾的链接是解析接口（…?url=）
  if (isUrl && /[?&][\w-]+=$/.test(src)) {
    const same = library.list('parse').find((p) => p.url === src);
    if (same) return { kind: 'parse', item: same, existed: true, message: `解析接口「${same.name}」已经在列表里` };
    const item = library.save('parse', { name: hostName(src) || '解析', type: 0, url: src });
    return { kind: 'parse', item, message: `已添加解析接口「${item.name}」` };
  }

  const clean = isUrl ? src.split(';')[0] : src;
  let buf;
  try { buf = isUrl ? await config.fetchRaw(clean) : fs.readFileSync(src); } catch (e) { throw new Error('读取失败：' + e.message); }
  let text;
  try { text = config.decodeData(buf, isUrl ? src.split(';')[2] || '' : ''); } catch { text = buf.toString('utf8'); }
  const type = classify(text, clean);

  if (type === 'config') return importAs(src, mode, 'tvbox');
  if (type === 'catvod') return importAs(src, mode, 'catvod');
  if (type === 'live') {
    const url = isUrl ? src : take(src);
    const same = library.list('live').find((l) => l.url === url);
    if (same) return { kind: 'live', item: same, existed: true, message: `直播源「${same.name}」已经在列表里` };
    const item = library.save('live', { name: isUrl ? hostName(src) || '直播' : baseName(src), url });
    return { kind: 'live', item, message: `已添加直播源「${item.name}」` };
  }
  if (!type) throw new Error('认不出这是什么：不是配置、接口，也不是爬虫脚本');

  const ref = isUrl ? src : take(src);
  let site;
  if (type === 'rule') site = { name: ruleTitle(text) || baseName(clean), kind: 'js', api: DRPY_ENGINE, ext: ref };
  else if (type === 'spider') site = { name: baseName(clean), kind: 'js', api: ref };
  else if (type === 'py') site = { name: baseName(clean), kind: 'py', api: ref };
  else if (type === 'xbpq' || type === 'xyq') { const rule = parseLoose(text); site = { name: rule['站名'] || rule['规则名'] || baseName(clean), kind: type, api: type === 'xbpq' ? 'csp_XBPQ' : 'csp_XYQHiker', ext: rule }; }
  else site = { name: hostName(src) || baseName(clean), kind: type, api: ref };
  const r = addSite(site);
  const label = LABEL[type] || 'JS 源';
  return { kind: 'site', item: r.item, existed: r.existed, message: r.existed ? `「${r.item.name}」已经在列表里` : `已添加 ${label}「${r.item.name}」` };
}

// ---------- 扫描文件夹 ----------
// 这些目录和文件是别的脚本的依赖，不是独立的源
const SKIP_DIRS = new Set(['lib', 'libs', 'node_modules', 'base', '__pycache__', '.git', '.github', '.vscode', '.idea', 'dist', 'release']);
const LIB_NAME = /^(drpy\d*(\.min)?|cheerio(\.min)?|crypto-js|crypto|jsencrypt|gbk|模板|cat|similarity|uri(\.min)?|jinja\d?|json5|pako(\.min)?|node-rsa|big(number)?|axios|lodash|dayjs|sortname|util|utils|misc|ali|quark|uc|pan|cloud|log|localstorage|__init__)$/i;
const TEXT_EXT = new Set(['.json', '.js', '.mjs', '.py', '.txt', '.m3u', '.m3u8']);
const MAX_FILES = 3000;
const MAX_SIZE = 3 * 1024 * 1024;

function walk(root) {
  const files = [];
  const jars = [];
  const stack = [[root, 0]];
  while (stack.length && files.length < MAX_FILES) {
    const [dir, depth] = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 8 && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name.toLowerCase())) stack.push([full, depth + 1]);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (ext === '.jar' || ext === '.dex') jars.push(full);
        else if (TEXT_EXT.has(ext)) files.push(full);
      }
    }
  }
  return { files: files.sort(), jars };
}

/** 源库里已经引用到的本地文件（配置里的 api / ext / jar / 直播地址） */
function referenced() {
  const set = new Set();
  const add = (v) => { if (typeof v === 'string' && /^file:\/\//i.test(v)) { try { set.add(path.resolve(fileURLToPath(v.split(';')[0]))); } catch { /* 不是合法地址 */ } } };
  for (const s of library.list('site')) { add(s.api); add(s.ext); add(s.jar); }
  for (const l of library.list('live')) add(l.url);
  return set;
}

/**
 * 扫描一个文件夹（含子文件夹），把里面能认出来的东西按各自的类型部署。
 * 先导入整份的配置，再处理没被配置引用到的零散文件；被别的脚本依赖的库文件跳过。
 * @returns {Promise<{kind: 'scan', dir: string, results: object[], counts: object, message: string}>}
 */
async function scan(dir, opts = {}) {
  const { files, jars } = walk(dir);
  const results = [];
  const counts = { config: 0, site: 0, live: 0, parse: 0, existed: 0, skipped: 0, failed: 0, jar: jars.length };
  const rel = (f) => path.relative(dir, f) || path.basename(f);
  const read = (f) => { try { const st = fs.statSync(f); if (st.size > MAX_SIZE) return null; return config.decodeData(fs.readFileSync(f), ''); } catch { return null; } };
  const typed = files.map((f) => { const text = read(f); return { file: f, type: text == null ? '' : classify(text, f) }; });

  const run = async (f, type) => {
    try {
      const r = await deploy(f, { mode: 'append', keep: true });
      if (r.existed) counts.existed++;
      else if (r.kind === 'config') { counts.config++; counts.site += r.added || 0; }
      else counts[r.kind] = (counts[r.kind] || 0) + 1;
      results.push({ file: rel(f), type, ok: true, existed: !!r.existed, message: r.message });
    } catch (e) {
      counts.failed++;
      results.push({ file: rel(f), type, ok: false, message: e.message });
    }
  };

  // 整份配置先导入：它引用到的脚本就不用再单独加一遍
  for (const t of typed.filter((x) => x.type === 'config' || x.type === 'catvod')) await run(t.file, t.type);
  const used = referenced();
  for (const t of typed) {
    if (t.type === 'config' || t.type === 'catvod') continue;
    const stem = path.basename(t.file, path.extname(t.file));
    if (!t.type || t.type === 'cms' || t.type === 'cms-xml' || t.type === 'remote' || LIB_NAME.test(stem) || used.has(path.resolve(t.file))) { counts.skipped++; continue; }
    await run(t.file, t.type);
  }
  const parts = [];
  if (counts.config) parts.push(`${counts.config} 份配置`);
  if (counts.site) parts.push(`${counts.site} 个影视源`);
  if (counts.live) parts.push(`${counts.live} 个直播源`);
  const message = (parts.length ? `扫描了 ${files.length + jars.length} 个文件，部署了 ${parts.join('、')}` : `扫描了 ${files.length + jars.length} 个文件，没有找到新的可以部署的内容`)
    + (counts.existed ? `，${counts.existed} 个已经在列表里` : '') + (counts.failed ? `，${counts.failed} 个失败` : '') + (counts.jar ? `，${counts.jar} 个 Jar / Dex 在${HERE}上无法运行` : '');
  return { kind: 'scan', dir, results, counts, message };
}

module.exports = { deploy, scan, classify, sniffJs, DRPY_ENGINE };
