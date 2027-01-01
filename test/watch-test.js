'use strict';
// 看片子这一路上的事：分片提前取、暂停不断线、脚本源不误关、下载断一下能接着来
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const proxy = require('../src/main/proxy');
const ahead = require('../src/main/ahead');
const hc = require('../src/main/http');
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');

const SEG = 188 * 800;
const N = 16;
const seg = (i) => { const b = Buffer.alloc(SEG, i + 1); for (let p = 0; p < SEG; p += 188) b[p] = 0x47; return b; };
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]);
const S = { rate: 0, max: 99, open: 0, peak: 0, asked: [], refused: 0, flaky: {} };
const running = new Set();
const tick = setInterval(() => { for (const a of running) { const n = Math.min(S.rate / 20, a.buf.length - a.at); a.res.write(a.buf.subarray(a.at, a.at + n)); a.at += n; if (a.at >= a.buf.length) { running.delete(a); a.res.end(); } } }, 50);
const up = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/big') { // 一直有数据可发的大文件
    r.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': 64 << 20 });
    let left = 64 << 20; const more = () => { while (left > 0) { const n = Math.min(65536, left); left -= n; if (!r.write(Buffer.alloc(n, 7))) { r.once('drain', more); return; } } r.end(); }; more();
    r.on('close', () => { S.bigClosed = Date.now(); });
    return;
  }
  if (u.pathname.endsWith('.m3u8')) {
    const k = u.pathname.slice(1, -5);
    const body = k === 'range' ? '#EXTM3U\n#EXT-X-VERSION:4\n#EXT-X-TARGETDURATION:2\n' + [0, 1, 2].map((i) => `#EXTINF:2,\n#EXT-X-BYTERANGE:${SEG}${i ? '' : '@0'}\nall.ts`).join('\n') + '\n#EXT-X-ENDLIST\n'
      : '#EXTM3U\n#EXT-X-TARGETDURATION:1\n' + Array.from({ length: k === 'flaky' ? 4 : N }, (_, i) => `#EXTINF:1,\n${k}-${i}.ts`).join('\n') + (k === 'live' ? '\n' : '\n#EXT-X-ENDLIST\n');
    r.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return r.end(body);
  }
  if (u.pathname === '/all.ts') {
    const all = Buffer.concat([0, 1, 2].map(seg));
    const m = /bytes=(\d+)-(\d+)/.exec(q.headers.range || '');
    if (!m) { r.writeHead(200); return r.end(all); }
    r.writeHead(206); return r.end(all.subarray(+m[1], +m[2] + 1));
  }
  const [, k, i] = /^\/(\w+)-(\d+)\.ts$/.exec(u.pathname);
  S.asked.push(+i);
  if (k === 'flaky') { S.flaky[i] = (S.flaky[i] || 0) + 1; if (+i === 2 && S.flaky[i] <= 4) return q.socket.destroy(); return r.end(seg(+i)); }
  if (S.open >= S.max) { S.refused++; r.writeHead(503); return r.end(); }
  S.open++; S.peak = Math.max(S.peak, S.open);
  const a = { res: r, buf: k === 'png' ? Buffer.concat([PNG, seg(+i)]) : seg(+i), at: 0 };
  r.on('close', () => { S.open--; running.delete(a); });
  r.writeHead(200, { 'Content-Type': k === 'png' ? 'image/png' : 'video/mp2t', 'Content-Length': a.buf.length });
  setTimeout(() => running.add(a), 60);
});
const get = (url) => new Promise((res, rej) => { http.get(url, (r) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => res({ code: r.statusCode, body: Buffer.concat(c) })); r.on('error', rej); }).on('error', rej); });

