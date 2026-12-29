'use strict';
// 局域网联动：开关、校验码、只放行手机用得到的接口、地址改写、事件推送、视频转发、海报单独的端口、首页随带的数据
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const lan = require('../src/main/lan');
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let finished = false;
process.on('exit', (code) => { if (!finished && !code) { console.log('  ✗ 测试没跑完就结束了'); process.exitCode = 1; } });

// 一个假的「本机代理」：返回里带着自己的地址，看转给手机时换没换
let proxyPort = 0;
const seen = [];
const fake = http.createServer((req, res) => {
  seen.push({ url: req.url, host: req.headers.host, range: req.headers.range || '', origin: req.headers.origin || '', cookie: req.headers.cookie || '' });
  const base = `http://127.0.0.1:${proxyPort}`;
  if (req.url.startsWith('/m3u8')) { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*' }); return res.end(`#EXTM3U\n#EXTINF:5,\n${base}/seg?u=abc\n#EXT-X-ENDLIST\n`); }
  if (req.url.startsWith('/seg')) { res.writeHead(req.headers.range ? 206 : 200, { 'Content-Type': 'video/mp2t', 'Content-Length': 4 }); return res.end(Buffer.from([0x47, 1, 2, 3])); }
  if (req.url.startsWith('/img')) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47])); }
  res.writeHead(404); res.end('nope');
});

