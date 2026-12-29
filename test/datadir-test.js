'use strict';
// 数据目录：整套程序放在一个文件夹里时，数据存在这个文件夹的 data 里；以前存在系统目录里的搬过来
const fs = require('fs');
const os = require('os');
const path = require('path');
const datadir = require('../src/main/datadir');

let failed = 0;
const ok = (c, m) => { if (!c) failed++; console.log((c ? '  ✓ ' : '  ✗ ') + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ephemera-datadir-'));
const put = (f, text = 'x') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const has = (...p) => fs.existsSync(path.join(...p));

function oldData(name) {
  const old = path.join(tmp, name);
  put(path.join(old, 'settings.json'), '{"a":1}');
  put(path.join(old, 'library.json'));
  put(path.join(old, 'history.json'));
  put(path.join(old, 'museum.db'), 'db');
  put(path.join(old, 'posters', 'ab', 'cdef'));
  put(path.join(old, 'cache', 'js', 'x.js'));
  put(path.join(old, 'local', 'sources', 'a.json'));
  put(path.join(old, 'Preferences'));
  put(path.join(old, 'Local Storage', 'leveldb', '000003.log'));
  return old;
}

console.log('# 数据目录');
// 项目文件夹的样子：根目录有启动器和 package.json，程序在 release/win-unpacked 里
const root = path.join(tmp, '浮生缀影录');
put(path.join(root, 'package.json'), '{}');
put(path.join(root, 'release', 'win-unpacked', 'Ephemera.exe'));
const realExec = process.execPath;
const asExe = (p, fn) => { Object.defineProperty(process, 'execPath', { value: p, configurable: true }); try { return fn(); } finally { Object.defineProperty(process, 'execPath', { value: realExec, configurable: true }); } };

const old1 = oldData('Roaming-Ephemera');
const app1 = { isPackaged: true, getPath: () => old1 };
delete process.env.EPHEMERA_DATA_DIR;
const r1 = asExe(path.join(root, 'release', 'win-unpacked', 'Ephemera.exe'), () => datadir.resolve(app1, ''));
ok(r1.local && r1.dir === path.join(root, 'data') && r1.moved === 'moved', '程序在项目文件夹里：数据目录是项目里的 data，以前的数据搬了过来');
ok(has(r1.dir, 'settings.json') && has(r1.dir, 'library.json') && has(r1.dir, 'museum.db') && has(r1.dir, 'posters', 'ab', 'cdef') && has(r1.dir, 'local', 'sources', 'a.json') && fs.readFileSync(path.join(r1.dir, 'settings.json'), 'utf8') === '{"a":1}', '设置、源、观看记录、资料库、海报缓存都在 data 里');
ok(has(r1.dir, 'chromium', 'Preferences') && has(r1.dir, 'chromium', 'Local Storage', 'leveldb', '000003.log') && !has(r1.dir, 'chromium', 'settings.json'), '浏览器内核自己的那些放在 data/chromium 里');
ok(!fs.existsSync(old1), '原来的系统目录不留东西');
const r2 = asExe(path.join(root, 'release', 'win-unpacked', 'Ephemera.exe'), () => datadir.resolve({ isPackaged: true, getPath: () => oldData('Roaming-again') }, ''));
ok(r2.dir === r1.dir && r2.moved === '' && fs.readFileSync(path.join(r2.dir, 'settings.json'), 'utf8') === '{"a":1}', '项目里已经有数据了：不再搬，也不会被覆盖');

// Mac：.app 和 data 放在同一个文件夹里，数据就在这个 data 里；以前存在 ~/Library 里的搬过来
{
  const mroot = path.join(tmp, 'mac', '浮生缀影录');
  const exe = path.join(mroot, '浮生缀影录.app', 'Contents', 'MacOS', 'Ephemera');
  put(exe);
  fs.mkdirSync(path.join(mroot, 'data'), { recursive: true });
  const oldm = oldData('Library-Ephemera');
  const rm1 = asExe(exe, () => datadir.resolve({ isPackaged: true, getPath: () => oldm }, '', 'darwin'));
  ok(rm1.local && rm1.dir === path.join(mroot, 'data') && rm1.moved === 'moved' && has(rm1.dir, 'settings.json'), 'Mac：.app 旁边有 data 文件夹，数据就存在那里，~/Library 里以前的搬过来');
  const lone = path.join(tmp, 'mac', 'Applications', '浮生缀影录.app', 'Contents', 'MacOS', 'Ephemera');
  put(lone);
  const sys = path.join(tmp, 'mac', 'Library-AS');
  const rm2 = asExe(lone, () => datadir.resolve({ isPackaged: true, getPath: () => sys }, '', 'darwin'));
  ok(!rm2.local && rm2.dir === sys, 'Mac：只把 .app 拖进「应用程序」（旁边没有 data）：用系统给的目录');
  const rm3 = asExe(path.join(root, 'release', 'win-unpacked', 'Ephemera.exe'), () => datadir.resolve({ isPackaged: true, getPath: () => sys }, '', 'darwin'));
  ok(!rm3.local, 'Mac 上不认 Windows 那种 release 文件夹的放法');
}

// 搬不动的时候（目标位置已经被占）：把要紧的复制过来
const root3 = path.join(tmp, '另一份');
put(path.join(root3, 'package.json'), '{}');
put(path.join(root3, 'release', 'win-unpacked', 'Ephemera.exe'));
put(path.join(root3, 'data', 'chromium', 'lockfile'));
const old3 = oldData('Roaming-busy');
ok(datadir.migrate(old3, path.join(root3, 'data')) === 'copied' && has(root3, 'data', 'settings.json') && has(root3, 'data', 'museum.db') && !has(root3, 'data', 'posters') && fs.existsSync(old3), '搬不动时把设置、源、资料库复制过来，缓存不复制');
ok(datadir.migrate(old3, path.join(root3, 'data')) === '' && !fs.existsSync(old3) && !has(root3, 'data', '.old-data'), '下次打开时把原来那份删掉，数据只留在项目里');

// 不是这种放法（比如装到了别处）：用系统给的目录
const r4 = asExe(path.join(tmp, 'Program Files', 'Ephemera', 'Ephemera.exe'), () => datadir.resolve({ isPackaged: true, getPath: () => path.join(tmp, 'sys') }, ''));
ok(!r4.local && r4.dir === path.join(tmp, 'sys'), '找不到项目文件夹的布局时退回系统的用户数据目录');
// 开发时：项目根目录的 data
const r5 = datadir.resolve({ isPackaged: false, getPath: () => path.join(tmp, 'sys') }, root3);
ok(r5.local && r5.dir === path.join(root3, 'data'), '开发时数据也在项目根目录的 data 里');
process.env.EPHEMERA_DATA_DIR = path.join(tmp, 'given');
ok(datadir.resolve(app1, root).dir === path.join(tmp, 'given'), '环境变量指定了目录的话用指定的（测试用）');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n失败 ${failed} 项` : '\n全部通过');
process.exit(failed ? 1 : 0);
