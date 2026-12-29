'use strict';
// 投屏：在局域网里找支持 DLNA 的电视、盒子，把正在看的视频交给它播放
const dgram = require('dgram');
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const log = require('./log');

const AVT = 'urn:schemas-upnp-org:service:AVTransport:1';
const devices = new Map(); // id -> { id, name, location, control, host }
let relay = null; // { server, port, token, target }
let proxyBase = () => '';

const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tag = (xml, name) => { const m = new RegExp('<(?:[\\w-]+:)?' + name + '[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?' + name + '>', 'i').exec(xml || ''); return m ? m[1].trim() : ''; };
const unesc = (s) => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

function request(url, { method = 'GET', headers = {}, body, timeout = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers, timeout }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ code: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('设备没有响应')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a);
  return out;
}

/** 电脑上和设备在同一个网段的那个地址：电视要靠它连回来取视频 */
function localAddressFor(host) {
  if (/^127\./.test(host) || host === 'localhost') return '127.0.0.1';
  const ip = (s) => s.split('.').reduce((n, x) => (n * 256) + (+x), 0);
  const all = lanAddresses();
  const hit = /^\d+\.\d+\.\d+\.\d+$/.test(host) && all.find((a) => { const m = ip(a.netmask); return ((ip(a.address) & m) >>> 0) === ((ip(host) & m) >>> 0); });
  return (hit || all[0] || { address: '127.0.0.1' }).address;
}

async function describe(location) {
  const r = await request(location, { timeout: 4000 });
  if (r.code >= 400) throw new Error('HTTP ' + r.code);
  const xml = r.text;
  const services = xml.match(/<service>[\s\S]*?<\/service>/gi) || [];
  const svc = services.find((s) => /AVTransport/i.test(tag(s, 'serviceType')));
  if (!svc) return null;
  const base = tag(xml, 'URLBase') || location;
  const control = new URL(unesc(tag(svc, 'controlURL')), base).href;
  return { id: crypto.createHash('md5').update(tag(xml, 'UDN') || location).digest('hex').slice(0, 12), name: unesc(tag(xml, 'friendlyName')) || new URL(location).hostname, location, control, host: new URL(location).hostname };
}

/** 找设备：向局域网广播一次查询，等回应 */
function discover(wait = 2600) {
  return new Promise((resolve) => {
    const found = new Set();
    const jobs = [];
    const sockets = [];
    const msg = Buffer.from(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2', 'ST: ' + AVT, '', ''].join('\r\n'));
    const onMessage = (buf) => {
      const m = /^location:\s*(\S+)/im.exec(buf.toString('utf8'));
      if (!m || found.has(m[1])) return;
      found.add(m[1]);
      jobs.push(describe(m[1]).then((d) => { if (d) devices.set(d.id, d); return d; }).catch(() => null));
    };
    const targets = [['239.255.255.250', 1900]];
    // 测试用：向指定地址直接查询（多播在有些环境里不通）
    const extra = /^([\d.]+):(\d+)$/.exec(process.env.EPHEMERA_SSDP || '');
    if (extra) targets.push([extra[1], +extra[2]]);
    for (const addr of [undefined, ...lanAddresses().map((a) => a.address)]) {
      try {
        const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        sockets.push(sock);
        sock.on('message', onMessage);
        sock.on('error', () => {});
        sock.bind(0, addr, () => {
          for (const [host, port] of targets) for (let i = 0; i < 2; i++) setTimeout(() => { try { sock.send(msg, port, host, () => {}); } catch { /* 这个网卡发不出去 */ } }, i * 400);
        });
      } catch { /* 忽略 */ }
    }
    setTimeout(async () => {
      for (const s of sockets) { try { s.close(); } catch { /* 忽略 */ } }
      const list = (await Promise.all(jobs)).filter(Boolean);
      const seen = new Set();
      resolve(list.filter((d) => !seen.has(d.id) && seen.add(d.id)).map((d) => ({ id: d.id, name: d.name, host: d.host })));
    }, wait);
  });
}

async function soap(dev, action, args = {}) {
  const body = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>'
    + `<u:${action} xmlns:u="${AVT}"><InstanceID>0</InstanceID>${Object.entries(args).map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  const r = await request(dev.control, { method: 'POST', body, timeout: 8000, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${AVT}#${action}"`, 'Content-Length': Buffer.byteLength(body), Connection: 'close' } });
  if (r.code >= 400) throw new Error(unesc(tag(r.text, 'errorDescription')) || '设备拒绝了请求（' + r.code + '）');
  return r.text;
}

