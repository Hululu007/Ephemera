'use strict';
// 片源放不了、眼下又没有别的可换，但还在找：后面找到的那个自动接着放
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
process.env.EPHEMERA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-hunt-'));
process.env.MOCK_PORT = '18080';
process.env.EPHEMERA_BUILTIN = 'off';
const BASE = 'http://127.0.0.1:18080';
for (const [k, v] of Object.entries({ DOUBAN: '/douban', 360: '/qh', QUARK: '/quark', BAIDU: '/baidu', DOUBAN_WEB: '/dbweb' })) process.env['EPHEMERA_MUSEUM_' + k] = BASE + v;
const { app, BrowserWindow } = require('electron');
require('./mock-server');
require('../src/main/main.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const win = () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'));
const js = (code) => win().webContents.executeJavaScript(code);
const until = async (code, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(`(() => { try { return !!(${code}); } catch { return false; } })()`)) return true; await sleep(200); } return false; };
const NAMES = ['慢慢找到的片子', '一直转圈的片子'];
const vod = (i, url) => ({ vod_id: String(i + 1), vod_name: NAMES[i], type_id: '1', type_name: '国产剧', vod_year: '2026', vod_remarks: '全3集', vod_time: '2026-12-01 10:00:00', vod_pic: '', vod_play_from: 'm3u8', vod_play_url: [1, 2, 3].map((n) => `第${n}集$${url}?e=${n}`).join('#') });
const cms = (port, urls, listed, wait) => http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  const wd = u.searchParams.get('wd');
  const ids = u.searchParams.get('ids');
  const list = NAMES.map((_, i) => vod(i, urls[i])).filter((v) => (ids ? ids === v.vod_id : wd ? v.vod_name === wd : listed));
  setTimeout(() => { r.setHeader('Content-Type', 'application/json'); r.end(JSON.stringify({ code: 1, page: 1, pagecount: 1, total: list.length, class: [{ type_id: '1', type_name: '国产剧' }], list })); }, wd ? wait : 0);
}).listen(port, '127.0.0.1');

app.whenReady().then(async () => {
  try {
    // 坏的那个源：第一部的播放列表没有了；第二部的播放列表正常、分片全没有（会一直试）
    cms(18201, [BASE + '/gone.m3u8', BASE + '/video/broken.m3u8'], true, 0);
    cms(18202, [BASE + '/video/test.m3u8', BASE + '/video/test.m3u8'], false, 12000);
    for (let i = 0; i < 60 && !(win() && !win().webContents.isLoading()); i++) await sleep(200);
    await until(`document.querySelector('.sheet-foot .btn.primary')`, 8000);
    await js(`document.querySelector('.sheet-foot .btn.primary').click()`);
    http.createServer((q, r) => r.end(JSON.stringify({ sites: [{ key: 'bad', name: '坏的', type: 1, api: 'http://127.0.0.1:18201/', searchable: 1 }, { key: 'good', name: '好的', type: 1, api: 'http://127.0.0.1:18202/', searchable: 1 }] }))).listen(18203, '127.0.0.1');
    await js(`window.ephemera.invoke('lib.import', 'http://127.0.0.1:18203/c.json', { mode: 'override', type: 'tvbox' })`);
    await js(`[...document.querySelectorAll('.tabs .seg-item')].find((x) => x.textContent.includes('影视')).click()`);
    const go = async (name) => {
      const card = `[...document.querySelectorAll('.film .vcard')].find((x) => x.textContent.includes('${name}'))`;
      await until(card, 15000);
      await js(`${card}.click()`);
      await until(`document.querySelector('.cover')`, 8000);
      await js(`document.querySelector('.cover').click()`);
      return Date.now();
    };
    const good = `document.querySelector('.play-head .muted').textContent === '好的' && document.querySelector('.play video').currentTime > 0.5`;
    let t0 = await go(NAMES[0]);
    ok(await until(`document.querySelector('.pl-status') && /播放失败|放不了/.test(document.querySelector('.pl-status').textContent) && !document.querySelector('.pl-status .spinner')`, 11000), `唯一的片源打不开：先如实报错（${Date.now() - t0} 毫秒，${await js(`(document.querySelector('.pl-msg') || {}).textContent`)}）`);
    ok(await until(good, 30000), `后面找到一个能放的：自动换过去接着放（${Date.now() - t0} 毫秒）`);
    await js(`document.querySelector('.play-head .btn').click()`);
    await sleep(800);
    await js(`(document.querySelector('.overlay .btn.icon') || { click() {} }).click()`);
    await until(`!document.querySelector('.overlay')`, 5000);
    await js(`([...document.querySelectorAll('.lib-head .mode .seg-item')].find((x) => x.textContent.includes('片库')) || { click() {} }).click()`);
    await sleep(800);
    t0 = await go(NAMES[1]);
    ok(await until(good, 45000) && Date.now() - t0 < 40000, `一直加载不出来的：找到别的以后不再死等（${Date.now() - t0} 毫秒）`);
  } catch (e) { ok(false, '异常 ' + e.stack); }
  console.log(failed ? '失败 ' + failed : '全部通过');
  app.exit(failed ? 1 : 0);
});
