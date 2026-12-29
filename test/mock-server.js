'use strict';
// 本地模拟源服务器：用于端到端测试（CMS、type4、drpy2、cat、解析、嗅探、直播）
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = parseInt(process.env.MOCK_PORT || '18080', 10);
const BASE = `http://127.0.0.1:${PORT}`;
const FIX = path.join(__dirname, 'fixtures');

const { VARIETY, TITLES, HOT, PLOTS } = require('./fixtures/titles');

// 生成一张示例海报：渐变天空、一轮日月、几层山影，下方是片名
const PALETTES = [
  ['#0e2a3b', '#c7703c', '#ffd9a0', '#0b1a22', '#14303c'], ['#1a1a1e', '#5c5c66', '#e8e8ee', '#09090b', '#18181c'],
  ['#2a0d12', '#9c2f2c', '#ffb59c', '#14060a', '#260c11'], ['#0d2019', '#4f7a5a', '#ece6b8', '#07120e', '#10261d'],
  ['#3a291c', '#d49f5c', '#fff0cf', '#1d130c', '#2f2115'], ['#070b1f', '#2f4496', '#dfe6ff', '#04060f', '#0c1333'],
  ['#1a0f24', '#7a4a8c', '#f3c6e0', '#0d0714', '#1d112b'], ['#0d1b24', '#86aebf', '#ffffff', '#081116', '#152933'],
];
const POSTER_TITLE = {}; // 个别海报上要写的片名（博物馆里那些源里没有的片子）
function poster(n) {
  const [sky1, sky2, sun, hill1, hill2] = PALETTES[(n * 5 + 3) % PALETTES.length];
  const rnd = (k) => { const x = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
  const ridge = (base, amp, k) => {
    let d = `M0 ${base}`;
    for (let x = 0; x <= 400; x += 50) d += ` S${x - 25} ${base - amp * rnd(k + x)} ${x} ${base - amp * rnd(k + x + 7)}`;
    return d + ' L400 600 L0 600 Z';
  };
  const sx = 90 + rnd(1) * 220;
  const sy = 150 + rnd(2) * 110;
  const sr = 34 + rnd(3) * 40;
  const title = POSTER_TITLE[n] !== undefined ? POSTER_TITLE[n] : n >= 40 ? HOT[(n - 40) % HOT.length] : TITLES[n] || '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600">
<defs>
<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky1}"/><stop offset="0.72" stop-color="${sky2}"/></linearGradient>
<radialGradient id="g"><stop offset="0" stop-color="${sun}" stop-opacity="0.55"/><stop offset="1" stop-color="${sun}" stop-opacity="0"/></radialGradient>
<linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.82"/></linearGradient>
<radialGradient id="v" cx="0.5" cy="0.42" r="0.8"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.5"/></radialGradient>
</defs>
<rect width="400" height="600" fill="url(#s)"/>
<circle cx="${sx}" cy="${sy}" r="${sr * 3.4}" fill="url(#g)"/>
<circle cx="${sx}" cy="${sy}" r="${sr}" fill="${sun}" fill-opacity="0.92"/>
<path d="${ridge(400, 90, 11)}" fill="${hill2}" fill-opacity="0.82"/>
<path d="${ridge(455, 70, 23)}" fill="${hill2}"/>
<path d="${ridge(505, 60, 37)}" fill="${hill1}"/>
<rect width="400" height="600" fill="url(#v)"/>
<rect width="400" height="600" fill="url(#f)"/>
<text x="30" y="500" font-size="${title.length > 5 ? 36 : 44}" font-weight="700" letter-spacing="3" fill="#fff" font-family="'Noto Sans CJK SC','PingFang SC','Microsoft YaHei',sans-serif">${title}</text>
<rect x="31" y="520" width="34" height="2.5" fill="#fff" fill-opacity="0.7"/>
</svg>`;
}

// App 接口（AppGet / AppQi）用的密钥和加解密
const APP_KEY = 'ephemera0testkey';
function appEnc(t) { const c = require('crypto').createCipheriv('aes-128-cbc', APP_KEY, APP_KEY); return Buffer.concat([c.update(t, 'utf8'), c.final()]).toString('base64'); }
function appDec(t) { const d = require('crypto').createDecipheriv('aes-128-cbc', APP_KEY, APP_KEY); return Buffer.concat([d.update(Buffer.from(t, 'base64')), d.final()]).toString('utf8'); }
const VODS = [];
const AREAS = ['大陆', '日本', '韩国', '中国台湾', '美国', '泰国', '大陆', '英国'];
const NOTES = ['HD', '蓝光', '4K', 'TC抢先版', '1080P'];
const pad2 = (n) => String(n).padStart(2, '0');
const stamp = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };
const NOW = Date.now();
const YEAR = new Date().getFullYear();
for (let i = 1; i <= 30; i++) {
  const movie = i % 3 === 0;
  VODS.push({
    vod_id: String(100 + i), vod_name: TITLES[i], type_id: String((i % 3) + 1), type_name: ['电影', '电视剧', '动漫'][i % 3],
    vod_pic: `${BASE}/img/${i}.png`, vod_remarks: movie ? NOTES[(i / 3) % NOTES.length] : '更新至' + i + '集', vod_year: String(YEAR - Math.floor((i - 1) / 4)), vod_area: AREAS[i % AREAS.length],
    vod_time: stamp(NOW - i * 3 * 3600000), vod_hits: (31 - i) * 37, vod_class: ['悬疑,犯罪', '爱情,都市', '古装,武侠', '科幻,冒险'][Math.floor(i / 3) % 4], vod_actor: '演员甲,演员乙', vod_director: '导演丙',
    vod_content: '<p>' + PLOTS[i % PLOTS.length] + '（示例数据）</p>',
    vod_play_from: 'm3u8$$$mp4',
    vod_play_url: `第1集$${BASE}/video/test.m3u8#第2集$${BASE}/video/test-ad.m3u8#第3集$${BASE}/hotlink/test.m3u8$$$正片$${BASE}/video/test.mp4`,
  });
}
VARIETY.forEach((name, n) => {
  const i = 31 + n;
  VODS.push({
    vod_id: String(100 + i), vod_name: name, type_id: '4', type_name: '综艺', vod_pic: `${BASE}/img/${i}.png`, vod_remarks: `第${12 - n}期`, vod_year: String(YEAR - (n % 3)), vod_area: AREAS[n % 3],
    vod_time: stamp(NOW - (n * 7 + 2) * 3600000), vod_hits: 300 - n * 20, vod_actor: '主持人甲', vod_director: '',
    vod_content: '<p>一档示例综艺（示例数据）</p>', vod_play_from: 'm3u8', vod_play_url: `第1期$${BASE}/video/test.m3u8#第2期$${BASE}/video/test.m3u8`,
  });
});
['霸总的契约甜妻', '重生之我是战神', '星际赘婿'].forEach((name, n) => VODS.push({
  vod_id: String(900 + n), vod_name: name, type_id: n === 2 ? '6' : '5', type_name: n === 2 ? '脑洞悬疑' : '短剧', vod_pic: `${BASE}/img/${70 + n}.png`, vod_remarks: '全80集', vod_year: String(YEAR), vod_area: '大陆',
  vod_time: stamp(NOW - n * 600000), vod_hits: 99999, vod_class: n === 2 ? '悬疑' : '短剧', vod_actor: '', vod_director: '', vod_content: '示例短剧', vod_play_from: 'm3u8', vod_play_url: `第1集$${BASE}/video/test.m3u8`,
}));
VODS.push({ vod_id: '999', vod_name: '解析测试片', type_id: '1', type_name: '电影', vod_pic: `${BASE}/img/999.png`, vod_remarks: 'VIP', vod_year: '2019', vod_area: '大陆', vod_time: '2019-05-01 08:00:00', vod_actor: '', vod_director: '', vod_content: '需要解析', vod_play_from: 'qq', vod_play_url: '正片$https://v.qq.com/x/cover/mzc00200test.html#第2集$https://v.qq.com/x/cover/e2e-bad.html' });
const DAV = {};
const CLASSES = [{ type_id: '1', type_name: '电影' }, { type_id: '2', type_name: '电视剧' }, { type_id: '3', type_name: '动漫' }, { type_id: '4', type_name: '综艺' }, { type_id: '5', type_name: '短剧' }, { type_id: '6', type_name: '脑洞悬疑', type_pid: '5' }];

