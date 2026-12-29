<template>
  <div class="lab" :class="embedded ? 'embedded' : 'page'">
    <!-- 放在设置里的时候：工具换成上面一排切换，不再占一条侧栏 -->
    <Seg v-if="embedded" v-model="tool" scroll class="tools-seg" :items="TOOLS.map((t) => ({ value: t.id, label: t.name }))" />
    <aside v-else class="nav">
      <div v-for="t in TOOLS" :key="t.id" class="item tool" :class="{ on: tool === t.id }" @click="tool = t.id">
        <span class="ic"><Icon :name="t.icon" /></span>
        <span class="grow"><b>{{ t.name }}</b><small class="faint">{{ t.desc }}</small></span>
      </div>
    </aside>
    <div class="body">
      <!-- 换一个工具：新的一页点了就淡入，不等旧的一页先退场 -->
        <div :key="tool" class="pane fade-in">
          <!-- 媒体嗅探 -->
          <template v-if="tool === 'sniff'">
            <div class="h1">媒体嗅探</div>
            <p class="muted lead">在隐藏的浏览器里打开页面，抓出其中的视频地址。用来验证某个页面能不能被嗅探。</p>
            <div class="glass thin card col">
              <div class="row"><label class="field grow"><Icon name="globe" /><input v-model="sn.url" placeholder="页面地址" @keydown.enter="sniff" /></label><button class="btn primary" :disabled="sn.busy || !sn.url" @click="sniff"><span v-if="sn.busy" class="spinner s"></span><Icon v-else name="radar" />开始嗅探</button></div>
              <div class="two">
                <label><span class="cap">正则匹配</span><span class="field sq"><input v-model="sn.customRegex" placeholder="留空用默认规则，如 \.m3u8" /></span></label>
                <label><span class="cap">正则排除</span><span class="field sq"><input v-model="sn.snifferExclude" placeholder="如 \.css|\.js" /></span></label>
                <label><span class="cap">初始脚本（页面加载前）</span><textarea v-model="sn.initScript" class="area" rows="3" placeholder="可留空"></textarea></label>
                <label><span class="cap">运行脚本（页面加载后）</span><textarea v-model="sn.runScript" class="area" rows="3" placeholder="例如 document.querySelector('.play').click()"></textarea></label>
              </div>
            </div>
            <div v-if="sn.result" class="glass thin card col">
              <div class="row"><i class="dot ok"></i><b class="grow">找到视频地址（{{ sn.result.ms }} ms）</b><button class="btn sm" @click="copy(sn.result.url)"><Icon name="copy" />复制</button><button class="btn sm primary" @click="pt.url = sn.result.url; pt.headers = JSON.stringify(sn.result.headers); tool = 'player'; $nextTick(testPlay)"><Icon name="play" />播放</button></div>
              <div class="out mono">{{ sn.result.url }}</div>
              <div class="out mono">{{ JSON.stringify(sn.result.headers, null, 2) }}</div>
            </div>
            <div v-if="sn.error" class="glass thin card row"><i class="dot bad"></i><span>{{ sn.error }}</span></div>
          </template>

          <!-- 播放测试 -->
          <template v-else-if="tool === 'player'">
            <div class="h1">播放测试</div>
            <p class="muted lead">直接播放一个视频地址，支持 m3u8、flv、mp4，可以附带请求头。</p>
            <div class="glass thin card col">
              <div class="row"><label class="field grow"><Icon name="link" /><input v-model="pt.url" placeholder="视频地址" @keydown.enter="testPlay" /></label><button class="btn primary" :disabled="!pt.url" @click="testPlay"><Icon name="play" />播放</button></div>
              <label><span class="cap">请求头（JSON，可留空）</span><span class="field sq"><input v-model="pt.headers" placeholder='{"Referer": "https://example.com/"}' /></span></label>
            </div>
            <div style="aspect-ratio:16/9;max-height:calc(100vh - 380px);margin-top:14px"><Player ref="player" title="播放测试"><template #settings><div class="faint" style="padding:10px">测试播放没有额外设置</div></template></Player></div>
            <div v-if="pt.info" class="faint mono" style="margin-top:8px">类型：{{ pt.info.kind }}　经本地代理：{{ pt.info.src }}</div>
          </template>

          <!-- 编解码 -->
          <template v-else-if="tool === 'codec'">
            <div class="h1">字符编码</div>
            <Seg v-model="cx.mode" style="margin:12px 0" :items="[{ value: 'codec', label: '编解码' }, { value: 'hash', label: '哈希' }, { value: 'cipher', label: '加解密' }, { value: 'rsa', label: 'RSA' }]" />
            <div :key="'cx' + cx.mode" class="glass thin card col fade-in">
              <div class="row wrap">
                <template v-if="cx.mode === 'codec'"><Sel v-model="cx.codec" :width="160" :options="algos.codec" /><Seg v-model="cx.op" sm :items="[{ value: 'encode', label: '编码' }, { value: 'decode', label: '解码' }]" /></template>
                <template v-else-if="cx.mode === 'hash'"><Sel v-model="cx.hash" :width="160" :options="algos.hash" /><label class="field sq grow"><input v-model="cx.hmac" placeholder="HMAC 密钥（留空则为普通哈希）" /></label></template>
                <template v-else-if="cx.mode === 'cipher'">
                  <Sel v-model="cx.cipher" :width="170" :options="algos.cipher" /><Seg v-model="cx.op2" sm :items="[{ value: 'encrypt', label: '加密' }, { value: 'decrypt', label: '解密' }]" />
                  <Sel v-model="cx.padding" :width="130" sm :options="[{ value: 'pkcs7', label: 'Pkcs7' }, { value: 'zero', label: 'Zero' }, { value: 'none', label: 'NoPadding' }]" />
                  <Sel v-model="cx.outEnc" :width="120" sm :options="[{ value: 'base64', label: 'Base64' }, { value: 'hex', label: 'Hex' }]" />
                </template>
                <template v-else><Seg v-model="cx.op2" sm :items="[{ value: 'encrypt', label: '公钥加密' }, { value: 'decrypt', label: '私钥解密' }]" /><Sel v-model="cx.rsaPad" :width="130" sm :options="[{ value: 'pkcs1', label: 'PKCS1' }, { value: 'oaep', label: 'OAEP' }]" /></template>
                <span class="grow"></span><button class="btn primary" @click="runCodec"><Icon name="bolt" />执行</button>
              </div>
              <div v-if="cx.mode === 'cipher'" class="two"><label><span class="cap">密钥（UTF-8）</span><span class="field sq"><input v-model="cx.key" /></span></label><label><span class="cap">偏移 IV（UTF-8）</span><span class="field sq"><input v-model="cx.iv" /></span></label></div>
              <label v-if="cx.mode === 'rsa'"><span class="cap">{{ cx.op2 === 'encrypt' ? '公钥' : '私钥' }}（PEM 或 Base64）</span><textarea v-model="cx.rsaKey" class="area" rows="4"></textarea></label>
              <div class="two"><label><span class="cap">输入</span><textarea v-model="cx.input" class="area" rows="9"></textarea></label><label><span class="cap row">输出<span class="grow"></span><a v-if="cx.output" @click="copy(cx.output)">复制</a></span><textarea :value="cx.output" class="area" rows="9" readonly></textarea></label></div>
            </div>
          </template>

          <!-- 文本对比 -->
          <template v-else-if="tool === 'diff'">
            <div class="h1">文本对比</div>
            <p class="muted lead">按行比较两段文本，常用来对比两份配置或规则。</p>
            <div class="two"><label><span class="cap">原始</span><textarea v-model="df.a" class="area" rows="9"></textarea></label><label><span class="cap">目标</span><textarea v-model="df.b" class="area" rows="9"></textarea></label></div>
            <div class="glass thin card" style="padding:0;overflow:hidden">
              <div class="row" style="padding:10px 14px"><b class="grow">差异</b><span style="color:var(--ok)">+{{ diff.add }}</span><span style="color:var(--danger)">−{{ diff.del }}</span></div>
              <div class="diff mono"><div v-for="(l, i) in diff.lines" :key="i" :class="l.t"><span class="sign">{{ l.t === 'add' ? '+' : l.t === 'del' ? '−' : ' ' }}</span>{{ l.s }}</div><div v-if="!diff.lines.length" class="faint" style="padding:12px 14px">两边都是空的</div></div>
            </div>
          </template>

          <!-- 写源调试 -->
          <template v-else>
            <div class="h1">写源调试</div>
            <p class="muted lead">不用导入配置，直接运行一个源并查看每一步返回的数据。drpy 规则可以把代码直接贴进「扩展」。</p>
            <div class="glass thin card col">
              <div class="row"><Sel v-model="dbg.kind" :width="230" :options="DBG_KINDS" /><label class="field sq grow"><input v-model="dbg.api" :placeholder="dbg.kind === 'js' ? '引擎或爬虫地址，例如 drpy2.min.js 的地址' : '接口 / 站点地址'" /></label></div>
              <textarea v-model="dbg.ext" class="area" rows="7" placeholder="扩展 ext：规则代码、规则 JSON 或规则地址"></textarea>
              <div class="row wrap">
                <button v-for="a in ACTIONS" :key="a.id" class="btn" :class="{ on: dbg.method === a.id }" :disabled="dbg.busy" @click="runDebug(a.id)">{{ a.name }}</button>
                <span v-if="dbg.busy" class="spinner"></span>
              </div>
              <div class="row wrap">
                <label class="field sq" style="width:150px"><input v-model="dbg.tid" placeholder="分类 tid" /></label><label class="field sq" style="width:80px"><input v-model.number="dbg.pg" type="number" min="1" placeholder="页" /></label>
                <label class="field sq grow"><input v-model="dbg.id" placeholder="详情 id / 播放 id" /></label><label class="field sq" style="width:130px"><input v-model="dbg.flag" placeholder="线路 flag" /></label><label class="field sq" style="width:150px"><input v-model="dbg.wd" placeholder="搜索词" /></label>
              </div>
            </div>
            <div class="glass thin card col">
              <div class="row"><b class="grow">返回数据</b><span v-if="dbg.ms" class="faint">{{ dbg.ms }} ms</span><button v-if="dbg.out" class="btn sm" @click="copy(dbg.out)"><Icon name="copy" />复制</button></div>
              <pre class="out mono" :class="{ err: dbg.err }">{{ dbg.out || '点上面的按钮运行对应的步骤；点列表里的条目可以把 id 填进输入框' }}</pre>
              <div v-if="dbg.picks.length" class="row wrap" style="gap:6px"><span v-for="p in dbg.picks" :key="p.v" class="chip" @click="applyPick(p)">{{ p.n }}</span></div>
            </div>
            <div class="cap" style="margin:20px 4px 8px">规则测试</div>
            <div class="glass thin card col">
              <div class="row"><label class="field sq grow"><input v-model="rl.url" placeholder="页面地址（会抓取源码）" /></label><Seg v-model="rl.mode" sm :items="[{ value: 'pdfa', label: '列表 pdfa' }, { value: 'pdfh', label: '节点 pdfh' }, { value: 'pd', label: '链接 pd' }]" /></div>
              <div class="row"><label class="field sq grow"><input v-model="rl.rule" placeholder="规则，例如 body&&.list li 或 a&&href" @keydown.enter="runRule" /></label><button class="btn primary" :disabled="rl.busy" @click="runRule">测试</button></div>
              <pre v-if="rl.out" class="out mono">{{ rl.out }}</pre>
            </div>
          </template>
        </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { state, call, errMsg, toast } from '../lib/store.js';
