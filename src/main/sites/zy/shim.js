'use strict';
// zyfun 适配器的运行垫片：把它依赖的工具函数、网络请求、日志接到本项目的实现
const JSON5 = require('json5');
const crypto = require('crypto');
const http = require('../../http');
const log = require('../../log');
const { Parser } = require('../../spider/parser');
const rule = require('./rule');

const parser = new Parser();
const getHome = (str) => { if (typeof str !== 'string') return str; try { return new URL(str).origin; } catch { return str; } };
function urlResolve(from = '', to = '') {
  try {
    const base = new URL(from, 'resolve://');
    const r = new URL(to, base);
    return r.protocol === 'resolve:' ? `${r.pathname}${r.search}${r.hash}` : r.href;
  } catch { return from; }
}
const buildUrl = (baseUrl, append = '') => {
  try {
    const u = new URL(baseUrl);
    const api = u.origin + u.pathname.replace(/\/$/, '');
    if (/^[?&]/.test(append)) {
      const q = new URLSearchParams(u.search);
      new URLSearchParams(append).forEach((v, k) => q.set(k, v));
      const s = q.toString();
      return s ? `${api}?${s}` : api;
    }
    const extra = append.replace(/^\/+/, '');
    return extra ? `${api}/${extra}` : api;
  } catch { return baseUrl; }
};
function isJsonStr(v) {
  if (typeof v !== 'string' || !v.trim()) return false;
  try { const o = JSON5.parse(v); return o !== null && typeof o === 'object'; } catch { return false; }
}

const Z = {
  MOBILE_UA: http.MOBILE_UA,
  PC_UA: http.CHROME_UA,
  dist_default: JSON5,
  hash: { 'md5-32': ({ src }) => crypto.createHash('md5').update(String(src)).digest('hex') },
  jinja_default: { render: (tpl, data) => String(tpl).replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (data && data[k] !== undefined && data[k] !== null ? data[k] : '')) },
  pdfh: (html, r) => parser.parseDomForUrl(html, r, ''),
  pdfa: (html, r) => parser.parseDomForArray(html, r),
  pd: (html, r, base) => parser.parseDomForUrl(html, r, base || ''),
  getHome, urlResolve, buildUrl, isJsonStr,
  ...rule,
};

/** axios 风格的请求 */
async function request(opts) {
  const method = (opts.method || 'GET').toUpperCase();
  let url = opts.url;
  if (opts.params) {
    const p = {};
    for (const [k, v] of Object.entries(opts.params)) if (v !== undefined && v !== null) p[k] = typeof v === 'object' ? JSON.stringify(v) : v;
    url = http.withQuery(url, p);
  }
  const headers = Object.assign({}, opts.headers || {});
  let body;
  if (opts.data !== undefined && opts.data !== null && method !== 'GET') {
    const ct = http.getHeader(headers, 'content-type') || '';
    if (typeof opts.data === 'string') {
      body = opts.data;
      if (!ct) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    } else if (/x-www-form-urlencoded/.test(ct)) body = http.buildQuery(opts.data);
    else { body = JSON.stringify(opts.data); if (!ct) headers['Content-Type'] = 'application/json'; }
  }
  const r = await http.text(url, { method, headers, body, timeout: opts.timeout || 15000 });
  let data = r.text;
  if (opts.responseType !== 'text') {
    const t = data.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) { try { data = JSON.parse(t); } catch { /* 保持文本 */ } }
  }
  return { data, headers: r.headers, status: r.code };
}

function logger(tag) {
  const fmt = (a) => a.map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.message : JSON.stringify(x))).join(' ').slice(0, 400);
  return {
    info: (...a) => log.info(tag, fmt(a)), debug: () => {}, warn: (...a) => log.warn(tag, fmt(a)), error: (...a) => log.error(tag, fmt(a)),
  };
}

module.exports = { Z, request, logger };