// ---------- Animeko 数据源订阅（测试用的四个假站点：三种网页规则 + 一个接口规则） ----------
const AK_SUB = () => ({
  schemaVersion: 2,
  mediaSources: [
    { id: 'jia', factoryId: 'web-selector', version: 2, arguments: { name: '甲番', tier: 1, searchConfig: {
      searchUrl: `${BASE}/ak/a/search?wd={keyword}`, searchUseOnlyFirstWord: true, subjectFormatId: 'a',
      selectorSubjectFormatA: { selectLists: '.list li > a.t' },
      channelFormatId: 'index-grouped',
      selectorChannelFormatFlattened: { selectChannelNames: '.anthology-tab a', matchChannelName: '^(?<ch>.+?)(\\d+)?$', selectEpisodeLists: '.anthology-list-box', selectEpisodesFromList: 'a', selectEpisodeLinksFromList: '', matchEpisodeSortFromName: '第\\s*(?<ep>.+)\\s*[话集]' },
      matchVideo: { enableNestedUrl: true, matchNestedUrl: '/ak/a/vip\\.php\\?', matchVideoUrl: '(?i)wrap\\?url=(?<v>https?://[^&]+\\.m3u8[^&]*)', cookies: 'quality=1080', addHeadersToVideo: { referer: '' } },
    } } },
    { id: 'yi', factoryId: 'web-selector', version: 2, arguments: { name: '乙番', tier: 0, searchConfig: {
      searchUrl: `${BASE}/ak/b/search?kw={keyword}`, searchUseOnlyFirstWord: false, subjectFormatId: 'indexed',
      selectorSubjectFormatIndexed: { selectNames: '.box .name', selectLinks: '.box .go > a' },
      channelFormatId: 'no-channel', selectorChannelFormatNoChannel: { selectEpisodes: '#eps a', selectEpisodeLinks: '' },
      matchVideo: { matchVideoUrl: 'test\\.mp4' },
    } } },
    { id: 'bing', factoryId: 'web-selector', version: 2, arguments: { name: '丙番', tier: 2, searchConfig: {
      searchUrl: `${BASE}/ak/c/suggest?wd={keyword}`, rawBaseUrl: `${BASE}/ak/c`, subjectFormatId: 'json-path-indexed',
      selectorSubjectFormatJsonPathIndexed: { selectLinks: "$.list[*]['id']", selectNames: "$.list[*]['name']", linkTemplate: '/ak/c/detail/{value}.html' },
      channelFormatId: 'index-grouped', selectorChannelFormatFlattened: { selectChannelNames: '.nav-tabs a[href^=#playlist]', matchChannelName: '', selectEpisodeLists: '.pl', selectEpisodesFromList: 'li > a' },
    } } },
    { id: 'ding', factoryId: 'json-api', version: 1, arguments: { name: '丁番', tier: 0, searchConfig: {
      baseUrl: `${BASE}/ak/d`, headers: 'apikey: k-123\nAuthorization: Bearer k-123', requestInterval: 0,
      search: { request: { url: '/ak/d/search', method: 'POST', body: '{"q":"{keyword}","page":{page},"size":{pageSize}}' }, pageSize: 10, selectItems: '$[*]', selectName: '$.title', selectId: '$.id', subjectUrlTemplate: `${BASE}/ak/d/anime/{id}` },
      subject: { request: { url: '/ak/d/detail?id={id}', method: 'GET' }, channelFormatId: 'grouped', channelFormatGrouped: { selectChannels: '$.sources[*]', selectChannelName: '$.name' },
        episodes: { selectEpisodes: '$.episodes[*]', selectName: '$.title', selectId: '$.id', selectSort: '$.no', selectType: '$.kind', typeMapping: 'main=MainStory\nsp=SP', nameTemplate: '{sort} {name}', episodeUrlTemplate: `${BASE}/ak/d/play/{id}` } },
      play: { request: { url: '/ak/d/play', method: 'POST', body: '{"ep":{id}}' }, selectCandidates: '$.candidates[*]', selectCandidateChannel: '$.source', selectVideoUrl: '$.url', fallbackToFirstCandidate: false, referer: `${BASE}/ak/d/` },
    } } },
    { id: 'hanime1-1080p', factoryId: 'web-selector', version: 2, arguments: { name: 'hanime1_1080p', tier: 4, searchConfig: {
      searchUrl: `${BASE}/ak/h/search?query={keyword}`, searchUseOnlyFirstWord: false, subjectFormatId: 'a', selectorSubjectFormatA: { selectLists: '.r > a' },
      channelFormatId: 'no-channel', selectorChannelFormatNoChannel: { selectEpisodes: '#eps a' }, matchVideo: { matchVideoUrl: 'test\\.mp4' },
    } } },
    { id: 'nyaa', factoryId: 'rss', version: 1, arguments: { name: 'nyaa', searchConfig: { searchUrl: 'https://nyaa.example/?q={keyword}' } } },
  ],
  exportedMediaSourceDataList: { mediaSources: [] },
});
let akHits = [];
function animeko(req, res, u, p) {
  const html = (body) => send(res, 200, `<!doctype html><html><head><meta charset="utf-8"><title>假番剧站</title></head><body>${body}</body></html>`, 'text/html; charset=utf-8');
  if (p === '/ak/css1.json') return /bad/.test(u.search) ? send(res, 500, 'oops') : sendJson(res, AK_SUB());
  if (p === '/ak/hits') return sendJson(res, akHits.splice(0));
  // 甲：A 格式搜索、分线路的条目页、播放页（要带上 quality=1080 这个 Cookie 才会去要视频）
  if (p === '/ak/a/search') {
    akHits.push('a:' + u.searchParams.get('wd'));
    return html(`<ul class="list"><li><a class="t" title="测试番 第二季" href="/ak/a/detail/2.html"><img data-original="/img/2" src="/loading.gif"></a></li><li><a class="t" href="/ak/a/detail/1.html">测试番</a><img src="/img/1"></li></ul>`);
  }
  if (p.startsWith('/ak/a/detail/')) {
    return html(`<h1>测试番</h1><div class="anthology-tab"><a>线路一1</a><a>线路二</a></div>
      <div class="anthology-list-box"><a href="/ak/a/play/1-1.html">第01集</a><a href="/ak/a/play/1-2.html">第02集</a></div>
      <div class="anthology-list-box"><a href="play/2-1.html">第01集</a></div>`);
  }
  if (p.startsWith('/ak/a/play/')) {
    return html(`<p>播放页</p><iframe src="/ak/a/vip.php?id=${encodeURIComponent(path.basename(p))}"></iframe>`);
  }
  if (p === '/ak/a/vip.php') {
    akHits.push('cookie:' + (req.headers.cookie || ''));
    return html(`<script>if (document.cookie.indexOf('quality=1080') >= 0) fetch('/ak/a/wrap?url=' + '${BASE}/video/test.m3u8?ak=' + ${JSON.stringify(u.searchParams.get('id') || '')} + '&t=1').catch(function(){});</script>`);
  }
  if (p === '/ak/a/wrap') return send(res, 200, 'nope', 'text/plain');
  // 成人站（hanime1 那一类）：内容过滤开着时不该被搜到
  if (p === '/ak/h/search') { akHits.push('h:' + u.searchParams.get('query')); return html(`<div class="r"><a href="/ak/h/v/1.html">测试番 H</a></div>`); }
  if (p.startsWith('/ak/h/v/')) return html(`<div id="eps"><a href="/ak/b/play/1.html">第1集</a></div>`);
  // 乙：分两列给名字和链接
  if (p === '/ak/b/search') {
    akHits.push('b:' + u.searchParams.get('kw'));
    return html(`<div class="box"><span class="name">测试番 第二季</span><span class="go"><a href="/ak/b/vod/2.html">看</a></span><span class="name">测试番</span><span class="go"><a href="/ak/b/vod/1.html">看</a></span></div>`);
  }
  if (p.startsWith('/ak/b/vod/')) return html(`<meta property="og:image" content="/img/9"><div id="eps"><a href="/ak/b/play/1.html">第1集</a><a href="/ak/b/play/2.html">第2集</a><a href="javascript:void(0)">更多</a></div>`);
  if (p.startsWith('/ak/b/play/')) return html(`<video src="${BASE}/video/test.mp4" autoplay muted></video>`);
  // 丙：联想接口（JSON），链接按模板拼
  if (p === '/ak/c/suggest') return sendJson(res, { code: 1, list: [{ id: 31, name: '测试番', pic: '/img/3' }, { id: 32, name: '测试番 剧场版', pic: '' }] });
  if (p.startsWith('/ak/c/detail/')) return html(`<ul class="nav-tabs"><li><a href="#playlist1">高清</a></li><li><a href="#playlist2">备用</a></li></ul><ul class="pl"><li><a href="/ak/c/play/1.html">第1集</a></li></ul><ul class="pl"><li><a href="/ak/c/play/2.html">第1集</a></li></ul>`);
  // 丁：接口规则
  if (p === '/ak/d/search') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      akHits.push('d-search:' + body + '|' + (req.headers.apikey || '') + '|' + (req.headers['content-type'] || ''));
      sendJson(res, [{ id: 7, title: '测试番', cover: `${BASE}/img/7` }, { id: 8, title: '测试番 外传' }]);
    });
    return;
  }
  if (p === '/ak/d/detail') return sendJson(res, { title: '测试番', sources: [{ name: '主线', episodes: [{ id: 71, title: '出发', no: 1, kind: 'main' }, { id: 72, title: '番外', no: 1, kind: 'sp' }] }, { name: '备用', episodes: [{ id: 73, title: '出发', no: 1, kind: 'main' }] }] });
  if (p === '/ak/d/play') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const ep = (JSON.parse(body || '{}').ep) || 0;
      sendJson(res, { candidates: [{ source: '备用', url: `${BASE}/video/test.mp4?ak=bak${ep}` }, { source: '主线', url: `${BASE}/video/test.m3u8?ak=main${ep}` }] });
    });
    return;
  }
  return send(res, 404, 'not found');
}

