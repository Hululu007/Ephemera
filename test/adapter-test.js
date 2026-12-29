'use strict';
// 规则型/接口型适配器测试：XBPQ、XYQ、AppYsV2、AppGet、AppQi、AppFox、Catvod
process.env.MOCK_PORT = process.env.MOCK_PORT || '18080';
if (!process.env.MOCK_EXTERNAL) require('./mock-server');
const config = require('../src/main/config');
const sites = require('../src/main/sites');
const log = require('../src/main/log');
const BASE = 'http://127.0.0.1:' + process.env.MOCK_PORT;
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };

(async () => {
  await new Promise((r) => setTimeout(r, 300));
  const { config: cfg } = await config.load(BASE + '/config.json');
  const list = ['xbpq', 'xyq', 'appys', 'appget', 'appqi', 'appfox'].map((k) => cfg.sites.find((s) => s.key === k));
  list.push(config.normalizeSite({ key: 'cv', name: 'Catvod', type: 4, kind: 'catvod', api: BASE + '/catvod' }, 0));
  for (const site of list) {
    console.log(`# ${site.name} (${site.kind}) supported=${site.supported}`);
    try {
      const home = await sites.homeContent(site);
      ok(home.class.length >= 3, `分类 ${home.class.map((c) => c.type_name).join(',')}；推荐 ${home.list.length} 条 ${home.list[0] ? home.list[0].vod_name : ''}`);
      const cat = await sites.categoryContent(site, home.class[0].type_id, 1, true, {});
      ok(cat.list.length > 0 && !!cat.list[0].vod_name, `列表 ${cat.list.length} 条：${cat.list[0] && cat.list[0].vod_name} | ${cat.list[0] && cat.list[0].vod_remarks} | ${cat.list[0] && cat.list[0].vod_pic}`);
      const vod = await sites.detailContent(site, cat.list[0].vod_id);
      ok(vod.flags.length > 0 && vod.flags[0].episodes.length > 0, `详情 ${vod.vod_name} 线路 ${vod.flags.map((f) => f.flag + '(' + f.episodes.length + ')').join(',')}`);
      const ep = vod.flags[0].episodes[0];
      const play = await sites.playerContent(site, vod.flags[0].flag, ep.url, []);
      ok(!!play.url, `播放 parse=${play.parse} url=${play.url}`);
      const sr = await sites.searchContent(site, '浮生', false, 1);
      if (site.kind === 'appqi') ok(sr.list.length === 0, '搜索要验证码的站：当作没搜到，不报错');
      else ok(sr.list.length > 0, `搜索 -> ${sr.list.length} 条 ${sr.list[0] && sr.list[0].vod_name}`);
      if (site.kind === 'appget' || site.kind === 'appqi') {
        ok(vod.flags.length === 3 && vod.flags[2].flag === '蓝光 2', `线路重名自动区分：${vod.flags.map((f) => f.flag).join(' / ')}`);
        ok(/parsed=NBY-\d+-1&tk=tk1/.test(play.url) && play.parse === 0 && play.header['User-Agent'] === 'AppUA/1.0', '站内解析（vodParse，地址加密、带 token 和线路 UA）');
        const p2 = await sites.playerContent(site, vod.flags[1].flag, vod.flags[1].episodes[0].url, []);
        ok(/\/video\/test\.m3u8$/.test(p2.url) && p2.parse === 0, '直连地址不走解析');
        const p3 = await sites.playerContent(site, vod.flags[2].flag, vod.flags[2].episodes[0].url, []);
        ok(/from=web-1/.test(p3.url) && p3.parse === 0, '线路自带的 JSON 解析');
      }
      if (site.kind === 'appfox') {
        ok(vod.flags[0].flag === '狐线 (fx)', `线路显示站里起的名字：${vod.flags.map((f) => f.flag).join(' / ')}`);
        ok(/from=fox-\d+-1/.test(play.url) && play.parse === 0, '站内解析');
        const p2 = await sites.playerContent(site, vod.flags[1].flag, vod.flags[1].episodes[0].url, []);
        ok(/\/video\/test\.m3u8$/.test(p2.url) && p2.parse === 0, '直连地址不走解析');
      }
    } catch (e) {
      failed++;
      console.log('  ✗ ' + (e.stack || e));
    }
  }
  if (failed) for (const l of log.all().filter((x) => x.level !== 'info').slice(-12)) console.log(`  [${l.level}] ${l.tag}: ${l.msg.slice(0, 300)}`);
  console.log(failed ? `失败 ${failed}` : '全部通过');
  process.exit(failed ? 1 : 0);
})();
