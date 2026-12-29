<template>
  <div class="page settings">
    <aside ref="navBox" class="nav">
      <template v-for="g in NAV" :key="g.title">
        <div class="cap" style="padding:14px 11px 4px">{{ g.title }}</div>
        <div v-for="n in g.items" :key="n.id" class="item" :class="{ on: tab === n.id }" @click="tab = n.id"><Icon :name="n.icon" style="width:17px;height:17px" /><span>{{ n.name }}</span></div>
      </template>
    </aside>
    <div class="body page-scroll">
      <!-- 换一页设置：新的一页点了就淡入，不等旧的一页先退场 -->
        <div :key="tab" class="pane fade-in">
          <!-- 实验室：默认收在这里，也可以放回导航栏 -->
          <template v-if="tab === 'lab'">
            <div class="h1">实验室</div>
            <div class="glass thin group" style="margin-bottom:18px">
              <Row label="在导航栏显示实验室" hint="关闭时，实验室收在设置里"><Sw :model-value="s.navLab" @change="(v) => set('navLab', v)" /></Row>
            </div>
            <Lab embedded />
          </template>
          <!-- 数据 -->
          <template v-else-if="tab === 'data'">
            <div class="h1">数据</div>
            <div class="cap sec">备份与同步</div>
            <div class="glass thin group">
              <Row label="备份文件" hint="源、设置、历史、收藏一起导出"><button class="btn" @click="exportFile"><Icon name="share" />导出</button><button class="btn" @click="importFile('override')">导入并覆盖</button><button class="btn" @click="importFile('append')">导入并追加</button></Row>
                <Row label="WebDAV 地址" hint="坚果云等网盘都支持"><label class="field sq grow"><input v-model="s.sync.url" placeholder="https://dav.jianguoyun.com/dav/" @change="setIn('sync', { url: s.sync.url })" /></label></Row>
                <Row label="账号"><label class="field sq grow"><input v-model="s.sync.username" placeholder="用户名" @change="setIn('sync', { username: s.sync.username })" /></label><label class="field sq grow"><input v-model="s.sync.password" type="password" placeholder="应用密码 / 授权码" @change="setIn('sync', { password: s.sync.password })" /></label></Row>
              <Row label="启动时自动备份"><Sw :model-value="s.sync.auto" @change="(v) => setIn('sync', { auto: v })" /></Row>
              <Row label="立即同步"><button class="btn" :class="{ spin: syncing === 'up' }" @click="doSync('up')"><Icon name="cloud" />备份到云端</button><button class="btn" :class="{ spin: syncing === 'down' }" @click="doSync('down')"><Icon name="download" />从云端恢复</button></Row>
            </div>
            <div class="cap sec">清理</div>
            <div class="glass thin group">
              <Row label="清除数据" hint="选中后点清除"><div class="row wrap" style="justify-content:flex-end;gap:7px"><span v-for="c in CLEAR" :key="c.id" class="chip" :class="{ on: clearPick.has(c.id) }" @click="clearPick.has(c.id) ? clearPick.delete(c.id) : clearPick.add(c.id)">{{ c.name }}</span></div><button class="btn danger" :disabled="!clearPick.size" @click="clearData">清除</button></Row>
              <Row label="缓存" :hint="cacheHint"><span class="cache-size">{{ cache ? '当前 ' + size(cache.total) : '正在统计…' }}</span><button class="btn" :class="{ spin: clearing }" :disabled="clearing" @click="clearCache">清除缓存</button></Row>
              <Row label="恢复默认设置" hint="各项设置改回默认值；源、观看记录、收藏和缓存都不动"><button class="btn defaults-btn" @click="defaultsOpen = true">恢复默认设置</button></Row>
              <Row label="恢复出厂设置" :hint="IOS ? '删除全部数据并退出' : '删除全部数据并重启'"><button class="btn danger" @click="resetOpen = true">恢复出厂</button></Row>
            </div>
          </template>

          <!-- 外观 -->
          <template v-else-if="tab === 'look'">
            <div class="h1">外观</div>
            <div class="cap sec">主题</div>
            <div class="glass thin group">
              <Row label="明暗"><Seg :model-value="s.theme" :items="[{ value: 'auto', label: '跟随系统' }, { value: 'light', label: '浅色' }, { value: 'dark', label: '深色' }]" @change="(v) => set('theme', v)" /></Row>
            </div>
            <div class="cap sec">大小</div>
            <div class="glass thin group">
              <Row label="界面缩放"><Seg :model-value="s.zoom" :items="[{ value: 0.9, label: '小' }, { value: 1, label: '标准' }, { value: 1.1, label: '大' }, { value: 1.25, label: '特大' }]" @change="(v) => set('zoom', v)" /></Row>
            </div>
          </template>

          <!-- 影视 -->
          <template v-else-if="tab === 'film'">
            <div class="h1">影视</div>
            <div class="cap sec">片库</div>
            <div class="glass thin group">
              <Row label="片库" :hint="catStats.updating ? '正在更新…' : `${catStats.total} 部，来自 ${catStats.done} 个源${catStats.failed ? '，' + catStats.failed + ' 个源没有连上' : ''}${catStats.time ? '，' + ago(catStats.time) + '更新' : ''}`">
                <button class="btn sm" :class="{ spin: catStats.updating }" @click="catRefresh"><Icon name="refresh" />立即更新</button>
                <button class="btn sm" @click="catReset">重新整理</button>
              </Row>
              <Row label="剧集博物馆" :hint="`存在本机的影视资料库，不依赖你的源。已收录 ${mStats.total} 部${museumBuild}${mStats.error ? '，资料接口暂时连不上' : ''}`"><Sw :model-value="s.museum !== false" @change="(v) => { set('museum', v); if (v) call('museum.sync'); }" /></Row>
            </div>
            <div class="cap sec">站点</div>
            <div class="glass thin group">
              <Row label="内容过滤" hint="隐藏成人向分类"><Sw :model-value="s.contentFilter" @change="(v) => set('contentFilter', v)" /></Row>
              <Row label="自动清除跑不了的源" :hint="`导入时清掉${HERE}上用不了的源、解析和直播`"><Sw class="jar-sw" :model-value="s.autoDropJar !== false" @change="(v) => { set('autoDropJar', v).then(refresh); }" /></Row>
              <Row v-if="s.autoDropJar === false" label="显示不支持的站点" :hint="`安卓 Jar 站点无法在${HERE}上运行`"><Sw :model-value="s.showUnsupported" @change="(v) => set('showUnsupported', v)" /></Row>
              <Row label="请求超时" hint="秒"><label class="field sq num"><input v-model.number="s.timeout" type="number" min="5" @change="set('timeout', s.timeout)" /></label></Row>
              <Row label="搜索并发"><label class="field sq num"><input v-model.number="s.searchConcurrency" type="number" min="1" max="16" @change="set('searchConcurrency', s.searchConcurrency)" /></label></Row>
            </div>
          </template>

          <!-- 播放 -->
          <template v-else-if="tab === 'play'">
            <div class="h1">播放</div>
            <div class="cap sec">播放器</div>
            <div class="glass thin group">
              <Row label="解析方式" hint="自动匹配按线路挑，超级解析全部一起试，失败会自动换"><Sel quick :model-value="s.parseName" :options="state.lib.parses.map((p) => ({ value: p.name, label: p.name }))" @change="(v) => set('parseName', v)" /></Row>
              <Row v-if="!isMobile" label="外部播放器" hint="PotPlayer / VLC / mpv / IINA"><label class="field sq grow"><input v-model="s.externalPlayer" placeholder="程序路径" @change="set('externalPlayer', s.externalPlayer)" /></label><button class="btn" @click="pick('app.pickPlayer', 'externalPlayer')">选择</button></Row>
              <Row label="循环播放"><Sw :model-value="s.loop" @change="(v) => set('loop', v)" /></Row>
              <Row label="跳过片头 / 片尾" hint="秒"><label class="field sq num"><input v-model.number="s.skipIntro" type="number" min="0" @change="set('skipIntro', s.skipIntro)" /></label><label class="field sq num"><input v-model.number="s.skipOutro" type="number" min="0" @change="set('skipOutro', s.skipOutro)" /></label></Row>
              <Row v-if="isMobile" label="下载目录"><span class="faint path">{{ IOS ? '「文件」里的「浮生缀影录」' : info.downloadDir }}</span></Row>
              <Row v-else label="下载目录"><label class="field sq grow"><input v-model="s.downloadDir" :placeholder="'默认：' + (info.downloadDir || '下载/浮生缀影录')" @change="set('downloadDir', s.downloadDir)" /></label><button class="btn" @click="pick('app.pickDir', 'downloadDir')">选择</button></Row>
            </div>
            <div class="cap sec">去广告与嗅探</div>
            <div class="glass thin group">
              <Row label="按规则去广告" hint="使用配置里的 rules"><Sw :model-value="s.adFilter" @change="(v) => set('adFilter', v)" /></Row>
              <Row label="智能去广告" hint="识别 m3u8 里插播的片段"><Sw :model-value="s.smartAdFilter" @change="(v) => set('smartAdFilter', v)" /></Row>
              <Row label="嗅探方式"><Seg :model-value="s.sniffer.type" :items="[{ value: 'builtin', label: '内置浏览器' }, { value: 'thirdParty', label: '第三方接口' }]" @change="(v) => setIn('sniffer', { type: v })" /></Row>
              <Row v-if="s.sniffer.type === 'thirdParty'" label="嗅探接口" hint="GET ?url=页面地址，返回 {url, headers}"><label class="field sq grow"><input v-model="s.sniffer.url" placeholder="http://127.0.0.1:5708/sniffer" @change="setIn('sniffer', { url: s.sniffer.url })" /></label></Row>
              <Row label="嗅探 / 解析超时" hint="秒"><label class="field sq num"><input v-model.number="s.sniffTimeout" type="number" min="5" @change="set('sniffTimeout', s.sniffTimeout)" /></label><label class="field sq num"><input v-model.number="s.playTimeout" type="number" min="10" @change="set('playTimeout', s.playTimeout)" /></label></Row>
            </div>
            <div class="cap sec">弹幕</div>
            <div class="glass thin group">
              <Row label="启用弹幕"><Sw :model-value="s.barrage.enabled" @change="(v) => setIn('barrage', { enabled: v })" /></Row>
              <Row label="弹幕接口" hint="地址里用 {id} 代表视频页地址"><label class="field sq grow"><input v-model="s.barrage.url" placeholder="https://…/?url={id}" @change="setIn('barrage', { url: s.barrage.url })" /></label></Row>
              <Row label="数据字段" hint="返回 JSON 里弹幕数组的路径"><label class="field sq" style="width:160px"><input v-model="s.barrage.key" @change="setIn('barrage', { key: s.barrage.key })" /></label></Row>
              <Row label="适用线路"><label class="field sq grow"><input :value="s.barrage.support.join(', ')" @change="setIn('barrage', { support: $event.target.value.split(/[,，\s]+/).filter(Boolean) })" /></label></Row>
              <Row label="字段位置" hint="时间 / 类型 / 颜色 / 文本 的下标"><label v-for="k in ['start', 'type', 'color', 'text']" :key="k" class="field sq num"><input v-model.number="s.barrage[k]" type="number" min="0" @change="setIn('barrage', { [k]: s.barrage[k] })" /></label></Row>
              <Row label="不透明度"><input class="slider" type="range" min="0.2" max="1" step="0.05" :value="s.barrage.opacity" :style="{ '--p': (s.barrage.opacity - 0.2) / 0.8 * 100 + '%' }" style="width:180px" @change="setIn('barrage', { opacity: +$event.target.value })" /></Row>
              <Row label="显示区域"><Seg :model-value="s.barrage.area" sm :items="[{ value: 0.25, label: '1/4 屏' }, { value: 0.5, label: '半屏' }, { value: 0.75, label: '3/4 屏' }, { value: 1, label: '全屏' }]" @change="(v) => setIn('barrage', { area: v })" /></Row>
            </div>
          </template>

          <!-- 直播 -->
          <template v-else-if="tab === 'livecfg'">
            <div class="h1">直播</div>
            <div class="cap sec">默认数据</div>
            <div class="glass thin group">
              <Row label="节目单" hint="支持 {name} {date} 模板或 XMLTV 地址；单个直播源的设置优先"><label class="field sq grow"><input v-model="s.liveEpg" @change="set('liveEpg', s.liveEpg)" /></label></Row>
              <Row label="台标" hint="支持 {name}"><label class="field sq grow"><input v-model="s.liveLogo" @change="set('liveLogo', s.liveLogo)" /></label></Row>
              <Row label="在导航栏显示直播" hint="关闭时，直播入口收在右上角的工具里"><Sw :model-value="s.navLive" @change="(v) => set('navLive', v)" /></Row>
              <Row label="测速按钮"><Sw :model-value="s.liveDelay !== false" @change="(v) => set('liveDelay', v)" /></Row>
              <Row label="IPv6 标识"><Sw :model-value="s.liveIpMark" @change="(v) => set('liveIpMark', v)" /></Row>
            </div>
          </template>

          <!-- 网络 -->
          <template v-else-if="tab === 'net'">
            <div class="h1">网络</div>
            <div class="cap sec">代理</div>
            <div class="glass thin group">
              <Row label="网络代理"><Seg :model-value="s.proxy.type" :items="[{ value: 'system', label: '系统代理' }, { value: 'custom', label: '自定义' }, { value: 'direct', label: '不使用' }]" @change="(v) => setIn('proxy', { type: v })" /></Row>
              <template v-if="s.proxy.type === 'custom'">
                <Row label="代理地址" hint="http:// 或 socks5://"><label class="field sq grow"><input v-model="s.proxy.url" placeholder="socks5://127.0.0.1:7890" @change="setIn('proxy', { url: s.proxy.url })" /></label></Row>
                <Row label="绕过规则"><label class="field sq grow"><input v-model="s.proxy.bypass" placeholder="localhost,127.0.0.1,::1" @change="setIn('proxy', { bypass: s.proxy.bypass })" /></label></Row>
              </template>
            </div>
            <div class="cap sec">安全</div>
            <div class="glass thin group">
              <Row label="User-Agent" hint="内置浏览器和嗅探使用，留空用默认"><label class="field sq grow"><input v-model="s.ua" placeholder="Mozilla/5.0 …" @change="set('ua', s.ua)" /></label></Row>
              <Row label="DNS over HTTPS" hint="留空使用系统 DNS"><label class="field sq grow"><input v-model="s.dns" placeholder="https://doh.pub/dns-query" @change="set('dns', s.dns)" /></label></Row>
              <Row label="本地代理端口" :hint="`重启后生效，当前 ${info.port || ''}`"><label class="field sq num"><input v-model.number="s.proxyPort" type="number" @change="set('proxyPort', s.proxyPort)" /></label></Row>
            </div>
            <div class="cap sec">爬虫</div>
            <div class="glass thin group">
              <Row label="JS 库镜像" hint="缺少 assets://js/lib 里的库时从这里下载"><label class="field sq grow"><input v-model="s.jsLibMirror" placeholder="多个地址用空格分隔" @change="set('jsLibMirror', s.jsLibMirror)" /></label></Row>
              <Row v-if="isMobile" label="Python" hint="自带 Python 和常用依赖；脚本用到没带的模块会自动补装"><span class="faint">{{ IOS ? '3.13' : '3.12' }}</span></Row>
              <Row v-else label="Python" :hint="info.pythonBundled ? '程序自带 Python 和常用依赖，Python 爬虫直接能用；脚本用到没带的模块会自动补装' : info.python ? '用的是电脑上的：' + info.python + '；脚本缺模块时会自动补装' : '这个系统的版本没有自带 Python，装一个 Python 3 就能用 Python 爬虫'"><label class="field sq grow"><input v-model="s.pythonPath" :placeholder="info.pythonBundled ? '留空用程序自带的' : '留空自动查找'" @change="set('pythonPath', s.pythonPath).then(loadInfo)" /></label><button v-if="!info.pythonBundled" class="btn" :class="{ spin: pipBusy }" @click="installPy">安装依赖</button></Row>
            </div>
          </template>

          <!-- 系统 -->
          <template v-else-if="tab === 'sys'">
            <div class="h1">系统</div>
            <!-- 窗口、托盘、快捷键：手机上没有这些 -->
            <template v-if="!isMobile">
              <div class="cap sec">行为</div>
              <div class="glass thin group">
                <Row label="老板键" hint="全局快捷键：一键隐藏并静音"><label class="field sq" style="width:210px"><input :value="s.bossKey" placeholder="点这里后按下组合键" readonly @keydown.prevent="captureKey" /></label><button v-if="s.bossKey" class="btn icon sm ghost" @click="set('bossKey', '')"><Icon name="close" /></button></Row>
                <Row label="开机自启"><Sw :model-value="s.autoLaunch" @change="(v) => set('autoLaunch', v)" /></Row>
                <Row label="托盘图标"><Sw :model-value="s.tray" @change="(v) => set('tray', v)" /></Row>
                <Row label="关闭时最小化到托盘"><Sw :model-value="s.closeToTray" @change="(v) => set('closeToTray', v)" /></Row>
                <Row label="记住窗口位置"><Sw :model-value="s.rememberWindow" @change="(v) => set('rememberWindow', v)" /></Row>
                <Row label="硬件加速" hint="重启后生效"><Sw :model-value="s.hardwareAcceleration" @change="(v) => set('hardwareAcceleration', v)" /></Row>
                <Row label="调试模式" hint="启动时打开开发者工具"><Sw :model-value="s.debug" @change="(v) => set('debug', v)" /></Row>
              </div>
            </template>
            <div class="cap sec">其他</div>
            <div class="glass thin group">
              <Row v-if="!isMobile" label="数据目录" :hint="info.dataLocal ? '所有数据都存在程序自己的文件夹里，不往别处写' : ''"><span class="faint ell mono grow" style="text-align:right">{{ info.dataDir }}</span><button v-if="!isMobile" class="btn" @click="call('app.openDataDir')">打开</button></Row>
              <Row v-if="!IOS" label="重启应用"><button class="btn" @click="call('app.relaunch')">立即重启</button></Row>
            </div>
          </template>

          <!-- 日志 -->
          <template v-else-if="tab === 'log'">
            <div class="row log-head"><div class="h1 grow">日志</div><Seg v-model="logLevel" sm :items="[{ value: '', label: '全部' }, { value: 'warn', label: '警告' }, { value: 'error', label: '错误' }]" /><button class="btn" @click="copyLogs"><Icon name="copy" />复制</button><button class="btn" @click="clearLogs"><Icon name="trash" />清空</button></div>
            <div ref="logBox" class="glass thin logs"><div v-for="(l, i) in shownLogs" :key="i" class="log" :class="l.level"><span class="faint">{{ time(l.t) }}</span> <b>{{ l.tag }}</b> {{ l.msg }}</div><div v-if="!shownLogs.length" class="faint">暂无日志</div></div>
          </template>

          <!-- 关于 -->
          <template v-else>
            <div class="h1">关于</div>
            <div class="cap sec">版本</div>
            <div class="glass thin group">
              <Row label="浮生缀影录"><span class="muted">{{ info.version }}</span></Row>
              <template v-if="!isMobile">
                <Row label="Electron"><span class="muted">{{ info.electron }}</span></Row>
                <Row label="Chromium"><span class="muted">{{ info.chrome }}</span></Row>
              </template>
              <Row v-else :label="IOS ? 'WebKit' : 'WebView'"><span class="muted">{{ WEBVIEW }}</span></Row>
              <Row label="使用须知"><button class="btn" @click="setSetting({ disclaimerAgreed: false })">再看一遍</button></Row>
            </div>
            <div class="cap sec">许可</div>
            <div class="glass thin" style="padding:14px 16px"><p class="muted md">以 AGPL-3.0 许可开源。软件本身不提供任何影视内容，所有数据来自你自己导入的配置。</p></div>
            <div class="cap sec">致谢</div>
            <div class="glass thin" style="padding:14px 16px"><p class="muted md">功能设计参考了 zyfun（Hiram-Wong，AGPL-3.0），其中 XBPQ、XYQ、AppYsV2 适配器移植自该项目；海阔规则解析移植自 FongMi/TV（GPL-3.0）；drpy 规则引擎来自 hjdhnx/dr_py。另外使用了 Electron、Vue、hls.js、mpegts.js、QuickJS（quickjs-emscripten）、cheerio 等开源项目。</p></div>
          </template>
        </div>
    </div>

    <Sheet :open="defaultsOpen" title="恢复默认设置" :width="420" @close="defaultsOpen = false">
      <p class="muted">外观、影视、播放、直播、网络、系统这几页的设置都会改回默认值。源、观看记录、收藏、同步账号和缓存不受影响。</p>
      <template #foot><button class="btn" @click="defaultsOpen = false">取消</button><button class="btn primary defaults-ok" @click="restoreDefaults">恢复默认设置</button></template>
    </Sheet>

    <Sheet :open="resetOpen" title="恢复出厂设置" :width="420" @close="resetOpen = false">
      <p class="muted">会删除所有的源、设置、历史和收藏，然后{{ IOS ? '退出应用' : '重启应用' }}。这个操作无法撤销。</p>
      <template #foot><button class="btn" @click="resetOpen = false">取消</button><button class="btn danger" @click="call('data.factoryReset')">{{ IOS ? '删除并退出' : '删除并重启' }}</button></template>
    </Sheet>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { state, call, on, toast, errMsg, refresh, setSetting, isMobile, platform, HERE } from '../lib/store.js';
