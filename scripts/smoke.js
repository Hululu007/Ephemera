'use strict';
// 启动打包后的程序，确认界面能加载、数据写在预期的目录，并截图。
// 用法：node scripts/smoke.js <程序路径> <数据目录> <截图路径> [附加参数…]
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const [exe, dataDir, shot, ...extra] = process.argv.slice(2);
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let log = '';
  let exited = null;
  const child = spawn(path.resolve(exe), [`--remote-debugging-port=${PORT}`, ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.on('error', (e) => { exited = e.message; });
  child.on('exit', (code, sig) => { exited = `退出码 ${code === null ? sig : code}`; });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log = (log + d).slice(-4000); });
  try {
    let page = null;
    for (let i = 0; i < 90 && !page; i++) {
      if (exited) throw new Error('程序提前退出：' + exited);
      await sleep(1000);
      try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page' && /^file:/.test(x.url)); } catch { /* 还没起来 */ }
    }
    if (!page) throw new Error('90 秒内没有打开窗口');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('连不上页面')); });
    let id = 0;
    const wait = new Map();
    ws.onmessage = (m) => { const r = JSON.parse(m.data); if (wait.has(r.id)) { wait.get(r.id)(r.result); wait.delete(r.id); } };
    const cdp = (method, params) => new Promise((res, rej) => { const n = ++id; wait.set(n, res); setTimeout(() => rej(new Error(method + ' 超时')), 20000).unref(); ws.send(JSON.stringify({ id: n, method, params })); });
    const js = async (expression) => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    let text = '';
    for (let i = 0; i < 30 && text.length < 20; i++) { await sleep(1000); text = String(await js('document.body.innerText') || ''); }
    if (text.length < 20) throw new Error('界面没有内容');
    const info = await js(`window.ephemera.invoke('app.info').then((r) => JSON.stringify(r))`);
    await sleep(3000);
    fs.mkdirSync(path.dirname(path.resolve(shot)), { recursive: true });
    fs.writeFileSync(shot, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    console.log('程序信息：' + info);
    console.log('界面文字：' + text.replace(/\s+/g, ' ').slice(0, 120));
    if (!fs.existsSync(path.join(dataDir, 'cache'))) throw new Error('数据没有写到 ' + dataDir);
    if (exited) throw new Error('程序提前退出：' + exited);
    console.log('启动检查通过');
    child.kill();
    process.exit(0);
  } catch (e) {
    console.error('启动检查失败：' + e.message + '\n' + log);
    child.kill();
    process.exit(1);
  }
})();
