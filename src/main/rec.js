'use strict';
// 弹幕：按设置里填的接口和字段映射去取。第三方热榜、联想、评分这些已经全部去掉，首页的内容只来自你自己的源
const http = require('./http');
const log = require('./log');

async function req(url) {
  const r = await http.text(url, { headers: { 'User-Agent': http.CHROME_UA }, timeout: 10000 });
  return JSON.parse(r.text);
}

const pathValue = (obj, path) => String(path || '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean).reduce((a, k) => (a === undefined || a === null ? undefined : a[k]), obj);

/** 按设置里的接口与字段映射拉取弹幕。接口地址需包含 {id} */
async function barrage(id, opts) {
  if (!opts || !/^https?:\/\//.test(opts.url || '') || !id) return [];
  try {
    const r = await req(opts.url.replace('{id}', encodeURIComponent(id)));
    const list = pathValue(r, opts.key) || [];
    if (!Array.isArray(list)) return [];
    return list.map((it) => {
      const time = parseFloat(it && it[opts.start]);
      const text = it && it[opts.text];
      if (!Number.isFinite(time) || !text) return null;
      const mode = it[opts.type];
      const color = it[opts.color];
      return { time, text: String(text), mode: ['top', 'bottom'].includes(mode) ? mode : 'scroll', color: typeof color === 'string' && color ? color : '#ffffff' };
    }).filter(Boolean).sort((a, b) => a.time - b.time);
  } catch (e) {
    log.warn('弹幕', e.message);
    return [];
  }
}

module.exports = { barrage };
