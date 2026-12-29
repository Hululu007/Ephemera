'use strict';
// 测试脚本里用到的 fetch：没有 WebAssembly 时 Node 自带的那个不能用（主程序本来就不用它），这里用 http 顶上
if (typeof WebAssembly === 'undefined') {
  const http = require('http');
  globalThis.fetch = (url, o = {}) => new Promise((resolve, reject) => {
    const req = http.request(url, { method: o.method || 'GET', headers: Object.assign({}, o.headers) }, (res) => {
      const list = [];
      res.on('data', (d) => list.push(d));
      res.on('error', reject);
      res.on('end', () => {
        const body = Buffer.concat(list);
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && o.redirect !== 'manual') return resolve(fetch(new URL(res.headers.location, url).href, o));
        const h = new Map(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v]));
        return resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, headers: { get: (k) => { const v = h.get(k.toLowerCase()); return v === undefined ? null : v; }, entries: () => h.entries(), forEach: (f) => h.forEach((v, k) => f(v, k)), [Symbol.iterator]: () => h.entries() }, url: String(url), text: async () => body.toString('utf8'), json: async () => JSON.parse(body.toString('utf8')), arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) });
      });
    });
    req.on('error', reject);
    if (o.signal) o.signal.addEventListener('abort', () => req.destroy(new Error('aborted')));
    req.end(o.body);
  });
}
