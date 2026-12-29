'use strict';
// 在苹果的 iPhone 模拟器里装上、打开、一页页走一遍（只能在 Mac 上运行）。
// 先运行 node scripts/dist-ios.js --sim，再运行 node test/ios-check.js。截图在 smoke/ios。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ID = 'io.github.ephemera.app';
const APP = path.join(ROOT, 'release', 'ios-sim', 'Ephemera.app');
const SHOTS = path.join(ROOT, 'smoke', 'ios');
process.env.MOCK_PORT = '18080';
require('./mock-server');
const { client } = require('./mobile-host');
const { steps, until, ENV } = require('./mobile-ui');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const sim = (args, opts) => execFileSync('xcrun', ['simctl', ...args], Object.assign({ encoding: 'utf8', maxBuffer: 1 << 28, timeout: 300000 }, opts));

function device() {
  const all = JSON.parse(sim(['list', 'devices', 'available', '-j'])).devices;
  const list = Object.entries(all).filter(([k]) => /iOS/.test(k)).sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })).pop()[1];
  return (list.find((d) => /^iPhone \d+$/.test(d.name)) || list.find((d) => /iPhone/.test(d.name))).udid;
}

setTimeout(() => { console.log('  ✗ 超过 50 分钟还没走完'); process.exit(1); }, 50 * 60000).unref();

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const id = process.env.SIM || device();
  try { sim(['boot', id]); } catch { /* 已经开着 */ }
  sim(['bootstatus', id, '-b'], { stdio: 'ignore', timeout: 600000 });
  sim(['install', id, APP]);
  const home = sim(['get_app_container', id, ID, 'data']).trim();
  // 测试机没有显卡，带模糊的画面截一张要好几十秒：只留有代表性的几张，截不出来就算了
  const KEEP = /^(影视|播放页|正在播放|全屏菜单|看直播|设置 播放|局域网联动|出错时)$/;
  const shot = async (n) => { if (!KEEP.test(n)) return; await sleep(500); try { sim(['io', id, 'screenshot', path.join(SHOTS, n + '.png')], { stdio: 'pipe', timeout: 90000 }); } catch { console.log('  （没截到：' + n + '）'); } };
  // 刚开机的模拟器自己还在忙：等它静下来
  const load = () => Math.round(os.loadavg()[0]);
  const calm = async (max, ms) => { const t = Date.now(); while (load() > max && Date.now() - t < ms) await sleep(5000); return load(); };
  console.log('模拟器开好了，负载 ' + await calm(20, 8 * 60000));
  const env = Object.assign({}, process.env);
  for (const [k, v] of Object.entries(Object.assign({ EPHEMERA_TEST: '1' }, ENV))) env['SIMCTL_CHILD_' + k] = v;
  const launch = () => sim(['launch', '--terminate-running-process', id, ID], { env });
  const at = path.join(home, 'tmp', 'ui.json');
  // 每隔几秒问一声：程序有没有回应。没回应时记下是谁停住了（程序、整台测试机，还是程序被切到了后台）
  let beat;
  const watch = (ui) => {
    clearInterval(beat);
    let last = Date.now();
    let mute = 0;
    beat = setInterval(async () => {
      const now = Date.now();
      if (now - last > 20000) console.log(`    （测试机停了 ${Math.round((now - last) / 1000)} 秒）`);
      last = now;
      const good = await fetch(`http://127.0.0.1:${ui.port}/`, { signal: AbortSignal.timeout(4500), headers: { Cookie: 'jzui=' + ui.token } }).then(() => true, () => false);
      if (good) { if (mute > 2) console.log(`    （程序 ${mute * 5} 秒没有回应，现在好了）`); mute = 0; return; }
      if (++mute === 3) {
        let ps = '';
        try { ps = execFileSync('/bin/sh', ['-c', 'ps -Ao pid,stat,pcpu,time,comm | grep -E "Ephemera|SpringBoard|WebContent" | grep -v grep; ps -Ao pcpu,comm -r | sed -n 2,6p'], { encoding: 'utf8', timeout: 20000 }); } catch { /* 没有 */ }
        console.log('    （程序没有回应，负载 ' + load() + '）\n' + ps);
        try { sim(['io', id, 'screenshot', path.join(SHOTS, '没有回应.png')], { stdio: 'pipe', timeout: 60000 }); } catch { console.log('    （也截不了图）'); }
      }
    }, 5000);
    beat.unref();
  };
  let c;
  const open = async () => {
    fs.rmSync(at, { force: true });
    const t = Date.now();
    launch();
    const ui = await until(() => { try { return JSON.parse(fs.readFileSync(at, 'utf8')); } catch { return null; } }, 60000);
    if (!ui) throw new Error('主程序没有起来');
    c = await client({ ui });
    await until(() => js('!!document.querySelector(".app")').catch(() => false), 30000);
    const ms = Date.now() - t;
    watch(ui);
    // 测试机没有显卡，一直在动的背景会占满处理器：让它停着
    await js(`(() => { const s = document.createElement('style'); s.textContent = '.backdrop .tint,.backdrop .iris,.hero-bg{animation:none!important}'; document.head.append(s); })()`);
    return ms;
  };
  const js = (x) => c.call('ui.eval', x);
  try {
    console.log('# iPhone 模拟器');
    ok(true, `从点开到界面出来：${await open()} ms`);
    const info = await c.call('app.info');
    ok(info.platform === 'ios' && info.pythonBundled, '主程序：' + JSON.stringify(info));
    await require('./mobile-engine')({ c, ok, put: async (f) => f, slow: true });
    await c.call('data.clear', ['site', 'parse', 'live', 'history']);
    await steps({ js, shot, c, ok, sleep, host: null, os: 'ios', demo: path.join(__dirname, 'fixtures', 'py', 'demo.py') });

    console.log('# 切到别的程序再回来');
    const pid = () => (/^(\d+)\s.*io\.github\.ephemera\.app/m.exec(sim(['spawn', id, 'launchctl', 'list'])) || [])[1];
    const was = pid();
    clearInterval(beat);
    sim(['launch', id, 'com.apple.Preferences']);
    await sleep(45000);
    sim(['launch', id, ID]);
    ok(await until(() => js('document.visibilityState').then((v) => v === 'visible', () => false), 60000), '回来以后界面还在');
    ok(!was || pid() === was, '还是原来那个程序，没有重新开始');
    await js(`window.__said = '', window.ephemera.invoke('app.info').then((x) => { window.__said = x.platform; }), 1`);
    ok(await until(() => js('window.__said').then((v) => v === 'ios', () => false), 30000), '界面照常和主程序说话');
    await c.call('data.clear', ['live']).catch(() => {});
    ok(await open() > 0 && await until(() => js(`document.querySelectorAll('.film .vcard').length > 5`).catch(() => false), 60000), '关掉再打开：源和片库都在');
  } catch (e) { failed++; console.log('  ✗ 异常 ' + e.stack); await shot('出错时').catch(() => {}); }
  for (const f of ['node.log']) { try { fs.copyFileSync(path.join(home, 'Library', 'Caches', f), path.join(SHOTS, f)); } catch { /* 没有 */ } }
  if (failed) {
    console.log('负载 ' + load());
    try { console.log(sim(['spawn', id, 'log', 'show', '--style', 'compact', '--last', '6m', '--predicate', 'eventMessage CONTAINS "io.github.ephemera"'], { timeout: 120000 }).split('\n').filter((l) => /terminat|kill|exit|suspend|crash|jetsam|watchdog/i.test(l)).slice(-25).map((l) => l.slice(0, 300)).join('\n')); } catch { /* 没有 */ }
    const dir = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
    try { for (const f of fs.readdirSync(dir).filter((x) => /Ephemera/i.test(x))) { fs.copyFileSync(path.join(dir, f), path.join(SHOTS, f)); console.log('--- ' + f + '\n' + fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 6000)); } } catch { /* 没有 */ }
  }
  if (failed) { try { console.log('--- node.log\n' + fs.readFileSync(path.join(SHOTS, 'node.log'), 'utf8').slice(-14000)); } catch { /* 没有 */ } }
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('  ✗ 异常 ' + e.stack); process.exit(1); });
