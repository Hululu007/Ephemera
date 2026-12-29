// 进场的淡入只演一层。
//
// 一页放进来时，页面自己在淡入；它里面的大图、榜单、每一张海报也各自带着同样的淡入（它们单独换的时候要用）。
// 一起放进来的话就叠在一块了：页面淡到一半、里面那块也淡到一半，海报就只有四分之一，还各自往上挪一截——
// 越往里的东西出来得越慢、挪得越远，看着拖泥带水。
// 所以：谁是最外面那个带着淡入进来的，就只演它那一层；它里面的跟着它一起出来。
//
// 切栏目的那一页（.view-in）靠样式就够了：它里面带淡入的东西，动画的起点被往前拨了十秒（--enter-delay），
// 一建出来就是演完的样子，不花任何工夫（见 glass.css）。页面演完、摘掉 .view-in 的那一刻，
// 中途才到的少数几个会被拨回去重演，这里把它们直接收尾。
// 别的情况（页面里换一块内容、播放页和窗口正浮上来时里面的东西）个数少，在放进来的那一刻逐个收尾。
// 收尾分两步：先把这一批该收尾的全找出来，再一起收——找一个收一个的话，每收一个浏览器都得把样式重算一遍。

const NAMES = new Set(['viewfade', 'viewrise']);
// 自己带着进场淡入的东西（样式见 glass.css）
const SELF = '.fade-in, .vcard, .empty';
// 正在进场的外层：正浮上来的播放页和窗口
const OUTER = '.over-enter-active, .sheet-enter-active';

const entering = (el) => !!el.getAnimations && el.getAnimations().some((a) => NAMES.has(a.animationName) && a.playState === 'running');
/** el 里面（self 为真时连它自己）带着的进场淡入 */
function collect(el, self, out) {
  if (!el.getAnimations) return;
  for (const a of el.getAnimations({ subtree: true })) {
    const t = a.effect && a.effect.target;
    if (t && NAMES.has(a.animationName) && (self || t !== el)) out.push(a);
  }
}
function finishList(list) { for (const a of list) { try { a.finish(); } catch { /* 忽略 */ } } }

/** el 和它里面带着的进场淡入全部直接算演完（整屏交叠着换的时候用：画面已经在化开了，里面不再各演各的） */
export const finishAll = (el) => { const out = []; collect(el, true, out); finishList(out); };
/** el 自己正在淡入：里面的不再各演各的 */
export const finishInside = (el) => { const out = []; collect(el, false, out); finishList(out); };

/** 外面有没有哪一层正在进场 */
function inside(el, memo) {
  let p = el.parentElement;
  if (!p) return false;
  if (p.closest(OUTER)) return true;
  p = p.closest('.fade-in');
  if (!p) return false;
  if (!memo.has(p)) memo.set(p, entering(p));
  return memo.get(p);
}

/** 这一批刚放进页面的节点：理一遍谁演、谁不演 */
export function settle(nodes) {
  const memo = new Map();
  const todo = [];
  for (const n of nodes) {
    if (n.nodeType !== 1 || !n.isConnected) continue;
    // 正在进场的那一页里面的：样式已经管了
    if (n.closest('.view-in')) continue;
    if (n.matches(SELF)) {
      // 外面正在进场：自己和里面的都不单演；不然只演自己这一层（里面没有带淡入的就什么都不用做）
      if (inside(n, memo)) collect(n, true, todo);
      else if (n.querySelector(SELF)) collect(n, false, todo);
      continue;
    }
    // 自己不带淡入的一块里面可能包着带淡入的：最外面的演，里面的不演
    const list = n.querySelectorAll ? n.querySelectorAll(SELF) : [];
    if (!list.length) continue;
    if (inside(n, memo) || n.matches(OUTER)) { collect(n, true, todo); continue; }
    const done = new Set();
    for (const x of list) {
      if (done.has(x)) continue;
      const inner = x.querySelectorAll(SELF);
      if (!inner.length) continue;
      collect(x, false, todo);
      for (const y of inner) done.add(y);
    }
  }
  finishList(todo);
}

/** 盯着整个界面里新放进来的节点。切栏目时页面的根节点在这里加上淡入（放进来的那一刻才开始，所以和它出现的时间正好对上） */
export function watchEnter(app, stage) {
  const seen = new WeakSet();
  const mo = new MutationObserver((ms) => {
    const added = [];
    for (const m of ms) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        // 整屏正交叠着化过去（lib/fx.js 的 crossfade）：画面已经在化开了，这一页不用再自己淡入
        if (m.target === stage && document.documentElement.classList.contains('vt')) continue;
        if (m.target === stage) {
          n.classList.add('view-in');
          // 留着的页面每回切回来都是同一个节点：收尾的监听只挂一次，不然切一回多挂一个
          if (!seen.has(n)) {
            seen.add(n);
            n.addEventListener('animationend', (e) => {
              if (e.target !== n || e.animationName !== 'viewrise') return;
              n.classList.remove('view-in');
              finishInside(n);
            });
          }
          continue;
        }
        added.push(n);
      }
    }
    if (added.length) settle(added);
  });
  mo.observe(app, { childList: true, subtree: true });
  return () => mo.disconnect();
}