import Icon from '../components/Icon.vue';
import Seg from '../components/Seg.vue';
import Sel from '../components/Sel.vue';
import Player from '../components/Player.vue';

defineProps({ embedded: Boolean });
const TOOLS = [
  { id: 'sniff', name: '媒体嗅探', desc: '从页面里抓视频地址', icon: 'radar' },
  { id: 'player', name: '播放测试', desc: '直接播放一个地址', icon: 'play' },
  { id: 'codec', name: '字符编码', desc: '编解码、哈希、加解密', icon: 'key' },
  { id: 'diff', name: '文本对比', desc: '按行比较两段文本', icon: 'diff' },
  { id: 'debug', name: '写源调试', desc: '逐步运行源和规则', icon: 'code' },
];
const DBG_KINDS = [{ value: 'js', label: 'JS 爬虫（drpy2 / CatVod）' }, { value: 'xbpq', label: 'XBPQ 规则' }, { value: 'xyq', label: 'XYQ 规则' }, { value: 'appys', label: 'AppYsV2 接口' }, { value: 'appget', label: 'AppGet 接口' }, { value: 'appqi', label: 'AppQi 接口' }, { value: 'appfox', label: 'AppFox 接口' }, { value: 'cms', label: '苹果CMS JSON' }, { value: 'remote', label: 'T4 远程爬虫' }, { value: 'catvod', label: 'CatVod 服务' }, { value: 'py', label: 'Python 爬虫' }];
const ACTIONS = [{ id: 'home', name: '首页 / 分类' }, { id: 'category', name: '列表' }, { id: 'detail', name: '详情' }, { id: 'search', name: '搜索' }, { id: 'play', name: '播放' }];
const tool = ref('sniff');
const player = ref(null);
const algos = ref({ codec: [], hash: [], cipher: [] });
const sn = reactive({ url: '', customRegex: '', snifferExclude: '', initScript: '', runScript: '', busy: false, result: null, error: '' });
const pt = reactive({ url: '', headers: '', info: null });
const cx = reactive({ mode: 'codec', codec: 'base64', op: 'encode', hash: 'md5', hmac: '', cipher: 'aes-128-cbc', op2: 'encrypt', padding: 'pkcs7', outEnc: 'base64', key: '', iv: '', rsaKey: '', rsaPad: 'pkcs1', input: '', output: '' });
const df = reactive({ a: '', b: '' });
const dbg = reactive({ kind: 'js', api: '', ext: '', method: '', tid: '', pg: 1, id: '', flag: '', wd: '', busy: false, out: '', err: false, ms: 0, picks: [] });
const rl = reactive({ url: '', rule: '', mode: 'pdfa', out: '', busy: false });

