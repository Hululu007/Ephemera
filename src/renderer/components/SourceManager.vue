<template>
  <div>
    <!-- 在某个文件夹里：上面一条写着在哪儿，可以退回去 -->
    <div v-if="folder" class="row crumb">
      <button class="btn crumb-back" @click="group && sorted ? (group = '') : openFolder('')"><Icon name="back" />{{ group && sorted ? folder : '全部' + LABEL[kind] }}</button>
      <Icon name="folder" class="crumb-ico" />
      <b class="crumb-name ell">{{ group && sorted ? group : folder }}</b>
      <span class="muted">{{ group && sorted ? shown.length : scope.length }} 个</span>
      <span class="grow"></span>
      <template v-if="curFolder">
        <button class="btn fold-rename" @click="askFolder(folder)"><Icon name="edit" />改名</button>
        <button class="btn fold-del" @click="folderDel = curFolder"><Icon name="trash" />删除文件夹</button>
      </template>
    </div>

    <div class="row bar-row">
      <label class="field find"><Icon name="search" /><input v-model="q" :placeholder="`搜索${LABEL[kind]}`" /></label>
      <Seg v-if="kind === 'site'" v-model="type" plain sm :items="TYPES" />
      <Sel v-if="kind === 'site' && groups.length" v-model="group" sm :width="160" :options="[{ value: '', label: '全部分组' }].concat(groups.map((g) => ({ value: g, label: g })))" />
      <span class="grow"></span>
      <template v-if="picking">
        <span class="muted">已选 {{ picked.size }} 个</span>
        <button class="btn pick-all" @click="pickAll">{{ allPicked ? '取消全选' : '全选' }}</button>
        <button class="btn pick-move" :disabled="!picked.size" @click="moveOpen = true"><Icon name="folder" />移到文件夹</button>
        <button class="btn danger pick-del" :disabled="!picked.size" @click="askRemovePicked"><Icon name="trash" />删除所选</button>
        <button class="btn pick-done" @click="stopPicking">完成</button>
      </template>
      <template v-else>
        <button v-if="kind === 'site' && list.length" class="btn" :class="{ spin: checking }" @click="checkAll"><Icon name="radar" />检测全部</button>
        <button v-if="kind === 'site' && list.length" class="btn purge" :disabled="checking" @click="askPurge"><Icon name="trash" />删除失效<b v-if="badList.length" class="n">{{ badList.length }}</b></button>
        <button v-if="list.length" class="btn pick-mode" @click="picking = true"><Icon name="check" />批量管理</button>
        <button v-if="!folder" class="btn fold-new" @click="askFolder('')"><Icon name="folder" />新建文件夹</button>
      </template>
    </div>

    <!-- 文件夹：最外面一层才列出来；搜索的时候直接搜全部，不分文件夹 -->
    <TransitionGroup v-if="tiles.length" name="list" tag="div" class="fold-grid">
      <button v-for="f in tiles" :key="f.name" v-glow class="fold glass thin" @click="openFolder(f.name)">
        <span class="fold-ico"><Icon name="folder" /></span>
        <span class="grow" style="min-width:0"><b class="ell">{{ f.name }}</b><small class="ell">{{ f.n }} 个{{ LABEL[kind] }}</small></span>
        <Icon name="fwd" class="fold-go" />
      </button>
    </TransitionGroup>

    <!-- 文件夹里的源分好几类的：先列出各类，点开哪一类再看里面的，不一下子把几千张卡片全摆出来 -->
    <div v-if="groupTiles.length" :key="'g' + folder" class="fold-grid group-grid fade-in">
      <button v-for="g in groupTiles" :key="g.name" class="fold glass thin" @click="group = g.name">
        <span class="fold-ico"><Icon name="box" /></span>
        <span class="grow" style="min-width:0"><b class="ell" :title="g.label">{{ g.label }}</b><small class="ell">{{ g.n }} 个{{ LABEL[kind] }}</small></span>
        <Icon name="fwd" class="fold-go" />
      </button>
    </div>
    <div v-else-if="!shown.length && !tiles.length" class="empty" style="padding:80px 20px">
      <div class="orb"><Icon :name="folder ? 'folder' : kind === 'live' ? 'live' : 'layers'" /></div>
      <b>{{ folder && !scope.length ? '这个文件夹还是空的' : list.length ? '没有匹配的条目' : `还没有${LABEL[kind]}` }}</b>
      <span v-if="folder && !scope.length">回到外面，点「批量管理」选中几个源，再点「移到文件夹」就放进来了</span>
      <span v-else-if="!list.length">点右上角的「添加源」，粘贴链接或{{ isMobile ? '选择' : '拖入' }}文件就能自动部署</span>
    </div>
    <div v-else-if="!shown.length"></div>

    <!-- 影视源：一张卡片一个源 -->
    <TransitionGroup v-else-if="kind === 'site'" name="list" tag="div" class="src-grid">
      <div v-for="it in page" :key="it.id" v-glow class="src glass thin" :class="{ off: it.enabled === false, picking, picked: picked.has(it.id) }" @click="picking && togglePick(it)">
        <div class="src-top">
          <span class="src-kind" :class="{ bad: !it.supported }">{{ kindLabel(it) }}</span>
          <span v-if="picking" class="pick" :class="{ on: picked.has(it.id) }"><Icon name="check" /></span>
          <Sw v-else :model-value="it.enabled !== false" @change="(v) => toggle(it, v)" />
        </div>
        <div class="src-name ell" :title="it.name">{{ it.name }}</div>
        <div class="src-host ell" :title="it.api">{{ hostOf(it) }}<template v-if="it.group"> · {{ it.group }}</template></div>
        <div class="src-foot">
          <span class="src-state" :title="(status[it.id] && status[it.id].msg) || (deadOf(it) ? deadOf(it).msg : '')">
            <template v-if="!it.supported"><i class="dot bad"></i>{{ HERE }}上无法运行</template>
            <template v-else-if="!status[it.id] && deadOf(it)"><i class="dot bad"></i>失效 · 连不上</template>
            <template v-else-if="!status[it.id]"><i class="dot" :class="{ ok: it.enabled !== false && health[it.id] && health[it.id].ok }"></i>{{ it.enabled === false ? '已关闭' : '已启用' }}</template>
            <template v-else-if="status[it.id].busy"><span class="spinner s"></span>检测中</template>
            <template v-else-if="status[it.id].ok"><i class="dot ok"></i>可用 · {{ status[it.id].ms }} ms</template>
            <template v-else><i class="dot bad"></i>不可用</template>
          </span>
          <span v-if="!picking" class="src-acts">
            <button v-if="it.supported" class="btn icon sm ghost" title="检测" @click="check(it)"><Icon name="radar" /></button>
            <button class="btn icon sm ghost" title="编辑" @click="edit(it)"><Icon name="edit" /></button>
            <button class="btn icon sm ghost danger" title="删除" @click="remove(it)"><Icon name="trash" /></button>
          </span>
        </div>
      </div>
    </TransitionGroup>

    <!-- 解析源、直播源：一行一个 -->
    <div v-else :key="'l' + folder + ':' + group" class="glass thin group fade-in">
      <div v-for="it in page" :key="it.id" class="line row-src" :class="{ off: it.enabled === false, picking, picked: picked.has(it.id) }" @click="picking && togglePick(it)">
        <span v-if="picking" class="pick" :class="{ on: picked.has(it.id) }"><Icon name="check" /></span>
        <Sw v-else :model-value="it.enabled !== false" @change="(v) => toggle(it, v)" />
        <span v-if="kind === 'parse'" class="tag">{{ it.type === 1 ? 'JSON' : it.type === 0 ? '嗅探' : '聚合' }}</span>
        <div class="grow" style="min-width:0">
          <div class="ell" style="font-weight:500">{{ it.name }}</div>
          <div class="faint ell mono">{{ it.url }}</div>
        </div>
        <button class="btn icon sm ghost" title="编辑" @click="edit(it)"><Icon name="edit" /></button>
        <button class="btn icon sm ghost danger" title="删除" @click="remove(it)"><Icon name="trash" /></button>
      </div>
    </div>

    <!-- 一次只摆一部分，往下翻到头再接着摆 -->
    <div v-if="!groupTiles.length && shown.length > page.length" ref="moreEl" class="more-row"><button class="btn more-btn" @click="limit += STEP">再显示 {{ Math.min(STEP, shown.length - page.length) }} 个（还有 {{ shown.length - page.length }} 个）</button></div>

    <!-- 新建文件夹 / 改名 -->
    <Sheet quick :open="!!folderForm" :title="folderForm && folderForm.from ? '文件夹改名' : '新建文件夹'" :width="420" @close="folderForm = null">
      <label v-if="folderForm" class="field sq"><Icon name="folder" /><input ref="folderInput" v-model="folderForm.name" maxlength="24" placeholder="给文件夹起个名字" @keydown.enter="saveFolder" /></label>
      <div class="faint" style="margin-top:8px;font-size:12.5px">文件夹只是用来归类，放进去的源照常使用。</div>
      <template #foot><button class="btn" @click="folderForm = null">取消</button><button class="btn primary fold-save" :disabled="!folderForm || !folderForm.name.trim()" @click="saveFolder">{{ folderForm && folderForm.from ? '保存' : '新建' }}</button></template>
    </Sheet>

    <!-- 删除文件夹：里面的源不删 -->
    <Sheet :open="!!folderDel" :title="folderDel ? `删除文件夹「${folderDel.name}」` : ''" :width="420" @close="folderDel = null">
      <p class="muted">只删掉这个文件夹；里面的源不会被删除，会挪回外面。</p>
      <template #foot><button class="btn" @click="folderDel = null">取消</button><button class="btn danger fold-del-ok" @click="removeFolder">删除文件夹</button></template>
    </Sheet>

    <!-- 把选中的源放进文件夹 -->
    <Sheet :open="moveOpen" :title="`把选中的 ${picked.size} 个${LABEL[kind]}移到`" :width="420" @close="moveOpen = false">
      <div class="col move-list" style="gap:6px">
        <button v-for="f in userFolders" :key="f.name" class="item move-to" :class="{ on: f.name === folder }" :disabled="f.name === folder" @click="moveTo(f.name)"><Icon name="folder" style="width:16px;height:16px;opacity:.7" /><span class="grow ell">{{ f.name }}</span><span class="faint">{{ f.n }} 个</span></button>
        <button v-if="folder || pickedInFolder" class="item move-out" @click="moveTo('')"><Icon name="back" style="width:16px;height:16px;opacity:.7" /><span class="grow">拿出文件夹，放回外面</span></button>
        <div v-if="!userFolders.length" class="faint" style="padding:6px 2px">还没有文件夹，先建一个。</div>
      </div>
      <template #foot><button class="btn" @click="moveOpen = false">取消</button><button class="btn move-new" @click="moveOpen = false; askFolder('', true)"><Icon name="plus" />新建文件夹并移进去</button></template>
    </Sheet>

    <!-- 删除前确认：批量删除、删除失效都走这里 -->
    <Sheet :open="!!confirm" :title="confirm ? confirm.title : ''" :width="480" @close="confirm = null">
      <div v-if="confirm" class="col" style="gap:12px">
        <div class="muted">{{ confirm.purge ? (confirm.items.length ? `检测时连不上或没有返回内容的有 ${confirm.items.length} 个：` : '检测过的源都能用。') : '删除后不能恢复，需要的话得重新添加。' }}</div>
        <div v-if="confirm.items.length" class="names">
          <div v-for="x in confirm.items" :key="x.id" class="row"><span class="grow ell">{{ x.name }}</span><span class="faint ell" style="max-width:50%;font-size:12px">{{ confirm.purge && status[x.id] ? status[x.id].msg : hostOf(x) }}</span></div>
        </div>
        <div v-if="confirm.jar.length" class="row"><span class="grow">同时删除 {{ confirm.jar.length }} 个{{ HERE }}上无法运行的源<span class="faint">（安卓 Jar）</span></span><Sw :model-value="confirm.withJar" @change="(v) => { confirm.withJar = v; }" /></div>
      </div>
      <template #foot>
        <button class="btn" @click="confirm = null">取消</button>
        <button class="btn danger confirm-del" :disabled="!delCount" @click="doRemove"><Icon name="trash" />删除 {{ delCount }} 个</button>
      </template>
    </Sheet>

    <Sheet quick :open="!!form" :title="(form && form.id ? '编辑' : '新增') + LABEL[kind]" :width="600" @close="form = null">
      <div v-if="form" class="col" style="gap:12px">
        <div class="frow"><span>名称</span><label class="field sq grow"><input v-model="form.name" placeholder="显示名称" /></label></div>
        <template v-if="kind === 'site'">
          <div class="frow"><span>类型</span><Sel quick v-model="form.kind" :width="280" :options="SITE_KINDS" /></div>
          <div class="frow"><span>接口</span><label class="field sq grow"><input v-model="form.api" :placeholder="apiHint" /></label></div>
          <div class="frow top"><span>扩展</span><textarea v-model="form.ext" class="area" rows="4" placeholder="ext：规则地址、规则 JSON 或爬虫参数（可留空）"></textarea></div>
          <div class="frow"><span>分组</span><label class="field sq grow"><input v-model="form.group" placeholder="可留空" /></label></div>
          <div v-if="userFolders.length" class="frow"><span>文件夹</span><Sel quick v-model="form.folder" :width="280" :options="[{ value: '', label: '不放进文件夹' }].concat(userFolders.map((f) => ({ value: f.name, label: f.name })))" /></div>
          <div class="frow"><span>类别</span><label class="field sq grow"><input v-model="form.categories" placeholder="只显示这些分类，逗号分隔（可留空）" /></label></div>
          <div class="frow"><span>参与搜索</span><Sw v-model="form.searchable" /></div>
        </template>
        <template v-else-if="kind === 'parse'">
          <div class="frow"><span>类型</span><Seg v-model="form.type" :items="[{ value: 1, label: 'JSON 接口' }, { value: 0, label: '网页嗅探' }]" /></div>
          <div class="frow"><span>接口</span><label class="field sq grow"><input v-model="form.url" placeholder="https://…/?url=" /></label></div>
          <div class="frow"><span>适用线路</span><label class="field sq grow"><input v-model="form.flag" placeholder="qq, youku, iqiyi…（逗号分隔，可留空）" /></label></div>
        </template>
        <template v-else>
          <div class="frow"><span>地址</span><label class="field sq grow"><input v-model="form.url" placeholder="txt / m3u 频道列表地址" /></label></div>
          <div class="frow"><span>节目单</span><label class="field sq grow"><input v-model="form.epg" placeholder="留空使用默认；支持 {name} {date} 或 XMLTV 地址" /></label></div>
          <div class="frow"><span>台标</span><label class="field sq grow"><input v-model="form.logo" placeholder="留空使用默认；支持 {name}" /></label></div>
          <div class="frow"><span>User-Agent</span><label class="field sq grow"><input v-model="form.ua" placeholder="可留空" /></label></div>
          <div class="frow"><span>Referer</span><label class="field sq grow"><input v-model="form.referer" placeholder="可留空" /></label></div>
        </template>
      </div>
      <template #foot><button class="btn" @click="form = null">取消</button><button class="btn primary" @click="save">保存</button></template>
    </Sheet>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { call, toast, errMsg, state, refresh, onBack, isMobile, HERE } from '../lib/store.js';
