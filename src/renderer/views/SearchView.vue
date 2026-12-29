<template>
  <div class="overlay">
    <div class="row" style="padding:0 0 16px;gap:14px">
      <button class="btn icon" title="返回" @click="closeOverlay"><Icon name="back" /></button>
      <div class="grow">
        <div class="h1 ell">{{ wd }}</div>
        <div class="muted row" style="gap:8px;margin-top:2px">
          <span v-if="running" class="spinner s"></span>
          <span>{{ running ? `正在 ${progress.total || '各'} 个源里找，已经看完 ${progress.done} 个` : `找到 ${titles.length} 部` }}</span>
        </div>
      </div>
      <button v-if="running" class="btn" @click="stop"><Icon name="stop" />停止</button>
    </div>
    <div class="bar" style="margin-bottom:16px;height:2px" :style="{ opacity: running ? 1 : 0 }"><i :style="{ width: (progress.total ? progress.done / progress.total * 100 : 0) + '%' }"></i></div>
    <div v-if="!titles.length && !running && !extra.length" class="empty">
      <div class="orb"><Icon name="search" /></div><b>没有找到相关影片</b>
      <span>片名、演员、导演都可以搜；也可能是启用的源都不支持搜索</span>
    </div>
    <div v-else-if="!titles.length" class="grid"><div v-for="i in 12" :key="i"><div class="sk" style="aspect-ratio:2/3"></div><div class="sk" style="height:13px;margin-top:10px;width:70%;border-radius:6px"></div></div></div>
    <div v-else-if="titles.length" class="grid">
      <VodCard v-for="(v, i) in titles" :key="v.key" :vod="v" :index="i % 24" :sub="subOf(v)" @open="(el) => open(v, el)" />
    </div>
    <!-- 资料库里对得上、但源里还没找到的：点开再去找一遍 -->
    <template v-if="extra.length">
      <div class="sec-head" style="margin:28px 0 14px"><span class="h2">资料库里还有</span><span class="faint">和「{{ wd }}」有关，点开时再去你的源里找</span></div>
      <div class="grid extra">
        <VodCard v-for="(v, i) in extra" :key="v.id" :class="{ busy: locating === v.id }" :vod="v" :index="i % 24" :sub="[v.vod_year, v.vod_area, v.genres && v.genres.slice(0, 2).join(' ')].filter(Boolean).join(' · ')" badge="" @open="() => openMuseum(v)"><template #corner-r><span v-if="locating === v.id" class="mark"><span class="spinner s"></span></span></template></VodCard>
      </div>
    </template>
  </div>
</template>

<script setup>
// 搜索结果按片名合并：同一部片子只出现一次，点进去再看有哪些源能播
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { state, call, on, openTitle, closeOverlay, toast, errMsg } from '../lib/store.js';
import { morph } from '../lib/fx.js';
import Icon from '../components/Icon.vue';
import VodCard from '../components/VodCard.vue';

const props = defineProps({ wd: String });
const groups = reactive(new Map());
const running = ref(false);
const museum = ref([]);
const locating = ref('');
const progress = reactive({ done: 0, total: 0 });
let token = '';
const offs = [];

