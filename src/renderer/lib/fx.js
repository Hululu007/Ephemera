// 微交互：指针高光、卡片倾斜、水波、共享元素过渡
const reduce = () => document.documentElement.classList.contains('calm');

/** 整格海报正在淡入的这段时间（见 Film.vue 的 commit）：这期间到的图直接摆上，不再各自淡入一遍——整格的淡入已经盖着了 */
export const swapClock = { until: 0 };

/** v-glow：玻璃表面跟随指针的高光（写入 --mx / --my） */
export const glow = {
  mounted(el) {
    el.classList.add('glow');
    el.__glow = (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
    };
    el.addEventListener('pointermove', el.__glow, { passive: true });
  },
  unmounted(el) { el.removeEventListener('pointermove', el.__glow); },
};

/** v-tilt：卡片随指针轻微倾斜并带高光 */
export const tilt = {
  mounted(el, binding) {
    const max = binding.value || 6;
    let raf = 0;
    el.__move = (e) => {
      // 手指划屏幕也算「指针在动」：触屏上没有倾斜这回事，不跟着算，免得滚动的时候每一帧都在量位置、改样式
      if (e.pointerType === 'touch' || reduce()) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        el.style.setProperty('--rx', `${(0.5 - py) * max}deg`);
        el.style.setProperty('--ry', `${(px - 0.5) * max}deg`);
        el.style.setProperty('--mx', `${px * 100}%`);
        el.style.setProperty('--my', `${py * 100}%`);
      });
    };
    el.__leave = () => { cancelAnimationFrame(raf); el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); };
    el.addEventListener('pointermove', el.__move, { passive: true });
    el.addEventListener('pointerleave', el.__leave);
  },
  unmounted(el) { el.removeEventListener('pointermove', el.__move); el.removeEventListener('pointerleave', el.__leave); },
};

/** 共享元素过渡：把 el 标记为 hero，在视图切换时由浏览器做形变动画 */
export function morph(el, update) {
  // 以前这里用浏览器的视图过渡把海报「变形」成播放页，但播放页的内容是陆续到的，变形经常落空，反而像卡了一下。
  // 现在统一交给页面自己的淡入、淡出（见 glass.css 的 .over-*），打开和返回都有过渡。
  update();
}

/**
 * 新旧画面交叠着换：旧的那一屏慢慢淡出去，新的同时淡进来，中间不会空掉、不会闪。
 * 用的是浏览器的「视图过渡」——先把眼下的画面拍下来，update 里把内容换好，再由浏览器把两张叠着化开。
 * el 在过渡期间带着 .vt（样式里借它给个别区域单独起名）。浏览器不支持、窗口不在前台时直接换。
 * 返回的承诺在内容换好（update 跑完、界面更新完）时兑现。
 *
 * 化的那四百来毫秒里，浏览器把整页当成一张图在摆弄，点下去点到的不是按钮，而是最外面那一层——等于这段时间什么都点不了。
 * 所以盯着：这期间只要有人点、滚、按，就把这次过渡立刻收尾（画面直接到位），再把这一下点击交还给它本来该点到的东西。
 * 任何时候点都马上算数，不用等动画演完
 */
let live = null; // 正在化的那一次
let guarded = false;
function guardInput() {
  if (guarded) return;
  guarded = true;
  const cut = () => { const t = live; if (!t) return null; live = null; try { t.skipTransition(); } catch { /* 忽略 */ } return t; };
  window.addEventListener('click', (e) => {
    if (!live || e.target !== document.documentElement) return;
    const { clientX: x, clientY: y } = e;
    const t = cut();
    e.stopPropagation();
    e.preventDefault();
    t.finished.catch(() => {}).then(() => requestAnimationFrame(() => {
      const el = document.elementFromPoint(x, y);
      // 点到的可能是图标里的一笔（SVG 没有 click() 这个方法）：一律按「在这个位置点了一下」发出去，由它往上传
      if (el && el !== document.documentElement && el !== document.body) el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y }));
    }));
  }, true);
  for (const type of ['wheel', 'touchstart', 'keydown']) window.addEventListener(type, () => { if (live) cut(); }, { capture: true, passive: true });
}
const vtCount = new WeakMap(); // 每个元素身上眼下有几次过渡在进行：连着点的时候，前一次收尾不能把后一次的记号摘掉
const mark = (el, d) => { if (!el) return; const n = (vtCount.get(el) || 0) + d; vtCount.set(el, n); el.classList.toggle('vt', n > 0); };
export function crossfade(el, update, after) {
  const plain = () => { update(); return Promise.resolve(); };
  if (!document.startViewTransition || document.hidden) return plain();
  let done = false;
  const once = async () => { if (done) return; done = true; update(); if (after) await after(); };
  let t;
  try {
    mark(el, 1);
    guardInput();
    t = document.startViewTransition(once);
  } catch { mark(el, -1); return once(); }
  live = t;
  t.finished.catch(() => {}).finally(() => { mark(el, -1); if (live === t) live = null; });
  // 万一浏览器迟迟不来叫（比如画面出不了帧），不能让内容一直不换
  const guard = new Promise((res) => setTimeout(res, 700)).then(once);
  return Promise.race([t.updateCallbackDone.catch(() => {}), guard]);
}

