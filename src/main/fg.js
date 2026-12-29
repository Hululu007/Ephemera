'use strict';
// 前台优先：人点开一部片子（取详情、找片源、取播放地址）的时候，后台的活（更新片库、补博物馆资料、预存海报）先让一让，
// 等这一下忙完再接着干。后台最多等 MAX 毫秒，不会被一直压着。
const TAIL = 1200; // 前台刚忙完再留一小会儿，接下来多半还有一步（详情之后马上要取播放地址）
const MAX = 20000;
let active = 0;
let until = 0;
let timer = null;
const waiters = new Set();

function busy() { return active > 0 || Date.now() < until; }

function flush() {
  timer = null;
  if (busy()) { if (!active) arm(); return; }
  for (const w of [...waiters]) w();
}
function arm() {
  clearTimeout(timer);
  timer = setTimeout(flush, Math.max(30, until - Date.now() + 20));
  if (timer.unref) timer.unref();
}

function enter() { active++; }
function leave() { active = Math.max(0, active - 1); until = Date.now() + TAIL; if (!active) arm(); }

/** 前台的一件事：做的时候后台让路。万一这件事一直不结束（不该发生），到 max 毫秒也放行，不让后台从此停摆 */
async function run(fn, max = 90000) {
  enter();
  let left = false;
  const done = () => { if (!left) { left = true; clearTimeout(cap); leave(); } };
  const cap = setTimeout(done, max);
  if (cap.unref) cap.unref();
  try { return await fn(); } finally { done(); }
}

/** 后台干活前等一下：前台没事就马上过 */
function idle(max = MAX) {
  if (!busy()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); waiters.delete(done); resolve(); };
    const t = setTimeout(done, max);
    if (t.unref) t.unref();
    waiters.add(done);
  });
}

module.exports = { run, idle, busy, enter, leave };