const norm = (n) => String(n || '').toLowerCase().replace(/[\s　·•・:：,，.。!！?？'"“”‘’\-—_~～()（）[\]【】《》<>]/g, '');
const yearOf = (v) => { const m = /(19|20)\d{2}/.exec(String(v || '')); return m ? +m[0] : 0; };
const want = norm(props.wd);
const titles = computed(() => [...groups.values()].sort((a, b) => ((b.k === want) - (a.k === want)) || (b.k.includes(want) - a.k.includes(want)) || (b.y - a.y) || (b.refs.length - a.refs.length)));
// 博物馆里搜到、片源里还没有的那些
const extra = computed(() => { const have = new Set([...groups.values()].map((g) => g.k)); return museum.value.filter((v) => !v.cid && !have.has(norm(v.vod_name))); });
const subOf = (v) => [v.vod_year, v.vod_area, v.sites > 1 ? v.sites + ' 个源' : v.only].filter(Boolean).join(' · ');

/** 片名相同、年份对得上（差一年以内，或者有一边没写）算同一部 */
function add(v, ref) {
  const k = norm(v.vod_name);
  if (!k) return;
  const y = yearOf(v.vod_year);
  let g = null;
  for (const x of groups.values()) if (x.k === k && (!x.y || !y || Math.abs(x.y - y) <= 1)) { g = x; break; }
  if (!g) {
    g = { key: k + '|' + (y || groups.size), k, y, id: v.id || '', vod_name: v.vod_name, pic: v.pic || '', vod_year: v.vod_year || '', vod_area: v.vod_area || '', vod_remarks: v.vod_remarks || '', type: v.type || '', refs: [], sites: v.sites || 0, only: '' };
    groups.set(g.key, g);
  }
  if (!g.pic && v.pic) g.pic = v.pic;
  if (!g.y && y) { g.y = y; g.vod_year = v.vod_year; }
  if (!g.id && v.id) g.id = v.id;
  if (ref && !g.refs.some((r) => r.siteKey === ref.siteKey && r.vodId === ref.vodId)) {
    g.refs.push(ref);
    g.sites = Math.max(g.sites, g.refs.length);
    if (!g.only) g.only = ref.siteName;
  }
}

async function start() {
  token = 's' + Date.now() + Math.random().toString(36).slice(2, 6);
  groups.clear();
  museum.value = [];
  running.value = true;
  progress.done = 0; progress.total = 0;
  // 片库里已经有的先显示出来，各个源的搜索结果陆续并进来
  call('catalog.query', { q: props.wd, size: 60 }).then((r) => r.list.forEach((v) => add(v, null))).catch(() => {});
  // 资料库按片名、演员、导演找：片库里已经有的并进上面，没有的单列在下面
  if (state.settings.museum !== false) {
    call('museum.query', { q: props.wd, size: 60 }).then((r) => {
      museum.value = r.list;
      for (const v of r.list) if (v.cid) add({ id: v.cid, vod_name: v.vod_name, pic: v.pic, vod_year: v.vod_year, vod_area: v.vod_area, type: v.type, sites: v.sites }, null);
    }).catch(() => {});
  }
  try { await call('search.start', props.wd, token, { mode: 'all' }); } catch (e) { toast(errMsg(e), 'error'); running.value = false; }
}
function stop() { if (token) call('search.stop', token); running.value = false; }
function open(v, el) { morph(el, () => openTitle(v)); }
async function openMuseum(v) {
  if (locating.value) return;
  locating.value = v.id;
  try {
    const hit = await call('museum.locate', { name: v.vod_name, year: v.vod_year, type: v.type });
    if (hit) openTitle(Object.assign({}, hit, { pic: hit.pic || v.pic })); else toast(`暂无片源：你启用的源里没有找到《${v.vod_name}》`, 'error', 4500);
  } catch { toast('暂无片源', 'error'); }
  locating.value = '';
}
function onKey(e) { if (e.key === 'Escape' && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) closeOverlay(); }

onMounted(() => {
  offs.push(on('search:result', (d) => { if (d.token === token) d.list.forEach((v) => add(v, { siteKey: d.siteKey, vodId: v.vod_id, siteName: d.siteName })); }));
  offs.push(on('search:progress', (d) => { if (d.token === token) { progress.done = d.done; progress.total = d.total; } }));
  offs.push(on('search:done', (d) => { if (d.token === token) running.value = false; }));
  window.addEventListener('keydown', onKey);
  start();
});
onBeforeUnmount(() => { offs.forEach((f) => f()); if (token) call('search.stop', token); window.removeEventListener('keydown', onKey); });
</script>