const deviceOf = (id) => { const d = devices.get(id); if (!d) throw new Error('找不到这台设备，请重新搜索'); return d; };

// ---------- 中转 ----------
// 需要带请求头、或者要经过本机代理的视频，电视自己取不到：临时开一个只认这一次投屏的中转口
function stopRelay() { if (relay) { try { relay.server.close(); } catch { /* 忽略 */ } relay = null; } }

function startRelay(src, host) {
  stopRelay();
  const token = crypto.randomBytes(9).toString('hex');
  const local = proxyBase();
  const addr = localAddressFor(host);
  const server = http.createServer((req, res) => {
    const prefix = '/' + token;
    if (!req.url.startsWith(prefix + '/')) { res.writeHead(403); return res.end(); }
    const out = `http://${addr}:${server.address().port}${prefix}`;
    const up = http.request(local + req.url.slice(prefix.length), { method: req.method, headers: Object.assign({}, req.headers, { host: new URL(local).host }) }, (r) => {
      const type = String(r.headers['content-type'] || '');
      if (!/mpegurl/i.test(type)) { res.writeHead(r.statusCode, r.headers); return r.pipe(res); }
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8').split(local).join(out);
        const headers = Object.assign({}, r.headers, { 'content-length': Buffer.byteLength(text) });
        delete headers['content-encoding'];
        delete headers['transfer-encoding'];
        res.writeHead(r.statusCode, headers);
        res.end(text);
      });
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, addr === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0', () => {
      relay = { server, token };
      resolve(`http://${addr}:${server.address().port}/${token}${src.slice(local.length)}`);
    });
  });
}

const NEED_RELAY = /^(referer|origin|cookie|authorization)$/i;

/** 电视能不能自己去取这个地址：要带来源、登录信息的，或者地址指向这台电脑的，都得由电脑转一道 */
const needsRelay = (url, headers) => Object.keys(headers || {}).some((k) => NEED_RELAY.test(k)) || /^https?:\/\/(127\.\d+\.\d+\.\d+|localhost|\[::1\])[:/]/i.test(url);

/** 开始投屏。url 是视频的原始地址，src 是经过本机代理的地址 */
async function play({ id, url, src, headers, title, kind }) {
  const dev = deviceOf(id);
  if (!/^https?:\/\//i.test(url || '')) throw new Error('这个视频地址不能投屏');
  const local = proxyBase();
  const needRelay = needsRelay(url, headers);
  let target = url;
  if (needRelay) {
    if (!src || !local || !src.startsWith(local)) throw new Error('这个视频需要经过本机转发，当前不能投屏');
    target = await startRelay(src, dev.host);
  } else stopRelay();
  const mime = kind === 'hls' ? 'application/vnd.apple.mpegurl' : 'video/mp4';
  const meta = '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">'
    + `<item id="0" parentID="-1" restricted="1"><dc:title>${esc(title || '视频')}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${mime}:*">${esc(target)}</res></item></DIDL-Lite>`;
  try { await soap(dev, 'Stop'); } catch { /* 本来就没在播 */ }
  await soap(dev, 'SetAVTransportURI', { CurrentURI: target, CurrentURIMetaData: meta });
  await soap(dev, 'Play', { Speed: 1 });
  log.info('投屏', `${dev.name}: ${title || ''}${needRelay ? '（经本机转发）' : ''}`);
  return { name: dev.name, relay: needRelay };
}

const hms = (s) => { s = Math.max(0, Math.floor(s || 0)); return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':'); };
const secs = (t) => { const p = String(t || '').split(':').map(Number); return p.length === 3 && p.every(Number.isFinite) ? (p[0] * 3600) + (p[1] * 60) + p[2] : 0; };

async function control(id, action, value) {
  const dev = deviceOf(id);
  if (action === 'pause') await soap(dev, 'Pause');
  else if (action === 'resume') await soap(dev, 'Play', { Speed: 1 });
  else if (action === 'seek') await soap(dev, 'Seek', { Unit: 'REL_TIME', Target: hms(value) });
  else if (action === 'stop') { try { await soap(dev, 'Stop'); } finally { stopRelay(); } }
  else throw new Error('不支持的操作');
  return true;
}

async function state(id) {
  const dev = deviceOf(id);
  const [pos, info] = await Promise.all([soap(dev, 'GetPositionInfo'), soap(dev, 'GetTransportInfo')]);
  return { position: secs(tag(pos, 'RelTime')), duration: secs(tag(pos, 'TrackDuration')), status: tag(info, 'CurrentTransportState') };
}

module.exports = { discover, play, control, state, stopRelay, needsRelay, setProxyBase: (fn) => { proxyBase = fn; } };