import Icon from '../components/Icon.vue';
import Seg from '../components/Seg.vue';
import Sel from '../components/Sel.vue';
import Sw from '../components/Sw.vue';
import Row from '../components/Row.vue';
import Sheet from '../components/Sheet.vue';
import Lab from './Lab.vue';

const IOS = platform === 'ios'; // 苹果不让程序自己重新打开
const NAV = [
  { title: '偏好', items: [{ id: 'look', name: '外观', icon: 'palette' }, { id: 'film', name: '影视', icon: 'film' }, { id: 'play', name: '播放', icon: 'play' }, { id: 'livecfg', name: '直播', icon: 'live' }, { id: 'net', name: '网络', icon: 'globe' }, { id: 'sys', name: '系统', icon: 'gear' }].filter((x) => !IOS || x.id !== 'sys') }, // iPhone 上这一页没有能设的
  { title: '其他', items: [{ id: 'lab', name: '实验室', icon: 'lab' }, { id: 'data', name: '数据', icon: 'database' }, { id: 'log', name: '日志', icon: 'terminal' }, { id: 'about', name: '关于', icon: 'info' }] },
];
const CLEAR = [{ id: 'site', name: '影视源' }, { id: 'parse', name: '解析源' }, { id: 'live', name: '直播源' }, { id: 'extra', name: '广告与嗅探规则' }, { id: 'history', name: '观看历史' }, { id: 'favorites', name: '收藏' }, { id: 'searches', name: '搜索记录' }];
const tab = ref('look');
const navBox = ref(null);
const WEBVIEW = (/(?:Chrome|Version|AppleWebKit)\/([\d.]+)/.exec(navigator.userAgent) || [])[1] || '';
const s = reactive(JSON.parse(JSON.stringify(Object.assign({ sync: {}, barrage: { support: [] }, proxy: {}, sniffer: {} }, state.settings))));
const info = ref({});
const catStats = reactive({ total: 0, done: 0, failed: 0, updating: false, time: 0 });
const ago = (t) => { const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? '刚刚' : m < 60 ? m + ' 分钟前' : m < 1440 ? Math.round(m / 60) + ' 小时前' : Math.round(m / 1440) + ' 天前'; };
const loadCat = () => call('catalog.stats').then((r) => Object.assign(catStats, r)).catch(() => {});
const mStats = reactive({ total: 0, syncing: false, error: '', build: null });
const museumBuild = computed(() => { const b = mStats.build; return b && b.total && b.done < b.total ? `，建库中 ${Math.floor((b.done / b.total) * 100)}%` : mStats.syncing ? '，正在补全' : ''; });
let offMuseum = null;
function catRefresh() { call('catalog.refresh'); catStats.updating = true; }
async function catReset() { await call('catalog.reset'); catStats.updating = true; toast('已清空片库，正在重新整理', 'ok'); }
const syncing = ref('');
const clearPick = reactive(new Set());
const resetOpen = ref(false);
const defaultsOpen = ref(false);
async function restoreDefaults() {
  try {
    await call('settings.reset');
    await refresh();
    Object.assign(s, JSON.parse(JSON.stringify(state.settings)));
    defaultsOpen.value = false;
    toast('已恢复默认设置', 'ok');
  } catch (e) { toast(errMsg(e), 'error'); }
}
const pipBusy = ref(false);
const logs = ref([]);
const logLevel = ref('');
const logBox = ref(null);
let off = null;
let offCat = null;

