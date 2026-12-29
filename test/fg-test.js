'use strict';
// 前台优先：前台忙的时候后台等着，忙完马上放行；后台最多等到上限
const fg = require('../src/main/fg');
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// fg 里的定时器都不拦着进程退出（unref），测试自己得撑住，不然等到一半进程就悄悄结束了
const alive = setInterval(() => {}, 1000);
let finished = false;
process.on('exit', (code) => { if (!finished && !code) { console.log('  ✗ 测试没跑完就结束了'); process.exitCode = 1; } });
(async () => {
  let t = Date.now();
  await fg.idle();
  ok(Date.now() - t < 30, '前台没事：后台不用等');
  const job = fg.run(() => sleep(400));
  t = Date.now();
  await fg.idle();
  const waited = Date.now() - t;
  await job;
  ok(waited >= 400 + 1000 && waited < 2600, `前台在忙：后台等它忙完再多让一小会儿（等了 ${waited} 毫秒）`);
  fg.enter();
  t = Date.now();
  await fg.idle(300);
  ok(Date.now() - t >= 280 && Date.now() - t < 700, '前台一直不结束：后台等到上限就接着干，不会被压死');
  fg.leave();
  fg.run(() => new Promise(() => {}), 300); // 一直不结束的前台任务
  await sleep(300 + 1400);
  ok(!fg.busy(), '前台任务卡死不结束：到时限自动放行');
  await fg.run(async () => { throw new Error('x'); }).catch(() => {});
  await sleep(1400);
  ok(!fg.busy(), '前台出错也会放行');
  finished = true;
  clearInterval(alive);
  console.log(failed ? '失败 ' + failed : '全部通过');
  process.exit(failed ? 1 : 0);
})();
