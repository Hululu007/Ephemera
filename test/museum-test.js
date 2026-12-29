'use strict';
// 博物馆「加深」这一步：某一年某一类不止五百部时，按地区、再按题材拆开，能不能把全部条目都取回来。
// 接口是假的（每一种条件最多只给前五百部，和真实接口一样），不联网。
const Module = require('module');
const path = require('path');
const os = require('os');
const fs = require('fs');

const YEAR = new Date().getFullYear();
process.env.EPHEMERA_MUSEUM_FROM = String(YEAR); // 只存今年这一年
process.env.EPHEMERA_MUSEUM_GAP = '1';
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };

// 今年的电视剧一共 1300 部：中国大陆 800（剧情、喜剧、爱情各占三分之一）、美国 300、日本 200
const ALL = Array.from({ length: 1300 }, (_, i) => ({ id: 100000 + i, region: i < 800 ? '中国大陆' : i < 1100 ? '美国' : '日本', genre: i < 800 ? ['剧情', '喜剧', '爱情'][i % 3] : '剧情' }));
let requests = 0;
const asked = [];
const http = {
  CHROME_UA: 'test',
  text: async (url) => {
    requests++;
    const u = new URL(url);
    if (/\/movie\/recommend$/.test(u.pathname)) return { code: 200, text: JSON.stringify({ total: 500, items: [] }) };
    if (!/\/tv\/recommend$/.test(u.pathname)) return { code: 200, text: '{}' }; // 各家榜单这里不管
    const sel = JSON.parse(u.searchParams.get('selected_categories') || '{}');
    if (sel['形式'] !== '电视剧' || sel['类型'] === '动画' || u.searchParams.get('score_range') !== '0,10') return { code: 200, text: JSON.stringify({ total: 500, items: [] }) };
    let list = ALL;
    if (sel['地区']) list = list.filter((x) => x.region === sel['地区']);
    if (sel['类型']) list = list.filter((x) => x.genre === sel['类型']);
    const start = +u.searchParams.get('start');
    const count = +u.searchParams.get('count');
    asked.push([sel['地区'] || '', sel['类型'] || '', start].join('|'));
    const page = list.slice(0, 500).slice(start, start + count); // 每一种条件最多给前五百部
    return { code: 200, text: JSON.stringify({ total: 500, items: page.map((x) => ({ id: String(x.id), title: '剧' + x.id, type: 'tv', year: String(YEAR), card_subtitle: `${YEAR} / ${x.region} / ${x.genre} / 导演 / 演员`, rating: { value: 8, count: 5000 }, pic: { normal: '' } })) }) };
  },
};
const orig = Module._load;
Module._load = function (req, parent, ...r) {
  if (parent && /museum\.js$/.test(parent.filename || '')) { if (req === './http') return http; if (req === './log') return { info() {}, warn() {} }; }
  return orig.call(this, req, parent, ...r);
};
const museum = require('../src/main/museum.js');

(async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-museum-')), 'museum.db');
  await museum.init({ file, send() {}, norm: (s) => String(s), areaOf: (a) => (a === '中国大陆' ? 'cn' : a === '日本' ? 'jp' : 'west'), enabled: () => true, has: () => false });
  museum.configure({ detailFails: 4 }); // 这里不验详情
  console.log('# 博物馆：不止五百部的按地区、题材拆开取');
  await museum.drain();
  const st = museum.stats();
  ok(st.total === 1300, `一共 1300 部，全部取回来了：${st.total} 部（发了 ${requests} 次请求）`);
  ok(asked.includes('||400') && !asked.includes('||500'), '整年的那一份取满五百部就停');
  ok(asked.includes('中国大陆||400') && asked.includes('美国||200') && asked.includes('日本||100') && !asked.includes('日本||300') && !asked.includes('中国大陆||500'), '取满了说明还有：按地区拆开再取，取到空页或者不满一页就知道到头了');
  ok(asked.includes('中国大陆|剧情|200') && asked.includes('中国大陆|喜剧|0') && !asked.some((a) => a.startsWith('美国|剧情')), '中国大陆那一份还是取满了：再按题材拆开；没取满的地区不用拆');
  ok(museum.query({ area: 'jp', size: 1 }).total === 200 && museum.query({ area: 'cn', size: 1 }).total === 800, '按地区查：日本 200 部、中国大陆 800 部');
  const before = requests;
  await museum.drain();
  ok(requests === before, '取全以后不再重复请求');
  museum.save();
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  ok(lines.length === 1301 && JSON.parse(lines[0]).v === 3 && fs.statSync(file).size < 1300 * 190, `一行一条地存：${lines.length - 1} 条，平均每条 ${Math.round(fs.statSync(file).size / 1300)} 字节`);
  await museum.configure({ reload: true });
  ok(museum.stats().total === 1300 && museum.query({ size: 3 }).list[0].name === '剧100000', '重新打开：从文件里读回来，内容和顺序都在');
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('  ✗ 异常 ' + e.stack); process.exit(1); });
