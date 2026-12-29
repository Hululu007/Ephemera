'use strict';
// 源库只放人自己加的源：别的版本自带的源（origin 是 builtin:…）从旧数据、备份里读进来时去掉，人自己的一个不少
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('../src/main/store');
const library = require('../src/main/library');
let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
store.init(fs.mkdtempSync(path.join(os.tmpdir(), 'jz-lib-')));

const cms = (id, origin, more) => Object.assign({ id, key: id, name: id, kind: 'cms', type: 1, api: 'https://' + id + '.test/api', supported: true, enabled: true, origin, folder: '' }, more);
const old = () => ({
  sites: [
    cms('mine', 'manual', { folder: '常看' }),
    cms('conf', 'https://x.test/c.json'),
    cms('bi_1', 'builtin:a', { folder: '内置源', sig: '1' }),
    cms('from-conf', 'builtin:a', { folder: '内置源', sig: '2', was: { origin: 'https://x.test/c.json', name: '旧名', group: '', folder: '' } }),
    cms('by-hand', 'builtin:a', { folder: '内置源', sig: '3', enabled: false, was: { origin: 'manual', name: '我的采集', group: '我的', folder: '常看' } }),
  ],
  parses: [{ id: 'p1', name: 'P', type: 1, url: 'https://p.test/?url=', origin: 'builtin:a', folder: '内置源' }],
  lives: [{ id: 'l1', name: 'L', type: 0, url: 'https://l.test/a.m3u', origin: 'manual' }],
  folders: ['常看'], builtinGone: ['x'], builtinKeep: { a: 1 }, builtinRev: 6,
});

console.log('# 源库：不带任何源');
ok(!library.list('site').length && !library.list('parse').length && !library.list('live').length && !library.folders().length, '第一次打开：一个源都没有，也没有自带的文件夹');
library.replaceAll(old());
const ids = library.list('site').map((x) => x.id);
ok(ids.join() === 'mine,conf,by-hand' && !library.list('parse').length && library.list('live').length === 1, '读进带内置源的旧数据：自带的去掉，自己加的都在');
const back = library.list('site').find((x) => x.id === 'by-hand');
ok(back.name === '我的采集' && back.origin === 'manual' && back.folder === '常看' && back.group === '我的' && back.enabled === false && !back.was && !back.sig, '亲手添加、后来被归进内置源的那个照原样还回来，标识和开关不变');
ok(!Object.keys(library.data()).some((k) => k.startsWith('builtin')), '内置源的记录也不留');
ok(library.folders().map((f) => f.name + f.sites).join() === '常看2', '文件夹只有自己建的');

console.log('# 文件夹');
ok(library.addFolder('内置源') === '内置源', '「内置源」不再是保留的名字');
library.moveTo('site', ['conf'], '内置源');
ok(library.list('site').find((x) => x.id === 'conf').folder === '内置源' && library.renameFolder('内置源', '别的') === '别的' && library.removeFolder('别的') === 1, '和别的文件夹一样能放、能改名、能删');
let threw = '';
try { library.moveTo('site', ['conf'], '没有的'); } catch (e) { threw = e.message; }
ok(/找不到/.test(threw), '移到不存在的文件夹会报错');
console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
process.exit(failed ? 1 : 0);
