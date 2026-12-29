'use strict';
// 备好手机版（安卓、iPhone）要装进去的主程序和界面，放在 mobile/build/stage。
// 单独运行只备这一份（测试用）；scripts/dist-android.js 和 scripts/dist-ios.js 会先调用它。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'mobile', 'build');
const STAGE = path.join(BUILD, 'stage');
const PKG = require('../package.json');
const NODE = 'nodejs-mobile-react-native@18.20.4'; // 只用里面编好的 Node 和头文件
const WIN = process.platform === 'win32';
const run = (cmd, args, opts) => execFileSync(cmd, args, Object.assign({ stdio: 'inherit', cwd: ROOT, shell: WIN }, opts));
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const copy = (from, to, filter) => fs.cpSync(from, to, { recursive: true, filter });

/** 手机上的 Node 是 18：依赖里要求 20 以上的几个转写成它能用的；其余的原样带上 */
async function deps() {
  const { rolldown } = await import('rolldown');
  const out = path.join(STAGE, 'node_modules');
  const empty = path.join(BUILD, 'empty.js');
  fs.writeFileSync(empty, 'module.exports = {};\n');
  const own = ['cheerio', 'http-proxy-agent', 'https-proxy-agent', 'socks-proxy-agent'];
  for (const name of own) {
    const entry = path.join(BUILD, name + '.mjs');
    fs.writeFileSync(entry, `export * from '${name}';\n`);
    const b = await rolldown({ input: entry, platform: 'node', cwd: ROOT, resolve: { alias: { undici: empty } }, transform: { target: 'node18' }, logLevel: 'silent' });
    await b.write({ file: path.join(out, name, 'index.js'), format: 'cjs', exports: 'named' });
    await b.close();
    fs.writeFileSync(path.join(out, name, 'package.json'), JSON.stringify({ name, version: require(path.join(ROOT, 'node_modules', name, 'package.json')).version, main: 'index.js' }));
  }
  const done = new Set(own);
  const add = (name) => {
    if (done.has(name)) return;
    done.add(name);
    const from = path.join(ROOT, 'node_modules', name);
    copy(from, path.join(out, name), (f) => !/\.(md|map|ts|mts|cts|flow)$/.test(f) && !/[\\/](test|tests|docs|\.github)$/.test(f));
    for (const d of Object.keys(require(path.join(from, 'package.json')).dependencies || {})) add(d);
  };
  Object.keys(PKG.dependencies).forEach(add);
}

async function stage() {
  run('npx', ['vite', 'build']);
  rm(STAGE);
  fs.mkdirSync(STAGE, { recursive: true });
  const clean = (f) => !/__pycache__|\.map$/.test(f);
  for (const f of ['package.json', 'LICENSE', 'src/main', 'dist/renderer', 'resources/jslib', 'resources/python', 'build/icon.png', 'build/tray.png']) copy(path.join(ROOT, f), path.join(STAGE, f), clean);
  copy(path.join(ROOT, 'mobile', 'node'), path.join(STAGE, 'mobile'));
  await deps();
  return STAGE;
}

/** 下载 nodejs-mobile 的安装包，返回解开后的目录 */
function nodePack() {
  const box = path.join(BUILD, 'node');
  if (!fs.existsSync(path.join(box, 'package', 'ios')) || !fs.existsSync(path.join(box, 'package', 'android'))) {
    rm(box);
    fs.mkdirSync(box, { recursive: true });
    const file = execFileSync('npm', ['pack', NODE, '--silent'], { cwd: box, shell: WIN }).toString().trim().split('\n').pop();
    run('tar', ['-xzf', file], { cwd: box });
    rm(path.join(box, file));
  }
  return path.join(box, 'package');
}

module.exports = { ROOT, BUILD, STAGE, PKG, run, rm, copy, stage, nodePack };
if (require.main === module) stage().then((d) => console.log('完成：' + d), (e) => { console.error(e.stack || e); process.exit(1); });
