'use strict';
const crypto = require('crypto');

function b64e(str) {
  return Buffer.from(String(str), 'utf8').toString('base64url');
}

function b64d(str) {
  if (!str) return '';
  return Buffer.from(String(str).replace(/\+/g, '-').replace(/\//g, '_'), 'base64url').toString('utf8');
}

function md5(str) {
  return crypto.createHash('md5').update(String(str), 'utf8').digest('hex');
}

function sha1(str) {
  return crypto.createHash('sha1').update(String(str), 'utf8').digest('hex');
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isJsonObject(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return false;
  try { JSON.parse(t); return true; } catch { return false; }
}

function tryJson(text, fallback = null) {
  if (text === null || text === undefined) return fallback;
  if (typeof text === 'object') return text;
  try { return JSON.parse(text); } catch { return fallback; }
}

/** 字符串里直接写了换行、制表符这类控制字符的（不少手写的配置有）：换成转义的写法 */
function escapeControls(text) {
  let out = '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { out += c + (text[i + 1] === undefined ? '' : text[++i]); continue; }
      if (c === quote) quote = '';
      else if (c < ' ') { out += c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'); continue; }
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '/' && text[i + 1] === '/') { const j = text.indexOf('\n', i); const end = j < 0 ? text.length : j; out += text.slice(i, end); i = end - 1; continue; } // 注释里的引号不算
    else if (c === '/' && text[i + 1] === '*') { const j = text.indexOf('*/', i + 2); const end = j < 0 ? text.length : j + 2; out += text.slice(i, end); i = end - 1; continue; }
    out += c;
  }
  return out;
}

/** 宽松 JSON 解析（允许注释、尾逗号等；字符串里夹着控制字符的也认）。 */
function parseLoose(text) {
  try { return JSON.parse(text); } catch (e) {
    const JSON5 = require('json5');
    try { return JSON5.parse(text); } catch (e2) {
      const fixed = escapeControls(String(text));
      if (fixed === text) throw e2;
      try { return JSON.parse(fixed); } catch { return JSON5.parse(fixed); }
    }
  }
}

function resolveUrl(base, rel) {
  if (!rel) return base || '';
  if (!base) return rel;
  try { return new URL(rel, base).href; } catch { return rel; }
}

/** 并发限制执行 */
async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const workers = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (i < items.length) {
      const idx = i++;
      try { results[idx] = await fn(items[idx], idx); } catch (e) { results[idx] = undefined; }
    }
  });
  await Promise.all(workers);
  return results;
}

function withTimeout(promise, ms, msg = '操作超时') {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); }),
  ]).finally(() => clearTimeout(t));
}

/** 判断地址是否像视频直链（参照 TVBox Sniffer 规则）。 */
const SNIFFER = /https?:\/\/[^\s]{12,}\.(?:m3u8|mp4|mkv|flv|mp3|m4a|aac|mpd)(?:\?.*)?|https?:\/\/.*?video\/tos[^\s]*|rtmp:[^\s]+/i;

module.exports = { b64e, b64d, md5, sha1, sleep, isJsonObject, tryJson, parseLoose, resolveUrl, pool, withTimeout, SNIFFER };
