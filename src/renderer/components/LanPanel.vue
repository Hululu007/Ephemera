<template>
  <Sheet :open="open" bare quick :width="340" @close="$emit('close')">
    <div class="lan">
      <!-- 最上面一行：开关在正中间，关闭键在右边；左边空出同样宽的一格，开关才是真的居中 -->
      <div class="lan-top">
        <span></span>
        <label class="lan-switch"><span>开启局域网联动</span><Sw :model-value="st.enabled" @change="toggle" /></label>
        <button class="btn icon sm ghost lan-close" @click="$emit('close')"><Icon name="close" /></button>
      </div>

      <!-- 打开以后才有的那一块：点了开关，窗口顺着长出来、里面的东西淡入；关掉时照原样收回去。和别处换界面是同一个快慢 -->
      <div class="lan-more" :class="{ open: !!mode }">
        <div class="lan-clip">
          <div class="lan-inner">
            <span v-if="kept === 'wait'" class="spinner"></span>
            <template v-else-if="kept === 'on'">
              <div v-if="!on.urls.length" class="lan-warn">{{ isMobile ? '没有连上 Wi-Fi' : '这台电脑没有连上局域网' }}</div>
              <template v-else>
                <!-- 二维码：码点是连成一片的圆角，颜色跟着主题走（深色主题是亮点，浅色主题是暗点），直接画在窗口上，不另外垫底 -->
                <div class="lan-qr" role="img" aria-label="二维码">
                  <svg v-if="qr" :viewBox="qr.box"><path :d="qr.dots" /><path :d="qr.eyes" fill-rule="evenodd" /></svg>
                  <span v-else class="spinner"></span>
                </div>
                <!-- 地址和校验码都是点一下就复制；鼠标放上去只是亮一下，不弹任何字 -->
                <button class="lan-copy lan-url" @click="copy(cur.url)">{{ cur.url }}</button>
                <div v-if="on.urls.length > 1" class="lan-alts">
                  <span v-for="(u, i) in on.urls" :key="u.address" class="chip" :class="{ on: i === pick }" @click="pick = i">{{ u.address }}</span>
                </div>
                <!-- 校验码每次打开联动都会自动换一个 -->
                <div class="lan-code"><span class="cap">校验码</span><button class="lan-copy lan-digits" @click="copy(on.password)">{{ on.password }}</button></div>
                <div v-if="on.devices" class="lan-linked">{{ on.devices }} 台设备已连接</div>
              </template>
            </template>
            <div v-else-if="kept === 'err'" class="lan-warn">没能打开：{{ st.error }}</div>
            <div v-else-if="kept === 'noui'" class="lan-warn">界面文件还没生成</div>
          </div>
        </div>
      </div>
    </div>
  </Sheet>
</template>

<script setup>
// 局域网联动：开关、二维码、地址、校验码
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { call, on as listen, toast, errMsg, isMobile } from '../lib/store.js';
import Icon from './Icon.vue';
import Sheet from './Sheet.vue';
import Sw from './Sw.vue';

const props = defineProps({ open: Boolean });
const emit = defineEmits(['close', 'state']);
const st = reactive({ enabled: false, running: false, port: 0, password: '', error: '', ui: true, urls: [], devices: 0 });
const busy = ref(false);
const slow = ref(false); // 打开得比平常慢：这时才转圈，平常一点就开，不用闪一下圈
const pick = ref(0);
const qr = ref(null);
// 开着的时候看现在的状态；刚关掉、窗口还在往回收的那一小会儿，里面的东西照着关掉之前的样子留着
const last = ref(null);
const on = computed(() => (st.running ? st : last.value || st));
const cur = computed(() => on.value.urls[Math.min(pick.value, on.value.urls.length - 1)] || { url: '', qr: '' });
// 开关下面该摆什么：转圈（开得慢的时候）、二维码那一套、出错的说明，或者什么都没有
const mode = computed(() => (st.running ? 'on' : busy.value && slow.value ? 'wait' : busy.value ? '' : st.error ? 'err' : st.enabled && !st.ui ? 'noui' : ''));
const kept = ref('');
// 收起的动画要多久（毫秒）：取样式里那两个时长里长的那个。写的可能是 560ms，打包压缩以后会变成 .56s，两种都要认
const ms = (name, def) => { const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); const n = parseFloat(v); return !(n > 0) ? def : /ms$/.test(v) ? n : n * 1000; };
const VIEW = () => Math.max(ms('--t-view', 380), ms('--t-rise', 560));
let off = null;
let seq = 0;
let keepTimer = 0;
let slowTimer = 0;

