'use strict';
// 设置、片源、观看记录这些文件的存取：存到一半出事（断电、磁盘出毛病）以后，还能不能把东西找回来
const fs = require('fs');
const os = require('os');
const path = require('path');

let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-store-'));
const P = (n) => path.join(dir, n);
const read = (n) => JSON.parse(fs.readFileSync(P(n), 'utf8'));
// 每次都当成重新打开了一回播放器：内存里什么都不留，全靠盘上的文件
const open = () => { delete require.cache[require.resolve('../src/main/store.js')]; const s = require('../src/main/store.js'); s.init(dir); return s; };

console.log('# 存盘');
let store = open();
store.save('history', [{ vodName: '甲' }], true);
ok(read('history.json').length === 1 && !fs.existsSync(P('history.json.bak')), '头一回存：只有一份');
store.save('history', [{ vodName: '甲' }, { vodName: '乙' }], true);
ok(read('history.json').length === 2 && read('history.json.bak').length === 1 && !fs.existsSync(P('history.json.tmp')), '再存：新的换上去，原来那份留作上一份');

console.log('# 正在用的那份坏了');
fs.writeFileSync(P('history.json'), '[{"vodName":"甲"},{"vodNa'); // 写到一半断了
store = open();
let h = store.load('history', []);
ok(Array.isArray(h) && h.length === 1 && h[0].vodName === '甲', '读不出来：用上一份，只丢了最后那次改动');
ok(fs.readFileSync(P('history.json.broken'), 'utf8').startsWith('[{"vodName":"甲"},{"vodNa'), '坏的那份另存着，没被悄悄盖掉');
store.save('history', h.concat([{ vodName: '丙' }]), true);
ok(read('history.json').length === 2 && read('history.json.bak').length === 1, '接着存：新的写好了，上一份还是那份好的（没有拿坏的去盖它）');
store.save('history', h.concat([{ vodName: '丙' }, { vodName: '丁' }]), true);
ok(read('history.json').length === 3 && read('history.json.bak').length === 2, '再往后就照常轮换');

console.log('# 内容不是该有的样子');
fs.writeFileSync(P('history.json'), 'null');
store = open();
h = store.load('history', []);
ok(Array.isArray(h) && h.length === 2, '文件里成了一个 null：不当真，用上一份（不然一用就出错，每回都起不来）');
fs.writeFileSync(P('favorites.json'), '{"a":1}');
store = open();
ok(Array.isArray(store.favorites()) && store.favorites().length === 0, '该是一串的地方成了别的东西、又没有上一份：当成空的');
fs.writeFileSync(P('settings.json'), '');
store = open();
ok(store.settings().volume !== undefined && store.settings().lan && store.settings().lan.enabled === false, '设置文件成了空的：按默认设置来，照样能用');

console.log('# 只剩上一份');
store = open();
store.save('configs', [{ url: 'a' }], true);
store.save('configs', [{ url: 'a' }, { url: 'b' }], true);
fs.rmSync(P('configs.json'));
store = open();
ok(store.load('configs', []).length === 1, '换文件换到一半（新的还没换上去）：上一份还在，用它');
store = open();
ok(JSON.stringify(store.load('nothing', { x: 1 })) === '{"x":1}' && !fs.existsSync(P('nothing.json.broken')), '压根没有的文件：给默认值，不留多余的东西');

fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `失败 ${failed} 项` : '全部通过');
process.exit(failed ? 1 : 0);