(async () => {
  await proxy.start({ config: () => null, settings: () => ({}) }, 0);
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  const B = 'http://127.0.0.1:' + up.address().port;
  const open = async (k) => { ahead.clear(); await sleep(100); Object.assign(S, { peak: 0, asked: [], refused: 0 }); return (await get(proxy.mk('m3u8', `${B}/${k}.m3u8`, {}))).body.toString().split('\n').filter((l) => l && !l.startsWith('#')); };
  const run = async (k, rate, max = 99, n = N) => {
    Object.assign(S, { rate, max });
    const list = await open(k);
    const t = Date.now();
    let good = 0;
    let bad = 0;
    for (let i = 0; i < n; i++) { const r = await get(list[i]); if (r.code === 200 && md5(r.body) === md5(seg(i))) good++; else bad++; }
    return { good, bad, ms: Date.now() - t, peak: S.peak, asked: S.asked.length };
  };
  console.log('# 分片提前取');
  let r = await run('slow', SEG * 0.9);
  ok(r.good === N && !r.bad && r.peak >= 2 && r.peak <= 3 && r.ms < N * 1000 * 0.75, `一条连接跟不上播放：多开一两条，${N} 片内容都对，${r.ms} 毫秒取完（一片片取要 ${Math.round(N / 0.9) * 1000} 左右），同时最多 ${r.peak} 条`);
  ok(r.asked === N, `没有重复取（一共 ${r.asked} 次）`);
  r = await run('fast', SEG * 20);
  ok(r.good === N && r.peak === 1, '一条连接够快：不多开');
  r = await run('png', SEG * 0.9, 99, 8);
  ok(r.good === 8 && r.peak >= 2, '伪装成图片的分片：提前取的也照样剥掉假头');
  r = await run('limit', SEG * 0.9, 1, 8);
  ok(r.good === 8 && !r.bad && S.refused > 0, `服务器只许一条连接：被拒以后不再多开，播放器要的每一片都照常拿到（被拒 ${S.refused} 次）`);
  Object.assign(S, { rate: SEG * 0.9, max: 99 });
  let list = await open('seek');
  for (let i = 0; i < 4; i++) await get(list[i]);
  const far = await get(list[12]);
  const after = await get(list[13]);
  ok(md5(far.body) === md5(seg(12)) && md5(after.body) === md5(seg(13)) && ahead._lists[0].got.size <= 2 && [...ahead._lists[0].got.keys()].every((i) => i > 13), '拖到后面：内容对，原来提前取的放掉');
  list = await open('live');
  ok(!ahead._lists.length, '直播不提前取');

  console.log('# 暂停着的视频');
  const real = hc.stream;
  hc.stream = (u, o) => real(u, Object.assign({}, o, { timeout: 400 })); // 平时是 30 秒没动静算超时
  S.bigClosed = 0;
  const got = await new Promise((resolve, reject) => { http.get(proxy.mk('stream', B + '/big', {}), (res) => { let n = 0; res.once('data', () => { res.pause(); setTimeout(() => { const early = S.bigClosed; res.on('data', (c) => { n += c.length; }); res.on('end', () => resolve({ n, early })); res.on('error', reject); res.on('aborted', () => resolve({ n, early, cut: true })); res.resume(); }, 1600); }); }).on('error', reject); });
  hc.stream = real;
  ok(!got.early && !got.cut && got.n > 60 << 20, '暂停很久：和服务器的连接留着，接着放能一直放到底');

  console.log('# 脚本源');
  const { PyManager } = require('../src/main/spider/py');
  const pm = new PyManager({ bridgeDir: '', resDir: '', getPythonPath: () => '', cacheDir: os.tmpdir(), getPort: () => 0 });
  const fake = (o) => Object.assign({ pending: new Map(), dead: false, killed: false, kill() { this.killed = true; }, site: { ext: '' } }, o);
  const a = fake({ lastUsed: 1, pending: new Map([[1, {}]]) });
  const b = fake({ lastUsed: 2, hotUntil: Date.now() + 9999 });
  const c = fake({ lastUsed: 3 });
  const d = fake({ lastUsed: 4 });
  [['a', a], ['b', b], ['c', c], ['d', d]].forEach(([k, v]) => pm.procs.set(k + '|x', v));
  try { const p = pm.get({ key: 'e', api: 'x', ext: '', name: 'e' }); p.kill(); } catch { /* 起不起得来不要紧，看的是关掉了哪个 */ }
  ok(!a.killed && !b.killed && c.killed && !d.killed, 'Python 源开满了：关掉闲着的，正在干活的和正在给播放中转的不动');
  pm.procs.clear();
  pm.procs.set('a|x', a); pm.procs.set('c2|x', c); c.killed = false;
  pm.reset([{ key: 'a', api: 'x', ext: '', kind: 'py' }]);
  ok(!a.killed && c.killed && pm.procs.size === 1, '后台自动更新了源：没变的接着跑，没有了的才关');

  console.log('# 下载');
  const dl = require('../src/main/download');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-dl-'));
  const wait = async (id) => { for (;;) { const t = dl.list().find((x) => x.id === id); if (t.state !== 'running') return t; await sleep(100); } };
  let t = await wait(dl.start({ name: '断一下', url: B + '/flaky.m3u8', kind: 'hls', dir }).id);
  ok(t.state === 'done' && md5(fs.readFileSync(t.file)) === md5(Buffer.concat([0, 1, 2, 3].map(seg))), '中间一片连断四次：隔一会儿再试，照样下完，内容对' + (t.error ? '（' + t.error + '）' : ''));
  t = await wait(dl.start({ name: '一个文件', url: B + '/range.m3u8', kind: 'hls', dir }).id);
  ok(t.state === 'done' && md5(fs.readFileSync(t.file)) === md5(Buffer.concat([0, 1, 2].map(seg))), '所有分片在同一个文件里：只取各自那一段，不重复');
  fs.rmSync(dir, { recursive: true, force: true });
  clearInterval(tick);
  console.log(failed ? '失败 ' + failed : '全部通过');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('  ✗ 异常 ' + e.stack); process.exit(1); });
