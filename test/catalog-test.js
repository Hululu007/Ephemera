'use strict';
// 片库的查询：筛好的结果会留着复用（几万部的库不用每取一页都从头筛一遍）。这里查的是「留着的那份什么时候该作废」，
// 以及平时存盘改成分批写以后，存下来的文件和原来一样读得回来
const fs = require('fs');
const os = require('os');
const path = require('path');
const catalog = require('../src/main/catalog');
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
let finished = false;
process.on('exit', (code) => { if (!finished && !code) { console.log('  ✗ 测试没跑完就结束了'); process.exitCode = 1; } });
const alive = setInterval(() => {}, 1000);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-cat-'));
  const file = path.join(dir, 'catalog.json');
  let sites = ['a', 'b', 'c'].map((k) => ({ key: k, name: k, supported: true, kind: 'cms' }));
  const settings = { contentFilter: true };
  let stamp = 0;
  const api = {};
  catalog.init({ file, api, send: () => {}, sites: () => sites, allKeys: () => sites.map((x) => x.key), settings: () => settings, isAdult: (n) => /伦理/.test(n || ''), genresFor: () => (stamp ? '悬疑' : null), genreStamp: () => stamp });
  // 自己记一份放进去的东西，拿它当标准答案
  const mine = [];
  const add = (site, i, o = {}) => {
    const v = Object.assign({ vod_id: site + '-' + i, vod_name: '片子' + String(i).padStart(4, '0'), type_name: i % 3 === 0 ? '电影' : '电视剧', vod_year: String(2000 + (i % 26)), vod_area: i % 4 === 0 ? '日本' : '大陆' }, o);
    catalog.absorb(site, [v]);
    mine.push({ site, name: v.vod_name, type: /电影/.test(v.type_name) ? 'movie' : 'tv', year: +v.vod_year, area: /日本/.test(v.vod_area) ? 'jp' : 'cn', adult: /伦理/.test(v.type_name) });
  };
  for (let i = 0; i < 300; i++) add(['a', 'b', 'c'][i % 3], i);
  const want = (pred) => { const seen = new Set(); return mine.filter((x) => sites.some((s) => s.key === x.site) && (!settings.contentFilter || !x.adult) && pred(x) && !seen.has(x.name) && seen.add(x.name)).map((x) => x.name).sort(); };
  const got = (f) => { const all = []; for (let off = 0; ; off += 60) { const r = catalog.query(Object.assign({ size: 60, offset: off }, f)); all.push(...r.list.map((x) => x.vod_name)); if (!r.more) return { names: all.sort(), total: r.total }; } };
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  console.log('# 留着的结果和从头筛出来的一样');
  let g = got({});
  ok(g.total === 300 && same(g.names, want(() => true)), `不带条件：${g.total} 部，一页一页翻完和放进去的一样`);
  const p1 = catalog.query({ size: 60 });
  ok(p1.list[0].vod_year >= p1.list[59].vod_year && p1.more, '按年份从新到旧');
  p1.list.length = 0;
  ok(catalog.query({ size: 60 }).list.length === 60, '拿到的那一页随便改，不影响留着的那份');
  g = got({ type: 'movie' });
  ok(same(g.names, want((x) => x.type === 'movie')) && g.total === 100, `只看电影：${g.total} 部`);
  g = got({ type: 'tv', area: 'jp', year: '2010-2019' });
  ok(g.total > 0 && same(g.names, want((x) => x.type === 'tv' && x.area === 'jp' && x.year >= 2010 && x.year <= 2019)), `类型 + 地区 + 年份一起筛：${g.total} 部`);
  g = got({ site: 'b' });
  ok(same(g.names, want((x) => x.site === 'b')) && g.total === 100, `只看一个站点：${g.total} 部`);
  ok(catalog.stats().total === 300, '总数对');

  console.log('# 该作废的时候作废');
  add('a', 900);
  g = got({});
  ok(g.total === 301 && g.names.includes('片子0900'), '新进来一部：马上查得到');
  ok(got({ type: 'movie' }).total === 101 && catalog.stats().total === 301, '带条件的结果和总数也跟着变');
  add('b', 901, { type_name: '伦理片' });
  ok(got({}).total === 301, '开着内容过滤：成人内容不出现');
  settings.contentFilter = false;
  ok(got({}).total === 302, '关掉内容过滤：马上出现，不用等库变化');
  settings.contentFilter = true;
  ok(got({}).total === 301, '再打开：又没了');
  const before = catalog.fresh({}).map((x) => x.vod_name).join();
  catalog.hot({});
  ok(catalog.fresh({}).map((x) => x.vod_name).join() === before && got({}).total === 301, '取最近新剧、热播不会把留着的那份弄乱');
  sites = sites.filter((x) => x.key !== 'c');
  g = got({});
  ok(g.total === want(() => true).length && g.total === 201 && same(g.names, want(() => true)), `去掉一个源：只在它那里有的片子不再出现（剩 ${g.total} 部）`);
  ok(catalog.stats().total === 202 && got({ site: 'c' }).total === 0, '总数跟着变（总数里连被过滤掉的那一部也算，和原来一样），按那个源看是空的');
  sites = sites.concat([{ key: 'c', name: 'c', supported: true, kind: 'cms' }]);
  ok(got({}).total === 301, '加回来：又都在了');
  ok(got({ genre: '悬疑' }).total === 0, '按题材筛：源没给题材、资料库里也借不到，没有结果');
  stamp = 1;
  ok(got({ genre: '悬疑' }).total === 301, '资料库里有了：同一个条件再查，借到题材的都出来了');

  console.log('# 手机上放着片子的时候');
  const fg = require('../src/main/fg');
  const asked = [];
  const keepApi = Object.assign({}, api);
  api.detailContent = async (s1, id) => { asked.push(s1.key); return { vod_id: id, vod_name: '片子0001', flags: [{ flag: 'x', episodes: [{ name: '1', url: 'x' }] }] }; };
  api.searchContent = async (s1) => { asked.push(s1.key); return { list: [] }; };
  fg.play(2);
  const finding = catalog.sources({ token: 'hold', name: '片子0001', refs: [{ siteKey: 'a', vodId: '1' }] });
  await new Promise((r) => setTimeout(r, 300));
  ok(!asked.length, '找片源停着，不和播放抢');
  fg.play(0);
  await finding;
  ok(asked.length > 0, '不放了：接着找完');
  Object.assign(api, keepApi);

  console.log('# 平时存盘：分批写');
  await catalog.saveSoon();
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(d.v === 2 && d.items.length === 302 && d.items.some((e) => e.n === '片子0900') && typeof d.sites === 'object' && d.seq >= 302, `存下来的文件读得回来：${d.items.length} 部`);
  ok(!fs.existsSync(file + '.part') && !fs.existsSync(file + '.tmp'), '没有留下写了一半的文件');
  add('a', 902);
  catalog.save();
  const d2 = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(d2.items.length === 303 && Object.keys(d2).join() === Object.keys(d).join(), '和退出时一口气写的那种是同一个格式');
  // 慢慢写的那一回写到一半，来了一次立刻存盘（退出、清空片库都会这样）：盘上要留新的那份，旧的那份写完了也不能盖上去
  add('a', 903);
  const slow = catalog.saveSoon();
  add('a', 904);
  catalog.save();
  await slow;
  const d3 = JSON.parse(fs.readFileSync(file, 'utf8'));
  ok(d3.items.length === 305 && d3.items.some((e) => e.n === '片子0904') && !fs.existsSync(file + '.part'), '分批写到一半时又立刻存了一次：盘上是后面那一份，没被前面那份盖掉');
  add('a', 905);
  const slow2 = catalog.saveSoon();
  catalog.save(); // 什么都没再变，但前一回还没写完：退出时也得存上
  ok(JSON.parse(fs.readFileSync(file, 'utf8')).items.length === 306, '分批写还没写完就退出：这一下把它存上了');
  await slow2;
  ok(JSON.parse(fs.readFileSync(file, 'utf8')).items.length === 306 && !fs.existsSync(file + '.part'), '前一回收尾时不再动盘上的文件');
  add('a', 906);
  const slow3 = catalog.saveSoon();
  catalog.clear();
  await slow3;
  ok(JSON.parse(fs.readFileSync(file, 'utf8')).items.length === 0 && got({}).total === 0, '清空片库时正好在存盘：清空了就是清空了，不会被写回来');
  fs.rmSync(dir, { recursive: true, force: true });
  finished = true;
  clearInterval(alive);
  console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
