<template>
  <div class="page sources">
    <div class="head">
      <div>
        <div class="h1">源管理</div>
        <div class="muted">{{ summaryText }}</div>
      </div>
      <span class="grow"></span>
      <Seg v-model="tab" :items="TABS" />
      <button class="btn primary add-btn" @click="state.addOpen = true"><Icon name="plus" />添加源</button>
    </div>

    <SourceManager ref="mgr" :key="tab" class="fade-in" :kind="tab" @checked="loadBad" />

    <Sheet quick :open="state.addOpen" title="添加源" :width="600" @close="state.addOpen = false">
      <label class="field link"><Icon name="link" /><input ref="input" v-model="url" :placeholder="isMobile ? '粘贴链接' : '粘贴链接或本地路径，回车添加'" @keydown.enter="add()" /><span v-if="busy" class="spinner s"></span></label>
      <div class="hint">配置地址、CMS 接口、JS 爬虫、drpy 规则、直播列表、解析接口都可以，会自己认出类型并检测能不能用。</div>
      <div class="drop">
        <Icon name="download" />
        <b>{{ isMobile ? '从手机里选文件或文件夹' : '把文件或文件夹拖进窗口' }}</b>
        <span>文件夹会连同子文件夹一起扫描：配置、JS 和 Python 爬虫、drpy 规则、直播列表各自按类型部署，被别的脚本依赖的库文件会跳过</span>
        <div class="row" style="margin-top:12px"><button class="btn pick-file" @click="pick"><Icon name="file" />选择文件</button><button class="btn pick-dir" @click="pickDir"><Icon name="folder" />选择文件夹</button></div>
      </div>
      <div class="row" style="margin-top:14px"><span class="muted grow">遇到整份配置时</span><Seg v-model="mode" sm :items="[{ value: 'append', label: '追加到现有的源' }, { value: 'override', label: '替换现有的源' }]" /></div>
      <TransitionGroup name="list" tag="div" class="results">
        <div v-for="r in results" :key="r.id" class="res">
          <span v-if="r.state === 'busy'" class="spinner s"></span>
          <i v-else class="dot" :class="{ ok: r.state === 'ok', bad: r.state === 'bad' || r.state === 'warn' }"></i>
          <div class="grow" style="min-width:0">
            <div class="ell faint mono" :title="r.input">{{ r.name }}</div>
            <div>{{ r.msg }}</div>
            <div v-if="r.details && r.details.length" class="details"><div v-for="x in r.details" :key="x.file" class="ell" :class="{ bad: !x.ok }" :title="x.file + '　' + x.message"><span class="mono faint">{{ x.file }}</span>　{{ x.message }}</div></div>
            <div v-if="r.urls" class="col" style="margin-top:6px"><div v-for="d in r.urls" :key="d.url" class="item" @click="r.urls = null; r.msg = '已选择「' + (d.name || d.url) + '」'; run(d.url)"><Icon name="database" style="width:15px;height:15px;opacity:.6" /><span class="grow ell">{{ d.name || d.url }}</span><Icon name="fwd" style="width:13px;height:13px;opacity:.4" /></div></div>
          </div>
        </div>
      </TransitionGroup>
      <template #foot><button class="btn ghost" @click="manual">手动填写</button><button class="btn primary" :disabled="!url.trim()" @click="add()">添加</button></template>
    </Sheet>
  </div>
</template>

<script setup>
// 源管理：看得见每一个源，逐个开关；添加时给链接或文件就自动部署
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { state, call, on, errMsg, isMobile, HERE } from '../lib/store.js';
import Icon from '../components/Icon.vue';
import Seg from '../components/Seg.vue';
import Sheet from '../components/Sheet.vue';
import SourceManager from '../components/SourceManager.vue';

const tab = ref('site');
const mgr = ref(null);
const input = ref(null);
const url = ref('');
const mode = ref('append');
const results = ref([]);
const busy = computed(() => results.value.some((r) => r.state === 'busy'));
let seq = 0;

const stats = computed(() => state.lib.stats || {});
const TABS = computed(() => [{ value: 'site', label: '影视源', count: stats.value.sites || 0 }, { value: 'parse', label: '解析源', count: stats.value.parses || 0 }, { value: 'live', label: '直播源', count: stats.value.lives || 0 }]);
const summaryText = computed(() => {
  const total = stats.value.sites || 0;
  if (!total) return '还没有影视源';
  const enabled = state.lib.sites.length;
  return `${total} 个影视源，${enabled} 个已启用，${bad.value} 个失效` + (stats.value.jar ? `，${stats.value.jar} 个 Jar 源在${HERE}上无法运行` : '');
});
// 失效的：最近一次连它（后台更新片库，或者手动检测）没连上的。后台一直在更新，这个数跟着变
const bad = ref(0);
let badTimer = 0;
let offCat = null;
async function loadBad() { try { bad.value = (await call('lib.health')).bad; } catch { /* 拿不到就不改 */ } }
function loadBadSoon() { clearTimeout(badTimer); badTimer = setTimeout(() => { loadBad(); if (mgr.value && mgr.value.loadHealth && tab.value === 'site') mgr.value.loadHealth(); }, 800); }
watch(() => state.lib.stats, (v) => { if (v && typeof v.bad === 'number') bad.value = v.bad; }, { deep: true, immediate: true });

