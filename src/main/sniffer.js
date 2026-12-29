'use strict';
// 网页嗅探：隐藏的浏览器窗口加载页面，拦截其中的视频请求（m3u8/mp4/flv 等）
const { BrowserWindow, session, app } = require('electron');
const http = require('./http');
const log = require('./log');
const { SNIFFER } = require('./util');

let ses = null;
const jobs = new Map(); // webContentsId -> job
let getConfig = () => null;
let defaultUA = '';

function ruleOf(url) {
  const cfg = getConfig();
  if (!cfg || !cfg.rules || !cfg.rules.length) return null;
  let hosts = '';
  try {
    const u = new URL(url);
    hosts = u.hostname;
    const inner = u.searchParams.get('url');
    if (inner) { try { hosts += ',' + new URL(inner).hostname; } catch {} }
  } catch { return null; }
  for (const r of cfg.rules) {
    for (const h of r.hosts || []) {
      if (!h) continue;
      if (h === '*' || hosts.includes(h)) return r;
      try { if (new RegExp(h).test(hosts)) return r; } catch {}
    }
  }
  return null;
}

function testAny(list, url) {
  for (const x of list || []) {
    if (!x) continue;
    if (url.includes(x)) return true;
    try { if (new RegExp(x).test(url)) return true; } catch {}
  }
  return false;
}

/** 参照 TVBox Sniffer.isVideoFormat */
function isVideoFormat(url) {
  const rule = ruleOf(url);
  if (rule) {
    if (testAny(rule.exclude, url)) return false;
    const sniffRegex = (rule.regex || []).filter((r) => !r.includes('#EXT'));
    if (testAny(sniffRegex, url)) return true;
  }
  if (url.includes('url=http') || url.includes('v=http') || url.includes('.html')) return false;
  return SNIFFER.test(url);
}

function isAd(url) {
  const cfg = getConfig();
  if (!cfg || !cfg.ads || !cfg.ads.length) return false;
  let host = '';
  try { host = new URL(url).hostname; } catch { return false; }
  return cfg.ads.some((a) => a && (host === a || host.endsWith('.' + a) || (a.length > 4 && host.includes(a))));
}

function pickHeaders(h) {
  const out = {};
  for (const [k, v] of Object.entries(h || {})) {
    if (/^(referer|user-agent|cookie|origin|authorization)$/i.test(k)) out[k.replace(/(^|-)\w/g, (m) => m.toUpperCase())] = v;
  }
  return out;
}

function headerOf(headers, name) {
  for (const k of Object.keys(headers || {})) if (k.toLowerCase() === name) return Array.isArray(headers[k]) ? headers[k][0] : headers[k];
  return '';
}

function setup(configGetter) {
  getConfig = configGetter;
  ses = session.fromPartition('sniffer');
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(false));
  const reqHeaders = new Map();
  ses.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, cb) => {
    const job = jobs.get(details.webContentsId);
    if (!job || job.done) return cb({ requestHeaders: details.requestHeaders });
    const url = details.url;
    if (details.resourceType !== 'mainFrame' && isAd(url)) return cb({ cancel: true });
    const headers = details.requestHeaders;
    if (details.resourceType === 'mainFrame' && job.headers) {
      for (const [k, v] of Object.entries(job.headers)) if (!/^user-agent$/i.test(k)) headers[k] = v;
    }
    // 由调用方自己认的时候（Animeko 的规则），套着的播放页的地址也拿来认：有的站把视频地址直接写在 iframe 的地址里（…/player.php?url=…mp4）
    if (details.resourceType !== 'mainFrame' && (details.resourceType !== 'subFrame' || job.pick) && /^https?:/.test(url)) {
      // pick：由调用方自己认（Animeko 的源按各自的正则认，还可能从地址里取出真正的视频地址）
      const hit = job.pick ? job.pick(url) : (job.match ? job.match(url) : isVideoFormat(url)) ? url : null;
      if (hit) {
        job.found(hit, headers);
        return cb({ cancel: true });
      }
      if (job.extraCheck) {
        job.extraCheck(url).then((ok) => {
          if (ok) { job.found(url, headers); cb({ cancel: true }); } else { reqHeaders.set(details.id, headers); cb({ requestHeaders: headers }); }
        }).catch(() => cb({ requestHeaders: headers }));
        return;
      }
    }
    reqHeaders.set(details.id, headers);
    if (reqHeaders.size > 2000) reqHeaders.clear();
    cb({ requestHeaders: headers });
  });
  ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, cb) => {
    const job = jobs.get(details.webContentsId);
    if (job && !job.done && details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') {
      const ct = String(headerOf(details.responseHeaders, 'content-type')).toLowerCase();
      if (/mpegurl|video\/(mp4|x-flv|webm|x-matroska)|application\/dash\+xml/.test(ct) && !isAd(details.url) && !(job.excluded && job.excluded(details.url))) {
        job.found(details.url, reqHeaders.get(details.id) || {});
        reqHeaders.delete(details.id);
        return cb({ cancel: true });
      }
    }
    reqHeaders.delete(details.id);
    cb({});
  });
  app.on('certificate-error', (event, wc, url, error, cert, callback) => {
    if (wc && jobs.has(wc.id)) { event.preventDefault(); callback(true); }
  });
}