async function copy(t) { await call('app.copy', t); toast('已复制', 'ok'); }

async function sniff() {
  sn.busy = true; sn.result = null; sn.error = '';
  try { sn.result = await call('lab.sniff', { url: sn.url, customRegex: sn.customRegex, snifferExclude: sn.snifferExclude, initScript: sn.initScript, runScript: sn.runScript }); } catch (e) { sn.error = errMsg(e); }
  sn.busy = false;
}

async function testPlay() {
  let headers = {};
  if (pt.headers.trim()) { try { headers = JSON.parse(pt.headers); } catch { toast('请求头不是合法的 JSON', 'error'); return; } }
  try {
    pt.info = await call('play.playable', pt.url.trim(), headers);
    player.value.play({ src: pt.info.src, kind: pt.info.kind });
  } catch (e) { toast(errMsg(e), 'error'); }
}

async function runCodec() {
  try {
    if (cx.mode === 'codec') cx.output = await call('lab.codec', { algo: cx.codec, op: cx.op, text: cx.input });
    else if (cx.mode === 'hash') cx.output = await call('lab.hash', { algo: cx.hash, text: cx.input, key: cx.hmac });
    else if (cx.mode === 'cipher') cx.output = await call('lab.cipher', { algo: cx.cipher, op: cx.op2, text: cx.input, key: cx.key, iv: cx.iv, padding: cx.padding, outEnc: cx.op2 === 'encrypt' ? cx.outEnc : 'utf8', inEnc: cx.op2 === 'decrypt' ? cx.outEnc : 'utf8' });
    else cx.output = await call('lab.rsa', { op: cx.op2, text: cx.input, key: cx.rsaKey, padding: cx.rsaPad });
  } catch (e) { cx.output = ''; toast('执行失败：' + errMsg(e), 'error', 5000); }
}

