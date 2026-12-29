'use strict';
// 准备 iPhone 版自带的 Python 和常用依赖，放在 mobile/build/python-ios：
//   Python.xcframework            Python 本体，来自 beeware/Python-Apple-support（固定版本并校验 SHA-256）
//   iphoneos/、iphonesimulator/   依赖包：纯 Python 的来自 PyPI，要编译的来自 pypi.flet.dev（Flet 项目编好的 iOS 版）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { BUILD, run, rm } = require('./mobile-stage');

const PY = '3.13';
const TAG = 'b20';
const SHA256 = '817b564fc4cc89be39ae1b165c8e1840efcbbfa3dfdd4e66dc2937319ce229a5';
const URL_ = `https://github.com/beeware/Python-Apple-support/releases/download/${PY}-${TAG}/Python-${PY}-iOS-support.${TAG}.tar.gz`;
const PKGS = ['requests', 'lxml', 'pyquery', 'pycryptodome', 'pycryptodomex', 'beautifulsoup4', 'cachetools', 'pip==26.3.1'];
const OUT = path.join(BUILD, 'python-ios');

rm(OUT);
fs.mkdirSync(OUT, { recursive: true });
const tgz = path.join(OUT, 'python.tar.gz');
run('curl', ['-fsSL', '--retry', '3', '-o', tgz, URL_]);
const sum = crypto.createHash('sha256').update(fs.readFileSync(tgz)).digest('hex');
if (sum !== SHA256) throw new Error('Python 校验不一致：' + sum);
run('tar', ['-xzf', tgz, '-C', OUT]);
rm(tgz);
for (const sdk of ['iphoneos', 'iphonesimulator']) {
  const arch = sdk === 'iphonesimulator' && process.arch === 'x64' ? 'x86_64' : 'arm64'; // Intel 的 Mac 上，模拟器是 x86_64
  const plats = ['17_0', '16_0', '15_0', '14_0', '13_0', '12_0'].flatMap((v) => ['--platform', `ios_${v}_${arch}_${sdk}`]);
  execFileSync('python3', ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--no-compile', '--target', path.join(OUT, sdk), '--only-binary=:all:', ...plats,
    '--python-version', PY, '--implementation', 'cp', '--abi', 'cp313', '--abi', 'abi3', '--abi', 'none', '--extra-index-url', 'https://pypi.flet.dev', ...PKGS], { stdio: 'inherit' });
  rm(path.join(OUT, sdk, 'bin'));
}
console.log('完成：' + OUT);