const short = (s) => { const t = String(s); return t.length > 64 ? t.slice(0, 30) + '…' + t.slice(-30) : t; };

async function run(src) {
  const row = reactive({ id: ++seq, input: src, name: short(src), state: 'busy', msg: '正在识别…', urls: null, details: null });
  results.value.unshift(row);
  try {
    const r = await call('lib.deploy', src, { mode: mode.value });
    if (r.summary) state.lib = r.summary;
    if (r.kind === 'depot') { row.state = 'ok'; row.msg = r.message + '，选一个导入：'; row.urls = r.urls; return; }
    if (r.kind === 'scan') { row.state = r.counts.failed ? 'warn' : 'ok'; row.msg = r.message; row.details = r.results; tab.value = 'site'; if (mgr.value) mgr.value.load(); return; }
    row.state = r.check && !r.check.ok ? 'warn' : 'ok';
    row.msg = r.message + (r.check && r.check.ok ? `，检测可用（${r.check.msg}，${r.check.ms} ms）` : '');
    if (['site', 'parse', 'live'].includes(r.kind)) tab.value = r.kind; else if (r.kind === 'config') tab.value = 'site';
    if (mgr.value) mgr.value.load();
  } catch (e) { row.state = 'bad'; row.msg = errMsg(e); }
}
function add() {
  const v = url.value.trim();
  if (!v) return;
  url.value = '';
  // 一次可以粘贴多行
  for (const line of v.split(/\n+/).map((x) => x.trim()).filter(Boolean)) run(line);
}
async function pick() { for (const f of await call('lib.pickFile')) run(f); }
async function pickDir() { const d = await call('lib.pickDir'); if (d) run(d); }
function manual() { state.addOpen = false; nextTick(() => mgr.value && mgr.value.edit(null)); }

function takeDrops() {
  const files = state.dropFiles;
  if (!files || !files.length) return;
  state.dropFiles = null;
  state.addOpen = true;
  files.forEach(run);
}
watch(() => state.dropFiles, takeDrops);
watch(() => state.addOpen, (v) => { if (v) nextTick(() => setTimeout(() => input.value && input.value.focus(), 120)); else results.value = results.value.filter((r) => r.state === 'busy'); });
onMounted(() => { takeDrops(); loadBad(); offCat = on('catalog:changed', loadBadSoon); });
onActivated(() => { takeDrops(); loadBad(); });
onBeforeUnmount(() => { clearTimeout(badTimer); if (offCat) offCat(); });
</script>

<style scoped>
.head { display: flex; align-items: center; gap: 14px; margin-bottom: 22px; }
.head .muted { margin-top: 2px; }
.link { height: 46px; padding: 0 16px; border-radius: 14px; font-size: 15px; }
.link svg { width: 18px; height: 18px; }
.hint { margin: 8px 2px 16px; font-size: 12.5px; color: var(--text-3); }
.drop { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 24px 28px 20px; text-align: center; color: var(--text-2); border-radius: 18px; background: var(--g-fill-thin); outline: 1.5px dashed color-mix(in srgb, var(--text) 22%, transparent); outline-offset: -1.5px; }
.drop > svg { width: 26px; height: 26px; margin-bottom: 6px; }
.drop b { font: 600 15px var(--display); color: var(--text); }
.drop span { font-size: 12.5px; line-height: 1.6; max-width: 440px; }
.details { margin-top: 6px; max-height: 150px; overflow: auto; font-size: 12.5px; color: var(--text-2); display: flex; flex-direction: column; gap: 2px; }
.details .bad { color: var(--danger); }
.results { position: relative; display: flex; flex-direction: column; margin-top: 6px; }
.res { display: flex; align-items: flex-start; gap: 10px; padding: 12px 2px 0; }
.res .dot, .res .spinner { margin-top: 6px; }

@media (max-width: 720px) {
  .head { flex-wrap: wrap; gap: 12px 8px; margin-bottom: 16px; }
  .head > div:first-child { flex: 1 1 100%; }
  .head > .grow { order: 3; }
  .add-btn { padding: 0 14px; margin-left: auto; }
  .head :deep(.seg-item) { padding: 0 10px; font-size: 13px; }
  .link { font-size: 14px; }
  .drop { padding: 18px 14px 16px; }
}
</style>
