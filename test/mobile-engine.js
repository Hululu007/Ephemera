'use strict';
// 在真的手机系统（或模拟器）里：各类源挨个跑一遍——接口、JS、Python，隐藏网页嗅探，下载
const path = require('path');
const { until, BASE } = require('./mobile-ui');

const CASES = ['cms_json', 't4', 'drpy_lazy', 'es', 'cat', 'xbpq', 'xyq', 'appys', 'appget', 'appqi', 'appfox'];

/** slow：测试机忙不过来时，超时的再给一次机会。put：把电脑上的文件放到手机里，返回它在手机里的路径 */
module.exports = async ({ c, ok, put, slow }) => {
  console.log('# 各类源');
  await c.call('lib.import', BASE + '/config.json', { mode: 'override', type: 'tvbox' });
  for (let i = 0, again = 0; i < CASES.length; i++) {
    const key = CASES[i];
    const t = Date.now();
    try {
      const home = await c.call('site.home', key);
      const cat = await c.call('site.category', key, home.class[0].type_id, 1, {});
      const vod = await c.call('site.detail', key, cat.list[0].vod_id);
      const p = await c.call('play.resolve', { siteKey: key, flag: vod.flags[0].flag, id: vod.flags[0].episodes[0].url });
      ok(!!p.src, `${key}：${vod.vod_name || cat.list[0].vod_name} → ${p.kind} ${p.from || '直链'}，${Date.now() - t} ms`);
      again = 0;
    } catch (e) {
      if (slow && !again) { console.log(`  （${key}：${e.message}，再来一次）`); again = 1; i--; continue; }
      again = 0;
      ok(false, `${key}：${e.message}`);
    }
  }
  for (const [name, want] of [['demo', /电影/], ['libs', /"lxml": "乙", "aes": "浮生缀影录", "sha": "ca978112", "bs4": "丙", "pq": "\/1", "ujson": 2, "xml": "1"/]]) {
    const t = Date.now();
    try {
      const r = await c.call('lib.deploy', await put(path.join(__dirname, 'fixtures', 'py', name + '.py')), { mode: 'append' });
      const home = await c.call('site.home', r.item.key);
      ok(want.test(home.class[0].type_name), `Python 源 ${name}：${home.class[0].type_name}，${Date.now() - t} ms`);
      if (name === 'demo') {
        const cat = await c.call('site.category', r.item.key, '1', 1, {});
        ok(cat.list.length > 0 && /^py:v1/.test(cat.list[0].vod_remarks), `Python 源 demo 的列表：${cat.list.length} 部，${cat.list[0].vod_remarks}`);
      }
    } catch (e) {
      ok(false, `Python 源 ${name}：${e.message}`);
      const l = await c.call('log.all').catch(() => []);
      console.log(l.filter((x) => /pip|Python/.test(x.tag)).map((x) => '    ' + x.tag + '：' + x.msg.slice(0, 1500)).join('\n').slice(-9000));
    }
  }
  for (const [url, o, want] of [['http://127.0.0.1:18081/vodplay/101-1-1.html', { customRegex: 'test\\.mp4' }, /test\.mp4/], [BASE + '/ak/b/play/1.html', {}, /test\.mp4/]]) {
    const t = Date.now();
    try { const s = await c.call('lab.sniff', Object.assign({ url }, o)); ok(want.test(s.url), `嗅探 ${url.replace(/^http:\/\/[^/]+/, '')} → ${s.url}，${Date.now() - t} ms`); } catch (e) { ok(false, `嗅探 ${url}：${e.message}`); }
  }
  const logs = await c.call('log.all');
  const bad = (Array.isArray(logs) ? logs : []).filter((x) => x.level === 'error').map((x) => x.tag + '：' + x.msg.slice(0, 200));
  console.log('  记录里的错误 ' + bad.length + ' 条' + (bad.length ? '\n    ' + [...new Set(bad)].slice(0, 12).join('\n    ') : ''));
  await until(() => true);
};
