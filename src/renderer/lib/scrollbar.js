// 整页滚动条：浮在内容上面，不占地方。
// 系统自带的滚动条要在页面右边让出一条 10px 的槽，铺满整屏的大图、背景到那儿就断了，露出一条空隙。
// 这里把整页（.page / .overlay）自带的滚动条藏起来，换成一根浮在右边的细条：滚动时、指针靠近右边时才出现，可以拖。
// 页面里面的小滚动区（弹窗、列表）照旧用自带的。

// .page-scroll：整页本身不滚、里面另有一块整页高的滚动区（设置页右边那一栏），滚动条跟着它
const SCROLLERS = '.overlay, .stage .page, .stage .page-scroll';
const EDGE = 16; // 指针离右边这么近就把滚动条亮出来
const MIN = 36; // 滑块最短
const PAD = 4; // 上下各留一点

let bar = null;
let thumb = null;
let el = null; // 眼下跟着的那个整页
let hideTimer = 0;
let raf = 0;
let drag = null;
let near = false;

/** 眼下在最上面的那个整页：播放、搜索这些盖在上面的优先 */
function current() {
  const list = document.querySelectorAll(SCROLLERS);
  for (let i = list.length - 1; i >= 0; i--) {
    const x = list[i];
    if (x.classList.contains('overlay') && x.offsetParent !== null) return x;
  }
  const page = document.querySelector('.stage .page');
  return (page && page.querySelector('.page-scroll')) || page;
}

function geometry() {
  if (!el || !el.isConnected) return null;
  const { scrollHeight: sh, clientHeight: ch, scrollTop: st } = el;
  if (sh <= ch + 1) return null;
  const r = el.getBoundingClientRect();
  const track = r.height - PAD * 2;
  const h = Math.max(MIN, Math.round((ch / sh) * track));
  const top = r.top + PAD + Math.round((st / (sh - ch)) * (track - h));
  return { top, h, track, r, sh, ch };
}

function paint() {
  raf = 0;
  const g = geometry();
  if (!g) { bar.classList.remove('on', 'show'); return; }
  bar.classList.add('on');
  bar.style.top = g.r.top + 'px';
  bar.style.height = g.r.height + 'px';
  bar.style.right = Math.max(0, window.innerWidth - g.r.right) + 'px';
  thumb.style.transform = `translateY(${g.top - g.r.top}px)`;
  thumb.style.height = g.h + 'px';
}
const schedule = () => { if (!raf) raf = requestAnimationFrame(paint); };

function show(stay) {
  bar.classList.add('show');
  clearTimeout(hideTimer);
  if (!stay) hideTimer = setTimeout(() => { if (!drag && !near) bar.classList.remove('show'); }, 1100);
}

function follow(next) {
  if (next === el) return;
  el = next;
  schedule();
}

function onScroll(e) {
  const t = e.target;
  if (!(t instanceof Element) || !t.matches(SCROLLERS)) return;
  follow(t);
  schedule();
  show();
}

function onMove(e) {
  if (drag) return;
  // 整页的滚动条贴着窗口右边。指针不在右边那一条附近就什么都不用量：
  // 量一次要逼着浏览器当场把排版算完，鼠标每动一下都量一次，白白拖慢别的动画
  if (!near && e.clientX < window.innerWidth - EDGE - 40) return;
  const g = el && el.isConnected ? geometry() : (follow(current()), geometry());
  const was = near;
  near = !!g && e.clientX >= g.r.right - EDGE && e.clientX <= g.r.right && e.clientY >= g.r.top && e.clientY <= g.r.bottom;
  if (near) show(true);
  else if (was) show();
}

function onDown(e) {
  if (e.button !== 0 || !el) return;
  const g = geometry();
  if (!g) return;
  e.preventDefault();
  e.stopPropagation();
  const onThumb = e.target === thumb;
  // 点在槽上：滑块中间跳到点的位置，然后接着拖
  if (!onThumb) {
    const want = (e.clientY - g.r.top - PAD - g.h / 2) / (g.track - g.h);
    el.scrollTo({ top: Math.max(0, Math.min(1, want)) * (g.sh - g.ch), behavior: 'instant' });
  }
  drag = { y: e.clientY, st: el.scrollTop, ratio: (g.sh - g.ch) / Math.max(1, g.track - g.h) };
  bar.classList.add('drag');
  show(true);
  thumb.setPointerCapture?.(e.pointerId);
}

function onDrag(e) {
  if (!drag || !el) return;
  el.scrollTo({ top: drag.st + (e.clientY - drag.y) * drag.ratio, behavior: 'instant' });
}

function onUp() {
  if (!drag) return;
  drag = null;
  bar.classList.remove('drag');
  show();
}

export function installScrollbar() {
  if (bar) return;
  bar = document.createElement('div');
  bar.className = 'vbar';
  bar.setAttribute('aria-hidden', 'true');
  thumb = document.createElement('i');
  bar.appendChild(thumb);
  document.body.appendChild(bar);
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  document.addEventListener('pointermove', onMove, { passive: true });
  bar.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onDrag, { passive: true });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('resize', schedule);
  // 换页、打开或关掉播放页：重新看一眼跟哪个页面。只看这两层的增减，不盯整棵树（弹幕、卡片这些变化和它无关）。
  // 内容变长变短不用盯：滑块只在滚动、指针靠近时才露出来，那时会重新量
  const mo = new MutationObserver(() => { follow(current()); schedule(); });
  for (const box of [document.querySelector('.app'), document.querySelector('.stage')]) if (box) mo.observe(box, { childList: true });
  follow(current());
}