function take(s) {
  if (!s) return;
  Object.assign(st, s);
  if (s.running) last.value = JSON.parse(JSON.stringify(s));
  emit('state', s);
}
async function load() { try { take(await call('lan.state')); } catch (e) { toast(errMsg(e), 'error'); } }
async function toggle(v) {
  busy.value = true;
  slow.value = false;
  clearTimeout(slowTimer);
  slowTimer = setTimeout(() => { slow.value = true; }, 350);
  try { take(await call('lan.set', { enabled: v })); } catch (e) { toast(errMsg(e), 'error'); }
  clearTimeout(slowTimer);
  busy.value = false;
}
async function copy(text) { if (!text) return; try { await call('app.copy', text); toast('已复制', 'ok'); } catch (e) { toast(errMsg(e), 'error'); } }

/** 把二维码画成连成一片的圆角：挨着的码点连起来，只有露在外面的角才磨圆；三个定位角画成圆角的方框套圆角的方块 */
function draw(m) {
  const n = m.size;
  const eye = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const dot = (r, c) => r >= 0 && c >= 0 && r < n && c < n && !eye(r, c) && !!m.get(r, c);
  const R = 0.5;
  let dots = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!dot(r, c)) continue;
      const t = dot(r - 1, c);
      const b = dot(r + 1, c);
      const l = dot(r, c - 1);
      const g = dot(r, c + 1);
      const tl = !t && !l ? R : 0;
      const tr = !t && !g ? R : 0;
      const br = !b && !g ? R : 0;
      const bl = !b && !l ? R : 0;
      dots += `M${c + tl} ${r}H${c + 1 - tr}${tr ? `a${R} ${R} 0 0 1 ${R} ${R}` : ''}V${r + 1 - br}${br ? `a${R} ${R} 0 0 1 ${-R} ${R}` : ''}H${c + bl}${bl ? `a${R} ${R} 0 0 1 ${-R} ${-R}` : ''}V${r + tl}${tl ? `a${R} ${R} 0 0 1 ${R} ${-R}` : ''}Z`;
    }
  }
  const box = (x, y, w, k) => `M${x + k} ${y}h${w - 2 * k}a${k} ${k} 0 0 1 ${k} ${k}v${w - 2 * k}a${k} ${k} 0 0 1 ${-k} ${k}h${-(w - 2 * k)}a${k} ${k} 0 0 1 ${-k} ${-k}v${-(w - 2 * k)}a${k} ${k} 0 0 1 ${k} ${-k}Z`;
  let eyes = '';
  for (const [y, x] of [[0, 0], [0, n - 7], [n - 7, 0]]) eyes += box(x, y, 7, 2.2) + box(x + 1, y + 1, 5, 1.4) + box(x + 2, y + 2, 3, 1);
  return { box: `-1 -1 ${n + 2} ${n + 2}`, dots, eyes };
}

