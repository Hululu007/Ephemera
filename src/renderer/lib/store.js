// 全局状态与主进程接口
import { nextTick, reactive, watch } from 'vue';
import { crossfade } from './fx.js';
import { finishAll } from './enter.js';

// 在手机、平板的浏览器里（局域网访问）没有桌面程序给的那套接口，改走电脑上开的网络接口：
// 请求用 POST /api/<名字>，事件用一条一直连着的推送通道
function webBridge() {
  const subs = new Map(); // 频道 → 一组回调
  let es = null;
  const listen = (ch) => {
    if (!es) return;
    es.addEventListener(ch, (e) => { let d = null; try { d = JSON.parse(e.data); } catch { return; } for (const cb of subs.get(ch) || []) cb(d); });
  };
  const open = () => {
    if (es || !window.EventSource) return;
    es = new EventSource('/events');
    es.onopen = () => { state.offline = false; };
    es.onerror = () => {
      state.offline = true;
      // 连不上时浏览器会自己接着试；但要是被电脑那边拒绝了（校验码换过了），它就不再试了：这时问一句，该回校验码页就回去
      if (es && es.readyState === 2) { es = null; setTimeout(check, 1200); }
    };
    for (const ch of subs.keys()) listen(ch);
  };
  const check = async () => {
    try {
      const r = await fetch('/api/catalog.stats', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JZ': '1' }, body: '[]', credentials: 'same-origin' });
      if (r.status === 401) { location.replace('/login'); return; }
    } catch { /* 电脑那边还没起来，接着试 */ }
    open();
    if (!es) setTimeout(check, 3000);
  };
  return {
    platform: 'web',
    async invoke(name, ...args) {
      let r;
      try {
        r = await fetch('/api/' + encodeURIComponent(name), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JZ': '1' }, body: JSON.stringify(args), credentials: 'same-origin' });
      } catch { throw new Error('连不上电脑上的播放器，看看电脑是不是关了或者休眠了'); }
      if (r.status === 401) { location.replace('/login'); throw new Error('需要重新输入校验码'); }
      const d = await r.json().catch(() => null);
      if (!d || !d.ok) throw new Error((d && d.error) || `电脑端没有回应（${r.status}）`);
      return d.data;
    },
    on(ch, cb) {
      if (!subs.has(ch)) { subs.set(ch, new Set()); listen(ch); }
      subs.get(ch).add(cb);
      open();
      return () => subs.get(ch).delete(cb);
    },
  };
}
const bridge = window.ephemera || webBridge();
export const platform = bridge.platform;
/** 是不是在浏览器里（局域网访问）：这时只有影视、搜索、播放、历史和收藏，其余的留在电脑上 */
export const isWeb = platform === 'web';
/** 手机版（安卓、iPhone）：主程序就在这台手机里，功能和电脑版一样；没有窗口、托盘这些，返回要自己接 */
export const isMobile = platform === 'android' || platform === 'ios';
/** 说到「这台机器」时怎么称呼 */
export const HERE = isMobile ? '这台设备' : '电脑';

export const state = reactive({
  view: 'film',
  overlay: null, // { type: 'play', siteKey, vodId, name, pic } | { type: 'search', wd }
  lib: { sites: [], parses: [], lives: [], groups: [], stats: {}, homeSite: '', parseName: '' },
  settings: {},
  dark: true,
  toasts: [],
  downloads: [],
  tint: '', // 播放页的海报
  ambient: '', // 首页大图当前那张海报
  heroTop: false,
  full: null, // 正在全屏的播放器：全屏时只看得见它里面的东西，菜单、弹窗、提示都要放到它里面
  dropFiles: null, // 拖进窗口的文件路径，交给源管理页处理
  addOpen: false, // 打开「添加源」窗口
  ready: false,
  offline: false, // 浏览器里：和电脑的连接断了
});

export function call(name, ...args) {
  // 去掉响应式代理，保证能通过 IPC 传递
  return bridge.invoke(name, ...args.map((a) => (a && typeof a === 'object' ? JSON.parse(JSON.stringify(a)) : a)));
}
export const on = (ch, cb) => bridge.on(ch, cb);
export const errMsg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'api': (Error: )?/, '');

let tid = 0;
export function toast(msg, type = 'info', ms = 3000) {
  const id = ++tid;
  state.toasts.push({ id, msg: String(msg), type });
  setTimeout(() => { const i = state.toasts.findIndex((t) => t.id === id); if (i >= 0) state.toasts.splice(i, 1); }, ms);
}

// 浏览器里：音量这类只跟这台设备有关的，记在这台设备上，不去改电脑的
const LOCAL_KEYS = ['volume'];
function localSettings() { try { return JSON.parse(localStorage.getItem('jz.local') || '{}') || {}; } catch { return {}; } }
const withLocal = (s) => (isWeb ? Object.assign({}, s, localSettings()) : s);

export async function refresh() {
  const [lib, settings] = await Promise.all([call('lib.summary'), call('settings.get')]);
  state.lib = lib;
  state.settings = withLocal(settings);
}

export async function setSetting(patch) {
  if (isWeb) {
    const mine = {};
    for (const k of LOCAL_KEYS) if (patch && patch[k] !== undefined) mine[k] = patch[k];
    if (Object.keys(mine).length) { try { localStorage.setItem('jz.local', JSON.stringify(Object.assign(localSettings(), mine))); } catch { /* 存不了就算了 */ } }
    if (Object.keys(patch || {}).every((k) => LOCAL_KEYS.includes(k))) { Object.assign(state.settings, mine); return; }
  }
  state.settings = withLocal(await call('settings.set', patch));
}

export const siteOf = (key) => state.lib.sites.find((s) => s.key === key);
export const siteName = (key) => (key === 'push_agent' ? '链接播放' : (siteOf(key) || {}).name || key);
export const KIND = { cms: 'CMS', remote: 'T4', catvod: 'CatVod', drpy0: 'drpy', js: 'JS', py: 'PY', xbpq: 'XBPQ', xyq: 'XYQ', appys: 'AppYs', appget: 'AppGet', appqi: 'AppQi', appfox: 'AppFox', jar: 'JAR', unknown: '?' };

// 点开一部片子、从片子里返回：新旧两屏交叠着化过去——旧的淡出、新的同时淡入，中间不会空掉。
// 用的是浏览器的视图过渡（lib/fx.js 的 crossfade）；化的过程里新一屏里面的东西不再各自淡入一遍
function flip(change) {
  // 影视页换内容时叠着的那张旧画面（Film.vue 的 commit）还没化完就点开了片子：直接撤掉，不带着它进下一段过渡
  for (const g of document.querySelectorAll('.grid-ghost')) g.remove();
  for (const g of document.querySelectorAll('.film .grid')) g.style.opacity = '';
  return crossfade(document.documentElement, change, async () => { await nextTick(); const app = document.querySelector('.app'); if (app) finishAll(app); });
}
// 打开一部片子。知道是哪个源的哪一条（历史、收藏、链接播放）就直接播它；只知道片名的先去找片源
export function openPlay(siteKey, vodId, name, pic, extra) {
  const o = Object.assign({ type: 'play', siteKey, vodId, name, pic, t: Date.now() }, extra || {});
  flip(() => { state.overlay = o; });
}
export function openTitle(v, extra) {
  const o = Object.assign({ type: 'play', siteKey: '', vodId: '', id: v.id || '', name: v.vod_name || v.name || '', pic: v.pic || '', year: v.vod_year || '', kind: v.type || '', refs: v.refs || null, t: Date.now() }, extra || {});
  flip(() => { state.overlay = o; });
}
export function openSearch(wd) {
  state.overlay = { type: 'search', wd: wd || '', t: Date.now() };
}
const shut = () => { state.overlay = null; state.tint = ''; };
// 只有「点开一部片子」和「从片子里返回」是交叠着化过去的；搜索结果、切栏目照各自原来的样子
export function closeOverlay() { if (!state.overlay) return; if (state.overlay.type === 'play') flip(shut); else shut(); }
/** 切到某个栏目（顺手关掉盖在上面的播放页、搜索结果）：直接换，新的一页自己淡入（App.vue / lib/enter.js） */
export function switchView(v) { shut(); state.view = v; }

// 手机上的返回：页面里有能往回退一步的地方（打开的文件夹、展开的一层），在这里登记；fn 退了就返回 true
const backs = [];
export function onBack(fn) { backs.push(fn); return () => { const i = backs.indexOf(fn); if (i >= 0) backs.splice(i, 1); }; }
export const goBack = () => backs.slice().reverse().some((fn) => fn());

// 主题：auto 跟随系统。强调色留空时是中性的（深色用白、浅色用黑）
const mq = window.matchMedia('(prefers-color-scheme: dark)');
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}
export function applyTheme() {
  const t = state.settings.theme || 'auto';
  state.dark = t === 'dark' || (t === 'auto' && mq.matches);
  const el = document.documentElement;
  el.dataset.theme = state.dark ? 'dark' : 'light';
  // 玻璃边缘的折射一直开着。它靠 SVG 滤镜，手机浏览器大多不支持，iPhone 的网页引擎也不支持：这两处用普通毛玻璃
  el.classList.toggle('no-lens', isWeb || platform === 'ios');
  el.classList.toggle('web', isWeb);
  el.classList.toggle('mobile', isMobile);
  el.classList.remove('calm'); // 「减少动效」这个开关已经没有了，动效一直都在
  const accent = /^#[0-9a-f]{6}$/i.test(state.settings.accent || '') ? state.settings.accent : '';
  for (const [k, v] of [['--accent', accent], ['--on-accent', accent && (luminance(accent) > 0.6 ? '#000' : '#fff')], ['--play', accent], ['--on-play', accent && (luminance(accent) > 0.6 ? '#000' : '#fff')]]) {
    if (v) el.style.setProperty(k, v); else el.style.removeProperty(k);
  }
}
mq.addEventListener('change', applyTheme);
// 浏览器里、手机版：源的清单和设置跟着页面一起发过来了，界面一起来就有，不用先对着空页面等一个来回
if (isWeb || isMobile) {
  try {
    const el = document.getElementById('jz-boot');
    const boot = el ? JSON.parse(el.textContent) : null;
    if (boot && boot.lib && boot.settings) { state.lib = boot.lib; state.settings = withLocal(boot.settings); state.ready = true; applyTheme(); }
  } catch { /* 没带就等界面自己去取 */ }
}
watch(() => [state.settings.theme, state.settings.accent], applyTheme);

export const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0');
};
