'use strict';
// 主进程接口测试（无界面）：源库导入与管理、各类站点、解析嗅探、直播、下载、实验室
const path = require('path');
const fs = require('fs');
const os = require('os');
process.env.EPHEMERA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-main-'));
process.env.EPHEMERA_HEADLESS = '1';
process.env.MOCK_PORT = '18080';
const { app } = require('electron');
require('./mock-server');
// 设了 EPHEMERA_APP 时改为加载打包后的程序（例如 release/linux-unpacked/resources/app.asar），用来验证打包结果
const APP = process.env.EPHEMERA_APP ? path.resolve(process.env.EPHEMERA_APP) : path.join(__dirname, '..');
process.env.EPHEMERA_SSDP = '127.0.0.1:18090';
process.env.EPHEMERA_MUSEUM_DOUBAN = 'http://127.0.0.1:18080/douban';
process.env.EPHEMERA_MUSEUM_360 = 'http://127.0.0.1:18080/qh';
process.env.EPHEMERA_MUSEUM_QUARK = 'http://127.0.0.1:18080/quark';
process.env.EPHEMERA_MUSEUM_BAIDU = 'http://127.0.0.1:18080/baidu';
process.env.EPHEMERA_MUSEUM_DOUBAN_WEB = 'http://127.0.0.1:18080/dbweb';
process.env.EPHEMERA_MUSEUM_FROM = '1980'; // 测试里只从 1980 年存起，省点时间
process.env.EPHEMERA_MUSEUM_GAP = '5';
process.env.EPHEMERA_CLIP_SECS = '6'; // 测试用的视频只有 12 秒，把「提示短片」的门槛调低
const { api, whenReady, tap } = require(path.join(APP, 'src/main/main.js'));
const catalog = require(path.join(APP, 'src/main/catalog.js'));
const BASE = 'http://127.0.0.1:18080';
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  await whenReady();
  await sleep(300);
  try {
    console.log('# 源库');
    const depot = await api['lib.import'](BASE + '/depot.json');
    ok(depot.kind === 'depot' && depot.urls.length === 2, '多仓返回仓库列表');
    const r = await api['lib.import'](BASE + '/config.json', { mode: 'override', type: 'tvbox' });
    ok(r.kind === 'config' && r.summary.stats.supported === 13 && r.summary.stats.jar === 0 && r.summary.stats.sites === 13 && r.dropped === 1 && r.added === 13, `导入：电脑上跑不了的 Jar 源自动清掉了（${r.dropped} 个）${JSON.stringify(r.summary.stats)}`);
    const r2 = await api['lib.import'](BASE + '/catvod.json', { mode: 'append', type: 'catvod' });
    ok(r2.summary.sites.some((s) => s.kind === 'catvod' && s.group === 'catvod'), '追加导入 CatVod 配置，分组 catvod');
    const saved = await api['lib.save']('site', { name: '手动站', kind: 'cms', api: BASE + '/cms/json', group: '自建' });
    ok(saved.kind === 'cms' && saved.supported && api['lib.summary']().groups.includes('自建'), '手动添加站点 ' + saved.key);
    const chk = await api['lib.check'](saved.id);
    ok(chk.ok, `可用性检测 ${chk.ms}ms ${chk.msg}`);
    await api['lib.enable']('site', [saved.id], false);
    ok(!api['lib.summary']().sites.some((s) => s.key === saved.key), '禁用后不再出现');
    await api['lib.remove']('site', [saved.id]);
    const ps = await api['lib.save']('parse', { name: '自建解析', type: 1, url: BASE + '/parse/json?url=' });
    ok(api['lib.summary']().parses.some((p) => p.name === '自建解析'), '添加解析源 ' + ps.id);

    console.log('# 站点与播放');
    for (const key of ['cms_json', 'drpy_lazy', 'xbpq', 'appys', 'appget', 'appqi', 'appfox', 'cv1']) {
      const home = await api['site.home'](key);
      const cat = await api['site.category'](key, home.class[0].type_id, 1, {});
      const vod = await api['site.detail'](key, cat.list[0].vod_id);
      const p = await api['play.resolve']({ siteKey: key, flag: vod.flags[0].flag, id: vod.flags[0].episodes[0].url });
      ok(p.src && /test\.(m3u8|mp4)/.test(p.url), `${key}: ${home.class.length} 类 → ${vod.vod_name || cat.list[0].vod_name} → ${p.kind} ${p.from || '直链'}`);
    }
    {
      console.log('# Animeko 规则源：搜索、详情、播放（播放在隐藏的浏览器里按规则认视频地址）');
      const ak = require(path.join(APP, 'src/main/sites/animeko.js'));
      const sitesMod = require(path.join(APP, 'src/main/sites/index.js'));
      const configMod = require(path.join(APP, 'src/main/config.js'));
      const sub = ak.fromSubscription(await (await fetch(BASE + '/ak/css1.json')).json());
      const keys = [];
      for (const x of sub.sites.filter((y) => y.name === '甲番' || y.name === '乙番' || y.name === '丁番' || y.name === 'hanime1_1080p')) keys.push((await api['lib.save']('site', Object.assign({}, x, { group: '测试 · Animeko' }))).id);
      const sum = api['lib.summary']();
      ok(keys.length === 4 && keys.every((k) => sum.sites.some((x) => x.key === k && x.kind === 'animeko' && x.supported)), '记成 animeko 类型、能用');
      const want = { 甲番: /test\.m3u8\?ak=1-1\.html$/, 乙番: /test\.mp4/, 丁番: /test\.m3u8\?ak=main71/ };
      for (const k of keys.filter((x) => !/hanime/.test(x))) {
        const site = configMod.normalizeSite(require(path.join(APP, 'src/main/library.js')).list('site').find((x) => x.key === k), 0);
        const t0 = Date.now();
        const sr = await sitesMod.searchContent(site, '测试番', false, 1);
        const vod = await api['site.detail'](k, sr.list[sr.list.length - 1].vod_id);
        const p = await api['play.resolve']({ siteKey: k, flag: vod.flags[0].flag, id: vod.flags[0].episodes[0].url });
        ok(p.src && want[site.name].test(p.url), `${site.name}：搜到 ${sr.list.length} 部 → ${vod.vod_name}（${vod.flags.length} 条线路）→ ${p.url.replace(BASE, '')}，${Date.now() - t0}ms`);
      }
      const cookies = (await (await fetch(BASE + '/ak/hits')).json()).filter((x) => x.startsWith('cookie:'));
      ok(cookies.some((x) => /quality=1080/.test(x)), '甲番：规则里的 Cookie（quality=1080）带进了播放页；套着的播放页照常加载，从中转地址里取出真正的 m3u8');
      const chk = await api['lib.check'](keys[0]);
      ok(chk.ok && /能搜/.test(chk.msg), '源管理里检测这类源：试搜一次，不会因为没有首页被判成不能用：' + chk.msg);
      // 成人站：内容过滤开着（默认）时搜不到它，关掉才搜得到
      const searchAll = async (token) => {
        const got = [];
        let done = false;
        const untapA = tap((ch, d) => { if (d && d.token === token) { if (ch === 'search:result') got.push(...d.list.map((v) => v.vod_name)); if (ch === 'search:done') done = true; } });
        api['search.start']('测试番', token, {});
        for (let i = 0; i < 150 && !done; i++) await sleep(200);
        untapA();
        return got;
      };
      await (await fetch(BASE + '/ak/hits')).json();
      const on = await searchAll('ak-adult-on');
      const hitOn = (await (await fetch(BASE + '/ak/hits')).json()).some((x) => x.startsWith('h:'));
      ok(on.includes('测试番') && !on.includes('测试番 H') && !hitOn, '内容过滤开着：成人站不去搜，结果里没有它的片子');
      await api['settings.set']({ contentFilter: false });
      const off = await searchAll('ak-adult-off');
      ok(off.includes('测试番 H'), '关掉内容过滤：成人站的片子搜得到');
      await api['settings.set']({ contentFilter: true });
      const home = await api['site.home'](keys[0]);
      ok(home.class.length === 0 && home.list.length === 0, '这类源只能搜：没有首页、没有分类');
      await api['lib.remove']('site', keys);
    }
    const vipId = 'https://v.qq.com/x/cover/mzc00200test.html';
    const vip = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: vipId, parseName: 'JSON解析' });
    ok(/from=jsonparse/.test(vip.url), '需要解析的线路：JSON 解析 ' + vip.url.slice(0, 60));
    const vip2 = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: vipId, parseName: '网页解析' });
    ok(/from=webparse/.test(vip2.url), '需要解析的线路：网页嗅探 ' + vip2.url.slice(0, 60));

    console.log('# 直播 / 下载 / 实验室');
    const s = api['lib.summary']();
    const lv = await api['live.load'](s.lives[0].id, true);
    ok(lv.groups.length === 2, '直播分组 ' + lv.groups.map((g) => g.name).join(','));
    const delays = await api['live.delay']([{ url: BASE + '/video/test.m3u8', headers: {} }, { url: 'http://127.0.0.1:9/x', headers: {} }]);
    ok(delays[0] >= 0 && delays[1] === -1, '测速 ' + delays.join(','));
    await api['settings.set']({ downloadDir: path.join(process.env.EPHEMERA_DATA_DIR, 'dl') });
    const t = await api['download.start']({ name: '测试 第1集', url: BASE + '/video/test.m3u8', kind: 'hls' });
    for (let i = 0; i < 40 && api['download.list']()[0].state === 'running'; i++) await sleep(200);
    const dl = api['download.list']()[0];
    const orig = ['seg000', 'seg001', 'seg002', 'seg003', 'seg004', 'seg005'].reduce((n, f) => n + fs.statSync(path.join(__dirname, 'fixtures/video', f + '.ts')).size, 0);
    ok(dl.state === 'done' && fs.statSync(dl.file).size === orig, `m3u8 下载合并 ${dl.state} ${dl.done}/${dl.total} ${fs.existsSync(dl.file) ? fs.statSync(dl.file).size : 0}B（应为 ${orig}B） id=${t.id}`);
    const t2 = await api['download.start']({ name: 'mp4', url: BASE + '/video/test.mp4' });
    for (let i = 0; i < 40 && api['download.list']()[0].state === 'running'; i++) await sleep(200);
    ok(api['download.list']()[0].state === 'done' && t2.file.endsWith('.mp4'), 'mp4 下载');
    const al = api['lab.algorithms']();
    const enc = api['lab.cipher']({ algo: 'aes-128-cbc', op: 'encrypt', text: '浮生', key: '1234567890abcdef', iv: 'abcdef1234567890' });
    ok(api['lab.cipher']({ algo: 'aes-128-cbc', op: 'decrypt', text: enc, key: '1234567890abcdef', iv: 'abcdef1234567890' }) === '浮生', `AES 加解密 ${enc}；可用算法 ${al.cipher.length} 种、哈希 ${al.hash.length} 种`);
    ok(api['lab.hash']({ algo: 'md5', text: 'abc' }) === '900150983cd24fb0d6963f7d28e17f72' && api['lab.codec']({ algo: 'gzip', op: 'decode', text: api['lab.codec']({ algo: 'gzip', op: 'encode', text: '缥缈' }) }) === '缥缈', '哈希与编解码');
    const rule = await api['lab.rule']({ url: 'http://127.0.0.1:18081/', rule: '.tab-list&&a', mode: 'pdfa' });
    ok(rule.result.length === 8, '规则测试 pdfa → ' + rule.result.length);
    const sn = await api['lab.sniff']({ url: 'http://127.0.0.1:18081/vodplay/101-1-1.html', customRegex: 'test\\.mp4' });
    ok(/test\.mp4/.test(sn.url), `嗅探测试 ${sn.ms}ms ${sn.url}`);
    const dbg = await api['lab.debug']({ kind: 'js', api: BASE + '/lib/drpy2.js', ext: fs.readFileSync(path.join(__dirname, 'fixtures/rules/test.js'), 'utf8'), method: 'home' });
    ok(dbg.class.length >= 4, '写源调试（直接传规则代码）→ ' + dbg.class.map((c) => c.type_name).join(','));

    console.log('# 搜索模式 / 收藏更新 / 导出导入');
    await api['fav.toggle']({ siteKey: 'cms_json', vodId: '101', vodName: '浮生缀影录', vodPic: '' });
    await api['fav.check']();
    const favs = api['fav.list']();
    ok(favs[0].sign && !favs[0].hasUpdate, '收藏更新检查 sign=' + favs[0].sign);
    await api['settings.set']({ sync: { type: 'webdav', url: BASE + '/dav/', username: 'user', password: 'pass' } });
    await api['data.backup']();
    await api['fav.toggle']({ siteKey: 'cms_json', vodId: '101', vodName: '浮生缀影录', vodPic: '' });
    ok(api['fav.list']().length === 0, '备份后取消收藏');
    await api['data.restore']();
    ok(api['fav.list']().length === 1 && api['lib.summary']().sites.length >= 11, 'WebDAV 备份与恢复：收藏和源都回来了');
    await api['settings.set']({ sync: { password: 'wrong' } });
    let denied = false;
    try { await api['data.backup'](); } catch (e) { denied = /401/.test(e.message); }
    ok(denied, 'WebDAV 密码错误时报错');

    console.log('# 片库');
    const YEAR = new Date().getFullYear();
    await catalog.refresh(true);
    const st = api['catalog.stats']();
    ok(st.total >= 37 && st.sites >= 10 && !st.updating, `汇总各个源：${st.total} 部，${st.done}/${st.sites} 个源抓到了内容`);
    const all = api['catalog.query']({ size: 100 });
    ok(all.list.every((v, i) => i === 0 || Number(all.list[i - 1].vod_year || 0) >= Number(v.vod_year || 0)) && Number(all.list[0].vod_year) === YEAR, '从新到旧：按年份倒序，今年的在最前');
    const one = all.list.filter((v) => v.vod_name === '浮生缀影录');
    ok(one.length === 1 && one[0].sites >= 3 && /img/.test(one[0].pic), `同一部片子只出现一次，记着 ${one[0] && one[0].sites} 个源`);
    const tv = api['catalog.query']({ type: 'tv', size: 100 });
    const mv = api['catalog.query']({ type: 'movie', size: 100 });
    const va = api['catalog.query']({ type: 'variety', size: 100 });
    const an = api['catalog.query']({ type: 'anime', size: 100 });
    ok(tv.total >= 10 && mv.total >= 10 && va.total === 6 && an.total === 10 && tv.list.every((v) => v.type === 'tv'), `按类型：电视剧 ${tv.total}、电影 ${mv.total}、综艺 ${va.total}、动画 ${an.total}`);
    const jp = api['catalog.query']({ area: 'jp', size: 100 });
    const tw = api['catalog.query']({ area: 'hmt', size: 100 });
    const west = api['catalog.query']({ area: 'west', size: 100 });
    const other = api['catalog.query']({ area: 'other', size: 100 });
    ok(jp.total >= 4 && jp.list.every((v) => v.vod_area === '日本') && tw.list.every((v) => v.vod_area === '中国台湾') && west.list.every((v) => /美国|英国/.test(v.vod_area)) && other.list.every((v) => v.vod_area === '泰国'), `按地区：日本 ${jp.total}、港澳台 ${tw.total}、欧美 ${west.total}、其他 ${other.total}`);
    ok(tw.total >= 1, `「台湾」并进了「港澳台」：${tw.total} 部`);
    // 类型（题材）：源给的说法和选的不完全一样（言情 / 爱情）也算
    const sus = api['catalog.query']({ genre: '悬疑', size: 100 });
    const love = api['catalog.query']({ genre: '爱情', size: 100 });
    const tvSus = api['catalog.query']({ type: 'tv', genre: '悬疑', size: 100 });
    ok(sus.total >= 3 && sus.list.every((v) => v.genres.includes('悬疑')) && love.total >= 3 && love.list.every((v) => v.genres.includes('爱情')) && tvSus.list.every((v) => v.type === 'tv' && v.genres.includes('悬疑')) && sus.total < api['catalog.query']({ size: 1 }).total, `按类型：悬疑 ${sus.total} 部、爱情 ${love.total} 部、悬疑电视剧 ${tvSus.total} 部`);
    {
      const none = api['catalog.query']({ genre: '其他', size: 120 });
      const n = (g) => api['catalog.query']({ genre: g, size: 1 }).total;
      ok(none.total >= 1 && none.list.every((v) => !v.genres.length), `类型选「其他」：没有类型讯息的片子都在这里（${none.total} 部）`);
      ok(!api['museum.query']({ genre: '其他', size: 1, peek: true }).total, '博物馆不用「其他」');
      ok(n('悬疑') + n('其他') <= api['catalog.query']({ size: 1 }).total, '有类型的和「其他」不重叠');
    }
    const catalogMod = require(path.join(APP, 'src/main/catalog.js'));
    ok(catalogMod.genreHit(['言情', '都市'], '爱情') && catalogMod.genreHit('纪录', '纪录片') && catalogMod.genreHit(['搞笑'], '喜剧') && !catalogMod.genreHit(['剧情'], '爱情'), '类型的近义说法：言情算爱情、纪录算纪录片、搞笑算喜剧');
    ok(catalogMod.areaOf('中国香港') === 'hmt' && catalogMod.areaOf('澳门') === 'hmt' && catalogMod.areaOf('中国台湾') === 'hmt' && catalogMod.areaHint('港台剧') === 'hmt' && catalogMod.areaOf('中国大陆') === 'cn', '香港、澳门、台湾都算港澳台；港台剧分类也认得');
    const y1 = api['catalog.query']({ year: YEAR - 1, size: 100 });
    const old = api['catalog.query']({ year: 'older', before: YEAR - 3, size: 100 });
    ok(y1.total >= 4 && y1.list.every((v) => Number(v.vod_year) === YEAR - 1) && old.total >= 1 && old.list.every((v) => Number(v.vod_year) < YEAR - 3), `按年份：${YEAR - 1} 年 ${y1.total} 部，${YEAR - 3} 年以前 ${old.total} 部`);
    const combo = api['catalog.query']({ type: 'tv', area: 'cn', year: YEAR });
    ok(combo.list.every((v) => v.type === 'tv' && v.area === 'cn' && Number(v.vod_year) === YEAR), `类型、地区、年份一起筛：${combo.total} 部`);
    const only = api['catalog.query']({ site: 'cms_xml', size: 100 });
    ok(only.total === 37, `只看一个站点：${only.total} 部`);
    const homeData = api['catalog.home']({});
    ok(homeData.fresh.length >= 6 && homeData.fresh.every((v, i) => i === 0 || homeData.fresh[i - 1].ts >= v.ts) && homeData.hot.length >= 6, `首页：最近新剧 ${homeData.fresh.length} 部（按更新时间），热播 ${homeData.hot.length} 部`);
    ok(api['catalog.suggest']('浮生')[0].vod_name === '浮生缀影录' && api['catalog.related']({ name: '浮生缀影录' }).length > 0, '搜索联想和相关推荐都来自片库');
    const moreR = await api['catalog.more']({ type: 'tv' });
    ok(moreR.added >= 0 && api['catalog.query']({ type: 'tv' }).total >= tv.total, `翻到头以后往更早的内容再抓一轮（新增 ${moreR.added}）`);

    console.log('# 短剧不推送 / 相关推荐');
    const shorts = ['霸总的契约甜妻', '重生之我是战神', '星际赘婿'];
    const everywhere = api['catalog.query']({ size: 120 }).list.concat(homeData.fresh, homeData.hot, api['catalog.query']({ type: 'tv', size: 120 }).list, api['catalog.query']({ type: 'movie', size: 120 }).list);
    ok(!everywhere.some((v) => shorts.includes(v.vod_name)), '短剧、挂在短剧分类下面的片子不出现在片库、最近新剧、热播里');
    ok(!api['catalog.query']({ q: '霸总' }).total && !api['catalog.query']({ q: '赘婿' }).total && !api['catalog.suggest']('重生').length, '短剧不收录：搜片名、看联想都没有');
    const found = [];
    let sDone = false;
    const untapS = tap((ch, d) => { if (d && d.token === 'short1') { if (ch === 'search:result') found.push(...d.list); if (ch === 'search:done') sDone = true; } });
    api['search.start']('霸总', 'short1', {});
    for (let i = 0; i < 150 && !sDone; i++) await sleep(200);
    untapS();
    ok(sDone && !found.some((v) => shorts.includes(v.vod_name)), `到各个源里现搜也不给短剧（搜「霸总」得到 ${found.length} 条）`);
    const rel = api['catalog.related']({ name: '浮生缀影录' });
    const self = api['catalog.query']({ q: '浮生缀影录' }).list[0];
    ok(rel.length >= 6 && rel.every((v) => v.type === 'tv') && rel.slice(0, 2).every((v) => v.genres.some((g) => self.genres.includes(g))) && !rel.some((v) => shorts.includes(v.vod_name)), `相关推荐全是同一类（${rel.length} 部电视剧），题材重合的排前面：${rel.slice(0, 3).map((v) => v.vod_name + '[' + v.genres.join('') + ']').join('、')}`);
    const relMovie = api['catalog.related']({ name: '解析测试片' });
    ok(relMovie.length > 0 && relMovie.every((v) => v.type === 'movie'), '电影只推电影');
    const range = api['catalog.query']({ year: `${YEAR - 4}-${YEAR - 3}`, size: 100 });
    ok(range.total >= 4 && range.list.every((v) => Number(v.vod_year) >= YEAR - 4 && Number(v.vod_year) <= YEAR - 3), `年份可以是一段：${YEAR - 4}–${YEAR - 3} 年 ${range.total} 部`);

    console.log('# 剧集博物馆');
    const museum = require(path.join(APP, 'src/main/museum.js'));
    await museum.drain();
    const ms = api['museum.stats']();
    ok(ms.total >= 45 && !ms.syncing && ms.provider === 'db', `后台把资料库补全：${ms.total} 部`);
    const tq = Date.now();
    const m1 = api['museum.query']({ size: 100 });
    const took = Date.now() - tq;
    const years = m1.list.map((v) => Number(v.vod_year));
    ok(m1.list.length >= 45 && took < 80 && years.every((y, i) => i === 0 || years[i - 1] >= y) && years[0] === YEAR && years[years.length - 1] === 1985 && /img/.test(m1.list[0].pic) && !m1.pending, `直接从本机的库里取，用了 ${took} 毫秒；${m1.total} 部，从 ${years[0]} 年排到 ${years[years.length - 1]} 年`);
    ok(new Set(m1.list.map((v) => v.id)).size === m1.list.length && new Set(m1.list.map((v) => v.type)).size === 4, '不重复，四个大类都有');
    ok(m1.list.some((v) => v.cid && v.sites >= 2) && m1.list.some((v) => !v.cid && v.vod_name === '星河旅店'), '源里已经有的标出来，没有的也照样列出');
    {
      const ms = api['museum.query']({ genre: '悬疑', size: 120, peek: true });
      const mh = api['museum.query']({ area: 'hmt', size: 120, peek: true });
      ok(ms.total >= 2 && ms.list.every((v) => v.genres.includes('悬疑')) && ms.total < m1.total, `博物馆按类型筛：悬疑 ${ms.total} 部`);
      ok(mh.total >= 1 && mh.list.every((v) => /香港|台湾|澳门/.test(v.vod_area)), `博物馆按地区筛：港澳台 ${mh.total} 部`);
    }
    {
      // 源的列表里没写题材的片子：用影视资料库里同一部的题材补上
      const sv = api['catalog.query']({ genre: '真人秀', size: 300 }).list.find((v) => v.vod_name === '声音的形状');
      ok(!!sv && sv.genres.includes('真人秀') && sv.genres.includes('音乐'), '源没给题材的片子（声音的形状），从影视资料库里借来题材，照样能按类型筛出来');
    }
    const mock = require('./mock-server');
    const rails = api['museum.rails']();
    const railAll = rails.fresh.concat(rails.hot);
    ok(rails.fresh.length >= 8 && rails.hot.length >= 12 && rails.at > 0, `首页两栏读的是同步来的榜单：最近新剧 ${rails.fresh.length} 部，热播 ${rails.hot.length} 部`);
    ok(!rails.fresh.some((v) => v.vod_name === '还没播的剧') && rails.fresh.every((v) => Number(v.vod_year) >= YEAR - 1) && !api['museum.query']({ q: '还没播' }).total, '还没播的不算：最近新剧里没有，博物馆里也不放');
    // 短剧：标着短片的、片名像短剧的根本不收；没标的到详情里看单集片长；什么旁证都没有又验不出来的先不放
    const junk = ['霸总的替身新娘', '穿成炮灰后我躺平了', '开局绑定神豪系统', '全网刷屏的甜宠剧', '没头没尾的条目'];
    const everyM = api['museum.query']({ size: 120 }).list.concat(api['museum.query']({ size: 120, offset: 120 }).list, railAll);
    ok(!everyM.some((v) => junk.includes(v.vod_name)), '博物馆、最近新剧、热播里都没有短剧：带「短片」标记的、单集只有两分钟的、混在热门榜里的、评分人数不少的，全都挡住了');
    const pk = (name) => { const hit = mock.MUSEUM.find((x) => x.title === name); return museum.peekItem('db' + hit.id); };
    const gone = (name) => !pk(name) || pk(name).v === 2;
    ok(gone('霸总的替身新娘') && gone('穿成炮灰后我躺平了') && pk('开局绑定神豪系统').v === 2 && pk('全网刷屏的甜宠剧').v === 2 && pk('没头没尾的条目').v === 3, '带标记的不收（从别家榜单按片名找回来的也会被验出来）；没标记的验过详情判成短剧；验不出来又没有旁证的不放出来');
    ok(pk('小众好剧').v === 1 && api['museum.query']({ q: '小众好剧' }).total === 1 && rails.fresh.some((v) => v.vod_name === '小众好剧'), '评分人数不多的正经剧集验过以后照常收录，也能进最近新剧');
    const tvDates = rails.fresh.filter((v) => v.type === 'tv' && v.date).map((v) => v.date);
    ok(tvDates.length >= 4 && tvDates.every((d, i) => i === 0 || tvDates[i - 1] >= d), `最近新剧里的剧集按首播日期从新到旧：${tvDates.slice(0, 4).join('、')}`);
    const J = (o) => museum.judge({ t: o.t || 'tv' }, o);
    ok(J({ title: '甲', genres: ['剧情'], durations: ['45分钟'] }) === 1 && J({ title: '乙', genres: ['爱情'], durations: ['2分钟'], episodes_count: 80 }) === 2 && J({ title: '丙', genres: ['剧情', '短片'], durations: ['45分钟'] }) === 2
      && J({ title: '丁', genres: [], durations: [], episodes_count: 111 }) === 2 && J({ title: '戊', genres: [], durations: [], episodes_count: 0 }) === 3 && J({ title: '己', genres: ['动画'], durations: ['7分钟'], t: 'anime' }) === 1
      && J({ title: '庚', genres: ['动画'], durations: ['2分钟'], t: 'anime' }) === 2 && J({ title: '辛', genres: ['剧情'], durations: [], episodes_count: 10, rating: { value: 7.6, count: 218 } }) === 1 && J({ title: '壬', genres: [], durations: ['1小时5分钟'] }) === 1,
      '判断规则：单集一刻钟以内的电视剧、三分钟以内的动画、带短片标记的、没写片长却有上百集的算短剧；没写片长但有评分的算正经剧集；什么都没有的验不出来');
    const regOf = (v) => (/^中国/.test(v.vod_area) ? '国产' : v.vod_area === '日本' ? '日' : v.vod_area === '韩国' ? '韩' : /美国|英国/.test(v.vod_area) ? '欧美' : '别的');
    const quarters = rails.hot.slice(0, 16).map(regOf);
    const tally = (list) => list.reduce((m, r) => { m[r] = (m[r] || 0) + 1; return m; }, {});
    ok(quarters.slice(0, 8).join(' ') === '国产 日 韩 欧美 国产 日 韩 欧美' && Object.values(tally(quarters)).every((n) => n === 4) && !quarters.includes('别的'), `热播里国产、日本、韩国、欧美轮着出，各占四分之一：${JSON.stringify(tally(rails.hot.map(regOf)))}`);
    ok(new Set(rails.hot.map((v) => v.type)).size >= 3 && new Set(rails.hot.map((v) => v.id)).size === rails.hot.length && new Set(rails.fresh.slice(0, 6).map((v) => v.type)).size >= 3, '电视剧、电影、动画都有，不重复；最近新剧各个类型穿插着排');
    ok(railAll.some((v) => v.cid && v.sites >= 2) && railAll.some((v) => !v.cid) && railAll.some((v) => /更新至\d+集/.test(v.eps)), '榜单和源里有什么无关：能播的标出来，源里没有的也照样在；带着更新到第几集');
    ok(!railAll.some((v) => shorts.includes(v.vod_name)), '榜单里没有短剧');
    // 热播参考几家平台的榜单：上的榜越多、名次越靠前，排得越前；别家榜单上有、库里没有的按片名找回来；短剧和谁也不认识的片名不要
    const hotTv = rails.hot.filter((v) => v.type === 'tv').map((v) => v.vod_name);
    const jpHot = rails.hot.filter((v) => v.vod_area === '日本').map((v) => v.vod_name);
    const cnHot = rails.hot.filter((v) => /^中国/.test(v.vod_area)).map((v) => v.vod_name);
    ok(jpHot[0] === '浮生缀影录' && cnHot.indexOf('榜单上才有的剧') >= 0 && cnHot.indexOf('榜单上才有的剧') < 6 && hotTv.includes('榜单上才有的剧') && !railAll.some((v) => /短剧版|查无此剧/.test(v.vod_name)), `每个地区里按几家榜单合起来的分数排：日本 ${jpHot.slice(0, 2).join('、')}；国产 ${cnHot.slice(0, 6).join('、')}`);
    const viaName = museum.peekItem('db6500');
    ok(viaName && viaName.v === 1 && viaName.at === '中国大陆' && /悬疑/.test(viaName.g) && !!viaName.d, '别家榜单上有、库里没有的片子：按片名找到以后入库，地区、题材、首播日期从详情里补齐，同样要验过不是短剧');
    const pg = museum.progress();
    ok(pg.done === pg.total && pg.total === (YEAR - 1980 + 1) * 5 && pg.year === 1980, `建库：从今年到 1980 年每一年、每一类都存了一遍（${pg.done} 段）`);
    const p2 = api['museum.query']({ size: 10, offset: 10 });
    ok(p2.list.length === 10 && p2.more && p2.list[0].id === m1.list[10].id, '翻页');
    const mj = api['museum.query']({ type: 'tv', area: 'jp' });
    ok(mj.list.length >= 2 && mj.list.every((v) => v.type === 'tv' && v.vod_area === '日本'), `按类型和地区：日本电视剧 ${mj.list.length} 部`);
    const mv2 = api['museum.query']({ type: 'variety' });
    const ma = api['museum.query']({ type: 'anime' });
    ok(mv2.list.length === 4 && ma.list.length === 10 && ma.list.every((v) => v.type === 'anime'), `综艺 ${mv2.list.length} 部、动画 ${ma.list.length} 部`);
    const m16 = api['museum.query']({ year: '2016' });
    const m00 = api['museum.query']({ year: '2000-2009' });
    const mOld = api['museum.query']({ year: 'older', before: 1990 });
    ok(m16.list.length === 2 && m16.list.every((v) => v.vod_year === '2016') && m00.list.length === 1 && m00.list[0].vod_name === '旧剧乙' && mOld.list.length === 1 && mOld.list[0].vod_name === '黑白岁月', '任意一年、按年代都能查：2016 年 2 部，2000 年代、1990 年以前各 1 部');
    mock.MUSEUM.push({ id: 7001, title: '刚刚开播的新剧', year: YEAR, region: '中国大陆', kind: 'tv', format: '电视剧', category: '', genres: ['悬疑'], pic: BASE + '/img/3.png' });
    museum.configure({ headNow: true });
    await museum.drain();
    const fresh1 = api['museum.query']({ size: 3 }).list[0];
    ok(fresh1.vod_name === '刚刚开播的新剧' && fresh1.fresh, '自动更新：新开播的剧出现在最前面');
    const loc1 = await api['museum.locate']({ name: '浮生缀影录', year: String(YEAR), type: 'tv' });
    const loc2 = await api['museum.locate']({ name: '星河旅店', year: String(YEAR), type: 'tv' });
    ok(loc1 && loc1.id === self.id && loc2 === null, '点开：源里有的直接找到，没有的返回暂无片源');
    ok(catalog.sameTitle('浮生缀影录（国语版）', '浮生缀影录') && catalog.sameTitle('某剧 第二季', '某剧第2季') && !catalog.sameTitle('浮生缀影录外传', '浮生缀影录'), '找片源时片名允许带语言、画质后缀，季数写法不同也算同一部');
    // 详情接口用不了的时候
    museum.reset();
    museum.configure({ detailFails: 4 });
    await museum.drain();
    const railsOff = api['museum.rails']();
    ok(railsOff.hot.filter((v) => v.type === 'tv').length >= 6 && !railsOff.hot.concat(railsOff.fresh).some((v) => v.vod_name === '霸总的替身新娘' || v.vod_name === '没头没尾的条目'), '详情接口用不了时退一步：榜单上有旁证的先放，带短片标记的、没有旁证的照样不放');
    museum.configure({ detailFails: 0 });
    await museum.drain();
    ok(!api['museum.rails']().hot.some((v) => v.vod_name === '开局绑定神豪系统') && museum.peekItem('db6402').v === 2, '详情接口恢复以后接着验，混进去的短剧拿掉');
    // 旧版留下的库：这几年的电视剧和动画没有旁证，丢掉重新取；更早的留着
    museum.save();
    await sleep(900); // 等后台那一次分批保存写完
    fs.rmSync(path.join(process.env.EPHEMERA_DATA_DIR, 'museum.db'), { force: true });
    const mFile = path.join(process.env.EPHEMERA_DATA_DIR, 'museum.json');
    const oldItem = (id, n, t, y, g) => ({ id, n, k: n, t, y, at: '中国大陆', a: 'cn', g: g || ['剧情'], r: '8.0', p: '', c: '', h: 1, ts: 1, nw: 1 });
    fs.writeFileSync(mFile, JSON.stringify({ v: 1, provider: 'db', slices: { 'tv|2010年代|': { next: 500, total: 500, done: 5 }, [`tv|${YEAR}|`]: { next: 500, total: 500, done: 5 }, 'atv|2023|': { next: 40, total: 400, done: 0 }, 'movie|2022|': { next: 500, total: 500, done: 5 }, 'head|tv|R': { done: 5 } },
      items: [oldItem('db1', '老剧', 'tv', 2012), oldItem('db2', '今年的剧', 'tv', YEAR), oldItem('db3', '前年的动画', 'anime', 2023), oldItem('db4', '前几年的电影', 'movie', 2022), oldItem('db5', '老短片', 'movie', 2015, ['剧情', '短片']), oldItem('db6', '去年的电影', 'movie', YEAR - 1)] }));
    await museum.configure({ reload: true });
    ok(museum.peekItem('db1') && !museum.peekItem('db1').nw && museum.peekItem('db4') && !museum.peekItem('db2') && !museum.peekItem('db3') && !museum.peekItem('db5') && !museum.peekItem('db6'), '升级旧库：更早的条目留着，这几年的电视剧、动画和近两年的条目丢掉重新取，短片清掉');
    await museum.drain();
    ok(api['museum.query']({ q: '老剧' }).total === 1 && api['museum.query']({ type: 'tv', year: String(YEAR) }).total >= 4 && api['museum.rails']().hot.length >= 12, '升级以后接着补：留下的还在，这几年的重新取回来并且验过');
    museum.reset();
    museum.configure({ base: { db: BASE + '/gone' } });
    await museum.drain();
    const mq = api['museum.query']({ type: 'tv' });
    ok(mq.list.length >= 10 && api['museum.stats']().provider === 'qh' && mq.list[0].id.startsWith('qh'), '第一份资料一直连不上时自动换另一份');
    ok(api['museum.rails']().hot.length >= 6 && api['museum.rails']().fresh.length >= 6, '换了资料以后首页两栏照样有');
    museum.configure({ base: { db: BASE + '/douban' } });
    museum.reset();
    await museum.drain();

    console.log('# 海报缓存');
    const HH = require(path.join(APP, 'src/main/http.js'));
    const PX = require(path.join(APP, 'src/main/proxy.js'));
    const posterUrl = PX.imageUrl(BASE + '/img/7.png');
    const im1 = await HH.request(posterUrl, {});
    const cacheDir = path.join(process.env.EPHEMERA_DATA_DIR, 'posters');
    const cachedPosters = () => fs.readdirSync(cacheDir).flatMap((d) => fs.readdirSync(path.join(cacheDir, d)).filter((f) => !f.endsWith('.tmp')));
    ok(im1.code === 200 && /svg/.test(im1.headers['content-type']) && im1.body.length > 300 && cachedPosters().length >= 1, `海报经本机转发：取回来的同时存了一份（缓存里 ${cachedPosters().length} 张）`);
    const postersMod = require(path.join(APP, 'src/main/posters.js'));
    const posterFile = await postersMod.get(BASE + '/img/7.png', {});
    fs.writeFileSync(posterFile, fs.readFileSync(posterFile)); // 文件在：下一次不再去取
    const im2 = await HH.request(posterUrl + '&_r=1', {});
    ok(im2.code === 200 && im2.body.equals(im1.body) && /max-age/.test(im2.headers['cache-control']), '再要同一张：直接从本机给');
    const imgBad = await HH.request(PX.imageUrl(BASE + '/gone/x.png'), {});
    const notImg = await HH.request(PX.imageUrl(BASE + '/parse/web/?url=x'), {});
    ok(imgBad.code === 502 && notImg.code === 502 && postersMod.typeOf(Buffer.from([0xff, 0xd8, 0xff, 0xe0])) === 'image/jpeg', '取不到的、取回来不是图片的不缓存，报错给界面（界面会自己再试）');
    const mRails = api['museum.rails']();
    await postersMod.warm(mRails.hot.slice(0, 6).map((v) => [BASE + '/img/' + (/img\/(\d+)/.exec(Buffer.from(new URL(v.pic).searchParams.get('u'), 'base64').toString()) || [0, 1])[1] + '.png', {}]));
    ok(cachedPosters().length >= 4, `首页两栏的海报提前取回来放着：缓存里 ${cachedPosters().length} 张`);

    console.log('# 按演员搜索');
    const byActor = api['catalog.query']({ q: '演员乙', size: 100 });
    ok(byActor.total >= 30 && byActor.list.every((v) => v.cast.includes('演员乙')) && !api['catalog.query']({ q: '查无此人' }).total, `片库里按演员名能搜到出演的片子：${byActor.total} 部`);
    const sg = api['catalog.suggest']('演员甲');
    ok(sg.length > 0 && sg.every((x) => x.by === '演员甲'), '联想里也能按演员出');
    const mAct = api['museum.query']({ q: '导演丙', size: 100 });
    ok(mAct.total >= 40 && api['museum.query']({ q: '星河' }).list[0].vod_name === '星河旅店', `博物馆的资料同样能按人名、片名搜：${mAct.total} 部`);

    console.log('# 自动匹配解析');
    const playerMod = require(path.join(APP, 'src/main/player.js'));
    ok(api['lib.summary']().parses[0].name === '自动匹配' && api['settings.get']().parseName === '自动匹配', '解析方式默认是自动匹配');
    ok(playerMod.platformOf('https://v.qq.com/x/cover/a.html', 'm3u8').includes('腾讯') && playerMod.platformOf('https://www.iqiyi.com/v_1.html', '').includes('qiyi') && playerMod.platformOf('', '优酷').includes('youku'), '按地址和线路名认出是哪个平台');
    const qqUrl = 'https://v.qq.com/x/cover/auto001.html';
    const a1 = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: qqUrl });
    ok(a1.from === 'JSON解析' && /from=jsonparse/.test(a1.url), '腾讯的线路自动用上 flag 对得上的接口：' + a1.from);
    ok(require(path.join(APP, 'src/main/store.js')).load('parsememo', {}).qq === 'JSON解析', '记住这个平台上次成功的接口');
    const a2 = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: qqUrl, skip: ['JSON解析'] });
    ok(a2.from && a2.from !== 'JSON解析' && /test\.(m3u8|mp4)/.test(a2.url), '放不了的接口排除掉以后自动换另一个：' + a2.from);
    ok(a1.pk === 'qq' && a1.clip === 6 && !a1.weak, '解析结果带着平台和「提示短片」的门槛，界面用来自动判断');
    // 地址失效的、返回网页的、只给一小段提示片的都不会被选中
    let vErr = '';
    try { await playerMod.verify({ url: BASE + '/parse/web/?url=x', from: '某接口', headers: {} }); } catch (e) { vErr = e.message; }
    let vErr2 = '';
    try { await playerMod.verify({ url: BASE + '/gone/video.m3u8', from: '某接口', headers: {} }); } catch (e) { vErr2 = e.message; }
    const vClip = await playerMod.verify({ url: BASE + '/video/ad.m3u8', from: '某接口', headers: {} });
    const vGood = await playerMod.verify({ url: BASE + '/video/master.m3u8', from: '某接口', headers: {} });
    ok(/不是视频/.test(vErr) && /打不开/.test(vErr2) && vClip.weak && vClip.secs === 4 && !vGood.weak, `解析出来的地址先验一遍：${vErr}；${vErr2}；只有 ${vClip.secs} 秒的记成提示短片`);
    const a3 = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: qqUrl, skip: ['JSON解析', '网页解析', '自建解析'] });
    ok(a3.from === '短片解析' && a3.weak && /ad\.m3u8/.test(a3.url), '别的接口都不行时才拿那一小段顶上（这一集可能本来就是预告）');
    let a4 = '';
    try { await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: qqUrl, skip: ['JSON解析', '网页解析', '失效解析', '短片解析', '坏流解析', '自建解析'] }); } catch (e) { a4 = e.message; }
    ok(/都试过了/.test(a4), '全部排除以后明确报错，不会绕回去再用一遍：' + a4);
    const memoOf = () => require(path.join(APP, 'src/main/store.js')).load('parsememo', {}).qq;
    const badUrl = 'https://v.qq.com/x/cover/e2e-bad.html';
    api['play.feedback']({ pk: 'qq', from: memoOf(), ok: false }); // 前面记着的先忘掉，免得它排在最前面
    const b1 = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: badUrl, skip: ['JSON解析', '自建解析'] });
    ok(b1.from === '坏流解析' && memoOf() === '坏流解析', '验得过但实际放不了的接口，这一步还看不出来：' + b1.from);
    ok(api['play.feedback']({ pk: b1.pk, from: b1.from, ok: false }) && memoOf() === undefined, '界面报告放不了：不再记着它');
    const b2 = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: badUrl, skip: ['坏流解析', '自建解析'] });
    ok(b2.from === 'JSON解析' && api['play.feedback']({ pk: b2.pk, from: b2.from, ok: true }) === false && memoOf() === 'JSON解析', '排除掉它再解析，换到好用的接口并记住：' + b2.from);
    // 设置里指定了固定用哪个接口，它放不了时同样自动换
    const fixedP = await api['play.resolve']({ siteKey: 'cms_json', flag: 'qq', id: qqUrl, parseName: '失效解析', skip: ['失效解析'] });
    ok(fixedP.from === 'JSON解析', '指定的接口放不了时改成在其余的接口里自动匹配：' + fixedP.from);

    console.log('# 片源与清晰度');
    const got = new Map();
    let srcDone = false;
    const untap = tap((ch, d) => { if (d && d.token === 'tk1') { if (ch === 'sources:item') got.set(d.source.siteKey, d.source); if (ch === 'sources:done') srcDone = true; } });
    api['catalog.sources']({ token: 'tk1', id: one[0].id, name: '浮生缀影录' });
    for (let i = 0; i < 150 && !srcDone; i++) await sleep(200);
    untap();
    const srcs = [...got.values()].sort((a, b) => b.score - a.score);
    ok(srcDone && srcs.length >= 4, `一部片子找到 ${srcs.length} 个能播的源：${srcs.map((x) => x.siteName + ' ' + x.label).join('、')}`);
    ok(got.get('cms_xml').label === '1080P' && got.get('cms_xml').sure && got.get('cms_json').label === '720P' && got.get('cms_json').sure && srcs[0].siteKey === 'cms_xml', '读播放列表和开头的数据量出真实清晰度：1080P 的源排在 720P 前面');
    ok(api['catalog.learn']({ siteKey: 'cms_json', vodId: '101', h: 2160 }) && api['catalog.query']({ q: '浮生缀影录' }).list[0].quality === '4K', '实际播放时看到的分辨率会记下来');
    const Q = require(path.join(APP, 'src/main/quality.js'));
    ok(Q.label(Q.guess(['TC抢先版']).h, Q.guess(['TC抢先版']).cam) === '抢先版' && Q.guess(['蓝光']).h === 1080 && Q.guess(['HD中字']).h === 720 && Q.guess(['更新至12集']).h === 0 && Q.score(0) > Q.score(360, true), '没法量的按片源自己的标注推测，抢先版排在最后');

    console.log('# 投屏');
    const tvs = await api['cast.discover']();
    ok(tvs.length === 1 && tvs[0].name === '客厅电视', `找到设备：${tvs.map((d) => d.name).join('、')}`);
    const direct = await api['play.resolve']({ siteKey: 'cms_json', flag: 'm3u8', id: BASE + '/video/test.m3u8' });
    await api['cast.play']({ id: tvs[0].id, url: direct.url, src: direct.src, headers: direct.headers, title: '浮生缀影录 · 第1集', kind: direct.kind });
    const tvLog = async () => JSON.parse((await require(path.join(APP, 'src/main/http.js')).text(BASE + '/dlna/log')).text);
    let lg = await tvLog();
    let set = lg.filter((x) => x.action === 'SetAVTransportURI').pop();
    const castMod = require(path.join(APP, 'src/main/cast.js'));
    ok(!castMod.needsRelay('https://cdn.example.com/a/index.m3u8', { 'User-Agent': 'x' }) && castMod.needsRelay('https://cdn.example.com/a/index.m3u8', { Referer: 'https://a.com/' }), '普通地址直接交给电视，要带来源的才经本机转发');
    ok(set.code === 200 && set.m3u8 && set.seg === 200 && lg[lg.length - 1].action === 'Play' && set.title.includes('浮生缀影录'), '开始投屏：电视取到了播放列表和分片');
    const hot2 = await api['play.playable'](BASE + '/hotlink/test.m3u8', { Referer: BASE + '/' }, 'cms_json');
    const how = await api['cast.play']({ id: tvs[0].id, url: hot2.url, src: hot2.src, headers: hot2.headers, title: '防盗链', kind: hot2.kind });
    lg = await tvLog();
    set = lg.filter((x) => x.action === 'SetAVTransportURI').pop();
    ok(how.relay && !set.uri.startsWith(BASE) && set.code === 200 && set.m3u8 && set.seg === 200 && set.segBytes > 1000, '要带请求头的地址经本机转发，电视照样能取到播放列表和分片');
    await api['cast.control'](tvs[0].id, 'pause');
    const cs = await api['cast.state'](tvs[0].id);
    await api['cast.control'](tvs[0].id, 'seek', 125);
    await api['cast.control'](tvs[0].id, 'stop');
    lg = await tvLog();
    ok(cs.status === 'PAUSED_PLAYBACK' && cs.position === 65 && cs.duration === 2520 && lg.some((x) => x.action === 'Seek' && x.target === '00:02:05') && lg[lg.length - 1].action === 'Stop', '暂停、读进度、跳转、结束');

    console.log('# 窗口开在哪儿');
    {
      const { windowPlace } = require(path.join(APP, 'src/main/main.js'))._test;
      const { screen } = require('electron');
      const wa = screen.getPrimaryDisplay().workArea;
      let w = windowPlace({});
      ok(w.x === undefined && w.y === undefined && w.width <= wa.width && w.height <= wa.height && w.minWidth <= wa.width && w.minHeight <= wa.height, `头一回打开：居中，大小不超过屏幕（${w.width}×${w.height}，屏幕 ${wa.width}×${wa.height}）`);
      w = windowPlace({ x: wa.x + 40, y: wa.y + 30, width: Math.min(1100, wa.width), height: Math.min(700, wa.height) });
      ok(w.x === wa.x + 40 && w.y === wa.y + 30, '记着的位置还在屏幕里：照旧开在那儿');
      w = windowPlace({ x: wa.x + wa.width + 3000, y: wa.y + 200, width: 1200, height: 800 });
      ok(w.x === undefined && w.y === undefined, '记着的位置在已经拔掉的显示器上：不照着开，改成居中');
      w = windowPlace({ x: wa.x + 100, y: wa.y - 900, width: 1200, height: 800 });
      ok(w.x === undefined && w.y === undefined, '标题栏跑到屏幕上边外面去了（抓不住）：改成居中');
      w = windowPlace({ x: 'abc', y: null, width: 99999, height: 99999 });
      ok(w.x === undefined && w.width === wa.width && w.height === wa.height, '记下来的数不对劲：位置不用，大小收到屏幕以内');
    }

    console.log('# 局域网访问');
    {
      let ls = await api['lan.state']();
      ok(!ls.enabled && !ls.running && !ls.urls.length, '默认关着，不开端口');
      ls = await api['lan.set']({ enabled: true });
      ok(ls.enabled && ls.running && /^\d{4}$/.test(ls.password) && ls.ui && ls.imgPort > 0 && ls.imgPort !== ls.port, `打开：端口 ${ls.port}（海报 ${ls.imgPort}），四位校验码，界面文件在`);
      ok(api['settings.get']().lan.enabled === true && api['settings.get']().lan.password === ls.password, '开关记在设置里，下次启动还会打开（校验码到时会换一个）');
      const L = `http://127.0.0.1:${ls.port}`;
      const LI = `http://127.0.0.1:${ls.imgPort}`;
      let lr = await fetch(L + '/', { redirect: 'manual' });
      ok(lr.status === 302 && lr.headers.get('location') === '/login', '没输校验码：转到校验码页');
      const lp = await (await fetch(L + '/login')).text();
      const pre = [...lp.matchAll(/<link rel="(?:modulepreload|preload)"[^>]*href="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
      ok(/<input id="p"[^>]*aria-label="校验码"/.test(lp) && /class="jz-ph">校验码</.test(lp) && (lp.match(/<input /g) || []).length === 1 && pre.length >= 2 && (await Promise.all(pre.map((x) => fetch(L + x).then((r) => r.status)))).every((c) => c === 200), `校验码页：一个输入框，顺带先取界面的 ${pre.length} 个文件（不用校验码就能取）`);
      lr = await fetch(L + '/?k=' + ls.password, { redirect: 'manual' });
      const cookie = String(lr.headers.get('set-cookie') || '').split(';')[0];
      ok(lr.status === 302 && /^jz_lan=[0-9a-f]{40}$/.test(cookie), '扫码地址：记住这台设备');
      const lh = { cookie, 'x-jz': '1', 'content-type': 'application/json' };
      const lapi = async (name, ...args) => (await fetch(`${L}/api/${name}`, { method: 'POST', headers: lh, body: JSON.stringify(args) })).json();
      const html = await (await fetch(L + '/', { headers: { cookie } })).text();
      const asset = (/assets\/index-[\w-]+\.js/.exec(html) || [''])[0];
      lr = await fetch(`${L}/${asset}`, { headers: { cookie } });
      ok(/<div id="app">/.test(html) && /name="viewport"/.test(html) && asset && lr.status === 200 && (await lr.text()).length > 50000, '界面：首页和脚本都取得到（' + asset + '）');
      const boot = JSON.parse((/<script type="application\/json" id="jz-boot">([\s\S]*?)<\/script>/.exec(html) || [0, 'null'])[1]);
      ok(boot && boot.lib.sites.length >= 10 && boot.lib.sites.every((x) => x.api === undefined) && boot.settings.theme === 'auto' && boot.settings.lan === undefined && /class="jz-wait"/.test(html) && !/<html[^>]*data-theme=/.test(html) && /prefers-color-scheme: ?light/.test(html), '首页随带源的清单和设置（精简过的），界面起来之前先转圈；电脑上跟随系统，这一页也跟着手机自己的深浅');
      lr = await fetch(L + '/icon.png');
      ok(lr.status === 200 && (await lr.arrayBuffer()).byteLength > 10000, '图标取得到');
      const lib = await lapi('lib.summary');
      ok(lib.ok && lib.data.sites.length >= 10 && lib.data.sites.every((x) => x.api === undefined) && !lib.data.lives.length, `源清单 ${lib.data.sites.length} 个，不带接口地址`);
      const home = await api['site.home']('cms_json');
      const cat = await api['site.category']('cms_json', home.class[0].type_id, 1, {});
      const vod = await lapi('site.detail', 'cms_json', cat.list[0].vod_id);
      ok(vod.ok && vod.data.flags.length && vod.data.pic.startsWith(LI + '/img?u='), '详情：海报地址换成了手机连过来的地址，走海报的端口');
      lr = await fetch(vod.data.pic, { headers: { cookie } });
      ok(lr.status === 200 && /image/.test(lr.headers.get('content-type')) && (await lr.arrayBuffer()).byteLength > 100, '海报经电脑转发取得到');
      ok(/[?&]s=[0-9a-f]{20}/.test(vod.data.pic) && (await fetch(vod.data.pic.replace(/&s=[0-9a-f]{20}/, ''), { headers: { cookie } })).status === 403, '目标在本机的转发地址要带播放器盖的章，去掉就取不到');
      const play = await lapi('play.resolve', { siteKey: 'cms_json', flag: vod.data.flags[0].flag, id: vod.data.flags[0].episodes[0].url });
      ok(play.ok && play.data.kind === 'hls' && play.data.src.startsWith(L + '/m3u8?u='), '播放地址也换成了手机连过来的地址');
      const m3 = await (await fetch(play.data.src, { headers: { cookie } })).text();
      const seg = (m3.split('\n').find((x) => x.startsWith('http')) || '');
      ok(/#EXTM3U/.test(m3) && seg.startsWith(L + '/') && !m3.includes('127.0.0.1:' + api['settings.get']().proxyPort + '/'), '播放列表里的地址都指向这个端口');
      lr = await fetch(seg, { headers: { cookie } });
      ok(lr.status === 200 && (await lr.arrayBuffer()).byteLength > 1000, '分片经电脑转发取得到');
      ok((await fetch(play.data.src)).status === 401, '不带凭证取视频：拒绝');
      const before = api['history.list']().length;
      await lapi('history.add', { siteKey: 'cms_json', vodId: String(cat.list[0].vod_id) + '-lan', vodName: '局域网看的', vodPic: vod.data.pic, flag: 'x', epIndex: 0, epName: '第1集', position: 12, duration: 100 });
      const mine = api['history.list']().find((h) => h.vodName === '局域网看的');
      ok(api['history.list']().length === before + 1 && mine && !mine.vodPic.includes(':' + ls.port) && !mine.vodPic.includes(':' + ls.imgPort) && !/&s=/.test(mine.vodPic), '手机上的观看记录记进同一份，存的地址和电脑上一样');
      await api['history.remove']('cms_json', String(cat.list[0].vod_id) + '-lan');
      for (const name of ['lib.list', 'lib.remove', 'live.load', 'settings.reset', 'lan.set', 'download.start', 'app.relaunch']) ok((await fetch(`${L}/api/${name}`, { method: 'POST', headers: lh, body: '[]' })).status === 403, '只留在电脑上：' + name);
      const ss = await lapi('settings.get');
      ok(ss.ok && ss.data.lan === undefined && ss.data.sync === undefined && ss.data.proxy === undefined && ss.data.theme, '手机看到的设置里没有校验码、同步账号、代理');
      ls = await api['lan.set']({ enabled: false });
      ok(!ls.running && await fetch(L + '/login').then(() => false, () => true), '关掉以后端口也关了');
    }

    console.log('# 自动部署');
    await api['data.clear'](['site', 'parse', 'live']);
    const dep = async (input, opts) => { const r = await api['lib.deploy'](input, opts); console.log('    · ' + r.message); return r; };
    let d = await dep(BASE + '/cms/json');
    ok(d.kind === 'site' && d.item.kind === 'cms' && d.check && d.check.ok, 'CMS 接口链接 → CMS 源，检测可用');
    d = await dep(BASE + '/cms/xml');
    ok(d.kind === 'site' && d.item.kind === 'cms' && d.item.type === 0 && d.check.ok, 'CMS XML 接口 → CMS 源');
    d = await dep(BASE + '/rules/test.js');
    ok(d.kind === 'site' && d.item.kind === 'js' && d.item.api === 'assets://js/lib/drpy2.min.js' && d.item.name === '测试站' && d.check.ok, 'drpy 规则链接 → 用内置引擎运行，检测可用：' + (d.check && d.check.msg));
    d = await dep(BASE + '/es/spider.js');
    ok(d.kind === 'site' && d.item.kind === 'js' && d.item.api === BASE + '/es/spider.js' && d.check.ok, 'JS 爬虫链接 → JS 源');
    d = await dep(BASE + '/es/spider.js');
    ok(d.existed === true && api['lib.list']('site').length === 4, '重复添加不会多出一条');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-drop-'));
    const ruleFile = path.join(tmp, '本地规则.js');
    fs.copyFileSync(path.join(__dirname, 'fixtures/rules/test.js'), ruleFile);
    d = await dep(ruleFile);
    ok(d.kind === 'site' && d.item.ext.startsWith('file://') && d.item.ext.includes('sources') && d.check.ok, '拖入本地 drpy 规则文件 → 收进数据目录并可用');
    fs.rmSync(tmp, { recursive: true, force: true });
    ok((await api['lib.check'](d.item.id)).ok, '原文件删掉后仍然可用');
    const catFile = path.join(os.tmpdir(), 'jz-cat-spider.js');
    fs.copyFileSync(path.join(__dirname, 'fixtures/cat/spider.js'), catFile);
    d = await dep(catFile);
    ok(d.kind === 'site' && d.item.kind === 'js' && d.item.api.startsWith('file://') && d.check.ok, '拖入本地 JS 爬虫文件');
    d = await dep(BASE + '/live.m3u');
    ok(d.kind === 'live' && api['lib.list']('live').length === 1, '直播列表链接 → 直播源');
    d = await dep('https://jx.example.com/?url=');
    ok(d.kind === 'parse' && api['lib.list']('parse').length === 1, '以 = 结尾的链接 → 解析接口');
    d = await dep(BASE + '/depot.json');
    ok(d.kind === 'depot' && d.urls.length === 2, '多仓链接 → 返回仓库列表');
    d = await dep(BASE + '/config.json');
    ok(d.kind === 'config' && d.added === 13 && d.dropped === 1 && /Jar/.test(d.message) && api['lib.list']('site').length === 19, '配置链接 → 追加导入 13 个源，跑不了的 Jar 源没有导入：' + d.message);
    {
      const cs = await api['app.cacheSize']();
      ok(cs.total === cs.script + cs.posters + cs.web && cs.posterFiles >= 0, `缓存用量：共 ${cs.total} 字节，海报 ${cs.posterFiles} 张`);
    }
    console.log('# 失效数量 / Jar 自动清除 / 恢复默认设置 / 不带任何源');
    {
      const badSite = api['lib.save']('site', { name: '连不上的源', kind: 'cms', api: BASE + '/gone/api' });
      const chk = await api['lib.check'](badSite.id);
      const h = api['lib.health']();
      ok(!chk.ok && h.bad >= 1 && h.sites[badSite.key] && h.sites[badSite.key].ok === false && api['lib.summary']().stats.bad === h.bad, `检测没通过的源计入失效：现在 ${h.bad} 个`);
      api['lib.remove']('site', [badSite.id]);
      ok(!api['lib.health']().sites[badSite.key], '删掉以后不再计入');

      // Jar：默认自动清掉；设置里关掉以后照原样留着（标成不支持）；再打开时已有的也清掉
      const n0 = api['lib.list']('site').length;
      await api['settings.set']({ autoDropJar: false });
      let d2 = await api['lib.deploy'](BASE + '/config.json', { mode: 'append' });
      ok(d2.added === 1 && !d2.dropped && api['lib.list']('site').length === n0 + 1 && api['lib.summary']().stats.jar === 1, '关掉自动清除：Jar 源照原样导入，标成电脑上无法运行');
      await api['settings.set']({ autoDropJar: true });
      ok(api['lib.list']('site').length === n0 && api['lib.summary']().stats.jar === 0, '重新打开：已经在库里的 Jar 源也清掉');

      // 恢复默认设置：设置回到默认，源、收藏、同步账号都不动
      const favs = api['fav.list']().length;
      await api['settings.set']({ theme: 'light', timeout: 44, autoNext: false, autoDropJar: false, museum: false, sync: Object.assign({}, api['settings.get']().sync, { username: 'me' }) });
      await api['settings.set']({ probeQuality: false, preloadNext: false, autoNext: false });
      ok(api['settings.get']().probeQuality === true && api['settings.get']().preloadNext === true && api['settings.get']().autoNext === true, '量出真实清晰度、预载下一集、自动连播一直开着，存了「关」也不作数');
      const s2 = await api['settings.reset']();
      ok(s2.theme === 'auto' && s2.timeout === 15 && s2.autoNext === true && s2.autoDropJar === true && s2.museum === true, '恢复默认设置：各项回到默认值');
      ok(s2.sync.username === 'me' && api['lib.list']('site').length === n0 && api['fav.list']().length === favs && s2.disclaimerAgreed === api['settings.get']().disclaimerAgreed, '同步账号、源、收藏都不动');

      // 这一版不带任何源：清空以后就是空的，不会自己冒出来；接口表和安装包里也没有内置源
      await api['data.clear'](['site', 'parse', 'live']);
      ok(['site', 'parse', 'live'].every((k) => !api['lib.list'](k).length) && !api['lib.folders']().length, '清空影视源、解析、直播：库里一个不剩，也没有自带的文件夹');
      ok(!Object.keys(api).some((k) => k.startsWith('builtin.')) && !('builtin' in api['settings.get']()) && !fs.existsSync(path.join(APP, 'src/main/builtin.js')) && !fs.existsSync(path.join(APP, 'resources/builtin')), '没有内置源的接口、设置项和随包的源');
    }
    console.log('# 扫描文件夹');
    await api['data.clear'](['site', 'parse', 'live']);
    const pack = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-pack-'));
    const put = (rel, data) => { const f = path.join(pack, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
    const fx = (rel) => fs.readFileSync(path.join(__dirname, 'fixtures', rel));
    put('tvbox/config.json', JSON.stringify({ sites: [{ key: 'local_es', name: '配置里的ES', type: 3, api: './es/spider.js', searchable: 1 }], lives: [] }));
    put('tvbox/es/spider.js', fx('es/spider.js'));
    put('零散/drpy/本地规则.js', fx('rules/test.js'));
    put('零散/猫爬虫.js', fx('cat/spider.js'));
    put('零散/cat.js', fx('cat/spider.js')); // 和常见的库文件同名，应当被跳过
    put('零散/py/demo.py', fx('py/demo.py'));
    put('零散/lib/helper.js', 'export function init() {}\nexport default { init };');
    put('零散/xbpq规则.json', JSON.stringify({ 站名: '本地XBPQ', 主页url: BASE + '/site/', 分类url: BASE + '/site/list/{cateId}/{catePg}', 分类: '电影$1' }));
    put('直播/tv.m3u', '#EXTM3U\n#EXTINF:-1 group-title="测试",频道一\n' + BASE + '/video/test.m3u8\n');
    put('说明.txt', '这只是一个说明文件。');
    put('其他/spider.jar', Buffer.from([0x50, 0x4b, 3, 4]));
    d = await dep(pack);
    for (const x of d.results) console.log('      ' + (x.ok ? '✓' : '✗') + ' ' + x.file + ' → ' + x.message);
    const names = api['lib.list']('site').map((x) => x.name + ':' + x.kind).sort();
    ok(d.kind === 'scan' && d.counts.config === 1 && d.counts.failed === 0, '扫描文件夹：导入 1 份配置，没有失败');
    ok(names.length === 5 && names.join() === ['猫爬虫:js', 'demo:py', '本地XBPQ:xbpq', '测试站:js', '配置里的ES:js'].sort().join(), '零散的 JS、drpy 规则、Python、XBPQ 规则各自按类型部署：' + names.join(' '));
    ok(api['lib.list']('live').length === 1 && d.counts.jar === 1 && d.counts.skipped >= 3, '直播列表成了直播源；库文件、说明文件、配置已引用的脚本被跳过；Jar 只计数');
    const scanned = api['lib.list']('site');
    for (const it of scanned.filter((x) => x.kind !== 'xbpq')) { const c = await api['lib.check'](it.id); ok(c.ok, '扫描得到的源可用：' + it.name + '（' + c.msg + '）'); }
    ok(scanned.find((x) => x.name === '猫爬虫').api.startsWith('file://') && scanned.find((x) => x.name === '猫爬虫').api.includes('jz-pack-'), '扫描到的文件留在原处引用，不复制');
    d = await dep(pack);
    ok(d.counts.existed >= 1 && d.counts.site === 0 && api['lib.list']('site').length === 5 && api['lib.list']('live').length === 1, '同一个文件夹再扫一遍不会重复添加');
    fs.rmSync(pack, { recursive: true, force: true });
    await api['data.clear'](['site', 'parse', 'live']);
    await dep(BASE + '/config.json');

    let bad = '';
    try { await dep(BASE + '/video/test.m3u8x'); } catch (e) { bad = e.message; }
    ok(/读取失败|认不出/.test(bad), '认不出的内容给出明确报错：' + bad);
    const off = api['lib.list']('site')[0];
    await api['lib.enable']('site', [off.id], false);
    ok(!api['lib.summary']().sites.some((x) => x.key === off.key), '关闭的源不再出现在站点列表');

    await api['data.clear'](['site']);
    ok(api['lib.summary']().sites.length === 0, '清空影视源');
  } catch (e) {
    failed++;
    console.log('  ✗ 异常 ' + e.stack);
  }
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  app.exit(failed ? 1 : 0);
});