function send(res, code, body, type, headers) {
  res.writeHead(code, Object.assign({ 'Content-Type': type || 'text/plain; charset=utf-8' }, headers || {}));
  res.end(body);
}

function sendJson(res, obj) { send(res, 200, JSON.stringify(obj), 'application/json; charset=utf-8'); }

function sendFile(req, res, file, type) {
  if (!fs.existsSync(file)) return send(res, 404, 'not found');
  const stat = fs.statSync(file);
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (range) {
    const start = range[1] ? parseInt(range[1], 10) : 0;
    const end = Math.min(stat.size - 1, range[2] ? parseInt(range[2], 10) : stat.size - 1);
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes' });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(file).pipe(res);
}

function mime(f) {
  if (f.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (f.endsWith('.ts')) return 'video/mp2t';
  if (f.endsWith('.mp4')) return 'video/mp4';
  if (f.endsWith('.flv')) return 'video/x-flv';
  if (f.endsWith('.js')) return 'application/javascript; charset=utf-8';
  return 'application/octet-stream';
}

function listOf(vods, withPic) {
  return vods.map((v) => {
    const o = { vod_id: v.vod_id, vod_name: v.vod_name, type_id: v.type_id, type_name: v.type_name, vod_remarks: v.vod_remarks };
    if (withPic) Object.assign(o, v);
    return o;
  });
}

function xmlOf(vods, classes, pagecount) {
  let x = '<?xml version="1.0" encoding="utf-8"?><rss version="5.1">';
  if (classes) x += '<class>' + classes.map((c) => `<ty id="${c.type_id}">${c.type_name}</ty>`).join('') + '</class>';
  x += `<list page="1" pagecount="${pagecount || 3}" pagesize="10" recordcount="${VODS.length}">`;
  for (const v of vods) {
    x += `<video><last>${v.vod_time || '2024-01-01'}</last><id>${v.vod_id}</id><tid>${v.type_id}</tid><name><![CDATA[${v.vod_name}]]></name><type>${v.type_name}</type><pic>${v.vod_pic}</pic><lang>国语</lang><area>${v.vod_area}</area><year>${v.vod_year}</year><state></state><note><![CDATA[${v.vod_remarks}]]></note><actor><![CDATA[${v.vod_actor}]]></actor><director><![CDATA[${v.vod_director}]]></director><dl>`;
    const froms = v.vod_play_from.split('$$$');
    const urls = v.vod_play_url.replace('/video/test.m3u8', v.vod_id === '116' ? '/video/broken.m3u8' : '/video/master.m3u8').split('$$$');
    froms.forEach((f, i) => { x += `<dd flag="${f}"><![CDATA[${urls[i]}]]></dd>`; });
    x += `</dl><des><![CDATA[${v.vod_content}]]></des></video>`;
  }
  return x + '</list></rss>';
}

function cms(req, res, u, xml) {
  const q = Object.fromEntries(u.searchParams);
  let vods = VODS;
  let withPic = true;
  let classes = null;
  let pagecount = 3;
  if (q.ids) vods = VODS.filter((v) => q.ids.split(',').includes(v.vod_id));
  else if (q.wd) vods = VODS.filter((v) => v.vod_name.includes(q.wd));
  else if (q.t) { const pg = parseInt(q.pg || '1', 10); vods = VODS.filter((v) => v.type_id === q.t).slice((pg - 1) * 5, pg * 5); }
  else if (q.ac === 'detail' || q.ac === 'videolist') { const pg = parseInt(q.pg || '1', 10); pagecount = Math.ceil(VODS.length / 10); vods = VODS.slice((pg - 1) * 10, pg * 10); }
  else { classes = CLASSES; withPic = false; vods = VODS.slice(0, 12); }
  if (xml) return send(res, 200, xmlOf(vods, classes, pagecount), 'text/xml; charset=utf-8');
  const out = { code: 1, msg: '数据列表', page: 1, pagecount, limit: '20', total: vods.length, list: listOf(vods, withPic) };
  if (classes) out.class = classes;
  sendJson(res, out);
}

function t4(req, res, u) {
  const q = Object.fromEntries(u.searchParams);
  if (q.play) return sendJson(res, { parse: 0, url: q.play, header: { Referer: BASE + '/' } });
  if (q.filter && !q.t) return sendJson(res, { class: CLASSES, filters: { 1: [{ key: 'year', name: '年份', value: [{ n: '全部', v: '' }, { n: '2024', v: '2024' }] }] }, list: listOf(VODS.slice(0, 6), true) });
  if (q.ids) return sendJson(res, { list: listOf(VODS.filter((v) => v.vod_id === q.ids), true) });
  if (q.wd) return sendJson(res, { list: listOf(VODS.filter((v) => v.vod_name.includes(q.wd)), true) });
  if (q.t) {
    const ext = q.ext ? JSON.parse(Buffer.from(q.ext, 'base64url').toString()) : {};
    return sendJson(res, { page: parseInt(q.pg, 10), pagecount: 2, list: listOf(VODS.filter((v) => v.type_id === q.t), true).map((v) => Object.assign(v, { vod_time: '', vod_remarks: 'ext=' + JSON.stringify(ext) + '&extend=' + (q.extend || '') })) });
  }
  sendJson(res, {});
}

// ---------- mxpro 风格网站 ----------
function page(body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>测试站</title></head><body>${body}</body></html>`;
}

function card(v) {
  return `<a class="module-poster-item module-item" href="/voddetail/${v.vod_id}.html" title="${v.vod_name}"><div class="module-item-note">${v.vod_remarks}</div><img class="lazyload" data-original="${v.vod_pic}" src="/blank.gif"><div class="module-poster-item-title">${v.vod_name}</div></a>`;
}

function site(req, res, u) {
  const p = '/site' + (decodeURIComponent(u.pathname).replace(/^\/site/, '') || '/');
  let m;
  if (p === '/site/' || p === '/site') {
    const nav = '<ul class="navbar-items"><li><a href="/">首页</a></li><li><a href="/x">a</a></li><li><a href="/y">b</a></li>' +
      CLASSES.map((c) => `<li><a href="/vodtype/${c.type_id}.html">${c.type_name}</a></li>`).join('') + '</ul>';
    return send(res, 200, page(nav + `<div class="tab-list active">${VODS.slice(0, 8).map(card).join('')}</div>`), 'text/html; charset=utf-8');
  }
  if ((m = /^\/site\/vodshow\/(\d+)--------(\d+)---\.html$/.exec(p))) {
    const pg = parseInt(m[2], 10);
    const list = VODS.filter((v) => v.type_id === m[1]).slice((pg - 1) * 5, pg * 5);
    return send(res, 200, page(list.map(card).join('')), 'text/html; charset=utf-8');
  }
  if ((m = /^\/site\/voddetail\/(\d+)\.html$/.exec(p))) {
    const v = VODS.find((x) => x.vod_id === m[1]);
    const body = `<h1>${v.vod_name}</h1><div class="module-info-tag">${v.vod_year} ${v.vod_area}</div><img class="lazyload" data-original="${v.vod_pic}">
      <div class="module-info-item">片名</div><div class="module-info-item">导演：${v.vod_director}</div><div class="module-info-item">主演：${v.vod_actor}</div><div class="module-info-item">${v.vod_remarks}</div>
      <div class="module-info-introduction">这是测试简介 ${v.vod_name}</div>
      <div class="module-tab-item">线路一</div><div class="module-tab-item">线路二</div>
      <div class="module-play-list"><a href="/vodplay/${v.vod_id}-1-1.html">第01集</a><a href="/vodplay/${v.vod_id}-1-2.html">第02集</a></div>
      <div class="module-play-list"><a href="/vodplay/${v.vod_id}-2-1.html">正片</a></div>`;
    return send(res, 200, page(body), 'text/html; charset=utf-8');
  }
  if ((m = /^\/site\/vodplay\/(\d+)-(\d+)-(\d+)\.html$/.exec(p))) {
    const url = m[2] === '1' ? (m[3] === '1' ? `${BASE}/video/test.m3u8` : `${BASE}/video/test-ad.m3u8`) : `${BASE}/video/test.mp4`;
    const enc = escape(url);
    const body = `<div class="player"><script type="text/javascript">var player_aaaa={"flag":"play","encrypt":1,"trysee":0,"points":0,"link":"/vodplay/${m[1]}-1-1.html","url":"${enc}","from":"m3u8"}</script></div>
      <script>setTimeout(function(){var v=document.createElement('video');v.muted=true;v.autoplay=true;v.src=unescape(player_aaaa.url).replace('.m3u8','.mp4');document.body.appendChild(v);},300)</script>`;
    return send(res, 200, page(body), 'text/html; charset=utf-8');
  }
  if ((m = /^\/site\/vodsearch\/(.*?)----------(\d+)---\.html$/.exec(p))) {
    const wd = m[1];
    const list = VODS.filter((v) => v.vod_name.includes(wd));
    const html = list.map((v) => `<div class="module-item"><a href="/voddetail/${v.vod_id}.html"><div class="module-card-item-title">${v.vod_name}</div></a><img class="lazyload" data-original="${v.vod_pic}"><div class="module-item-note">${v.vod_remarks}</div><div class="module-info-item-content">${v.vod_actor}</div></div>`).join('');
    return send(res, 200, page(html), 'text/html; charset=utf-8');
  }
  send(res, 404, 'not found');
}

const SITE = `http://127.0.0.1:${PORT + 1}`;
const XBPQ = {
  站名: '测试XBPQ', 主页url: SITE, 请求头: 'User-Agent$MOBILE_UA',
  分类: '电影$1#电视剧$2#动漫$3',
  分类url: SITE + '/vodshow/{cateId}--------{catePg}---.html',
  数组: '<a class="module-poster-item&&</a>', 图片: 'data-original="&&"', 标题: 'title="&&"', 副标题: 'module-item-note">&&</div>', 链接: 'href="&&"',
  线路数组: '<div class="module-tab-item"&&/div>', 线路标题: '>&&<',
  播放数组: '<div class="module-play-list"&&</div>', 播放列表: '<a&&/a>', 播放标题: '>&&<', 播放链接: 'href="&&"',
  影片类型: 'module-info-tag">&&</div>', 简介: 'module-info-introduction">&&</div>',
  搜索url: SITE + '/vodsearch/{wd}----------{pg}---.html',
  搜索数组: '<div class="module-item"&&</div></div>', 搜索图片: 'data-original="&&"', 搜索标题: 'module-card-item-title">&&</div>', 搜索链接: 'href="&&"', 搜索副标题: 'module-item-note">&&</div>',
};
const XYQ = {
  规则名: '测试XYQ', 规则作者: '', 请求头参数: 'User-Agent$手机',
  网页编码格式: 'UTF-8', 图片是否需要代理: '0', 是否开启获取首页数据: '1',
  首页推荐链接: SITE + '/',
  首页列表数组规则: 'body&&.tab-list', 首页片单列表数组规则: 'a.module-item', 首页片单是否Jsoup写法: '1',
  分类起始页码: '1', 分类链接: SITE + '/vodshow/{cateId}--------{catePg}---.html',
  分类名称: '电影&电视剧&动漫', 分类名称替换词: '1&2&3',
  筛选数据: {}, 分类截取模式: '1',
  分类列表数组规则: 'body&&a.module-item', 分类片单是否Jsoup写法: '1',
  分类片单标题: 'a&&title', 分类片单链接: 'a&&href', 分类片单图片: '.lazyload&&data-original', 分类片单副标题: '.module-item-note&&Text',
  分类片单链接加前缀: '', 分类片单链接加后缀: '',
  搜索请求头参数: 'User-Agent$手机', 搜索链接: SITE + '/vodsearch/{wd}----------{SearchPg}---.html', POST请求数据: '', 搜索截取模式: '1',
  搜索列表数组规则: 'body&&.module-item', 搜索片单是否Jsoup写法: '1',
  搜索片单图片: '.lazyload&&data-original', 搜索片单标题: '.module-card-item-title&&Text', 搜索片单链接: 'a&&href', 搜索片单副标题: '.module-item-note&&Text',
  搜索片单链接加前缀: '', 搜索片单链接加后缀: '',
  链接是否直接播放: '0', 直接播放链接加前缀: '', 直接播放链接加后缀: '', 直接播放直链视频请求头: '',
  详情是否Jsoup写法: '1', 类型详情: '.module-info-tag&&Text', 年代详情: '', 地区详情: '', 演员详情: '.module-info-item:eq(2)&&Text', 简介详情: '.module-info-introduction&&Text',
  线路列表数组规则: 'body&&.module-tab-item', 线路标题: 'Text', 播放列表数组规则: 'body&&.module-play-list', 选集列表数组规则: 'a',
  选集标题链接是否Jsoup写法: '1', 选集标题: 'a&&Text', 选集链接: 'a&&href', 是否反转选集序列: '0', 选集链接加前缀: SITE, 选集链接加后缀: '',
  分析MacPlayer: '0', 是否开启手动嗅探: '0', 手动嗅探视频链接关键词: '.mp4#.m3u8#.flv', 手动嗅探视频链接过滤词: '=.mp4#=.m3u8#.css#.js',
};

function config(req, res) {
  const cfg = {
    spider: './jar/fake.jar;md5;abc',
    wallpaper: '',
    sites: [
      { key: 'cms_json', name: '测试JSON', type: 1, api: `${BASE}/cms/json`, searchable: 1, quickSearch: 1, filterable: 1 },
      { key: 'cms_xml', name: '测试XML', type: 0, api: `${BASE}/cms/xml`, searchable: 1 },
      { key: 't4', name: '测试T4', type: 4, api: `${BASE}/t4`, ext: 'abc', searchable: 1, filterable: 1 },
      { key: 'drpy_lazy', name: 'drpy测试', type: 3, api: './lib/drpy2.js', ext: './rules/test.js', searchable: 1 },
      { key: 'drpy_sniff', name: 'drpy嗅探', type: 3, api: './lib/drpy2.js', ext: './rules/test2.js', searchable: 0 },
      { key: 'es', name: 'ES模块爬虫', type: 3, api: './es/spider.js', ext: { a: 1 }, searchable: 1 },
      { key: 'cat', name: 'Cat爬虫', type: 3, api: './cat/spider.js', ext: 'hello', searchable: 1 },
      { key: 'xbpq', name: 'XBPQ规则', type: 3, api: 'csp_XBPQ', ext: './xbpq.json', searchable: 1 },
      { key: 'xyq', name: 'XYQ规则', type: 3, api: 'csp_XYQHiker', ext: './xyq.json', searchable: 1 },
      { key: 'appys', name: 'AppYs接口', type: 3, api: 'csp_AppYsV2', ext: `${BASE}/appys`, searchable: 1 },
      { key: 'appget', name: 'AppGet接口', type: 3, api: 'csp_AppGet', ext: { url: BASE, dataKey: APP_KEY, dataIv: APP_KEY }, searchable: 0 },
      { key: 'appqi', name: 'AppQi接口', type: 3, api: 'csp_AppQi', ext: JSON.stringify({ host: `${BASE}/apps/host.txt`, key: APP_KEY }), searchable: 0 },
      { key: 'appfox', name: 'AppFox接口', type: 3, api: 'csp_AppFox', ext: `${BASE}/apps/fox.json`, searchable: 0 },
      { key: 'jar', name: 'Jar爬虫', type: 3, api: 'csp_Bili', ext: './bili.json' },
    ],
    parses: [
      { name: 'JSON解析', type: 1, url: `${BASE}/parse/json?url=`, ext: { flag: ['qq', 'm3u8'] } },
      { name: '网页解析', type: 0, url: `${BASE}/parse/web/?url=` },
      // 下面三个都不好用：地址失效的、只给一小段提示片的、播放列表在但分片取不到的
      { name: '失效解析', type: 1, url: `${BASE}/parse/dead?url=`, ext: { flag: ['qq'] } },
      { name: '短片解析', type: 1, url: `${BASE}/parse/clip?url=`, ext: { flag: ['qq'] } },
      { name: '坏流解析', type: 1, url: `${BASE}/parse/flaky?url=`, ext: { flag: ['qq'] } },
    ],
    flags: ['qq', 'youku', 'iqiyi'],
    lives: [{ name: '测试直播', type: 0, url: './live.txt', epg: `${BASE}/epg?ch={name}&date={date}`, logo: `${BASE}/logo/{name}.png` }],
    rules: [{ name: '测试广告', hosts: ['127.0.0.1'], regex: ['#EXT-X-DISCONTINUITY\\r*\\n*#EXTINF:2.000000,\\r*\\n*.*?/adcdn/ad000.ts[\\s\\S]*?#EXT-X-DISCONTINUITY', '.*\\.m3u8\\?sniff'] }],
    ads: ['ads.example.com'],
  };
  return JSON.stringify(cfg, null, 2);
}

function encrypt2423(text) {
  const key = 'abcd1234';
  const iv = '1234567890123';
  const k = Buffer.from((key + '0000000000000000').slice(0, 16));
  const v = Buffer.from((iv + '0000000000000000').slice(0, 16));
  const c = crypto.createCipheriv('aes-128-cbc', k, v);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]).toString('hex');
  return Buffer.from('$#' + key + '#$').toString('hex') + enc + Buffer.from(iv).toString('hex');
}

// ---------- 模拟影视资料接口（剧集博物馆用） ----------
// 前面一批是源里有的片子，后面是源里没有的（点开应该提示暂无片源）
const MUSEUM = [];
const DB_REGION = { 大陆: '中国大陆', 日本: '日本', 韩国: '韩国', 中国台湾: '中国台湾', 美国: '美国', 英国: '英国', 泰国: '泰国' };
VODS.slice(0, 30).forEach((v, i) => MUSEUM.push({
  id: 5000 + i, title: v.vod_name, year: +v.vod_year, region: DB_REGION[v.vod_area] || v.vod_area, kind: v.type_name === '电影' ? 'movie' : 'tv',
  format: v.type_name === '电影' ? '' : '电视剧', category: v.type_name === '动漫' ? '动画' : '', genres: v.vod_class.split(','), pic: v.vod_pic,
}));
['星河旅店', '沉默的证词', '夏日终曲之后', '北纬三十度', '无名之辈的夏天', '第九封信'].forEach((t, i) => { POSTER_TITLE[50 + i] = t; });
['星河旅店', '沉默的证词', '夏日终曲之后', '北纬三十度', '无名之辈的夏天', '第九封信'].forEach((t, i) => MUSEUM.push({ id: 6000 + i, title: t, year: YEAR - (i % 3), region: ['中国大陆', '韩国', '日本'][i % 3], kind: 'tv', format: '电视剧', category: '', genres: ['爱情'], pic: `${BASE}/img/${50 + i}.png` }));
// 片库里有、源没给题材的一档综艺：资料库里有它的题材
MUSEUM.push({ id: 6190, title: '声音的形状', year: YEAR, region: '中国大陆', kind: 'tv', format: '综艺', category: '', genres: ['真人秀', '音乐'], pic: `${BASE}/img/34.png` });
VARIETY.slice(0, 3).forEach((t, i) => MUSEUM.push({ id: 6100 + i, title: t, year: YEAR - i, region: '中国大陆', kind: 'tv', format: '综艺', category: '', genres: ['真人秀'], pic: `${BASE}/img/${31 + i}.png` }));
[['二〇一六的风', 2016], ['旧剧乙', 2005], ['九十年代往事', 1996], ['黑白岁月', 1985], ['一六年的雨', 2016], ['一七年的雪', 2017]].forEach(([t, y], i) => { POSTER_TITLE[60 + i] = t; MUSEUM.push({ id: 6200 + i, title: t, year: y, region: '中国大陆', kind: 'tv', format: '电视剧', category: '', genres: ['剧情'], pic: `${BASE}/img/${60 + i}.png` }); });
MUSEUM.push({ id: 6300, title: '还没播的剧', year: YEAR, region: '中国大陆', kind: 'tv', format: '电视剧', category: '', genres: ['剧情'], pic: `${BASE}/img/66.png`, unaired: true });
POSTER_TITLE[66] = '还没播的剧';
// 照真实接口的样子混进几种短剧：标着「短片」的（大多数短剧、AI 漫剧都带这个标记）；没标、但详情里单集只有两分钟的；
// 什么信息都没有的；有不少人评分、看着像正经剧集、其实也是两分钟一集的。另外一部评分人数不多但确实是正经剧集的
[['霸总的替身新娘', { genres: ['剧情', '爱情', '短片'], rc: 0, vendor: 0 }], ['穿成炮灰后我躺平了', { category: '动画', genres: ['动画', '短片'], rc: 0, vendor: 0 }],
  ['开局绑定神豪系统', { rc: 0, vendor: 0, mins: ['2分钟'], epsN: 80, hot: true }], ['没头没尾的条目', { rc: 0, vendor: 0, mins: [], epsN: 0 }],
  ['全网刷屏的甜宠剧', { rc: 2400, vendor: 0, mins: ['2分钟'], epsN: 96 }], ['小众好剧', { rc: 220, vendor: 0, mins: ['45分钟'], epsN: 8 }]].forEach(([t, o], i) => {
  POSTER_TITLE[80 + i] = t;
  MUSEUM.push(Object.assign({ id: 6400 + i, title: t, year: YEAR, region: '中国大陆', kind: 'tv', format: '电视剧', category: '', genres: ['剧情', '爱情'], pic: `${BASE}/img/${80 + i}.png` }, o));
});
const rcOf = (m) => (m.unaired ? 0 : m.rc != null ? m.rc : 5000 + (m.id % 900));
const vendorOf = (m) => (m.vendor != null ? m.vendor : m.region === '中国大陆' && !m.unaired ? 1 : 0);
// 首播日期：今年的按编号一天一部往回排，别的年份统一放在年中
const pubOf = (m) => (m.unaired ? `${m.year}(未定)` : m.year === YEAR ? new Date(NOW - ((m.id % 40) + 2) * 86400000).toISOString().slice(0, 10) + `(${m.region})` : `${m.year}-06-0${(m.id % 9) + 1}(${m.region})`);
const dbItemOf = (m, kind) => ({
  id: String(m.id), title: m.title, year: String(m.year), type: kind || m.kind, pic: { normal: m.pic, large: m.pic }, card_subtitle: `${m.year} / ${m.region} / ${m.genres.join(' ')} / 导演丙 / 演员甲 演员乙`,
  rating: { count: rcOf(m), max: 10, value: rcOf(m) ? 7.5 + (m.id % 20) / 10 : 0 }, vendor_count: vendorOf(m), has_linewatch: vendorOf(m) > 0, honor_infos: [],
  episodes_info: m.kind === 'tv' && m.id % 2 && vendorOf(m) ? `更新至${(m.id % 30) + 1}集` : '', playable_date: null,
});
/** 详情：单集片长、集数、首播日期、播没播 */
function doubanDetail(req, res, id) {
  if (!/^https:\/\/movie\.douban\.com/.test(req.headers.referer || '')) return send(res, 403, 'forbidden');
  const m = MUSEUM.find((x) => String(x.id) === id);
  if (!m) return send(res, 404, '{"msg":"not found"}', 'application/json');
  sendJson(res, Object.assign(dbItemOf(m), {
    genres: m.genres, durations: m.mins || ['45分钟'], episodes_count: m.epsN != null ? m.epsN : 24, pubdate: [pubOf(m)],
    is_released: !m.unaired, null_rating_reason: m.unaired ? '尚未播出' : rcOf(m) ? '' : '暂无评分',
  }));
}
/** 近期热门榜：和按时间排的顺序不一样，里面有源里没有的片子 */
function doubanHot(req, res, kind, q) {
  if (!/^https:\/\/movie\.douban\.com/.test(req.headers.referer || '')) return send(res, 403, 'forbidden');
  // 真实的热门榜很干净；这里故意塞一部没标记的短剧进去（hot），看它会不会被验出来拿掉
  let list = MUSEUM.filter((m) => m.kind === kind && !m.unaired && !m.onlySuggest && (m.rc == null || m.hot) && !m.genres.includes('短片'));
  if (kind === 'tv') list = q.category === 'show' ? list.filter((m) => m.format === '综艺') : q.type === 'tv_animation' ? list.filter((m) => m.category === '动画') : list.filter((m) => m.format === '电视剧' && !m.category);
  else list = list.filter((m) => !m.category);
  // 分地区的热门榜：国产、日本、韩国、欧美
  const REG = { tv_domestic: /^中国/, tv_japanese: /日本/, tv_korean: /韩国/, tv_american: /美国|英国/, 华语: /^中国/, 日本: /日本/, 韩国: /韩国/, 欧美: /美国|英国/ };
  if (REG[q.type]) list = list.filter((m) => REG[q.type].test(m.region));
  list = list.slice().sort((a, b) => ((a.id * 7) % 13) - ((b.id * 7) % 13) || a.id - b.id);
  if (q.category === '最新') list = list.slice().sort((a, b) => b.year - a.year || b.id - a.id);
  const start = parseInt(q.start || '0', 10);
  const limit = parseInt(q.limit || '20', 10);
  sendJson(res, { total: list.length, items: list.slice(start, start + limit).map((m) => dbItemOf(m, kind)) });
}
const DECADE = { '2020年代': [2020, 2029], '2010年代': [2010, 2019], '2000年代': [2000, 2009], '90年代': [1990, 1999], '80年代': [1980, 1989], '70年代': [1970, 1979], '60年代': [1960, 1969], 更早: [0, 1959] };
function douban(req, res, kind, q) {
  if (req.headers.referer !== 'https://movie.douban.com/') return send(res, 403, 'forbidden');
  const sel = JSON.parse(q.selected_categories || '{}');
  const tags = String(q.tags || '').split(',').filter(Boolean);
  let list = MUSEUM.filter((m) => m.kind === kind && !m.onlySuggest);
  if (sel['形式']) list = list.filter((m) => m.format === sel['形式']);
  if (sel['类型'] === '动画') list = list.filter((m) => m.category === '动画');
  else { if (kind === 'tv' && sel['形式'] === '电视剧') list = list.filter((m) => !m.category); if (sel['类型']) list = list.filter((m) => m.genres.includes(sel['类型'])); }
  for (const t of tags) {
    if (DECADE[t]) list = list.filter((m) => m.year >= DECADE[t][0] && m.year <= DECADE[t][1]);
    else if (/^\d{4}$/.test(t)) list = list.filter((m) => m.year === +t); // 真实接口里任何一年都能单独取
    else if (t === '欧美') list = list.filter((m) => m.region === '美国' || m.region === '英国');
    else if (Object.values(DB_REGION).includes(t) || t === '中国香港' || t === '印度') list = list.filter((m) => m.region === t);
  }
  if (q.score_range && q.score_range !== '0,10') list = list.filter((m) => rcOf(m) > 0); // 只要有评分的
  if (q.sort === 'R') list = list.slice().sort((a, b) => b.year - a.year || (b.unaired ? 1 : 0) - (a.unaired ? 1 : 0) || b.id - a.id); // 按首播时间：还没播的排在最前面
  const start = parseInt(q.start || '0', 10);
  const count = parseInt(q.count || '20', 10);
  sendJson(res, { total: 500, items: list.slice(start, start + count).map((m) => dbItemOf(m, kind)) }); // 真实接口的 total 永远是 500，不能当真
}
// 只有按片名找才找得到的一部（不在任何片单里），夸克、百度的热榜上有它
MUSEUM.push({ id: 6500, title: '榜单上才有的剧', year: YEAR, region: '中国大陆', kind: 'tv', format: '电视剧', category: '', genres: ['剧情', '悬疑'], pic: `${BASE}/img/67.png`, onlySuggest: true });
POSTER_TITLE[67] = '榜单上才有的剧';
function doubanSuggest(res, q) {
  const kw = String(q.q || '');
  sendJson(res, MUSEUM.filter((m) => m.title.includes(kw)).slice(0, 6).map((m) => ({ id: String(m.id), title: m.title, sub_title: m.title, img: m.pic, year: String(m.year), type: 'movie', episode: m.kind === 'tv' ? '24' : '' })));
}
/** 别家的热榜：只有片名、年份、上线日期。里面有库里的、要按片名去找的、短剧、谁也不认识的 */
const X_HOT = { 电视剧: ['榜单上才有的剧', '浮生缀影录', '星河旅店', '我在豪门当保姆短剧版', '查无此剧'], 电影: ['群山回响', '雾中人'], 综艺: [], 动漫: ['长夜渡'] };
function quark(res, q) {
  const names = X_HOT[q.fi_channel] || [];
  const list = q.fi_rank_type === '最新' ? names.slice().reverse() : names;
  sendJson(res, { item: list.map((n, i) => { const m = MUSEUM.find((x) => x.title === n); return { title: n, year: String(m ? m.year : YEAR), pub_date: `${m ? m.year : YEAR}-0${(i % 8) + 1}-15 00:00:00`, hot_score: String(1000 - i), src: m ? m.pic : '' }; }) });
}
function baidu(res, q) {
  const names = /电影/.test(q.query || '') ? ['雾中人'] : ['浮生缀影录', '榜单上才有的剧', '北纬三十度'];
  sendJson(res, { ResultCode: 0, Result: [{ DisplayData: { resultData: { tplData: { result: { result: names.map((n) => ({ ename: n, additional: '全24集' })) } } } } }] });
}
function qihoo(res, q) {
  const kindOf = { 2: (m) => m.kind === 'tv' && m.format === '电视剧' && !m.category, 1: (m) => m.kind === 'movie' && !m.category, 3: (m) => m.format === '综艺', 4: (m) => m.category === '动画' };
  let list = MUSEUM.filter((m) => !m.onlySuggest).filter(kindOf[q.catid] || (() => false)).slice().sort((a, b) => b.year - a.year);
  if (q.year) list = list.filter((m) => m.year === +q.year);
  if (q.area) list = list.filter((m) => m.region === (q.area === '内地' ? '中国大陆' : q.area));
  const size = parseInt(q.size || '35', 10);
  const pg = parseInt(q.pageno || '1', 10);
  sendJson(res, { errno: 0, msg: '', data: { total: list.length, movies: list.slice((pg - 1) * size, pg * size).map((m) => ({ id: 'q' + m.id, title: m.title, cover: m.pic, pubdate: String(pubOf(m)).slice(0, 10), doubanscore: '7.9' })) } });
}

// ---------- 模拟一台 DLNA 电视 ----------
// 收到投屏指令后真的去取一次视频地址，用来检查电视那一头能不能拿到内容
const DLNA = { log: [], state: 'STOPPED', port: PORT + 10 };
const DLNA_DESC = `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>客厅电视</friendlyName><UDN>uuid:mock-tv-0001</UDN>
<serviceList><service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/dlna/rc</controlURL></service><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/dlna/control</controlURL></service></serviceList></device></root>`;
function tvFetch(url) {
  return new Promise((resolve) => {
    http.get(url, (r) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => resolve({ code: r.statusCode, body: Buffer.concat(c) })); }).on('error', () => resolve({ code: 0, body: Buffer.alloc(0) }));
  });
}
function dlnaControl(req, res) {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const body = Buffer.concat(chunks).toString('utf8');
    const action = (/#(\w+)"?$/.exec(req.headers.soapaction || '') || [])[1] || '';
    const entry = { action };
    if (action === 'SetAVTransportURI') {
      entry.uri = (/<CurrentURI>([\s\S]*?)<\/CurrentURI>/.exec(body) || [])[1].replace(/&amp;/g, '&');
      entry.title = (/dc:title&gt;([\s\S]*?)&lt;/.exec(body) || [])[1] || '';
      const r = await tvFetch(entry.uri);
      const text = r.body.subarray(0, 4096).toString('utf8');
      entry.code = r.code;
      entry.m3u8 = text.includes('#EXTM3U');
      const seg = text.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'));
      if (entry.m3u8 && seg) { const r2 = await tvFetch(new URL(seg.trim(), entry.uri).href); entry.seg = r2.code; entry.segBytes = r2.body.length; }
    }
    if (action === 'Seek') entry.target = (/<Target>([^<]*)</.exec(body) || [])[1];
    if (action === 'Play') DLNA.state = 'PLAYING';
    if (action === 'Pause') DLNA.state = 'PAUSED_PLAYBACK';
    if (action === 'Stop') DLNA.state = 'STOPPED';
    DLNA.log.push(entry);
    let inner = '';
    if (action === 'GetPositionInfo') inner = '<Track>1</Track><TrackDuration>00:42:00</TrackDuration><RelTime>00:01:05</RelTime>';
    if (action === 'GetTransportInfo') inner = `<CurrentTransportState>${DLNA.state}</CurrentTransportState>`;
    send(res, 200, `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">${inner}</u:${action}Response></s:Body></s:Envelope>`, 'text/xml; charset="utf-8"');
  });
}
const ssdp = require('dgram').createSocket('udp4');
ssdp.on('message', (msg, from) => {
  if (!/M-SEARCH/.test(msg.toString())) return;
  ssdp.send(Buffer.from(`HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nST: urn:schemas-upnp-org:service:AVTransport:1\r\nUSN: uuid:mock-tv-0001\r\nLOCATION: ${BASE}/dlna/desc.xml\r\n\r\n`), from.port, from.address);
});
ssdp.on('error', () => {});
ssdp.bind(DLNA.port, '127.0.0.1');
ssdp.unref();

