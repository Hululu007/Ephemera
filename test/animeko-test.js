'use strict';
// Animeko 数据源：订阅怎么过滤、规则里的选择器 / 正则 / JSONPath 怎么读、三种条目格式和两种线路格式、接口规则的三步
process.env.MOCK_PORT = process.env.MOCK_PORT || '18080';
if (!process.env.MOCK_EXTERNAL) require('./mock-server');
const http = require('../src/main/http');
const ak = require('../src/main/sites/animeko');
const BASE = 'http://127.0.0.1:' + process.env.MOCK_PORT;
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const hits = () => http.json(BASE + '/ak/hits');

(async () => {
  await new Promise((r) => setTimeout(r, 300));
  console.log('# 订阅');
  const sub = await http.json(BASE + '/ak/css1.json');
  const r = ak.fromSubscription(sub);
  ok(r.sites.map((x) => x.name).join() === '乙番,丁番,甲番,丙番,hanime1_1080p', `网页规则和接口规则都收，按订阅里的档次排：${r.sites.map((x) => x.name).join('、')}`);
  ok(r.dropped === 1 && !r.sites.some((x) => /nyaa/i.test(x.name)), 'BT 类（rss）不收');
  const hn = r.sites.find((x) => x.name === 'hanime1_1080p');
  ok(ak.isAdultSite(hn) && !r.sites.filter((x) => x !== hn).some(ak.isAdultSite), '成人站照收，标成成人源（内容过滤开着时不用它）');
  ok(r.sites.every((x) => x.kind === 'animeko' && x.type === 3 && x.api === 'animeko:' + x.key.slice(3) && JSON.parse(x.ext).searchConfig), '每个源记成 animeko 类型，规则整份放在 ext 里');
  ok(r.schema === 2, '记下订阅的格式版本');
  let threw = '';
  try { ak.fromSubscription({ schemaVersion: 9 }); } catch (e) { threw = e.message; }
  ok(/没有数据源/.test(threw), '订阅内容不对时报错，不会当成「没有源」把库里的清空');
  const old = ak.fromSubscription({ exportedMediaSourceDataList: { mediaSources: sub.mediaSources.slice(0, 1) } });
  ok(old.sites.length === 1 && old.sites[0].name === '甲番', '只有给旧版客户端的那份清单时，用它');

  console.log('# 规则里的写法');
  ok(ak.toRegex('(?i)ABC').test('xabcx') && ak.toRegex('(?<v>a)b').exec('ab').groups.v === 'a', 'Java 正则开头的 (?i) 换成标志位，命名分组照用');
  ok(ak.toRegex('(') === null, '写坏的正则不会让程序出错');
  ok(ak.fixCss('.nav-tabs a[href^=#playlist]') === '.nav-tabs a[href^="#playlist"]' && ak.fixCss("a[href*='/vodplay/']") === "a[href*='/vodplay/']", '属性值没加引号的选择器补上引号，加了的不动');
  const j = { list: [{ id: 1, name: 'x', url: 'u1' }, { id: 2, name: 'y', link: 'u2' }], data: { list: [{ t: 'a' }] } };
  ok(ak.jsonPath(j, "$.list[*]['id']").join() === '1,2' && ak.jsonPath(j, '$.data.list[*]').length === 1 && ak.jsonPath(j.list, "$[*]['url', 'link']").join() === 'u1,u2' && ak.jsonPath(j, '$.list[1].name')[0] === 'y', 'JSONPath：.键、[*]、[数字]、[\'键\',\'键\']');
  ok(ak.keywordOf('葬送的芙莉莲 第二季', true, true) === '葬送的芙莉莲' && ak.keywordOf('Re:Zero Season 3', true, true) === 'Re Zero' && ak.keywordOf('恋 第二季', true, true) === '恋' && ak.keywordOf('孤独摇滚！', false, true) === '孤独摇滚', `搜索词只取第一个词（和 Animeko 一样）：${ak.keywordOf('Re:Zero Season 3', true, true)}`);
  ok(ak.absUrl('https://www.a.com/x/y.html', 'http://a.com/p.html') === 'https://a.com/p.html' && ak.absUrl('https://a.com/x/y.html', 'z.html') === 'https://a.com/x/z.html', '相对地址补全；同一个站的 https 页面里写的 http 链接换成 https');

  const site = (name) => new ak.AnimekoAdapter(r.sites.find((x) => x.name === name));
  console.log('# 甲番：A 格式（一组链接，名字取 title 或文字）、分线路');
  const a = site('甲番');
  let s = await a.search({ wd: '测试番 第二季', page: 1 });
  ok(s.list.length === 2 && s.list[0].vod_name === '测试番 第二季' && s.list[1].vod_name === '测试番', '搜到两部：有 title 用 title，没有用文字');
  ok(s.list[0].vod_pic === BASE + '/img/2' && s.list[1].vod_pic === BASE + '/img/1', '规则里不写海报，就在链接旁边找（懒加载的 data-original 优先，占位图不要）');
  ok((await hits()).includes('a:测试番'), '按规则只拿第一个词去搜');
  ok((await a.search({ wd: '测试番', page: 2 })).list.length === 0, '只有一页，翻页返回空');
  let d = (await a.detail({ ids: s.list[1].vod_id })).list[0];
  ok(d.vod_name === '测试番' && d.vod_play_from === '线路一$$$线路二', `线路名按正则取（「线路一1」→「线路一」）：${d.vod_play_from}`);
  ok(d.vod_play_url.split('$$$')[0] === `第01集$${BASE}/ak/a/play/1-1.html#第02集$${BASE}/ak/a/play/1-2.html` && d.vod_play_url.split('$$$')[1] === `第01集$${BASE}/ak/a/detail/play/2-1.html`, '各集的地址：绝对路径按站点补，相对路径按条目页补');
  ok(d.vod_pic === BASE + '/img/1', '条目页上没有海报：用搜索结果里的那张');

  console.log('# 乙番：分开给名字和链接（indexed）、不分线路');
  const b = site('乙番');
  s = await b.search({ wd: '测试番 第二季', page: 1 });
  ok(s.list.map((x) => x.vod_name).join() === '测试番 第二季,测试番' && (await hits()).includes('b:测试番 第二季'), '名字和链接按顺序配对；规则说不截词就整句去搜');
  d = (await b.detail({ ids: s.list[1].vod_id })).list[0];
  ok(d.vod_play_from === '乙番' && d.vod_play_url === `第1集$${BASE}/ak/b/play/1.html#第2集$${BASE}/ak/b/play/2.html` && d.vod_pic === BASE + '/img/9', '不分线路：用源的名字当线路名；javascript: 的假链接不要；海报取 og:image');

  console.log('# 丙番：JSON 联想接口（json-path-indexed）、链接模板、没加引号的选择器');
  const c = site('丙番');
  s = await c.search({ wd: '测试番', page: 1 });
  ok(s.list.length === 2 && s.list[0].vod_id.startsWith(BASE + '/ak/c/detail/31.html') && s.list[0].vod_pic === BASE + '/img/3', '名字、链接按 JSONPath 取，链接套模板，海报取条目里的 pic');
  d = (await c.detail({ ids: s.list[0].vod_id })).list[0];
  ok(d.vod_play_from === '高清$$$备用' && d.vod_play_url === `第1集$${BASE}/ak/c/play/1.html$$$第1集$${BASE}/ak/c/play/2.html`, '线路名正则为空时整段文字就是线路名');

  console.log('# 丁番：接口规则（搜索、条目、播放三步都是 JSON 接口）');
  const dd = site('丁番');
  s = await dd.search({ wd: '测试"番', page: 1 });
  const h = await hits();
  ok(s.list.length === 2 && s.list[0].vod_name === '测试番' && s.list[0].vod_pic === BASE + '/img/7', '搜索：POST 接口，条目按 JSONPath 取');
  ok(h.some((x) => x === 'd-search:{"q":"测试\\"番","page":1,"size":10}|k-123|application/json'), `请求体里的关键词按 JSON 转义，规则里的请求头带上：${h.join(' ; ')}`);
  d = (await dd.detail({ ids: s.list[0].vod_id })).list[0];
  const eps = d.vod_play_url.split('$$$').map((x) => x.split('#').map((e) => e.split('$')[0]));
  ok(d.vod_play_from === '主线$$$备用' && eps[0].join() === '1 出发,SP1 番外' && eps[1].join() === '1 出发', `线路分组，集名按模板「{sort} {name}」，SP 集带前缀：${eps[0].join('、')}`);
  const tok = d.vod_play_url.split('$$$')[1].split('#')[0].split('$')[1];
  const p = await dd.play({ flag: '备用', play: tok });
  ok(p.url === BASE + '/video/test.mp4?ak=bak73' && p.parse === 0 && p.headers.Referer === BASE + '/ak/d/', `播放：按这一集所在的线路挑候选地址，带上规则里的 Referer：${p.url}`);
  const tok1 = d.vod_play_url.split('$$$')[0].split('#')[0].split('$')[1];
  ok((await dd.play({ flag: '主线', play: tok1 })).url === BASE + '/video/test.m3u8?ak=main71', '另一条线路挑另一个候选');

  console.log('# 成人站');
  const hs = await site('hanime1_1080p').search({ wd: '测试番', page: 1 });
  ok(hs.list.length === 1 && hs.list[0].type_name === '里番', '成人站搜出的片子标成「里番」，原有的内容过滤能挡住');
  ok((await site('hanime1_1080p').detail({ ids: hs.list[0].vod_id })).list[0].type_name === '里番', '详情也标着');

  console.log('# 写坏的规则');
  const bad = new ak.AnimekoAdapter({ key: 'x', name: '坏的', api: 'animeko:x', ext: JSON.stringify({ factoryId: 'web-selector', searchConfig: { searchUrl: BASE + '/ak/a/search?wd={keyword}', subjectFormatId: 'a', selectorSubjectFormatA: { selectLists: 'li >>> a[' } } }) });
  ok((await bad.search({ wd: '测试番', page: 1 })).list.length === 0, '选择器写坏了：搜不到，但不会出错');
  let err = '';
  try { new ak.AnimekoAdapter({ key: 'y', name: '空', api: 'animeko:y', ext: '{' }); } catch (e) { err = e.message; }
  ok(/写坏/.test(err), '规则整个读不出来：明确报错');

  console.log(failed ? `失败 ${failed}` : '全部通过');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('  ✗ ' + (e.stack || e)); process.exit(1); });