import Icon from './Icon.vue';
import Sel from './Sel.vue';
import Seg from './Seg.vue';
import Sw from './Sw.vue';
import Sheet from './Sheet.vue';

const props = defineProps({ kind: String });
const emit = defineEmits(['checked']);
const LABEL = { site: '影视源', parse: '解析源', live: '直播源' };
const SITE_KINDS = [
  { value: 'auto', label: '自动识别（按接口判断）' }, { value: 'cms', label: 'T1 · 苹果CMS JSON' }, { value: 'cms-xml', label: 'T0 · 苹果CMS XML' },
  { value: 'js', label: 'T3 · JS 爬虫（drpy2 / CatVod）' }, { value: 'py', label: 'T3 · Python 爬虫' },
  { value: 'xbpq', label: 'T3 · XBPQ 规则' }, { value: 'xyq', label: 'T3 · XYQ 规则' }, { value: 'appys', label: 'T3 · AppYsV2 接口' },
  { value: 'appget', label: 'T3 · AppGet 接口' }, { value: 'appqi', label: 'T3 · AppQi 接口' }, { value: 'appfox', label: 'T3 · AppFox 接口' },
  { value: 'remote', label: 'T4 · 远程爬虫（drpyS / hipy）' }, { value: 'catvod', label: 'T4 · CatVod 服务' }, { value: 'drpy0', label: 'T4 · drpy(js0) 服务' },
];
const list = ref([]);
const q = ref('');
const group = ref('');
const type = ref('');
// 接口：填一个地址就能用的；JS：要在沙箱里跑脚本的；其他：Python、规则型和电脑上跑不了的 Jar
const GROUP_OF = { cms: 'api', remote: 'api', catvod: 'api', drpy0: 'api', appys: 'api', appget: 'api', appqi: 'api', appfox: 'api', js: 'js' };
const TYPES = computed(() => {
  const n = (g) => scope.value.filter((x) => (GROUP_OF[x.kind] || 'other') === g).length;
  return [{ value: '', label: '全部', count: scope.value.length }, { value: 'api', label: '接口', count: n('api') }, { value: 'js', label: 'JS', count: n('js') }, { value: 'other', label: '其他', count: n('other') }];
});
const KIND_TEXT = { animeko: 'Animeko 规则 · 只用于搜索', cms: '接口 · CMS', remote: '接口 · T4', catvod: '接口 · CatVod', drpy0: '接口 · drpy', appys: '接口 · AppYs', appget: '接口 · AppGet', appqi: '接口 · AppQi', appfox: '接口 · AppFox', py: 'Python 爬虫', xbpq: '规则 · XBPQ', xyq: '规则 · XYQ', jar: 'Jar · 不支持' };
const kindLabel = (it) => (it.kind === 'js' ? (/drpy2(\.min)?\.js/i.test(it.api) ? 'JS · drpy 规则' : 'JS 爬虫') : KIND_TEXT[it.kind] || it.kind);
function hostOf(it) {
  const ref = /^assets:/.test(it.api) && typeof it.ext === 'string' && /^(https?|file):/.test(it.ext) ? it.ext : it.api;
  if (/^file:/.test(ref)) return '本地文件 · ' + decodeURIComponent(ref.split('/').pop());
  try { return new URL(ref).host; } catch { return ref; }
}
const form = ref(null);
// 文件夹：收纳用的。folder 是现在打开的那个（空 = 最外面一层）
const COUNT_KEY = { site: 'sites', parse: 'parses', live: 'lives' };
const folders = ref([]);
const folder = ref('');
const folderForm = ref(null);
const folderInput = ref(null);
const folderDel = ref(null);
const moveOpen = ref(false);
const curFolder = computed(() => folders.value.find((f) => f.name === folder.value) || null);
const withCount = (f) => Object.assign({}, f, { n: f[COUNT_KEY[props.kind]] || 0 });
const userFolders = computed(() => folders.value.map(withCount));
const searching = computed(() => !!q.value.trim());
// 眼下这一层有哪些源：在文件夹里就是它里面的；在最外面是没放进文件夹的——搜索时不分文件夹，全部都搜
const scope = computed(() => (folder.value ? list.value.filter((x) => (x.folder || '') === folder.value) : searching.value ? list.value : list.value.filter((x) => !x.folder)));
// 最外面一层列出来的文件夹
const tiles = computed(() => (folder.value || searching.value || picking.value ? [] : userFolders.value));
// 文件夹里按分组分好类：没点开哪一类、也没在搜的时候只列类别
const sorted = computed(() => !!folder.value && groups.value.length > 1);
const groupTiles = computed(() => (sorted.value && !group.value && !searching.value && !type.value && !picking.value ? groups.value.map((g) => ({ name: g, label: g, n: scope.value.filter((x) => x.group === g).length })) : []));
// 卡片一次只摆 STEP 张，翻到底再接着摆：几千个源的时候不卡
const STEP = 120;
const limit = ref(STEP);
const moreEl = ref(null);
const page = computed(() => shown.value.slice(0, limit.value));
let moreIo = null;
watch(moreEl, (el) => {
  if (moreIo) { moreIo.disconnect(); moreIo = null; }
  if (!el) return;
  moreIo = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) limit.value += STEP; }, { rootMargin: '600px' });
  moreIo.observe(el);
});
const pickedInFolder = computed(() => list.value.some((x) => picked.has(x.id) && x.folder));
function openFolder(name) { folder.value = name; group.value = ''; type.value = ''; q.value = ''; stopPicking(); }
function askFolder(from, thenMove) { folderForm.value = { from, name: from, thenMove: !!thenMove }; nextTick(() => setTimeout(() => folderInput.value && folderInput.value.focus(), 120)); }
async function saveFolder() {
  const f = folderForm.value;
  if (!f || !f.name.trim()) return;
  try {
    const name = f.name.trim();
    folders.value = f.from ? await call('lib.folderRename', f.from, name) : await call('lib.folderAdd', name);
    folderForm.value = null;
    if (f.from && folder.value === f.from) folder.value = name;
    if (f.thenMove) { await moveTo(name); return; }
    toast(f.from ? '已改名' : `已新建文件夹「${name}」`, 'ok');
    load();
  } catch (e) { toast(errMsg(e), 'error'); }
}
async function removeFolder() {
  const f = folderDel.value;
  try {
    const r = await call('lib.folderRemove', f.name);
    folderDel.value = null;
    folder.value = '';
    toast(r.moved ? `文件夹已删除，里面的 ${r.moved} 个源挪回了外面` : '文件夹已删除', 'ok');
    load();
  } catch (e) { toast(errMsg(e), 'error'); }
}
async function moveTo(name) {
  try {
    const r = await call('lib.move', props.kind, [...picked], name);
    moveOpen.value = false;
    stopPicking();
    toast((r.moved ? (name ? `已把 ${r.moved} 个移到「${name}」` : `已把 ${r.moved} 个放回外面`) : '没有移动'), r.moved ? 'ok' : undefined);
    load();
  } catch (e) { toast(errMsg(e), 'error'); }
}
const status = reactive({});
// 后台更新片库时记下的每个源通不通（没手动检测过的源用它来标）
const health = ref({});
const deadOf = (it) => (props.kind === 'site' && it.enabled !== false && it.supported !== false && health.value[it.id] && health.value[it.id].ok === false ? health.value[it.id] : null);
const checking = ref(false);
// 批量管理：点卡片选中，一起删除
const picking = ref(false);
const picked = reactive(new Set());
const confirm = ref(null);
const allPicked = computed(() => shown.value.length > 0 && shown.value.every((x) => picked.has(x.id)));
// 失效：检测过、连不上或者没有返回内容的。电脑上跑不了的安卓 Jar 另算，删不删由人决定
// 在文件夹里只管这个文件夹里的；在最外面管全部
const reach = computed(() => (folder.value ? scope.value : list.value));
const badList = computed(() => reach.value.filter((x) => x.supported !== false && (status[x.id] ? !status[x.id].busy && status[x.id].ok === false : !!deadOf(x))));
const jarList = computed(() => (props.kind === 'site' ? reach.value.filter((x) => x.supported === false) : []));
const delCount = computed(() => (confirm.value ? confirm.value.items.length + (confirm.value.withJar ? confirm.value.jar.length : 0) : 0));
function togglePick(it) { if (picked.has(it.id)) picked.delete(it.id); else picked.add(it.id); }
function pickAll() { const all = allPicked.value; for (const x of shown.value) { if (all) picked.delete(x.id); else picked.add(x.id); } }
function stopPicking() { picking.value = false; picked.clear(); }
function askRemovePicked() {
  const items = list.value.filter((x) => picked.has(x.id));
  if (items.length) confirm.value = { title: `删除选中的 ${items.length} 个${LABEL[props.kind]}`, items, jar: [], withJar: false, purge: false };
}
async function askPurge() {
  // 要删东西，先把拿不准的再确认一遍：后台记着连不上的（也许已经恢复了）和还没试过的，现检测；后台刚连通过的不用再测
  await loadHealth();
  const todo = reach.value.filter((x) => x.supported && x.enabled !== false && !status[x.id] && !(health.value[x.id] && health.value[x.id].ok));
  if (todo.length) {
    toast(`先确认一遍哪些源连不上（${todo.length} 个）`);
    checking.value = true;
    let i = 0;
    await Promise.all(Array.from({ length: 5 }, async () => { while (i < todo.length) await check(todo[i++]); }));
    checking.value = false;
  }
  if (!badList.value.length && !jarList.value.length) { toast('检测过的源都能用，没有需要删除的', 'ok'); return; }
  confirm.value = { title: '删除失效的源', items: badList.value.slice(), jar: jarList.value.slice(), withJar: !badList.value.length, purge: true };
}
async function doRemove() {
  const c = confirm.value;
  const ids = c.items.map((x) => x.id).concat(c.withJar ? c.jar.map((x) => x.id) : []);
  if (!ids.length) return;
  try {
    await call('lib.remove', props.kind, ids);
    for (const id of ids) { picked.delete(id); delete status[id]; }
    confirm.value = null;
    stopPicking();
    toast(`已删除 ${ids.length} 个${LABEL[props.kind]}`, 'ok');
    load(); refresh();
  } catch (e) { toast(errMsg(e), 'error'); }
}
const groups = computed(() => [...new Set(scope.value.map((x) => x.group).filter(Boolean))]);
const shown = computed(() => {
  const f = q.value.trim().toLowerCase();
  return scope.value.filter((x) => (!group.value || x.group === group.value) && (!type.value || (GROUP_OF[x.kind] || 'other') === type.value) && (!f || (x.name + (x.api || x.url || '')).toLowerCase().includes(f)));
});
const apiHint = computed(() => ({ js: 'drpy2.min.js 或爬虫脚本地址', xbpq: '站点主页地址（规则写在扩展里）', xyq: '可留空（规则写在扩展里）', appys: 'https://…/api.php/app', appget: '可留空（地址和密钥写在扩展里）', appqi: '可留空（地址和密钥写在扩展里）', appfox: '可留空（地址写在扩展里）' }[form.value && form.value.kind] || '接口地址'));

