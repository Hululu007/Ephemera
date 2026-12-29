'use strict';
// 在安卓模拟器或连着的手机里装上、打开、一页页走一遍。
// 先运行 node scripts/dist-android.js --abi x86_64 --debug，开好模拟器，再运行 node test/android-check.js。截图在 smoke/android。
// 界面通过网页组件的调试接口操作，所以要用调试版的安装包。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ID = 'io.github.ephemera.app';
const SHOTS = path.join(ROOT, 'smoke', process.env.SHOTS || 'android');
process.env.MOCK_PORT = '18080';
require('./mock-server');
const { steps, until } = require('./mobile-ui');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const ok = (c, m, more) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m + (c || !more ? '' : '：' + more)); };
const adb = (args, o) => execFileSync('adb', args, Object.assign({ encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000 }, o));
const sh = (cmd, o) => adb(['shell', cmd], o);

/** 接上界面（MainActivity 里的网页）的调试接口 */
async function connect() {
  const pid = sh('pidof ' + ID).trim();
  const name = 'webview_devtools_remote_' + pid;
  if (!pid || !sh('cat /proc/net/unix').includes(name)) return null;
  adb(['forward', 'tcp:9333', 'localabstract:' + name]);
  const list = await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(5000) })).json().catch(() => []);
  const page = list.find((x) => /^http:\/\/127\.0\.0\.1:\d+\//.test(x.url));
  if (!page) return null;
  const ws = new WebSocket(page.webSocketDebuggerUrl.replace(/ws:\/\/[^/]+/, 'ws://127.0.0.1:9333'));
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('调试接口连不上')); setTimeout(() => j(new Error('调试接口没有回应')), 8000); });
  let n = 0;
  const wait = new Map();
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
    if (wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); }
  };
  ws.onclose = () => { for (const [, f] of wait) f({ result: { exceptionDetails: { text: '界面关掉了' } } }); wait.clear(); };
  const send = (method, params = {}) => new Promise((r, j) => { const id = ++n; const t = setTimeout(() => { wait.delete(id); j(new Error(method + ' 没有回应')); }, 60000); wait.set(id, (m) => { clearTimeout(t); r(m); }); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  const js = async (expression, userGesture = false) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }); if (r.result.exceptionDetails) throw new Error((r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text); return r.result.result.value; };
  return { js, errors, close: () => ws.close(), call: (...a) => js(`window.ephemera.invoke(${a.map((x) => (x === undefined ? 'undefined' : JSON.stringify(x))).join(',')})`) };
}