/** 普通视图切换的淡入过渡 */
export function swap(update) {
  if (!document.startViewTransition || reduce()) { update(); return; }
  document.startViewTransition(update).finished.catch(() => {});
}

/** 水波：按下时从指针位置荡开一圈。全局只挂一个监听 */
const RIPPLE = '.btn, .chip, .item, .seg-item, .ep, .ch, .pb, .tb, .site-btn';
export function installRipple() {
  document.addEventListener('pointerdown', (e) => {
    if (reduce() || e.button !== 0) return;
    const el = e.target.closest && e.target.closest(RIPPLE);
    if (!el || el.disabled) return;
    let box = el.querySelector(':scope > .ripples');
    if (!box) { box = document.createElement('span'); box.className = 'ripples'; el.appendChild(box); }
    const r = el.getBoundingClientRect();
    const d = Math.max(r.width, r.height) * 2.6;
    const drop = document.createElement('i');
    drop.style.cssText = `left:${e.clientX - r.left}px;top:${e.clientY - r.top}px;width:${d}px;height:${d}px`;
    box.appendChild(drop);
    drop.addEventListener('animationend', () => { drop.remove(); if (!box.childElementCount) box.remove(); });
  }, true);
}

/** 折射用的位移贴图：边缘一圈把背后的画面往里挤，中间不动。e 是边缘宽度占比（%） */
export function lensMap(channel, e, vertical) {
  const c = (v) => (channel === 'r' ? `rgb(${v},0,0)` : `rgb(0,${v},0)`);
  const stops = [[0, 255], [e * 0.3, 204], [e * 0.65, 152], [e, 128], [100 - e, 128], [100 - e * 0.65, 104], [100 - e * 0.3, 52], [100, 0]];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" preserveAspectRatio="none"><linearGradient id="g" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}">${stops.map(([o, v]) => `<stop offset="${o}%" stop-color="${c(v)}"/>`).join('')}</linearGradient><rect width="240" height="240" fill="url(#g)"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/** v-ink：让一行字落在外面那个小气泡的正中间。
 *  字在一行里坐得高还是低，各种系统、各家手机的字体不一样（中文没有往下伸的笔画，常常显得偏上），
 *  光靠上下留一样的空对不齐。这里量出这几个字实际画出来的上下边界，把它挪到正中；折成几行的不管 */
let inkCtx = null;
function centerInk(el) {
  el.style.transform = '';
  const box = el.parentElement;
  if (!box || !el.textContent.trim() || el.getClientRects().length > 1) return;
  try {
    const cs = getComputedStyle(el);
    inkCtx = inkCtx || document.createElement('canvas').getContext('2d');
    inkCtx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = inkCtx.measureText(el.textContent);
    const up = m.actualBoundingBoxAscent;
    const down = m.actualBoundingBoxDescent;
    if (!(up + down > 0)) return;
    // 基线在哪：塞一个没有大小的行内块进去，它的底边正好落在基线上
    const probe = document.createElement('span');
    probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    el.appendChild(probe);
    const base = probe.getBoundingClientRect().bottom;
    el.removeChild(probe);
    const r = box.getBoundingClientRect();
    const shift = r.top + r.height / 2 - (base + (down - up) / 2);
    if (Math.abs(shift) < 8) el.style.transform = `translateY(${Math.round(shift * 2) / 2}px)`;
  } catch { /* 量不了就按原样摆 */ }
}
export const ink = {
  mounted(el) { el.style.display = 'inline-block'; centerInk(el); },
  updated(el) { centerInk(el); },
};


/**
 * v-pill：一排可选的小标签（类型、地区、年份）里，选中的那块底色从原来那个滑到新点的那个上。
 * 走法和顶上「影视 / 历史 / 源管理」的滑块一样（Seg.vue）：往哪边去哪边的边先到，后面那条边慢慢跟上，先拉长再收拢。
 * 标签会折行，所以除了左右两条边，上边和高度也跟着走
 */
export const pill = {
  mounted(el) {
    // 滑块是一块实心的强调色，盖在标签上面；它里面装着这一排标签的一份影子（字是反过来的颜色），影子待在原地不动。
    // 滑块滑到哪儿，哪儿就透出影子上的字——底下的字始终是平常的颜色，滑块里的字始终是反色，
    // 所以滑块经过别的标签、落到新标签上的整个过程里，每个字都看得清（以前字是「一点就换色」，滑块还没到，字先和底色糊在一起了）
    const p = document.createElement('i');
    p.className = 'chip-pill';
    p.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('div');
    inner.className = [...el.classList].filter((c) => c !== 'has-pill').join(' ') + ' chip-shadow';
    for (const a of el.attributes) if (a.name.startsWith('data-v-')) inner.setAttribute(a.name, '');
    p.appendChild(inner);
    // 放在最后面：页面里按顺序找标签、找输入框的时候，先找到的永远是真的那些，不是影子
    el.appendChild(p);
    el.classList.add('has-pill');
    let lastLeft = 0; let lastTop = 0; let lastWide = 0; let shown = false; let raf = 0;
    const place = (jump) => {
      raf = 0;
      const on = el.querySelector(':scope > .chip.on');
      if (!on) { p.style.opacity = '0'; shown = false; return; }
      // 标签照原样拓一份；不是标签的（年份那一排末尾的输入框）只留一个同样大小的空位，不拓里面的东西
      inner.replaceChildren(...[...el.children].filter((c) => c !== p).map((c) => {
        if (c.classList.contains('chip')) return c.cloneNode(true);
        const gap = document.createElement('span');
        gap.style.cssText = `flex:none;display:inline-block;width:${c.offsetWidth}px;height:${c.offsetHeight}px`;
        return gap;
      }));
      inner.style.width = Math.max(el.scrollWidth, el.clientWidth) + 'px';
      const left = on.offsetLeft; const top = on.offsetTop;
      // 五个时长依次对应 left、right、top、height、opacity
      let d;
      // 这一排自己的宽度变了（换了类型以后标签换了一批、版式跟着变）：滑块右边那条边是照着这一排的宽度算的，
      // 宽度一变它的数就变，要是照常「滑」过去，滑块会被拉成长长的一条再缩回来。这种时候直接摆到位
      const wide = el.clientWidth;
      if (!wide || !on.offsetWidth) return;
      if (!shown || jump === true || wide !== lastWide) d = [0, 0, 0, 0, 320];
      else if (top !== lastTop) d = [380, 380, 380, 380, 320];
      // 后面那条边只比前面慢一点（440 对 320）：还是先拉长一下再收拢，但不拖一条长尾巴
      else d = left >= lastLeft ? [440, 320, 320, 320, 320] : [320, 440, 320, 320, 320];
      p.style.transitionDuration = d.map((x) => x + 'ms').join(', ');
      // 影子往反方向挪同样的距离、用同样的时长，正好抵掉滑块的移动：看上去它没动
      inner.style.transitionDuration = `${d[0]}ms, ${d[2]}ms`;
      lastLeft = left; lastTop = top; lastWide = wide;
      p.style.left = left + 'px';
      p.style.right = (el.clientWidth - left - on.offsetWidth) + 'px';
      p.style.top = top + 'px';
      p.style.height = on.offsetHeight + 'px';
      inner.style.left = -left + 'px';
      inner.style.top = -top + 'px';
      p.style.opacity = '1';
      shown = true;
    };
    const later = () => { if (!raf) raf = requestAnimationFrame(place); };
    el.__pillMo = new MutationObserver((ms) => { if (ms.some((m) => !p.contains(m.target))) later(); });
    el.__pillMo.observe(el, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true, characterData: true });
    // 窗口变宽变窄、标签重新折行：直接摆到位，不滑
    el.__pillRo = new ResizeObserver(() => place(true));
    el.__pillRo.observe(el);
    place(true);
  },
  unmounted(el) { if (el.__pillMo) el.__pillMo.disconnect(); if (el.__pillRo) el.__pillRo.disconnect(); },
};