async function load() {
  [list.value, folders.value] = await Promise.all([call('lib.list', props.kind), call('lib.folders')]);
  if (folder.value && !folders.value.some((f) => f.name === folder.value)) folder.value = '';
  if (props.kind === 'site') loadHealth();
}
async function loadHealth() { try { health.value = (await call('lib.health')).sites; } catch { /* 拿不到就不标 */ } }
function edit(it) {
  if (!it) {
    form.value = props.kind === 'site' ? { name: '', kind: 'auto', api: '', ext: '', group: '', categories: '', searchable: true } : props.kind === 'parse' ? { name: '', type: 1, url: '', flag: '' } : { name: '', url: '', epg: '', logo: '', ua: '', referer: '' };
    form.value.folder = folder.value || ''; // 在哪个文件夹里新建的就放在哪个文件夹
    return;
  }
  const f = JSON.parse(JSON.stringify(it));
  f.folder = f.folder || '';
  if (props.kind === 'site') { f.kind = f.type === 0 && f.kind === 'cms' ? 'cms-xml' : f.kind; f.categories = (f.categories || []).join(','); }
  if (props.kind === 'parse') f.flag = (f.flag || []).join(', ');
  form.value = f;
}
async function save() {
  const f = Object.assign({}, form.value);
  if (!f.name.trim()) { toast('请填写名称', 'error'); return; }
  if (props.kind === 'parse') f.flag = String(f.flag || '').split(/[,，\s]+/).filter(Boolean);
  try { await call('lib.save', props.kind, f); form.value = null; toast('已保存', 'ok'); load(); refresh(); } catch (e) { toast(errMsg(e), 'error'); }
}
async function remove(it) { await call('lib.remove', props.kind, [it.id]); load(); refresh(); }
async function toggle(it, v) { it.enabled = v; await call('lib.enable', props.kind, [it.id], v); refresh(); }
async function check(it) {
  status[it.id] = { busy: true };
  try { status[it.id] = await call('lib.check', it.id); } catch (e) { status[it.id] = { ok: false, msg: errMsg(e) }; }
  emit('checked');
}
async function checkAll(all) {
  checking.value = true;
  const todo = (all === true ? list.value : shown.value).filter((x) => x.supported && x.enabled !== false);
  let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => { while (i < todo.length) await check(todo[i++]); }));
  checking.value = false;
  toast(`检测完成：${todo.filter((x) => status[x.id] && status[x.id].ok).length}/${todo.length} 个可用`, 'ok');
}
watch(() => state.lib.stats, load, { deep: true });
watch([folder, group, type, q], () => { limit.value = STEP; });
onMounted(load);
// 手机上的返回：正在批量选就先退出批量，在文件夹里就先回到外面
const offBack = onBack(() => {
  if (state.view !== 'sources' || state.overlay) return false;
  if (picking.value) { stopPicking(); return true; }
  if (group.value && sorted.value) { group.value = ''; return true; }
  if (folder.value) { openFolder(''); return true; }
  return false;
});
onBeforeUnmount(() => { offBack(); if (moreIo) moreIo.disconnect(); });
defineExpose({ edit, load, loadHealth });
</script>