let active = 0;

/**
 * 嗅探页面中的视频地址
 * @returns {Promise<{url:string, headers:object}>}
 */
function sniff(pageUrl, opts = {}) {
  return new Promise((resolve, reject) => {
    if (!ses) return reject(new Error('嗅探器未初始化'));
    const timeout = (opts.timeout || 20) * 1000;
    const headers = http.normalizeHeaders(opts.headers || {});
    const ua = headers['User-Agent'] || defaultUA || http.CHROME_UA;
    active++;
    const win = new BrowserWindow({
      show: !!process.env.TVBOX_SHOW_SNIFFER,
      width: 1024,
      height: 640,
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
        offscreen: false,
      },
    });
    const wc = win.webContents;
    wc.setAudioMuted(true);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    let timer = null;
    const rx = (src) => { try { return src ? new RegExp(src, 'i') : null; } catch { return null; } };
    const custom = rx(opts.customRegex);
    const exclude = rx(opts.snifferExclude);
    const job = {
      done: false,
      headers,
      extraCheck: opts.extraCheck,
      pick: typeof opts.pick === 'function' ? (u) => { try { return opts.pick(u) || null; } catch { return null; } } : null,
      excluded: exclude ? (u) => exclude.test(u) : null,
      match: custom || exclude ? (u) => !(exclude && exclude.test(u)) && (custom ? custom.test(u) : isVideoFormat(u)) : null,
      found(url, reqHeaders) {
        if (job.done) return;
        job.done = true;
        const h = pickHeaders(reqHeaders);
        if (!h['User-Agent']) h['User-Agent'] = ua;
        log.info('嗅探', '命中 ' + url);
        finish();
        resolve({ url, headers: h });
      },
    };
    const finish = () => {
      clearTimeout(timer);
      jobs.delete(wc.id);
      active--;
      setTimeout(() => { try { if (!win.isDestroyed()) win.destroy(); } catch {} }, 50);
    };
    jobs.set(wc.id, job);
    timer = setTimeout(() => {
      if (job.done) return;
      job.done = true;
      finish();
      reject(new Error('嗅探超时，未找到视频地址'));
    }, timeout);
    if (opts.signal) opts.signal.addEventListener('abort', () => {
      if (job.done) return;
      job.done = true;
      finish();
      reject(new Error('已取消'));
    }, { once: true });
    wc.on('did-finish-load', () => {
      if (job.done) return;
      const scripts = [];
      if (opts.runScript) scripts.push(opts.runScript);
      const rule = ruleOf(pageUrl);
      if (rule && rule.script) scripts.push(...rule.script);
      if (opts.click) {
        const c = opts.click.trim();
        if (/^[#.\w\s>[\]=:"'-]+$/.test(c) && !/[;()]/.test(c)) scripts.push(`document.querySelectorAll(${JSON.stringify(c)}).forEach(function(e){e.click()})`);
        else scripts.push(c.replace(/^javascript:/, ''));
      }
      for (const s of scripts) wc.executeJavaScript(`(function(){try{${s}}catch(e){}})()`, true).catch(() => {});
    });
    if (opts.initScript) wc.on('dom-ready', () => { wc.executeJavaScript(`(function(){try{${opts.initScript}}catch(e){}})()`, true).catch(() => {}); });
    wc.on('render-process-gone', () => {
      if (job.done) return;
      job.done = true;
      finish();
      reject(new Error('嗅探页面崩溃'));
    });
    log.info('嗅探', '开始 ' + pageUrl);
    const loadOpts = { userAgent: ua };
    if (headers.Referer) loadOpts.httpReferrer = headers.Referer;
    const extra = Object.entries(headers).filter(([k]) => !/^(user-agent|referer)$/i.test(k)).map(([k, v]) => `${k}: ${v}`).join('\n');
    if (extra) loadOpts.extraHeaders = extra + '\n';
    // 规则要求带上的 Cookie（比如 quality=1080 让站点默认给高清）：先放进嗅探用的会话，再打开页面
    const cookies = String(opts.cookies || '').split(';').map((x) => x.trim()).filter((x) => x.includes('='));
    const ready = cookies.length
      ? Promise.all(cookies.map((c) => { const i = c.indexOf('='); let origin = pageUrl; try { origin = new URL(pageUrl).origin + '/'; } catch { /* 照原样 */ } return ses.cookies.set({ url: origin, path: '/', name: c.slice(0, i).trim(), value: c.slice(i + 1).trim() }).catch(() => {}); })) // 整个站点都带上（套着的播放页常在别的目录）
      : Promise.resolve();
    ready.then(() => { if (!job.done) return win.loadURL(pageUrl, loadOpts); }).catch((e) => {
      // 页面加载失败（如被取消的请求）不一定代表失败，继续等待
      if (!job.done && /ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_REFUSED|ERR_INVALID_URL/.test(e.message)) {
        job.done = true;
        finish();
        reject(new Error('页面加载失败：' + e.message));
      }
    });
  });
}

module.exports = { setup, sniff, isVideoFormat, setUA: (ua) => { defaultUA = ua || ''; }, get active() { return active; } };
