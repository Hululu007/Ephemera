'use strict';
// 打安卓版。
// 用法：node scripts/dist-android.js [--abi arm64-v8a,x86_64] [--debug]
// 需要 JDK 17 或 21、Gradle、Python 3.12，以及装好 platforms;android-35、build-tools;35.0.0、ndk;28.2.13676358 的 ANDROID_HOME。
// 签名用环境变量 EPHEMERA_KEYSTORE（文件）和 EPHEMERA_KEYSTORE_PASSWORD；没有就用调试签名。
// 结果：release/Ephemera-<版本>-android-<架构>.apk
const fs = require('fs');
const path = require('path');
const { ROOT, STAGE, PKG, run, rm, copy, stage, nodePack } = require('./mobile-stage');

const AND = path.join(ROOT, 'android');
const MAIN = path.join(AND, 'app', 'src', 'main');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const ABIS = arg('--abi', 'arm64-v8a').split(',');

function libnode() {
  const from = path.join(nodePack(), 'android', 'libnode');
  rm(path.join(MAIN, 'jniLibs'));
  for (const abi of ABIS) { fs.mkdirSync(path.join(MAIN, 'jniLibs', abi), { recursive: true }); fs.copyFileSync(path.join(from, 'bin', abi, 'libnode.so'), path.join(MAIN, 'jniLibs', abi, 'libnode.so')); }
  rm(path.join(MAIN, 'cpp', 'include'));
  copy(path.join(from, 'include'), path.join(MAIN, 'cpp', 'include'));
}

(async () => {
  await stage();
  fs.mkdirSync(path.join(MAIN, 'assets'), { recursive: true });
  const zip = path.join(MAIN, 'assets', 'app.zip');
  rm(zip);
  run(process.env.PYTHON || 'python3', ['-I', path.join(__dirname, 'zipdir.py'), zip, STAGE, '.']);
  libnode();
  const task = process.argv.includes('--debug') ? 'assembleDebug' : 'assembleRelease';
  run(process.env.GRADLE || 'gradle', ['-p', AND, task, '-Pabis=' + ABIS.join(','), '--no-daemon', '-q']);
  const kind = task === 'assembleDebug' ? 'debug' : 'release';
  const apk = path.join(AND, 'app', 'build', 'outputs', 'apk', kind, `app-${kind}.apk`);
  const to = path.join(ROOT, 'release', `Ephemera-${PKG.version}-android-${ABIS.length === 1 ? ABIS[0].replace('-v8a', '') : 'universal'}${kind === 'debug' ? '-debug' : ''}.apk`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(apk, to);
  console.log(`完成：${to}（${(fs.statSync(to).size / 1048576).toFixed(1)} MB）`);
})().catch((e) => { console.error('打安卓版失败：' + (e.stack || e)); process.exit(1); });