// 二维码里带着校验码：扫了直接进，不用再输。关掉以后窗口还在往回收，先不清，等收完了一起撤
watch(() => cur.value.qr, async (text) => {
  const n = ++seq;
  if (!text) return;
  try {
    const QRCode = (await import('qrcode')).default;
    const code = QRCode.create(text, { errorCorrectionLevel: 'Q' });
    if (n === seq) qr.value = draw(code.modules);
  } catch { if (n === seq) qr.value = null; }
}, { immediate: true });
// 要摆的东西变了：有东西就马上换上；没东西了（关掉了）先留着，等收起的动画演完再撤
watch(mode, (m) => {
  clearTimeout(keepTimer);
  if (m) { kept.value = m; return; }
  keepTimer = setTimeout(() => { kept.value = ''; last.value = null; qr.value = null; }, VIEW() + 40);
}, { immediate: true });
watch(() => props.open, (v) => { if (v) { pick.value = 0; load(); } });

onMounted(() => { load(); off = listen('lan:changed', take); });
onBeforeUnmount(() => { if (off) off(); clearTimeout(keepTimer); clearTimeout(slowTimer); });
</script>

<style scoped>
/* 整个窗口居中排：开关、二维码、地址、校验码，从上到下一条线。不用负的外边距去挤位置（会被窗口的边裁掉） */
.lan { display: flex; flex-direction: column; align-items: center; text-align: center; }
.lan-top { align-self: stretch; display: grid; grid-template-columns: 28px 1fr 28px; align-items: center; min-height: 32px; }
.lan-switch { justify-self: center; display: inline-flex; align-items: center; gap: 14px; font: 600 16px/1.5 var(--display); white-space: nowrap; cursor: pointer; }
/* 展开、收起：格子的高度从 0 长到内容那么高（再收回去），里面的东西跟着淡入淡出。和别处换界面是同一套时长和曲线：
   高度、位移走 --flow（先快后慢地停稳），透明度走 --fade（看得出是淡进来的） */
.lan-more { align-self: stretch; display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--t-rise) var(--flow); }
.lan-more.open { grid-template-rows: 1fr; }
/* 收起比展开快：里面的东西 130 毫秒淡掉，格子 260 毫秒收回去，关了就关了，不拖着 */
.lan-more:not(.open) { transition-duration: 260ms; }
.lan-more:not(.open) .lan-inner { transition-duration: 130ms, 260ms; }
.lan-clip { min-height: 0; overflow: hidden; }
.lan-inner { display: flex; flex-direction: column; align-items: center; gap: 16px; padding-top: 18px; opacity: 0; transform: translateY(var(--rise)); transition: opacity var(--t-view) var(--fade), transform var(--t-rise) var(--flow); }
.lan-more.open .lan-inner { opacity: 1; transform: none; }
.lan-qr { width: 196px; height: 196px; display: grid; place-items: center; color: var(--text); }
.lan-qr svg { width: 100%; height: 100%; display: block; fill: currentColor; }
/* 点一下复制的两处：平时就是字，鼠标放上去亮一块底色，按下去缩一点 */
.lan-copy { border: 0; border-radius: 999px; background: none; color: inherit; cursor: pointer; user-select: text; transition: background var(--t-view) var(--fade), color var(--t-fast), transform var(--t-view) var(--flow); }
.lan-copy:hover { background: var(--g-fill-thin); }
.lan-copy:active { transform: scale(0.97); background: var(--g-hover); }
.lan-url { padding: 3px 14px; color: var(--text-2); font: 500 13px/1.4 var(--mono); }
.lan-url:hover { color: var(--text); }
.lan-alts { display: flex; flex-wrap: wrap; justify-content: center; gap: 7px; }
.lan-alts .chip { font-family: var(--mono); font-size: 12px; }
.lan-code { display: flex; flex-direction: column; align-items: center; gap: 2px; }
/* 字距加在每个数字后面，最后一个数字后面那一截要补回去，四个数字才在正中间 */
.lan-digits { display: block; padding: 0 0.34em 0 0.64em; font: 700 30px/1.25 var(--mono); letter-spacing: 0.3em; color: var(--text); }
.lan-linked { font-size: 13px; color: var(--text-2); }
.lan-warn { padding: 9px 14px; border-radius: var(--r-sm); font-size: 13px; color: var(--warn); background: color-mix(in srgb, var(--warn) 10%, transparent); }
</style>
