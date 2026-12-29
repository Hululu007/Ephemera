<template>
  <div class="page">
    <div class="row wrap" style="padding:0 0 20px">
      <Seg v-model="tab" :items="[{ value: 'history', label: '观看历史', count: history.length }, { value: 'fav', label: '我的收藏', count: favs.length }]" />
      <span class="grow"></span>
      <button v-if="tab === 'fav' && favs.length" class="btn" :class="{ spin: checking }" @click="check"><Icon name="refresh" />检查更新</button>
      <button v-if="items.length" class="btn" :class="{ on: editing }" @click="editing = !editing"><Icon :name="editing ? 'check' : 'edit'" />{{ editing ? '完成' : '管理' }}</button>
      <button v-if="editing && tab === 'history'" class="btn danger" @click="clearAll"><Icon name="trash" />清空</button>
    </div>
    <div v-if="!items.length" :key="'none' + tab" class="empty" style="padding-top:110px">
      <div class="orb"><Icon :name="tab === 'history' ? 'clock' : 'heart'" /></div>
      <b>{{ tab === 'history' ? '还没有观看记录' : '还没有收藏' }}</b>
    </div>
    <template v-for="sec in sections" :key="sec.title">
      <div v-if="sec.items.length" class="sec fade-in">
        <div class="row" style="margin-bottom:12px"><span class="h2">{{ sec.title }}</span><span class="faint">{{ sec.items.length }}</span></div>
        <div class="grid">
          <VodCard v-for="(h, i) in sec.items" :key="h.siteKey + h.vodId" :vod="h" :index="i" :badge="badge(h)" :sub="siteName(h.siteKey)" @open="(el) => open(h, el)">
            <template #corner><span v-if="h.hasUpdate" class="mark hot">有更新</span></template>
            <template #over>
              <div v-if="seenOf(h) && seenOf(h).duration" class="prog"><i :style="{ width: Math.min(100, seenOf(h).position / seenOf(h).duration * 100) + '%' }"></i></div>
              <Transition name="pop"><button v-if="editing" class="del" @click.stop="remove(h)"><Icon name="trash" /></button></Transition>
            </template>
          </VodCard>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onActivated, ref, watch } from 'vue';
import { state, call, openPlay, siteName, toast, errMsg, fmtTime } from '../lib/store.js';
import { morph } from '../lib/fx.js';
import Icon from '../components/Icon.vue';
import Seg from '../components/Seg.vue';
import VodCard from '../components/VodCard.vue';

const tab = ref('history');
const history = ref([]);
const favs = ref([]);
const editing = ref(false);
const checking = ref(false);
const items = computed(() => (tab.value === 'history' ? history.value : favs.value));
// 记录多的时候不一口气全摆出来：先摆头一屏多一点，剩下的分几帧接着补，点过来不用等几百张卡片都建好
const FIRST = 48;
const lim = ref(FIRST);
let growRaf = 0;
function grow() {
  cancelAnimationFrame(growRaf);
  const all = Math.max(history.value.length, favs.value.length);
  if (lim.value >= all) return;
  growRaf = requestAnimationFrame(() => { lim.value += 96; grow(); });
}
const sections = computed(() => {
  if (tab.value === 'fav') return [{ title: '全部收藏', items: favs.value.slice(0, lim.value) }];
  const day = 86400000;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t0 = start.getTime();
  const seen = history.value.slice(0, lim.value);
  return [
    { title: '今天', items: seen.filter((h) => h.time >= t0) },
    { title: '七天内', items: seen.filter((h) => h.time < t0 && h.time >= t0 - 7 * day) },
    { title: '更早', items: seen.filter((h) => h.time < t0 - 7 * day) },
  ];
});

// 收藏的片子要是看过，也照历史页那样写看到哪一集、哪儿了，底下带进度条；没看过的还是写它的更新情况
const seenMap = computed(() => { const m = new Map(); for (const h of history.value) m.set(h.siteKey + '\u0000' + h.vodId, h); return m; });
function seenOf(h) { return tab.value === 'history' ? h : seenMap.value.get(h.siteKey + '\u0000' + h.vodId) || null; }
function badge(f) {
  const h = seenOf(f);
  if (!h) return f.remarks || '';
  if (h.duration && h.position / h.duration > 0.95) return `${h.epName} · 已看完`;
  return `${h.epName || ''}${h.position > 5 ? ' · ' + fmtTime(h.position) : ''}` || f.remarks || '';
}
async function load() { [history.value, favs.value] = await Promise.all([call('history.list'), call('fav.list')]); grow(); }
function open(h, el) { if (!editing.value) morph(el, () => openPlay(h.siteKey, h.vodId, h.vodName, h.pic)); }
async function remove(h) {
  if (tab.value === 'history') await call('history.remove', h.siteKey, h.vodId); else await call('fav.toggle', h);
  load();
}
async function clearAll() { await call('history.remove'); editing.value = false; load(); }
async function check() {
  checking.value = true;
  try { const n = await call('fav.check'); toast(n ? `${n} 部收藏有更新` : '收藏的影片暂时没有更新', 'ok'); await load(); } catch (e) { toast(errMsg(e), 'error'); }
  checking.value = false;
}

watch(() => state.overlay, (o) => { if (!o) load(); });
// 头一回放进来时「激活」也会触发，不用再单独取一遍
onActivated(load);
</script>

<style scoped>
.sec { margin-bottom: 28px; }
.prog { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: rgba(255, 255, 255, 0.28); z-index: 1; }
.prog i { display: block; height: 100%; background: var(--play); }
.del { position: absolute; inset: 0; margin: auto; width: 46px; height: 46px; border: 0; border-radius: 50%; display: grid; place-items: center; cursor: pointer; color: #fff; background: var(--danger); box-shadow: 0 8px 20px rgba(0, 0, 0, 0.4); transition: transform var(--t) var(--spring); z-index: 3; }
.del:hover { transform: scale(1.12); }
.del svg { width: 20px; height: 20px; }
</style>