setTimeout(() => { console.log('  ✗ 超过 20 分钟还没走完'); process.exit(1); }, 20 * 60000).unref();

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const shot = async (n) => { await sleep(400); fs.writeFileSync(path.join(SHOTS, n + '.png'), adb(['exec-out', 'screencap', '-p'], { encoding: 'buffer' })); };
  const start = () => sh(`am start -W -n ${ID}/io.github.ephemera.MainActivity`);
  const focus = () => (sh('dumpsys window').match(/mCurrentFocus=.*/g) || []).join(' ');
  // 模拟器太慢时，系统桌面自己会“没有响应”，弹出来的窗口挡住所有按键
  const clear = () => { const m = /Application Not Responding: (\S+?)\}?$/m.exec(focus()); if (m && !m[1].startsWith(ID)) { console.log('    （' + m[1] + ' 没有响应，关掉它）'); sh('am force-stop ' + m[1]); } };
  const pid = () => { try { return sh('pidof ' + ID).trim(); } catch { return ''; } };
  const crashes = () => { try { return adb(['logcat', '-b', 'crash', '-d']).split('\n').filter((l) => l.includes(ID) || /ephemera/.test(l)); } catch { return []; } };
  let c;
  const open = async () => { if (c) c.close(); c = await until(() => connect().catch(() => null), 60000); if (!c) throw new Error('界面没有起来'); await until(() => c.js('!!document.querySelector(".app")').catch(() => false), 30000); };
  try {
    for (const p of [18080, 18081]) adb(['reverse', 'tcp:' + p, 'tcp:' + p]);
    adb(['logcat', '-c']);
    sh('settings put global hide_error_dialogs 1'); // 模拟器太慢时系统桌面自己会报“没有响应”，弹出来挡住手指
    sh('settings put secure immersive_mode_confirmations confirmed'); // 系统第一次全屏时的说明会挡住手指
    console.log('# 安卓 ' + sh('getprop ro.build.version.release').trim() + '，' + sh('getprop ro.product.cpu.abi').trim() + '，WebView ' + ((sh('dumpsys webviewupdate').match(/Current WebView package[^\n]*/) || [''])[0].replace(/.*?: /, '')));
    const t = Date.now();
    start();
    for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(SHOTS, `启动${i}.png`), adb(['exec-out', 'screencap', '-p'], { encoding: 'buffer' }));
    await open();
    ok(true, `从点开到界面出来：${Date.now() - t} ms（带截图）`);
    const js = (x, g) => c.js(x, g);
    const info = await c.call('app.info');
    ok(info.platform === 'android' && info.pythonBundled, '主程序：' + JSON.stringify(info));
    ok(parseFloat(await js('getComputedStyle(document.documentElement).getPropertyValue("--sat")')) > 0, '状态栏的高度让出来了：' + await js('getComputedStyle(document.documentElement).getPropertyValue("--sat")'));
    const put = async (f) => { const n = path.basename(f); adb(['push', f, '/data/local/tmp/' + n], { stdio: 'pipe' }); sh(`run-as ${ID} cp /data/local/tmp/${n} /data/data/${ID}/cache/${n}`); return `/data/data/${ID}/cache/${n}`; };
    await require('./mobile-engine')({ c, ok, put });
    await c.call('data.clear', ['site', 'parse', 'live']);
    await c.call('settings.set', { museum: false }); // 真的资料库里的片子，测试用的源里没有
    await js('setTimeout(() => location.reload(), 50)');
    await sleep(2000);
    await until(() => js('!!document.querySelector(".app")').catch(() => false), 30000);
    await steps({ js, shot, c, ok, sleep, host: null, os: 'android', demo: await put(path.join(__dirname, 'fixtures', 'py', 'demo.py')) });

    console.log('# 系统');
    await js(`document.querySelector('[data-nav=settings]').click()`);
    await sleep(500);
    clear();
    await sleep(500);
    sh('input keyevent KEYCODE_BACK');
    ok(await until(() => js(`(document.querySelector('.tabs .on') || {}).textContent === '影视'`), 10000), '系统的返回键：从设置回到影视');
    sh('input keyevent KEYCODE_BACK');
    ok(await until(() => !focus().includes(ID), 8000), '在首页再按返回键：回桌面');
    ok(!!pid(), '回桌面以后程序还在');
    const was = pid();
    clear();
    start();
    await until(() => focus().includes(ID), 8000);
    ok(pid() === was && await js(`!!document.querySelector('.film .vcard')`), '再点开：接着原来的地方');
    // 真的用手指点：搜索、播放、全屏、转方向
    // 等它停在原地、上面没有东西挡着再点；没点到就把手指碰到了什么一起打出来
    await js(`(() => { window.__taps = []; for (const n of ['pointerdown', 'pointercancel', 'click']) document.addEventListener(n, (e) => window.__taps.push([n, String(e.target.className && e.target.className.baseVal === undefined ? e.target.className : e.target.tagName), Math.round(e.clientX), Math.round(e.clientY)].join(' ')), true); })()`);
    const tap = async (sel) => {
      let last = '';
      const p = await until(async () => {
        const r = await js(`(() => { const e = ${sel}; if (!e) return null; const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const h = document.elementFromPoint(x, y); return h && (e.contains(h) || h.contains(e)) ? [x * devicePixelRatio, y * devicePixelRatio] : null; })()`);
        const same = !!r && String(r) === last;
        last = String(r);
        if (!same) await sleep(250);
        return same ? r : null;
      }, 20000);
      if (!p) throw new Error('点不到 ' + sel + '：' + JSON.stringify((await js('window.__taps')).slice(-6)));
      for (let i = 0; i < 3; i++) { // 模拟器太慢时，按下和抬起隔得太久会被当成长按：再点一次
        clear();
        await js('window.__taps.length = 0');
        sh(`input tap ${p[0].toFixed(0)} ${p[1].toFixed(0)}`);
        if (await until(() => js('window.__taps.some((x) => /^click/.test(x))'), 6000)) break;
        console.log('    点下去没有反应：' + sel + ' ' + JSON.stringify(await js('window.__taps')));
      }
      await sleep(700);
    };
    await tap(`document.querySelector('.search')`);
    await until(() => js(`document.activeElement === document.querySelector('.search input')`), 8000);
    await sleep(800);
    sh('input text shan');
    ok(await until(() => js(`document.querySelector('.search input').value === 'shan'`), 15000), '点搜索、用键盘打字');
    ok(/mInputShown=true/.test(sh('dumpsys input_method')) ? await js('innerHeight < 780') : true, '键盘弹出来时界面让开');
    await shot('打字');
    await js(`(() => { const i = document.querySelector('.search input'); i.value = ''; i.dispatchEvent(new Event('input')); })()`);
    sh('input keyevent KEYCODE_BACK');
    await sleep(800);
    if (await js(`document.querySelector('.search').classList.contains('open')`)) sh('input keyevent KEYCODE_BACK');
    ok(await until(() => js(`!document.querySelector('.search').classList.contains('open')`), 5000), '返回键收起搜索');
    await sleep(500);
    await tap(`document.querySelector('.film .vcard')`);
    await until(() => js(`!!document.querySelector('.cover-btn')`), 15000);
    await sleep(300);
    await tap(`document.querySelector('.cover-btn')`);
    ok(await until(() => js(`(() => { const v = document.querySelector('.overlay video'); return !!v && v.currentTime > 0.5; })()`), 90000), '用手指点播放：放出来了', JSON.stringify(await js('window.__taps')));
    await tap(`document.querySelector('.pl')`);
    await js(`(() => { const v = document.querySelector('.overlay video'); v.loop = true; v.pause(); })()`); // 停着的时候控制条不会自己藏起来
    await tap(`[...document.querySelectorAll('.pl-bar .pb')].find((b) => /全屏/.test(b.dataset.tip || ''))`);
    ok(await until(() => js('!!document.fullscreenElement && innerWidth > innerHeight'), 10000), '点全屏：横过来铺满');
    await js(`[...document.querySelectorAll('.pl-bar .pb')].find((b) => /倍速/.test(b.dataset.tip || b.textContent)).click()`);
    await sleep(3500); // 模拟器画得慢：等横过来的那一帧画完
    await shot('真全屏');
    ok(await js(`(() => { const p = document.querySelector('.popover'); if (!p) return false; const r = p.getBoundingClientRect(); return p.scrollHeight <= p.clientHeight + 1 && r.top >= 0 && r.bottom <= innerHeight; })()`), '横屏时倍速菜单完整');
    sh('input keyevent KEYCODE_BACK');
    await until(() => js(`!document.querySelector('.popover')`), 5000);
    sh('input keyevent KEYCODE_BACK');
    ok(await until(() => js('!document.fullscreenElement && innerWidth < innerHeight'), 10000), '返回键退出全屏：转回竖着');
    await shot('退出全屏');
    if (/true/.test(await js('String(!!document.pictureInPictureEnabled || AndroidHost.canPip())'))) {
      await js(`document.querySelector('.overlay video').play()`, true);
      await js(`document.querySelector('.overlay video').requestPictureInPicture()`, true).catch(() => {});
      ok(await until(() => /pinned|PINNED/i.test(sh('dumpsys activity activities')), 10000), '画中画：缩成小窗');
      await shot('画中画');
      start();
      await until(() => js('innerWidth > 300'), 8000);
    }
    sh('input keyevent KEYCODE_HOME');
    await sleep(1500);
    start();
    await sleep(1000);
    // 系统把程序收走，再点开
    sh('input keyevent KEYCODE_HOME');
    await sleep(1500);
    sh('am kill ' + ID);
    await sleep(1000);
    if (pid()) sh('am force-stop ' + ID);
    start();
    await open();
    ok(await until(() => js(`document.querySelectorAll('.film .vcard').length > 5`), 30000), '程序被系统收走以后再点开：源和片库都在');
    ok(await js(`!document.querySelector('.scrim')`), '不用再同意一次须知');
    for (let i = 0; i < 6; i++) { c.call('lan.set', { enabled: i % 2 === 0 }).catch(() => {}); await sleep(40); } // 很快地开关：后台服务不能出错
    await sleep(3000);
    await c.call('lan.set', { enabled: false });
    ok(!!pid(), '局域网联动很快地开关几次：程序还在');
    const before = pid();
    c.call('app.relaunch').catch(() => {});
    await until(() => pid() && pid() !== before, 30000);
    await until(() => focus().includes('MainActivity'), 30000);
    await open();
    ok(await js(`!!document.querySelector('.app')`), '重启应用：自己重新打开了');
    ok(!c.errors.length, '界面没有报错' + (c.errors.length ? '：' + c.errors.slice(0, 3).join(' | ') : ''));
  } catch (e) { failed++; console.log('  ✗ 异常 ' + e.stack); await shot('出错时').catch(() => {}); }
  const bad = crashes();
  ok(!bad.length, '没有崩溃' + (bad.length ? '：\n' + bad.slice(0, 40).join('\n') : ''));
  try { fs.writeFileSync(path.join(SHOTS, 'logcat.txt'), adb(['logcat', '-d'])); } catch { /* 系统没回应 */ }
  console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
  process.exit(failed ? 1 : 0);
})();