const shownLogs = computed(() => (logLevel.value ? logs.value.filter((l) => (logLevel.value === 'error' ? l.level === 'error' : l.level !== 'info')) : logs.value).slice(-500));
const time = (t) => { const d = new Date(t); return [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':'); };

async function set(key, value) { s[key] = value; await setSetting({ [key]: value }); }
async function setIn(key, patch) { Object.assign(s[key], patch); await setSetting({ [key]: JSON.parse(JSON.stringify(s[key])) }); }
async function act(name, msg) { try { await call(name); toast(msg, 'ok'); } catch (e) { toast(errMsg(e), 'error'); } }
async function pick(name, key) { const p = await call(name); if (p) set(key, p); }
async function loadInfo() { info.value = await call('app.info'); }

async function exportFile() { try { const f = await call('data.export'); if (f) toast('已导出到 ' + f, 'ok', 4000); } catch (e) { toast(errMsg(e), 'error'); } }
async function importFile(mode) { try { if (await call('data.import', mode)) { await refresh(); Object.assign(s, JSON.parse(JSON.stringify(state.settings))); toast('导入完成', 'ok'); } } catch (e) { toast('导入失败：' + errMsg(e), 'error', 5000); } }
async function doSync(dir) {
  syncing.value = dir;
  try {
    await call(dir === 'up' ? 'data.backup' : 'data.restore');
    if (dir === 'down') { await refresh(); Object.assign(s, JSON.parse(JSON.stringify(state.settings))); }
    toast(dir === 'up' ? '已备份到云端' : '已从云端恢复', 'ok');
  } catch (e) { toast(errMsg(e), 'error', 5000); }
  syncing.value = '';
}
// 缓存占了多少：打开「数据」这一页时统计一次，清完再统计一次
const cache = ref(null);
const clearing = ref(false);
const size = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B');
const cacheHint = computed(() => (cache.value ? `海报 ${size(cache.value.posters)}（${cache.value.posterFiles} 张），脚本和接口 ${size(cache.value.script)}，网页 ${size(cache.value.web)}。清掉不影响源、记录和博物馆资料，海报用到时会重新取` : '海报、脚本和接口、网页缓存'));
async function loadCache() { try { cache.value = await call('app.cacheSize'); } catch { /* 统计不出来就不显示 */ } }
async function clearCache() {
  clearing.value = true;
  const before = cache.value ? cache.value.total : 0;
  try { await call('app.clearCache'); await loadCache(); toast(before ? `缓存已清除，腾出 ${size(Math.max(0, before - cache.value.total))}` : '缓存已清除', 'ok'); } catch (e) { toast(errMsg(e), 'error'); }
  clearing.value = false;
}
async function clearData() { await call('data.clear', [...clearPick]); clearPick.clear(); await refresh(); toast('已清除', 'ok'); }
async function installPy() { pipBusy.value = true; try { await call('app.installPyDeps'); toast('依赖安装完成', 'ok'); } catch (e) { toast(errMsg(e), 'error', 6000); } pipBusy.value = false; loadInfo(); }
function captureKey(e) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
  const mods = [e.ctrlKey && 'Ctrl', e.metaKey && 'Cmd', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  if (!mods.length) { toast('老板键需要包含 Ctrl / Alt / Shift 等修饰键', 'error'); return; }
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key.replace('Arrow', '');
  set('bossKey', mods.concat(key).join('+'));
}
async function clearLogs() { await call('log.clear'); logs.value = []; }
async function copyLogs() { await call('app.copy', shownLogs.value.map((l) => `${time(l.t)} [${l.level}] ${l.tag} ${l.msg}`).join('\n')); toast('已复制', 'ok'); }