function request(port, method, p, { headers = {}, body, raw } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({ host: `127.0.0.1:${port}` }, headers) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(chunks);
        const size = buf.length;
        if (res.headers['content-encoding'] === 'gzip' && !raw) buf = zlib.gunzipSync(buf);
        resolve({ code: res.statusCode, headers: res.headers, buf, size, text: raw ? '' : buf.toString('utf8') });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

(async () => {
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  proxyPort = fake.address().port;
  const local = `http://127.0.0.1:${proxyPort}`;
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-lan-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!DOCTYPE html>\n<html lang="zh-CN">\n<head><title>t</title><script type="module" crossorigin src="./assets/index-abc.js"></script><link rel="modulepreload" crossorigin href="./assets/vendor-xyz.js"><link rel="stylesheet" crossorigin href="./assets/index-abc.css"></head>\n<body>\n<div id="app"></div>\n</body></html>');
  fs.writeFileSync(path.join(dist, 'assets', 'index-abc.js'), 'console.log("界面");'.repeat(200));
  fs.writeFileSync(path.join(dist, 'assets', 'vendor-xyz.js'), 'export {}');
  fs.writeFileSync(path.join(dist, 'assets', 'index-abc.css'), 'body{}');
  fs.writeFileSync(path.join(dist, 'secret.txt'), '不该被取走');
  const icon = path.join(dist, 'icon.png');
  fs.writeFileSync(icon, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  let conf = { enabled: false, port: 19980, password: '', secret: '' };
  const calls = [];
  let fronts = 0;
  let theme = { theme: 'dark', accent: '' };
  let settings = { theme: 'dark', autoNext: true, loop: false, skipIntro: 0, volume: 0.6, sync: { username: 'me', password: 'webdav-secret' }, proxy: { url: 'http://corp' }, lan: conf, barrage: { enabled: true, url: 'http://dm', opacity: 0.8 } };
  const notes = [];
  const extra = { pic: '', ep: '' };
  const bigLib = () => ({ notice: 'x', sites: Array.from({ length: 400 }, (_, i) => ({ key: 'k' + i, name: '站点' + i, kind: 'cms', supported: true, searchable: 1, group: '', api: 'http://site/api?token=abc' + i })), groups: [], parses: [{ name: 'p' }], lives: [{ id: 1, name: '直播' }], stats: { sites: 400 } });
  lan.init({
    dist, icon, appName: '浮生缀影录', proxyBase: () => local,
    conf: () => conf, saveConf: (p) => { conf = Object.assign({}, conf, p); },
    notify: (s) => notes.push(s),
    front: (fn) => { fronts++; return fn(); },
    look: () => theme,
    invoke: async (name, args) => {
      calls.push({ name, args });
      if (name === 'catalog.home') return { fresh: [{ vod_name: '甲', pic: local + '/img?u=aaa' }], hot: [] };
      if (name === 'history.add') return true;
      if (name === 'catalog.related') return [{ vod_name: '丙', pic: extra.pic }];
      if (name === 'site.detail') return { vod_name: '本机源的片子', flags: [{ flag: 'x', episodes: [{ name: '第1集', url: extra.ep }] }] };
      if (name === 'settings.get') return settings;
      if (name === 'settings.set') { settings = Object.assign({}, settings, args[0]); return settings; }
      if (name === 'lib.summary') return bigLib();
      if (name === 'play.resolve') { if (args[0] && args[0].siteKey === 'bad') throw new Error('这一集打不开'); return { kind: 'hls', src: local + '/m3u8?u=xyz' }; }
      return null;
    },
  });

  console.log('# 开关');
  let st = await lan.apply();
  ok(!st.enabled && !st.running && !st.urls.length, '默认关着：不开端口');
  await request(19980, 'GET', '/').then(() => ok(false, '关着的时候连不上'), () => ok(true, '关着的时候连不上'));
  conf.password = '123456'; // 以前的版本是六位，升级上来要换成四位
  st = await lan.set({ enabled: true });
  const port = st.port;
  const ip = st.imgPort;
  ok(st.enabled && st.running && /^\d{4}$/.test(st.password) && conf.secret.length >= 32, `打开：端口 ${port}，校验码是四位数字（${st.password}）`);
  ok(ip > 0 && ip !== port, `海报另开一个端口 ${ip}：不和接口抢连接`);
  ok(st.ui, '界面文件在');
  ok(st.urls.every((u) => u.url === `http://${u.address}:${port}` && u.qr === `${u.url}/?k=${st.password}`), `列出局域网地址 ${st.urls.length} 个，二维码里带校验码`);
  const pw = st.password;
  const wrong = pw === '0000' ? '1111' : '0000';

  console.log('# 没校验过');
  let r = await request(port, 'GET', '/');
  ok(r.code === 302 && r.headers.location === '/login', '打开首页先去输校验码');
  r = await request(port, 'POST', '/api/catalog.home', { headers: { 'x-jz': '1', 'content-type': 'application/json' }, body: [{}] });
  ok(r.code === 401 && !calls.length, '接口：没校验不给用');
  r = await request(port, 'GET', '/img?u=aaa');
  ok(r.code === 401 && !seen.length, '视频：没校验不转发');
  r = await request(ip, 'GET', '/img?u=aaa');
  ok(r.code === 401 && !seen.length, '海报的端口：没校验也不转发');
  r = await request(port, 'GET', '/events');
  ok(r.code === 401, '事件通道：没校验不给连');
  r = await request(port, 'GET', '/secret.txt');
  ok(r.code === 401 && !r.text.includes('不该被取走'), '别的文件：没校验不给');
  r = await request(port, 'GET', '/assets/index-abc.js', { headers: { 'accept-encoding': 'gzip' }, raw: true });
  ok(r.code === 200 && r.headers['content-encoding'] === 'gzip' && r.size < 600 && /immutable/.test(r.headers['cache-control']), `界面的脚本不用校验码也能取（好在输校验码的时候先备着），压缩后 ${r.size} 字节，长期缓存`);
  const etag = r.headers.etag;
  r = await request(port, 'GET', '/assets/index-abc.js', { headers: { 'if-none-match': etag } });
  ok(r.code === 304, '没变的文件不重发');
  r = await request(port, 'GET', '/icon.png');
  ok(r.code === 200 && r.headers['content-type'] === 'image/png', '图标不用校验');
  r = await request(port, 'GET', '/manifest.webmanifest');
  ok(r.code === 200 && JSON.parse(r.text).display === 'standalone', '可以加到主屏幕');

  console.log('# 校验码页');
  r = await request(port, 'GET', '/login');
  const body = r.text.slice(r.text.indexOf('<body>'));
  ok(r.code === 200 && (body.match(/<input /g) || []).length === 1 && /<input id="p" type="text"[^>]*maxlength="4"/.test(body) && !r.text.includes(pw), '只有一个输入框，输的数字看得见（不是密码框），页面里没有校验码');
  ok(!/<img|<h1|<button|浮生缀影录/.test(body) && body.replace(/<script>[\s\S]*<\/script>/, '').replace(/<[^>]+>/g, '').trim() === '校验码', '没有图标、没有名字、没有按钮；除了输入框里那句「校验码」没有别的字');
  ok(/<span class="jz-slots"><b><\/b><b><\/b><b><\/b><b><\/b><\/span>/.test(body) && /\.jz-slots b\{[^}]*transition:opacity 220ms var\(--fade\),transform 440ms var\(--flow\);will-change:transform,opacity/.test(r.text) && /\.jz-cap\{[^}]*animation:jz-fade var\(--t-view\) var\(--fade\) both,jz-rise var\(--t-rise\) var\(--flow\) both/.test(r.text) && /\.jz-cap\.busy \.spinner\{opacity:1/.test(r.text), '输入有动画：胶囊淡入、浮上来，四位数字一位一位弹上来，输满换成转圈，用的都是换界面的那一套时长和曲线');
  ok(r.text.includes('--jz-bg:#000') && !r.text.includes('--jz-bg:#f6f5f7') && r.text.includes("dataset.theme='dark'"), '电脑上是深色主题：这一页也是深色');
  ok(r.text.includes('<link rel="stylesheet" crossorigin href="/assets/index-abc.css">') && /<div class="backdrop"><div class="veil"><\/div><i class="iris a">/.test(body) && /<form id="f" class="glass jz-cap"/.test(body), '用的是播放器自己的样式：同一个流光背景，输入框装在一颗玻璃胶囊里');
  ok(r.text.includes('<link rel="modulepreload" crossorigin href="/assets/index-abc.js">') && r.text.includes('<link rel="modulepreload" crossorigin href="/assets/vendor-xyz.js">') && r.text.includes('<link rel="preload" as="style" crossorigin href="/assets/index-abc.css">'), '输校验码的时候就把界面的脚本和样式先取着');
  theme = { theme: 'light', accent: '#ff8800' };
  r = await request(port, 'GET', '/login');
  ok(r.text.includes('--jz-bg:#f6f5f7') && !r.text.includes('--jz-bg:#000') && r.text.includes("dataset.theme='light'") && r.text.includes("setProperty('--accent','#ff8800')") && r.text.includes('content="#f6f5f7"'), '电脑上换成浅色、换了强调色：这一页跟着换');
  theme = { theme: 'auto', accent: '' };
  r = await request(port, 'GET', '/login');
  ok(r.text.includes('--jz-bg:#000') && /prefers-color-scheme:light\)\{:root\{--jz-bg:#f6f5f7/.test(r.text) && /dataset\.theme=\(window\.matchMedia/.test(r.text), '电脑上是跟随系统：这一页跟着手机自己的深浅');
  r = await request(port, 'GET', '/login?e=1');
  ok(/<div id="e" class="toast glass strong error" role="alert"><span id="t">校验码已经换了/.test(r.text) && /tip\(t\.textContent,4200\)/.test(r.text), '二维码里的校验码过期了：像播放器里那样在底下弹一条提示');
  theme = { theme: 'dark', accent: '' };

  console.log('# 来源');
  r = await request(port, 'GET', '/login', { headers: { host: 'evil.example.com' } });
  ok(r.code === 403, '用别的域名找上门的不理（防网页借域名绕进来）');
  r = await request(port, 'GET', '/login', { headers: { origin: 'http://evil.example.com' } });
  ok(r.code === 403, '别的网页发来的请求不理');
  r = await request(ip, 'GET', '/img?u=aaa', { headers: { host: 'evil.example.com' } });
  ok(r.code === 403, '海报的端口同样只认局域网地址');
  const T = lan._test;
  ok(T.isPrivate('192.168.1.8') && T.isPrivate('10.0.0.3') && T.isPrivate('172.20.1.1') && T.isPrivate('127.0.0.1') && T.isPrivate('::ffff:192.168.0.2') && T.isPrivate('fe80::1') && !T.isPrivate('8.8.8.8') && !T.isPrivate('172.32.0.1') && !T.isPrivate('2001:db8::1'), '只认局域网地址');
  ok(T.hostOk('192.168.1.8:9980') && T.hostOk('localhost:9980') && T.hostOk(os.hostname() + ':9980') && !T.hostOk('example.com') && !T.hostOk(''), '只认用局域网地址或电脑名字来访问');

  console.log('# 校验码');
  r = await request(port, 'POST', '/login', { headers: { 'x-jz': '1' }, body: { code: wrong } });
  ok(r.code === 200 && JSON.parse(r.text).ok === false && JSON.parse(r.text).error === '校验码不对' && !r.headers['set-cookie'], '校验码不对：进不去');
  r = await request(port, 'POST', '/login', { headers: { 'x-jz': '1' }, body: { code: '123456' } });
  ok(JSON.parse(r.text).ok === false, '升级前的六位口令不再有效');
  r = await request(port, 'POST', '/login', { body: { code: pw } });
  ok(r.code === 403, '不是从校验码页发来的不理');
  r = await request(port, 'POST', '/login', { headers: { 'x-jz': '1' }, body: { code: pw } });
  const cookie = String((r.headers['set-cookie'] || [''])[0]).split(';')[0];
  ok(JSON.parse(r.text).ok === true && /^jz_lan=[0-9a-f]{40}$/.test(cookie) && /HttpOnly/.test(r.headers['set-cookie'][0]) && !cookie.includes(pw), '校验码对了：记住这台设备（凭证里不含校验码）');
  r = await request(port, 'GET', `/?k=${pw}`);
  ok(r.code === 302 && r.headers.location === '/' && String(r.headers['set-cookie']).startsWith(cookie), '扫码进来：直接记住设备，转到干净的地址');
  r = await request(port, 'GET', '/?k=99x9');
  ok(r.code === 302 && r.headers.location === '/login?e=1', '二维码里的校验码过期：回校验码页');
  const H = { cookie, 'x-jz': '1', 'content-type': 'application/json' };

  console.log('# 首页');
  calls.length = 0;
  fronts = 0;
  theme = { theme: 'light', accent: '' };
  r = await request(port, 'GET', '/', { headers: { cookie, 'accept-encoding': 'gzip' } });
  const boot = JSON.parse((/<script type="application\/json" id="jz-boot">([\s\S]*?)<\/script>/.exec(r.text) || [0, 'null'])[1]);
  ok(r.code === 200 && /manifest\.webmanifest/.test(r.text) && /apple-touch-icon/.test(r.text) && r.headers['content-encoding'] === 'gzip', '首页：界面 + 加到主屏幕用的几行，压缩后再发');
  ok(boot && boot.lib.sites.length === 400 && boot.settings.theme === 'dark' && boot.settings.autoNext === true, '源的清单和设置跟着首页一起到：界面一起来就有，不用再来回问一趟');
  ok(!r.text.includes('token=abc') && !r.text.includes('webdav-secret') && !r.text.includes(pw) && boot.lib.lives.length === 0 && boot.settings.sync === undefined, '随首页带的东西同样是精简过的：没有接口地址、同步账号、校验码');
  ok(/<div id="app"><div class="jz-wait"><div class="backdrop">.*?<\/div><i class="jz-spin"><\/i><\/div><\/div>/.test(r.text) && r.text.includes('html{background:var(--jz-bg)}'), '界面起来之前先转个圈（背景和校验码页是同一个），不是一片空白');
  ok(/<html lang="zh-CN" data-theme="light">/.test(r.text) && r.text.includes('--jz-bg:#f6f5f7'), '等待画面的深浅跟电脑上的主题一致');
  ok(fronts === 1, '取这些的时候后台更新先让路');
  ok(r.size < 12000, `400 个源的清单随首页发，压缩后 ${r.size} 字节`);
  theme = { theme: 'dark', accent: '' };
  for (const p of ['/secret.txt', '/assets/../secret.txt', '/assets/..%2Fsecret.txt', '/../../etc/passwd', '/assets/%2e%2e/secret.txt']) {
    r = await request(port, 'GET', p, { headers: { cookie } });
    ok(r.code === 404 && !r.text.includes('不该被取走'), '界面目录以外的文件取不到：' + p);
  }

  console.log('# 接口');
  calls.length = 0;
  fronts = 0;
  r = await request(port, 'POST', '/api/catalog.home', { headers: H, body: [{}] });
  let d = JSON.parse(r.text);
  ok(d.ok && d.data.fresh[0].pic === `http://127.0.0.1:${ip}/img?u=aaa` && !r.text.includes(String(proxyPort)), '返回里的海报地址换成手机连过来的地址，走海报那个端口');
  ok(fronts === 1, '打开首页要用的接口：后台更新先让路');
  r = await request(port, 'POST', '/api/history.add', { headers: H, body: [{ vodName: '甲', vodPic: `http://127.0.0.1:${ip}/img?u=aaa` }] });
  ok(JSON.parse(r.text).ok && calls[calls.length - 1].args[0].vodPic === local + '/img?u=aaa' && fronts === 1, '手机传回来的地址换回本机的，存下来的记录和电脑上一样');
  r = await request(port, 'POST', '/api/play.resolve', { headers: H, body: [{ siteKey: 'a' }] });
  ok(JSON.parse(r.text).data.src === `http://127.0.0.1:${port}/m3u8?u=xyz`, '播放地址还是走主端口');
  for (const name of ['lib.remove', 'lib.import', 'lib.list', 'live.load', 'settings.reset', 'data.factoryReset', 'download.start', 'app.openDataDir', 'app.relaunch', 'lan.set', 'lan.state', 'lab.debug', 'win.close', 'play.external', 'cast.play', 'data.export', 'log.all']) {
    const n = calls.length;
    r = await request(port, 'POST', '/api/' + name, { headers: H, body: [] });
    ok(r.code === 403 && calls.length === n, '只留在电脑上：' + name);
  }
  r = await request(port, 'POST', '/api/catalog.home', { headers: { cookie }, body: [{}] });
  ok(r.code === 403, '接口：不带界面的标记不理');
  r = await request(port, 'GET', '/api/catalog.home', { headers: H });
  ok(r.code === 405, '接口只接受 POST');
  r = await request(port, 'POST', '/api/play.resolve', { headers: H, body: [{ siteKey: 'bad' }] });
  d = JSON.parse(r.text);
  ok(r.code === 200 && d.ok === false && d.error === '这一集打不开', '出错时把原因带回去');
  r = await request(port, 'POST', '/api/lib.summary', { headers: Object.assign({ 'accept-encoding': 'gzip' }, H), body: [] });
  d = JSON.parse(r.text).data;
  ok(d.sites.length === 400 && d.sites[0].name === '站点0' && d.sites[0].api === undefined && !d.lives.length && !d.parses.length && !r.text.includes('token=abc'), '源的清单：只给名字和类型，接口地址、直播、解析不出电脑');
  ok(r.headers['content-encoding'] === 'gzip' && r.size < r.buf.length / 4, `大一点的返回压缩后再发：${r.buf.length} → ${r.size} 字节`);
  r = await request(port, 'POST', '/api/settings.get', { headers: H, body: [] });
  d = JSON.parse(r.text).data;
  ok(d.theme === 'dark' && d.autoNext === true && d.sync === undefined && d.proxy === undefined && d.lan === undefined && d.barrage.url === undefined && !r.text.includes('webdav-secret') && !r.text.includes(pw), '设置：只给外观和播放那几项，同步账号、代理、校验码不给');
  r = await request(port, 'POST', '/api/settings.set', { headers: H, body: [{ loop: true, skipIntro: 90, theme: 'light', lan: { enabled: false }, sync: { password: 'x' }, autoNext: 'yes' }] });
  d = JSON.parse(r.text).data;
  ok(settings.loop === true && settings.skipIntro === 90 && settings.theme === 'dark' && settings.autoNext === true && settings.sync.password === 'webdav-secret' && conf.enabled === true && d.loop === true, '设置：手机只能改播放页里那几个开关');

  console.log('# 视频和海报');
  seen.length = 0;
  r = await request(port, 'GET', '/m3u8?u=xyz', { headers: { cookie, origin: `http://127.0.0.1:${port}` } });
  ok(r.code === 200 && r.text.includes(`http://127.0.0.1:${port}/seg?u=abc`) && !r.text.includes(String(proxyPort)) && r.headers['access-control-allow-origin'] === undefined && +r.headers['content-length'] === r.buf.length, '播放列表里的分片地址换成手机连过来的地址');
  ok(seen[0].host === `127.0.0.1:${proxyPort}` && !seen[0].origin && !seen[0].cookie, '转给本机代理时不带手机的来源和凭证');
  r = await request(port, 'GET', '/seg?u=abc', { headers: { cookie, range: 'bytes=0-3' }, raw: true });
  ok(r.code === 206 && r.buf.length === 4 && r.buf[0] === 0x47 && seen[1].range === 'bytes=0-3', '分片原样转发，拖动进度用的 Range 带过去');
  r = await request(ip, 'GET', '/img?u=aaa', { headers: { cookie }, raw: true });
  ok(r.code === 200 && r.buf[0] === 0x89, '海报从海报的端口取，同一份凭证就行');
  // 页面要把海报算成小虚化图当背景，得读得到图：海报端口只许播放器自己的页面（同一台电脑的主端口）读
  ok(r.headers['access-control-allow-origin'] === `http://127.0.0.1:${port}` && r.headers['access-control-allow-credentials'] === 'true', '海报端口的图只许播放器自己的页面读内容（写明了是主端口那个地址，不是谁都行）');
  r = await request(ip, 'GET', '/img?u=aaa', { headers: { cookie, origin: `http://127.0.0.1:${port}` }, raw: true });
  ok(r.code === 200 && r.headers['access-control-allow-origin'] === `http://127.0.0.1:${port}`, '页面按「要读内容」的方式来取：放行');
  r = await request(ip, 'GET', '/img?u=aaa', { headers: { cookie, origin: 'http://evil.example.com' }, raw: true });
  ok(r.code === 403 && !r.headers['access-control-allow-origin'], '别的网页来取：不给，更不给读的许可');
  r = await request(ip, 'GET', '/img?u=aaa', { raw: true });
  ok(r.code === 401 && !r.headers['access-control-allow-origin'], '没校验过的来取：不给，也不带读的许可');
  r = await request(port, 'GET', '/img?u=aaa', { headers: { cookie }, raw: true });
  ok(r.code === 200 && r.buf[0] === 0x89 && !r.headers['access-control-allow-origin'], '主端口也照样能取海报（海报端口开不了的时候用），它和页面同一个地址，不用什么许可');
  for (const p of ['/', '/m3u8?u=xyz', '/api/catalog.home', '/events', '/assets/index-abc.js', '/login']) {
    r = await request(ip, 'GET', p, { headers: { cookie } });
    ok(r.code === 404, '海报的端口只转海报，别的没有：' + p);
  }
  const b64 = (s) => Buffer.from(s).toString('base64url');
  let n = seen.length;
  r = await request(port, 'GET', '/stream?u=' + b64('http://127.0.0.1:22/'), { headers: { cookie } });
  ok(r.code === 403 && seen.length === n, '不能借转发去碰电脑自己的服务');
  r = await request(ip, 'GET', '/img?u=' + b64('http://127.0.0.1:22/') + '&s=' + '0'.repeat(20), { headers: { cookie } });
  ok(r.code === 403 && seen.length === n, '自己编一个章也不行');
  // 电脑上自己搭的源：播放器给出去的地址带着章，才取得到
  const lu = b64('http://127.0.0.1:8090/poster.jpg');
  extra.pic = `${local}/img?u=${lu}&h=abc`;
  r = await request(port, 'POST', '/api/catalog.related', { headers: H, body: [{}] });
  const signed = JSON.parse(r.text).data[0].pic;
  ok(new RegExp(`^http://127\\.0\\.0\\.1:${ip}/img\\?u=${lu}&s=[0-9a-f]{20}&h=abc$`).test(signed), '指向本机的转发地址：给出去时盖了章');
  n = seen.length;
  r = await request(ip, 'GET', signed.replace(`http://127.0.0.1:${ip}`, ''), { headers: { cookie }, raw: true });
  ok(r.code === 200 && seen.length === n + 1 && seen[n].url === `/img?u=${lu}&h=abc`, '带着章来取：放行，转给本机代理时把章拿掉');
  r = await request(port, 'POST', '/api/history.add', { headers: H, body: [{ vodName: '乙', vodPic: signed }] });
  ok(calls[calls.length - 1].args[0].vodPic === extra.pic, '手机把盖了章的地址传回来：存的还是电脑上原来的地址');
  // 手机传回来的内容里直接写着本机地址的：只认播放器给出去过的
  n = calls.length;
  r = await request(port, 'POST', '/api/play.resolve', { headers: H, body: [{ siteKey: 'push_agent', id: 'http://127.0.0.1:8384/rest/config' }] });
  ok(r.code === 403 && calls.length === n && /只能在电脑上/.test(JSON.parse(r.text).error), '自己编一个本机地址让播放器去取：拒绝');
  r = await request(port, 'POST', '/api/play.playable', { headers: H, body: ['http://localhost:9200/_cat', {}, ''] });
  ok(r.code === 403 && calls.length === n, '换个写法（localhost）也一样');
  r = await request(port, 'POST', '/api/history.add', { headers: H, body: [{ vodName: '丁', vodPic: `http://127.0.0.1:${ip}/img?u=${b64('http://127.0.0.1:8384/x')}` }] });
  ok(r.code === 403 && calls.length === n, '把本机地址包进转发地址、不带章传回来：拒绝');
  r = await request(port, 'POST', '/api/history.add', { headers: H, body: [{ vodName: '丁', vodPic: `${local}/img?u=${b64('http://127.0.0.1:8384/x')}` }] });
  ok(r.code === 403 && calls.length === n, '直接写本机代理的地址也不行');
  // 手机平时是用 192.168.x.x 这样的地址连进来的，上面这些检查照样要管用
  const hostH = Object.assign({}, H, { host: `192.168.77.5:${port}` });
  r = await request(port, 'POST', '/api/history.add', { headers: hostH, body: [{ vodName: '丁', vodPic: `http://192.168.77.5:${ip}/img?u=${b64('http://127.0.0.1:8384/x')}` }] });
  ok(r.code === 403 && calls.length === n, '用局域网地址连进来的，包着本机地址的转发地址不带章同样拒绝');
  r = await request(port, 'POST', '/api/catalog.related', { headers: hostH, body: [{}] });
  const signed2 = JSON.parse(r.text).data[0].pic;
  r = await request(port, 'POST', '/api/history.add', { headers: hostH, body: [{ vodName: '乙', vodPic: signed2 }] });
  ok(signed2.startsWith(`http://192.168.77.5:${ip}/img?u=${lu}&s=`) && r.code === 200 && calls[calls.length - 1].args[0].vodPic === extra.pic, '用局域网地址连进来的：地址按它的写法给，带着章传回来照常收');
  extra.ep = 'http://127.0.0.1:8090/video/1.m3u8?t=中文&x=1';
  r = await request(port, 'POST', '/api/site.detail', { headers: H, body: ['a', '1'] });
  const ep = JSON.parse(r.text).data.flags[0].episodes[0].url;
  r = await request(port, 'POST', '/api/play.resolve', { headers: H, body: [{ siteKey: 'a', flag: 'x', id: ep }] });
  ok(ep === extra.ep && r.code === 200 && calls[calls.length - 1].name === 'play.resolve' && calls[calls.length - 1].args[0].id === ep, '电脑上自己搭的源：播放器给出去的那一集，手机点了照常能播');
  r = await request(port, 'POST', '/api/play.resolve', { headers: H, body: [{ siteKey: 'push_agent', id: 'https://example.com/a.m3u8' }] });
  ok(r.code === 200, '外面的地址不受影响');
  r = await request(port, 'GET', '/parse?url=x', { headers: { cookie } });
  ok(r.code === 404, '嗅探页这类只给电脑自己用的路径不开放');

  console.log('# 事件');
  const events = [];
  const es = http.request({ host: '127.0.0.1', port, path: '/events', headers: { cookie, host: `127.0.0.1:${port}` } }, (res) => { res.setEncoding('utf8'); res.on('data', (c) => events.push(c)); });
  es.end();
  await sleep(500);
  ok(lan.state().devices === 1 && notes.length && notes[notes.length - 1].devices === 1, '连上一台设备：电脑端收到通知');
  lan.broadcast('search:result', { token: 't1', list: [{ vod_name: '乙', pic: local + '/img?u=bbb' }] });
  lan.broadcast('lib:changed', { sites: [{ key: 'a', name: '甲站', api: 'http://site/api?token=abc' }], lives: [{ id: 1 }], parses: [] });
  lan.broadcast('log:line', { msg: '只给电脑看的日志' });
  lan.broadcast('download:update', { id: 1 });
  await sleep(200);
  const all = events.join('');
  ok(all.includes('event: search:result') && all.includes(`http://127.0.0.1:${ip}/img?u=bbb`), '搜索结果推给手机，地址同样换好');
  ok(all.includes('event: lib:changed') && !all.includes('token=abc'), '源有变化时推的清单也是精简过的');
  ok(!all.includes('log:line') && !all.includes('download:update') && !all.includes('日志'), '日志、下载这些只在电脑上');

  console.log('# 每次打开都换校验码 / 输错太多');
  st = await lan.set({ regen: true });
  ok(st.password === pw, '没有手动换校验码这回事了');
  const used = [pw];
  for (let i = 0; i < 3; i++) {
    await lan.set({ enabled: false });
    st = await lan.set({ enabled: true });
    used.push(st.password);
  }
  ok(used.every((c) => /^\d{4}$/.test(c)) && new Set(used).size >= 3 && st.password !== pw, `关了再开，每次都自动换一个四位的校验码：${used.join(' → ')}`);
  ok(st.port === port && st.imgPort === ip, '端口不变');
  r = await request(port, 'POST', '/api/catalog.home', { headers: H, body: [{}] });
  ok(r.code === 401, '换了校验码，之前记住的设备要重新输');
  r = await request(ip, 'GET', '/img?u=aaa', { headers: { cookie } });
  ok(r.code === 401, '海报的端口也一样');
  ok(lan.state().devices === 0, '原来连着的设备被断开');
  r = await request(port, 'GET', `/?k=${st.password}`);
  ok(r.code === 302 && r.headers.location === '/' && /^jz_lan=/.test(String(r.headers['set-cookie'])), '重新扫一下新的二维码就又连上了');
  for (let i = 0; i < 6; i++) r = await request(port, 'POST', '/login', { headers: { 'x-jz': '1' }, body: { code: 'xxxx' } });
  r = await request(port, 'POST', '/login', { headers: { 'x-jz': '1' }, body: { code: st.password } });
  ok(JSON.parse(r.text).ok === false && /10 分钟/.test(JSON.parse(r.text).error), '四位的校验码不经猜：连着输错几次就先停 10 分钟，这期间输对了也不行');

  console.log('# 关闭');
  st = await lan.set({ enabled: false });
  ok(!st.enabled && !st.running, '关掉');
  await request(port, 'GET', '/login').then(() => ok(false, '关掉以后连不上'), () => ok(true, '关掉以后连不上'));
  await request(ip, 'GET', '/img?u=aaa').then(() => ok(false, '海报的端口也关了'), () => ok(true, '海报的端口也关了'));
  await lan.stop();
  fake.close();
  fs.rmSync(dist, { recursive: true, force: true });
  finished = true;
  console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
