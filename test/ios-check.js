'use strict';
// 在苹果的 iPhone 模拟器里装上、打开、一页页走一遍（只能在 Mac 上运行）。
// 先运行 node scripts/dist-ios.js --sim，再运行 node test/ios-check.js。截图在 smoke/ios。
const fs = require('fs');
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

setTimeout(() => { console.log('  ✗ 超过 15 分钟还没走完'); process.exit(1); }, 15 * 60000).unref();

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const id = process.env.SIM || device();
  try { sim(['boot', id]); } catch { /* 已经开着 */ }
  sim(['bootstatus', id, '-b'], { stdio: 'inherit' });
  sim(['install', id, APP]);
  const home = sim(['get_app_container', id, ID, 'data']).trim();
  const shot = async (n) => { await sleep(500); sim(['io', id, 'screenshot', path.join(SHOTS, n + '.png')], { stdio: 'pipe' }); };
  const env = Object.assign({}, process.env);
  for (const [k, v] of Object.entries(Object.assign({ EPHEMERA_TEST: '1' }, ENV))) env['SIMCTL_CHILD_' + k] = v;
  const launch = () => sim(['launch', '--terminate-running-process', id, ID], { env });
  const at = path.join(home, 'tmp', 'ui.json');
  let c;
  const open = async () => {
    fs.rmSync(at, { force: true });
    const t = Date.now();
    launch();
    const ui = await until(() => { try { return JSON.parse(fs.readFileSync(at, 'utf8')); } catch { return null; } }, 60000);
    if (!ui) throw new Error('主程序没有起来');
    c = await client({ ui });
    await until(() => js('!!document.querySelector(".app")').catch(() => false), 30000);
    return Date.now() - t;
  };
  const js = (x) => c.call('ui.eval', x);
  try {
    console.log('# iPhone 模拟器');
    launch();
    for (let i = 0; i < 6; i++) { sim(['io', id, 'screenshot', path.join(SHOTS, `启动${i}.png`)], { stdio: 'pipe' }); await sleep(120); }
    ok(true, `从点开到界面出来：${await open()} ms`);
    const info = await c.call('app.info');
    ok(info.platform === 'ios' && info.pythonBundled, '主程序：' + JSON.stringify(info));
    await steps({ js, shot, c, ok, sleep, host: null, os: 'ios', demo: path.join(__dirname, 'fixtures', 'py', 'demo.py') });
  } catch (e) { failed++; console.log('  ✗ 异常 ' + e.stack); await shot('出错时').catch(() => {}); }
  for (const f of ['node.log']) { try { fs.copyFileSync(path.join(home, 'Library', 'Caches', f), path.join(SHOTS, f)); } catch { /* 没有 */ } }
  if (failed) { try { console.log('--- node.log\n' + fs.readFileSync(path.join(SHOTS, 'node.log'), 'utf8').slice(-6000)); } catch { /* 没有 */ } }
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  process.exit(failed ? 1 : 0);
})();