watch(tab, async (t) => {
  // 手机上分类是一排：点了靠边的那个，顺手挪到看得全的地方
  nextTick(() => { const n = navBox.value; const el = n && n.querySelector('.item.on'); if (el && n.scrollWidth > n.clientWidth + 4) n.scrollTo({ left: el.offsetLeft - (n.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' }); });
  if (t === 'log') { logs.value = await call('log.all'); await nextTick(); if (logBox.value) logBox.value.scrollTop = logBox.value.scrollHeight; }
  if (t === 'net' || t === 'sys' || t === 'about') loadInfo();
  if (t === 'data') loadCache();
});
watch(() => state.lib.parseName, (v) => { if (v) s.parseName = v; });
watch(() => state.settings, (v) => { for (const k of ['theme', 'loop', 'smartAdFilter', 'skipIntro', 'skipOutro', 'parseName']) s[k] = v[k]; }, { deep: true });
onMounted(async () => {
  loadInfo();
  loadCat();
  call('museum.stats').then((r) => Object.assign(mStats, r)).catch(() => {});
  offMuseum = on('museum:changed', (r) => { Object.assign(mStats, r); });
  offCat = on('catalog:changed', (r) => { Object.assign(catStats, r); });
  off = on('log:line', (l) => {
    if (tab.value !== 'log') return;
    logs.value.push(l);
    if (logs.value.length > 1500) logs.value.splice(0, 300);
    nextTick(() => { const b = logBox.value; if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 90) b.scrollTop = b.scrollHeight; });
  });
});
onBeforeUnmount(() => { if (off) off(); if (offCat) offCat(); if (offMuseum) offMuseum(); });
</script>

<style scoped>
.settings { display: flex; gap: 28px; overflow: hidden; padding-bottom: 20px; }
.nav { width: 180px; flex: none; overflow: auto; align-self: flex-start; max-height: 100%; margin-top: -8px; }
.nav .item { margin: 1px 0; }
/* 右边一直伸到窗口边上：滚动条和别的页面一样浮在窗口最右边，不在内容和窗口之间空出一条 */
.body { flex: 1; min-width: 0; overflow: auto; margin-right: calc(-1 * var(--pad)); padding: 0 calc(var(--pad) + 6px) 30px 2px; }
.pane { max-width: 860px; }
.pane:has(.lab) { max-width: 1040px; }
.sec { margin: 24px 2px 8px; }
.num { width: 86px; }
.path { font-size: 12.5px; text-align: right; word-break: break-all; }
.cache-size { font-variant-numeric: tabular-nums; margin-right: 6px; font-weight: 600; white-space: nowrap; }
.swatch { width: 26px; height: 26px; border-radius: 50%; border: 0; cursor: pointer; background: var(--c); transition: transform var(--t) var(--spring), box-shadow var(--t) var(--out); }
.swatch.neutral { background: linear-gradient(135deg, #fff 50%, #1d1d1f 50%); box-shadow: inset 0 0 0 1px var(--line); }
.swatch:hover { transform: scale(1.15); }
.swatch.on { box-shadow: 0 0 0 3px var(--bg), 0 0 0 5px var(--text); }
.logs { height: calc(100vh - 200px); overflow: auto; margin-top: 14px; padding: 12px 14px; border-radius: var(--r); font: 12px/1.7 var(--mono); user-select: text; }
.log { white-space: pre-wrap; word-break: break-all; }
.log.warn { color: var(--warn); }
.log.error { color: var(--danger); }
/* 手机竖屏：分类放到上面，一排左右滑；放得下的一行摆完，放不下的控件换到说明下面 */
@media (max-width: 720px) {
  .settings { flex-direction: column; gap: 4px; padding-bottom: 0 !important; }
  .nav { width: auto; align-self: stretch; display: flex; gap: 2px; margin: 0 calc(-1 * var(--pad)); padding: 0 calc(var(--pad) - 4px) 6px; overflow: auto hidden; scrollbar-width: none; }
  .nav::-webkit-scrollbar { display: none; }
  .nav .cap { display: none; }
  .nav .item { flex: none; gap: 6px; padding-inline: 12px; }
  .body { margin: 0 calc(-1 * var(--pad)); padding: 6px var(--pad) calc(40px + var(--sab, 0px)); }
  .pane > .h1 + .group { margin-top: 12px; }
  .sec { margin-top: 18px; }
  .body :deep(.line .lab) { flex: 1 1 0; width: auto; min-width: 72px; }
  .body :deep(.line .lab + .row) { flex: 0 0 auto; max-width: 62%; }
  .body :deep(.line .lab + .row .row) { justify-content: flex-start !important; }
  .body :deep(.group > .line:has(.field.grow, .seg, .slider, .chip, .btn + .btn)) { flex-wrap: wrap; gap: 8px 12px; }
  .body :deep(.group > .line:has(.field.grow, .seg, .slider, .chip, .btn + .btn) .lab) { flex: 1 1 100%; }
  .body :deep(.group > .line:has(.field.grow, .seg, .slider, .chip, .btn + .btn) .lab + .row) { flex: 1 1 100%; max-width: 100%; flex-wrap: wrap; justify-content: flex-start !important; }
  .log-head { flex-wrap: wrap; }
  .log-head .h1 { flex: 1 1 100%; }
  .logs { height: auto; min-height: 50vh; }
}
</style>
