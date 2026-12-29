'use strict';
const M = require('../src/main/m3u8');
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
// 智能去广告
let pl = '#EXTM3U\n#EXT-X-TARGETDURATION:10\n';
for (let i = 0; i < 20; i++) pl += `#EXTINF:6.0,\nhttps://cdn.a.com/20240101/abc/1000kb/hls/seg${String(i).padStart(4, '0')}.ts\n`;
pl += '#EXT-X-DISCONTINUITY\n';
for (let i = 0; i < 3; i++) pl += `#EXTINF:5.0,\nhttps://ads.b.com/ad/x${i}.ts\n`;
pl += '#EXT-X-DISCONTINUITY\n';
for (let i = 20; i < 40; i++) pl += `#EXTINF:6.0,\nhttps://cdn.a.com/20240101/abc/1000kb/hls/seg${String(i).padStart(4, '0')}.ts\n`;
pl += '#EXT-X-ENDLIST\n';
const out = M.smartClean(pl);
ok(!out.includes('ads.b.com') && (out.match(/#EXTINF/g) || []).length === 40, '智能去广告：移除插入的 3 个广告分片');
const same = '#EXTM3U\n' + Array.from({ length: 20 }, (_, i) => `#EXTINF:6.0,\nseg${i}.ts`).join('\n') + '\n#EXT-X-DISCONTINUITY\n' + Array.from({ length: 20 }, (_, i) => `#EXTINF:6.0,\nseg${i + 20}.ts`).join('\n');
ok((M.smartClean(same).match(/#EXTINF/g) || []).length === 40, '正常分段不误删');
// 数字时长规则
const pl2 = '#EXTM3U\n#EXTINF:3,\na.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:15.1666,\nad.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:3,\nb.ts\n#EXT-X-ENDLIST';
const o2 = M.cleanByRules(pl2, ['15.1666']);
ok(!o2.includes('ad.ts') && o2.includes('b.ts'), '按时长规则去广告');
// 改写
const rw = M.rewrite('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.key"\n#EXTINF:2,\nseg/1.ts\n', 'http://x.com/a/index.m3u8', (t, u) => `[${t}:${u}]`);
ok(rw.includes('URI="[raw:http://x.com/a/key.key]"') && rw.includes('[seg:http://x.com/a/seg/1.ts]'), '改写 KEY 与分片地址');
const master = M.rewrite('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n1080/index.m3u8\n', 'http://x.com/a/index.m3u8', (t, u) => `[${t}:${u}]`);
ok(master.includes('[m3u8:http://x.com/a/1080/index.m3u8]'), '主播放列表改写为子列表代理');
console.log(failed ? '失败 ' + failed : '全部通过');
process.exit(failed ? 1 : 0);