// 按行 LCS 对比
const diff = computed(() => {
  const a = df.a.split('\n');
  const b = df.b.split('\n');
  if (!df.a && !df.b) return { lines: [], add: 0, del: 0 };
  if (a.length * b.length > 4e6) return { lines: [{ t: 'del', s: '文本太长，无法对比（两边行数乘积超过 400 万）' }], add: 0, del: 0 };
  const m = a.length; const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const lines = []; let i = 0; let j = 0; let add = 0; let del = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) { lines.push({ t: 'same', s: a[i] }); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { lines.push({ t: 'del', s: a[i++] }); del++; } else { lines.push({ t: 'add', s: b[j++] }); add++; }
  }
  while (i < m) { lines.push({ t: 'del', s: a[i++] }); del++; }
  while (j < n) { lines.push({ t: 'add', s: b[j++] }); add++; }
  return { lines, add, del };
});

async function runDebug(method) {
  dbg.method = method; dbg.busy = true; dbg.err = false; dbg.picks = [];
  const t = Date.now();
  try {
    const r = await call('lab.debug', { kind: dbg.kind, api: dbg.api.trim(), ext: dbg.ext, method, args: { tid: dbg.tid, pg: dbg.pg, id: dbg.id, flag: dbg.flag, wd: dbg.wd } });
    dbg.out = JSON.stringify(r, (k, v) => (k === 'pic' ? undefined : v), 2);
    if (method === 'home') dbg.picks = (r.class || []).map((c) => ({ n: c.type_name, v: c.type_id, f: 'tid' }));
    else if (method === 'category' || method === 'search') dbg.picks = (r.list || []).slice(0, 30).map((v) => ({ n: v.vod_name, v: v.vod_id, f: 'id' }));
    else if (method === 'detail') dbg.picks = (r.flags || []).flatMap((f) => f.episodes.slice(0, 12).map((e) => ({ n: `${f.flag} · ${e.name}`, v: e.url, f: 'id', flag: f.flag })));
  } catch (e) { dbg.out = errMsg(e); dbg.err = true; }
  dbg.ms = Date.now() - t;
  dbg.busy = false;
}
function applyPick(p) { dbg[p.f] = p.v; if (p.flag) dbg.flag = p.flag; toast(`已填入 ${p.f === 'tid' ? '分类' : 'id'}：${String(p.v).slice(0, 40)}`); }