const server = http.createServer((req, res) => {
  const u = new URL(req.url, BASE);
  const p = decodeURIComponent(u.pathname);
  if (p === '/douban/tv/recommend' || p === '/douban/movie/recommend') return douban(req, res, p.split('/')[2], Object.fromEntries(u.searchParams));
  if (p === '/qh/filter/list') return qihoo(res, Object.fromEntries(u.searchParams));
  if (/^\/douban\/(tv|movie)\/\d+$/.test(p)) return doubanDetail(req, res, p.split('/').pop());
  if (p === '/dbweb/j/subject_suggest') return doubanSuggest(res, Object.fromEntries(u.searchParams));
  if (p === '/quark') return quark(res, Object.fromEntries(u.searchParams));
  if (p === '/baidu') return baidu(res, Object.fromEntries(u.searchParams));
  if (p === '/douban/subject/recent_hot/tv' || p === '/douban/subject/recent_hot/movie') return doubanHot(req, res, p.split('/').pop(), Object.fromEntries(u.searchParams));
  if (p === '/dlna/desc.xml') return send(res, 200, DLNA_DESC, 'text/xml');
  if (p === '/dlna/log') return sendJson(res, DLNA.log);
  if (p === '/dlna/control') return dlnaControl(req, res);
  if (process.env.MOCK_LOG) console.log(req.method, req.url, req.headers.referer || '');
  if (p === '/config.json') return send(res, 200, config().replace(new RegExp(BASE.replace(/[.]/g, '\\.') + '/(lib|es|cat|rules)/', 'g'), './$1/').replace('"./live.txt"', '"./live.txt"'), 'application/json');
  if (p === '/depot.json') return sendJson(res, { urls: [{ name: '仓库一', url: './config.json' }, { name: '仓库二(加密)', url: './config.enc' }] });
  if (p === '/config.png') {
    const img = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(300)]);
    return send(res, 200, Buffer.concat([img, Buffer.from('ABCDEFGH**' + Buffer.from(config()).toString('base64'))]), 'image/png');
  }
  if (p === '/config.enc') return send(res, 200, encrypt2423(config()));
  if (p === '/config.pk') {
    const c = require('crypto').createCipheriv('aes-128-ecb', Buffer.from('mykey00000000000'), null);
    return send(res, 200, Buffer.concat([c.update(config()), c.final()]).toString('hex'));
  }
  if (p === '/xbpq.json') return sendJson(res, XBPQ);
  if (p === '/xyq.json') return sendJson(res, XYQ);
  if (p === '/catvod.json') return sendJson(res, { video: { sites: [{ key: 'cv1', name: 'Catvod站', api: '/catvod' }] } });
  if (p.startsWith('/cms/json')) return cms(req, res, u, false);
  if (p.startsWith('/cms/xml')) return cms(req, res, u, true);
  if (p.startsWith('/dav/')) {
    if (req.headers.authorization !== 'Basic ' + Buffer.from('user:pass').toString('base64')) return send(res, 401, 'unauthorized');
    if (req.method === 'MKCOL') return send(res, 201, '');
    if (req.method === 'PUT') { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => { DAV[p] = Buffer.concat(chunks); send(res, 201, ''); }); return; }
    return DAV[p] ? send(res, 200, DAV[p], 'application/json') : send(res, 404, 'nf');
  }
  if (p.startsWith('/t4')) return t4(req, res, u);
  if (p === '/apps/host.txt') return send(res, 200, BASE + '\n', 'text/plain');
  if (p === '/apps/fox.json') return sendJson(res, { apiDomain: BASE });
  if (p === '/apps/jx') return sendJson(res, { code: 200, url: `${BASE}/video/test.m3u8?from=${encodeURIComponent(u.searchParams.get('url') || '')}` });
  { // AppGet（getappapi）/ AppQi（qijiappapi）：请求头带签名，响应体整段 AES 加密
    const m = /^\/api\.php\/(getappapi|qijiappapi)\.index\/(\w+)$/.exec(p);
    if (m) {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const qi = m[1] === 'qijiappapi';
        const b = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()));
        const out = (d) => sendJson(res, { code: 1, msg: 'ok', data: appEnc(JSON.stringify(d)) });
        let sign = '';
        try { sign = appDec(req.headers['app-api-verify-sign'] || ''); } catch { /* 签名不对 */ }
        if (!sign || sign !== req.headers['app-api-verify-time'] || !req.headers['app-user-device-id']) return sendJson(res, { code: 0, msg: '签名错误', data: [] });
        const brief = (v) => ({ vod_id: Number(v.vod_id), vod_name: v.vod_name, vod_pic: v.vod_pic, vod_remarks: v.vod_remarks });
        const main = VODS.filter((v) => Number(v.vod_id) < 200);
        if (m[2] === (qi ? 'initV120' : 'initV119')) {
          return out({
            banner_list: main.slice(0, 2).map(brief),
            type_list: [{ type_id: 0, type_name: '全部', type_extend: '{}', recommend_list: [] }].concat(CLASSES.slice(0, 4).map((c) => ({
              type_id: Number(c.type_id), type_name: c.type_name, type_extend: JSON.stringify({ class: '剧情,悬疑', area: '大陆,日本', lang: '', year: '2026,2025' }),
              recommend_list: main.filter((v) => v.type_id === c.type_id).slice(0, 3).map(brief),
            }))),
          });
        }
        if (m[2] === 'typeFilterVodList') return out({ recommend_list: b.page === '1' && b.sort === '最新' ? main.filter((v) => v.type_id === b.type_id).map(brief) : [] });
        if (m[2] === 'searchList') {
          if (qi && !b.code) return sendJson(res, { code: 0, msg: '请输入验证码', data: [] });
          return out({ search_list: main.filter((v) => v.vod_name.includes(b.keywords)).map(brief) });
        }
        if (m[2] === (qi ? 'vodDetail2' : 'vodDetail')) {
          const v = VODS.find((x) => x.vod_id === b.vod_id);
          if (!v) return sendJson(res, { code: 0, msg: '没有这部片', data: [] });
          const eps = [1, 2].map((n) => ({ name: `第${n}集`, nid: n, from: 'NBY', token: 'tk' + n }));
          return out({
            vod: Object.assign({}, v, { vod_down_url: 'x' }),
            vod_play_list: [
              { player_info: { show: '蓝光', from: 'NBY', parse: `${BASE}/apps/jx?url=`, user_agent: 'AppUA/1.0' }, urls: eps.map((e) => Object.assign({}, e, { url: 'NBY-' + v.vod_id + '-' + e.nid, parse_api_url: `${BASE}/apps/inner/?id=NBY-${v.vod_id}-${e.nid}` })) },
              { player_info: { show: '直连', from: 'zl', parse: '', user_agent: '' }, urls: eps.map((e) => Object.assign({}, e, { url: `${BASE}/video/test.m3u8`, parse_api_url: '' })) },
              { player_info: { show: '蓝光', from: 'web', parse: '', user_agent: '' }, urls: [{ name: '第1集', nid: 1, from: 'web', token: '', url: 'web-1', parse_api_url: `${BASE}/apps/jx?url=web-1` }] },
            ],
          });
        }
        if (m[2] === 'vodParse') {
          let raw = '';
          try { raw = appDec(b.url); } catch { return sendJson(res, { code: 0, msg: '地址解不开', data: [] }); }
          return out({ json: JSON.stringify({ code: 200, url: `${BASE}/video/test.m3u8?parsed=${raw}&tk=${b.token}` }) });
        }
        return sendJson(res, { code: 0, msg: '未知接口', data: [] });
      });
      return;
    }
  }
  if (p.startsWith('/api.php/Appfox/')) {
    const q = Object.fromEntries(u.searchParams);
    const main = VODS.filter((v) => Number(v.vod_id) < 200);
    if (p.endsWith('/init')) return sendJson(res, { code: 1, data: { type_list: CLASSES.slice(0, 4) } });
    if (p.endsWith('/index')) return sendJson(res, { code: 1, data: [{ banner: listOf(main.slice(0, 2), true), categories: [{ videos: listOf(main.slice(2, 6), true) }] }] });
    if (p.endsWith('/vodList')) return sendJson(res, { code: 1, data: { recommend_list: q.page === '1' ? listOf(main.filter((v) => v.type_id === q.type_id), true) : [] } });
    if (p.endsWith('/config')) return sendJson(res, { code: 1, data: { playerList: [{ playerCode: 'fx', playerName: '狐线' }, { playerCode: 'm3u8', playerName: 'm3u8' }], jiexiDataList: [{ playerCode: 'fx', url: `${BASE}/apps/jx?url=` }] } });
    if (p.endsWith('/vod')) {
      const hit = q.wd ? main.filter((v) => v.vod_name.includes(q.wd)) : main.filter((v) => v.vod_id === q.ids);
      return sendJson(res, { code: 1, list: hit.map((v) => Object.assign({}, v, { vod_play_from: 'fx$$$m3u8', vod_play_url: `第1集$fox-${v.vod_id}-1#第2集$fox-${v.vod_id}-2$$$正片$${BASE}/video/test.m3u8` })) });
    }
  }
  if (p.startsWith('/ak/')) return animeko(req, res, u, p);
  if (p.startsWith('/appys/')) {
    const q = Object.fromEntries(u.searchParams);
    if (p.endsWith('/nav')) return sendJson(res, { list: CLASSES });
    if (p.endsWith('/index_video')) return sendJson(res, { list: [{ vlist: listOf(VODS.slice(0, 6), true) }] });
    if (p.endsWith('/video')) return sendJson(res, { list: listOf(VODS.filter((v) => v.type_id === q.tid), true), total: 10, page: 1, limit: 20 });
    if (p.endsWith('/search')) return sendJson(res, { list: listOf(VODS.filter((v) => v.vod_name.includes(q.text)), true) });
    if (p.endsWith('/video_detail')) {
      const v = VODS.find((x) => x.vod_id === q.id);
      return sendJson(res, { data: Object.assign({}, v, { vod_url_with_player: [{ name: '线路A', code: 'm3u8', url: v.vod_play_url.split('$$$')[0], parse_api: '' }] }) });
    }
  }
  if (p.startsWith('/catvod/')) {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const d = body ? JSON.parse(body) : {};
      if (p.endsWith('/init')) return sendJson(res, {});
      if (p.endsWith('/home')) return sendJson(res, { class: CLASSES, filters: {} });
      if (p.endsWith('/category')) return sendJson(res, { page: d.page, pagecount: 2, list: listOf(VODS.filter((v) => v.type_id === String(d.id)), true) });
      if (p.endsWith('/detail')) return sendJson(res, { list: listOf(VODS.filter((v) => v.vod_id === String(d.id)), true) });
      if (p.endsWith('/search')) return sendJson(res, { list: listOf(VODS.filter((v) => v.vod_name.includes(d.wd)), true) });
      if (p.endsWith('/play')) return sendJson(res, { parse: 0, url: d.id });
      send(res, 404, 'nf');
    });
    return;
  }
  if (p.startsWith('/site')) return site(req, res, u);
  if (p.startsWith('/lib/') || p.startsWith('/js/') || p.startsWith('/rules/') || p.startsWith('/es/') || p.startsWith('/cat/') || p.startsWith('/py/')) {
    const f = path.join(FIX, p);
    if (!fs.existsSync(f)) return send(res, 404, 'nf');
    return send(res, 200, fs.readFileSync(f, 'utf8').replace(/__BASE__/g, BASE), 'application/javascript; charset=utf-8');
  }
  if (p === '/video/broken.m3u8') return send(res, 200, '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n' + [0, 1, 2, 3, 4, 5].map((n) => `#EXTINF:2.000000,\n/gone/seg00${n}.ts\n`).join('') + '#EXT-X-ENDLIST\n', 'application/vnd.apple.mpegurl');
  if (p === '/video/test-ad.m3u8') {
    const body = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n' +
      '#EXTINF:2.000000,\nseg000.ts\n#EXTINF:2.000000,\nseg001.ts\n#EXTINF:2.000000,\nseg002.ts\n' +
      '#EXT-X-DISCONTINUITY\n#EXTINF:2.000000,\n/adcdn/ad000.ts\n#EXTINF:2.000000,\n/adcdn/ad001.ts\n#EXT-X-DISCONTINUITY\n' +
      '#EXTINF:2.000000,\nseg003.ts\n#EXTINF:2.000000,\nseg004.ts\n#EXTINF:2.000000,\nseg005.ts\n#EXT-X-ENDLIST\n';
    return send(res, 200, body, 'application/vnd.apple.mpegurl');
  }
  if (p === '/video/test.flv' && !req.headers.range) {
    // 直播流：先给一小段，之后按接近实时的速度慢慢推，模拟一路不会结束的直播
    const buf = fs.readFileSync(path.join(FIX, 'video', 'test.flv'));
    res.writeHead(200, { 'Content-Type': 'video/x-flv' });
    let off = 0;
    const push = () => {
      if (res.destroyed || res.writableEnded) return;
      const n = off === 0 ? 160000 : 16000;
      res.write(buf.subarray(off, off + n));
      off += n;
      if (off < buf.length) setTimeout(push, 500); else res.end();
    };
    push();
    return;
  }
  if (p.startsWith('/video/')) return sendFile(req, res, path.join(FIX, 'video', path.basename(p)), mime(p));
  if (p.startsWith('/adcdn/')) return sendFile(req, res, path.join(FIX, 'video', path.basename(p)), mime(p));
  if (p.startsWith('/hotlink/')) {
    if ((req.headers.referer || '') !== BASE + '/') return send(res, 403, 'forbidden: bad referer');
    return sendFile(req, res, path.join(FIX, 'video', path.basename(p)), mime(p));
  }
  if (p.startsWith('/pngts/')) {
    // 伪装成 PNG 的 TS 分片
    const f = path.join(FIX, 'video', path.basename(p).replace('.png', '.ts'));
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c636000000002000154a24f5f0000000049454e44ae426082', 'hex');
    return send(res, 200, Buffer.concat([png, fs.readFileSync(f)]), 'image/png');
  }
  if (p === '/parse/dead') return sendJson(res, { code: 200, url: `${BASE}/gone/video.m3u8` });
  if (p === '/parse/clip') return sendJson(res, { code: 200, url: `${BASE}/video/ad.m3u8?from=clip` });
  // 只对那一集「好用」：给一个验得过、放不了的地址；别的地址直接说解析失败
  if (p === '/parse/flaky') return sendJson(res, /e2e-bad/.test(u.searchParams.get('url') || '') ? { code: 200, url: `${BASE}/video/broken.m3u8?from=flaky` } : { code: 404, msg: '解析失败' });
  // 那一集上正常的接口慢一拍，好让坏的先被选中
  if (p === '/parse/json' && /e2e-bad/.test(u.searchParams.get('url') || '')) return setTimeout(() => sendJson(res, { code: 200, msg: 'ok', url: `${BASE}/video/test.m3u8?from=jsonparse`, 'User-Agent': 'TestUA/1.0' }), 1500);
  if (p === '/parse/json') return sendJson(res, { code: 200, msg: 'ok', url: `${BASE}/video/test.m3u8?from=jsonparse&src=${encodeURIComponent(u.searchParams.get('url') || '')}`, 'User-Agent': 'TestUA/1.0' });
  if (p === '/parse/web/') {
    return send(res, 200, page(`<p>parsing ${u.searchParams.get('url')}</p><script>setTimeout(function(){var x=new XMLHttpRequest();x.open('GET','/video/test.m3u8?from=webparse');x.send();},400)</script>`), 'text/html; charset=utf-8');
  }
  if (p === '/live.txt') {
    return send(res, 200, `央视频道,#genre#\nCCTV-1,${BASE}/video/test.m3u8\nCCTV-2,${BASE}/video/test.flv#${BASE}/video/test.m3u8\n卫视频道,#genre#\n湖南卫视,${BASE}/video/test.m3u8|Referer=${BASE}/\n`);
  }
  if (p === '/live.m3u') {
    return send(res, 200, `#EXTM3U x-tvg-url="${BASE}/epg.xml"\n#EXTINF:-1 tvg-name="CCTV1" tvg-logo="${BASE}/logo/1.png" group-title="央视",CCTV-1 综合\n${BASE}/video/test.m3u8\n#EXTINF:-1 group-title="卫视",东方卫视\n${BASE}/video/test.flv\n`);
  }
  if (p === '/epg') return sendJson(res, { channel_name: u.searchParams.get('ch'), date: u.searchParams.get('date'), epg_data: [{ start: '00:00', end: '12:00', title: '早间节目' }, { start: '12:00', end: '23:59', title: '晚间节目' }] });
  if (p.startsWith('/img/')) return send(res, 200, poster(parseInt(path.basename(p), 10) || 0), 'image/svg+xml');
  if (p.startsWith('/logo/')) {
    const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000a49444154789c636000000002000154a24f5f0000000049454e44ae426082', 'hex');
    return send(res, 200, png, 'image/png');
  }
  send(res, 404, 'not found: ' + p);
});

server.listen(PORT, '127.0.0.1', () => console.log('mock server on ' + BASE));
// 模拟“网站”根路径服务（drpy 规则 host）
const server2 = http.createServer((req, res) => site(req, res, new URL(req.url, `http://127.0.0.1:${PORT + 1}`)));
server2.listen(PORT + 1, '127.0.0.1');
module.exports = server;
module.exports.MUSEUM = MUSEUM;
