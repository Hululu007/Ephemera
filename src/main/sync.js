'use strict';
// 数据同步：WebDAV（坚果云等）
const http = require('./http');

const FILE = 'ephemera-backup.json';

function davBase(cfg) {
  if (!/^https?:\/\//.test(cfg.url || '')) throw new Error('请先填写 WebDAV 地址');
  return cfg.url.replace(/\/+$/, '') + '/ephemera';
}

function auth(cfg) {
  return { Authorization: 'Basic ' + Buffer.from(`${cfg.username || ''}:${cfg.password || ''}`).toString('base64') };
}

async function backup(cfg, payload) {
  const base = davBase(cfg);
  await http.request(base, { method: 'MKCOL', headers: auth(cfg), timeout: 15000 }).catch(() => {});
  const r = await http.request(`${base}/${FILE}`, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, auth(cfg)), body: JSON.stringify(payload), timeout: 30000 });
  if (r.code >= 300) throw new Error('WebDAV 上传失败：HTTP ' + r.code);
  return true;
}

async function restore(cfg) {
  const r = await http.text(`${davBase(cfg)}/${FILE}`, { headers: auth(cfg), timeout: 30000 });
  if (r.code === 404) throw new Error('云端没有备份');
  if (r.code >= 300) throw new Error('WebDAV 下载失败：HTTP ' + r.code);
  return JSON.parse(r.text);
}

module.exports = { backup, restore };