<style scoped>
.btn .n { min-width: 18px; height: 18px; padding: 0 5px; margin-left: 2px; display: inline-grid; place-items: center; border-radius: 9px; font-size: 11px; font-weight: 600; color: #fff; background: var(--danger); }
.pick { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--text) 34%, transparent); transition: background var(--t) var(--flow), box-shadow var(--t) var(--flow); }
.pick svg { width: 13px; height: 13px; opacity: 0; color: var(--on-accent); transition: opacity var(--t-fast); }
.pick.on { background: var(--accent); box-shadow: none; }
.pick.on svg { opacity: 1; }
.src.picking, .row-src.picking { cursor: pointer; }
.src.picked { box-shadow: 0 0 0 1.5px var(--accent); }
.row-src.picked { background: var(--g-hover); }
.names { max-height: 240px; overflow: auto; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 12px; background: var(--g-fill-thin); font-size: 13.5px; }
.crumb { gap: 10px; margin-bottom: 14px; min-height: 36px; }
.crumb-ico { width: 18px; height: 18px; margin-left: 6px; color: var(--text-2); flex: none; }
.crumb-name { font: 600 17px/1.3 var(--display); max-width: 320px; }
.fold-grid { position: relative; display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; margin-bottom: 14px; }
.fold { display: flex; align-items: center; gap: 12px; padding: 12px 14px 12px 12px; border: 0; border-radius: 18px; min-width: 0; text-align: left; color: var(--text); cursor: pointer; font: inherit; transition: transform var(--t) var(--flow), background var(--t) var(--flow); }
.fold:hover { background: color-mix(in srgb, var(--surface) 100%, var(--g-hover) 60%); transform: translateY(-2px); }
.fold-ico { flex: none; width: 40px; height: 40px; display: grid; place-items: center; border-radius: 12px; background: var(--g-fill-thin); color: var(--text-2); }
.fold-ico svg { width: 20px; height: 20px; }
.fold b { display: block; font: 600 15px/1.3 var(--display); }
.fold small { display: block; margin-top: 1px; font-size: 12.5px; color: var(--text-3); }
.fold-go { width: 15px; height: 15px; flex: none; color: var(--text-3); transition: transform var(--t) var(--flow); }
.fold:hover .fold-go { transform: translateX(2px); color: var(--text-2); }
.move-list .item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 12px; border: 0; border-radius: 12px; background: var(--g-fill-thin); color: var(--text); font: inherit; text-align: left; cursor: pointer; transition: background var(--t) var(--flow); }
.move-list .item:hover:not(:disabled) { background: var(--g-hover); }
.move-list .item:disabled { opacity: 0.45; cursor: default; }
.more-row { display: flex; justify-content: center; padding: 18px 0 6px; }
.bar-row { margin-bottom: 18px; gap: 12px; }
.find { width: 240px; flex: none; }
.src-grid { position: relative; display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 12px; }
.src { display: flex; flex-direction: column; padding: 14px 16px 12px; border-radius: 18px; min-width: 0; transition: opacity var(--t) var(--flow), transform var(--t) var(--flow), background var(--t) var(--flow); }
.src:hover { background: color-mix(in srgb, var(--surface) 100%, var(--g-hover) 60%); transform: translateY(-2px); }
.src-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.src-kind { font-size: 12px; font-weight: 500; color: var(--text-2); }
.src-kind.bad { color: var(--danger); }
.src-name { font: 600 16px/1.3 var(--display); }
.src-host { font-size: 12.5px; color: var(--text-3); margin-top: 2px; }
.src-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; min-height: 28px; }
.src-state { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--text-2); }
.src-acts { display: flex; gap: 2px; opacity: 0; transition: opacity var(--t) var(--flow); }
.src:hover .src-acts, .src:focus-within .src-acts { opacity: 1; }
.src.off > :not(.src-top), .src.off .src-kind { opacity: 0.42; }
.row-src.off > :not(.sw) { opacity: 0.42; }
.frow { display: flex; align-items: center; gap: 12px; }
.frow.top { align-items: flex-start; }
.frow > span:first-child { width: 78px; flex: none; color: var(--text-2); }

@media (max-width: 720px) {
  .bar-row { flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .bar-row > .grow { display: none; }
  .bar-row .find { width: auto; flex: 1 1 100%; }
  .bar-row > .muted { flex: 1 1 100%; }
  .bar-row .btn { padding: 0 12px; font-size: 13px; }
  .crumb { flex-wrap: wrap; }
  .fold-grid, .src-grid { grid-template-columns: 1fr; gap: 10px; }
  .frow { flex-direction: column; align-items: stretch; gap: 6px; }
  .frow > span:first-child { width: auto; padding: 0; }
  .frow > .grow { flex: none; }
  .row-src { gap: 10px; padding-inline: 12px; }
}
@media (hover: none) { .src-acts { opacity: 1; } }
</style>