async function runRule() {
  rl.busy = true;
  try { const r = await call('lab.rule', { url: rl.url.trim(), rule: rl.rule, mode: rl.mode }); rl.out = Array.isArray(r.result) ? `共 ${r.result.length} 项\n\n` + r.result.map((x, i) => `[${i}] ${x}`).join('\n\n') : (r.result || '（空）'); } catch (e) { rl.out = errMsg(e); }
  rl.busy = false;
}

onMounted(async () => {
  try { algos.value = await call('lab.algorithms'); } catch { /* 忽略 */ }
  const js = state.lib.sites.find((s) => s.kind === 'js' && /drpy/i.test(s.api));
  if (js) dbg.api = js.api;
});
</script>

<style scoped>
.lab { display: flex; gap: 28px; overflow: hidden; padding-bottom: 20px; }
.lab.embedded { display: block; overflow: visible; padding: 0; }
.lab.embedded .body { overflow: visible; padding: 0; }
.lab.embedded .pane { max-width: none; }
.lab.embedded :deep(.h1) { display: none; }
.tools-seg { margin: 4px 0 18px; }
.nav { width: 220px; flex: none; align-self: flex-start; }
.tool { padding: 10px; gap: 12px; }
.tool b { display: block; font-weight: 600; }
.tool small { font-size: 12px; font-weight: 400; }
.ic { width: 34px; height: 34px; border-radius: 9px; display: grid; place-items: center; flex: none; background: var(--g-fill-thin); transition: transform var(--t) var(--spring), background var(--t-fast), color var(--t-fast); }
.tool:hover .ic { transform: scale(1.08); }
.tool.on .ic { background: var(--accent); color: var(--on-accent); }
.ic svg { width: 18px; height: 18px; }
.body { flex: 1; min-width: 0; overflow: auto; padding: 4px 6px 30px 2px; }
.pane { max-width: 980px; }
.lead { margin: 6px 0 14px; }
.card { padding: 16px; border-radius: var(--r); margin-top: 12px; gap: 12px; }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
label > .cap { display: flex; margin-bottom: 6px; }
label > .field { display: flex; }
.out { margin: 0; padding: 10px 12px; border-radius: var(--r-sm); background: var(--g-fill-thin); white-space: pre-wrap; word-break: break-all; max-height: 380px; overflow: auto; user-select: text; }
.out.err { color: var(--danger); }
.diff { max-height: 420px; overflow: auto; border-top: 1px solid var(--line); user-select: text; }
.diff > div { padding: 1px 14px; white-space: pre-wrap; word-break: break-all; }
.diff .add { background: color-mix(in srgb, var(--ok) 16%, transparent); }
.diff .del { background: color-mix(in srgb, var(--danger) 16%, transparent); }
.diff .sign { display: inline-block; width: 16px; opacity: 0.6; }
@media (max-width: 720px) {
  .lab { flex-direction: column; gap: 10px; overflow: auto; }
  .nav { width: auto; align-self: stretch; }
  .body { overflow: visible; padding: 4px 0 calc(24px + var(--sab, 0px)); }
  .two { grid-template-columns: 1fr; }
  .card { padding: 14px 12px; }
  .card > .row, .card .row:has(> .field) { flex-wrap: wrap; }
  .card .row > .field.grow { flex: 1 1 100%; }
}
</style>
