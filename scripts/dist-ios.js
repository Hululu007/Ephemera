'use strict';
// 打 iPhone / iPad 版。只能在装了 Xcode 的 Mac 上运行。
// 用法：node scripts/dist-ios.js            真机用的安装包 release/Ephemera-<版本>-ios.ipa（没有签名，安装时用自己的 Apple ID 签）
//       node scripts/dist-ios.js --sim      模拟器用的 release/ios-sim/Ephemera.app
// Python 和几个要编译的依赖由 scripts/fetch-python-ios.js 准备。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT, BUILD, PKG, run, rm, copy, stage, nodePack } = require('./mobile-stage');

const SIM = process.argv.includes('--sim');
const SDK = SIM ? 'iphonesimulator' : 'iphoneos';
const ARCH = SIM && process.arch === 'x64' ? 'x86_64' : 'arm64'; // Intel 的 Mac 上，模拟器是 x86_64
const MIN = '16.4';
const SRC = path.join(ROOT, 'ios');
const OUT = path.join(BUILD, 'ios-' + SDK);
const APP = path.join(OUT, 'Payload', 'Ephemera.app');
const FW = path.join(APP, 'Frameworks');

/** 在 xcframework 里挑出真机或模拟器的那一份 */
function slice(xc, name) {
  const d = fs.readdirSync(xc).find((x) => /^ios-/.test(x) && /simulator/.test(x) === SIM);
  if (!d) throw new Error(`${path.basename(xc)} 里没有 ${SDK} 的那一份`);
  return { dir: path.join(xc, d), framework: path.join(xc, d, name + '.framework') };
}

function framework(from) {
  const to = path.join(FW, path.basename(from));
  copy(from, to, (f) => !/[\\/](Headers|Modules|PrivateHeaders|_CodeSignature)([\\/]|$)/.test(f.slice(from.length)));
  return to;
}

function compile(dirs, names) {
  const target = `${ARCH}-apple-ios${MIN}${SIM ? '-simulator' : ''}`;
  const files = fs.readdirSync(path.join(SRC, 'src')).filter((f) => f.endsWith('.m')).map((f) => path.join(SRC, 'src', f));
  run('xcrun', ['--sdk', SDK, 'clang', '-target', target, '-fobjc-arc', '-fmodules', '-O2', '-Wall', '-Wno-deprecated-declarations', '-Werror=return-type', '-Werror=objc-method-access',
    ...dirs.flatMap((d) => ['-F', d]), ...files, '-o', path.join(APP, 'Ephemera'),
    ...['UIKit', 'WebKit', 'CFNetwork', 'Network', 'Security', 'AVFoundation', 'UniformTypeIdentifiers', ...names].flatMap((n) => ['-framework', n]), '-Wl,-rpath,@executable_path/Frameworks', '-Wl,-dead_strip']);
}

function resources() {
  const plist = path.join(APP, 'Info.plist');
  fs.writeFileSync(plist, fs.readFileSync(path.join(SRC, 'res', 'Info.plist'), 'utf8').replaceAll('VERSION', PKG.version).replace('PLATFORM', SIM ? 'iPhoneSimulator' : 'iPhoneOS').replace('MINIMUM', MIN));
  // 图标，以及启动时的底色（和播放器的浅色、深色主题一样）
  const set = path.join(OUT, 'Assets.xcassets');
  const json = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(Object.assign({ info: { author: 'xcode', version: 1 } }, o))); };
  json(path.join(set, 'Contents.json'), {});
  json(path.join(set, 'AppIcon.appiconset', 'Contents.json'), { images: [{ filename: 'icon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }] });
  fs.copyFileSync(path.join(SRC, 'res', 'icon.png'), path.join(set, 'AppIcon.appiconset', 'icon.png'));
  const color = (r, g, b) => ({ 'color-space': 'srgb', components: { alpha: '1.000', red: r, green: g, blue: b } });
  json(path.join(set, 'Page.colorset', 'Contents.json'), { colors: [{ idiom: 'universal', color: color('0xF5', '0xF5', '0xF7') }, { idiom: 'universal', appearances: [{ appearance: 'luminosity', value: 'dark' }], color: color('0x00', '0x00', '0x00') }] });
  const part = path.join(OUT, 'assets.plist');
  run('xcrun', ['actool', '--compile', APP, '--platform', SDK, '--minimum-deployment-target', MIN, '--target-device', 'iphone', '--target-device', 'ipad', '--app-icon', 'AppIcon', '--output-partial-info-plist', part, '--output-format', 'human-readable-text', set]);
  run('/usr/libexec/PlistBuddy', ['-c', 'Merge ' + part, plist]);
  fs.writeFileSync(path.join(APP, 'PkgInfo'), 'APPL????');
}

/** Python：标准库和依赖里要编译的部分按苹果的规矩各自做成一个 framework，原处留一个指过去的 .fwork */
function python(py) {
  const s = slice(path.join(py, 'Python.xcframework'), 'Python');
  const lib = path.join(APP, 'python', 'lib');
  // 标准库：各平台通用的在 xcframework 最外面，和芯片有关的（编译的模块）在各自那一份里
  const xc = path.dirname(s.dir);
  const from = [path.join(xc, 'lib'), path.join(s.dir, 'lib'), ...fs.readdirSync(s.dir).filter((x) => x.startsWith('lib-' + ARCH)).map((x) => path.join(s.dir, x))].filter((d) => fs.existsSync(d) && fs.statSync(d).isDirectory());
  for (const d of from) copy(d, lib, (f) => !/__pycache__|[\\/](test|idlelib|tkinter|turtledemo|ensurepip|lib2to3|pydoc_data|config-[^\\/]*)([\\/]|$)|\.(a|dylib)$/.test(f));
  const ver = fs.readdirSync(lib).find((x) => /^python3\.\d+$/.test(x));
  // opt 里是编译时才用得到的静态库和头文件
  copy(path.join(py, SDK), path.join(APP, 'python-packages'), (f) => !/__pycache__|\.h$/.test(f) && f !== path.join(py, SDK, 'opt'));
  copy(path.join(SRC, 'python'), path.join(APP, 'python-host'), (f) => !/__pycache__/.test(f));
  let n = 0;
  const walk = (dir, base) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p, base); continue; }
      if (!e.name.endsWith('.so')) continue;
      const rel = path.relative(base, p);
      const name = rel.slice(0, -3).split('.')[0].split(path.sep).join('.');
      const fw = path.join(FW, name + '.framework');
      fs.mkdirSync(fw, { recursive: true });
      fs.renameSync(p, path.join(fw, name));
      fs.writeFileSync(path.join(fw, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleDevelopmentRegion</key><string>en</string><key>CFBundleExecutable</key><string>${name}</string><key>CFBundleIdentifier</key><string>io.github.ephemera.py.${name.replace(/[^\w.-]/g, '-').replace(/_/g, '-')}</string><key>CFBundleInfoDictionaryVersion</key><string>6.0</string><key>CFBundlePackageType</key><string>FMWK</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string><key>CFBundleSupportedPlatforms</key><array><string>${SIM ? 'iPhoneSimulator' : 'iPhoneOS'}</string></array><key>MinimumOSVersion</key><string>13.0</string></dict></plist>\n`);
      const fwork = path.join(dir, e.name.split('.')[0] + '.fwork'); // 只留名字：pycryptodome 自己找文件时只认这一种写法
      fs.writeFileSync(fwork, `Frameworks/${name}.framework/${name}\n`);
      fs.writeFileSync(path.join(fw, name + '.origin'), path.relative(APP, fwork) + '\n');
      n++;
    }
  };
  walk(path.join(lib, ver, 'lib-dynload'), path.join(lib, ver, 'lib-dynload'));
  walk(path.join(APP, 'python-packages'), path.join(APP, 'python-packages'));
  console.log(`Python ${ver}，${n} 个编译的模块`);
  return s;
}

(async () => {
  const app = await stage();
  rm(OUT);
  fs.mkdirSync(FW, { recursive: true });
  copy(app, path.join(APP, 'app'));
  const node = slice(path.join(nodePack(), 'ios', 'NodeMobile.xcframework'), 'NodeMobile');
  const py = path.join(BUILD, 'python-ios');
  if (!fs.existsSync(path.join(py, 'Python.xcframework'))) run('node', [path.join(__dirname, 'fetch-python-ios.js')]);
  const p = python(py);
  framework(node.framework);
  framework(p.framework);
  compile([node.dir, p.dir], ['NodeMobile', 'Python']);
  resources();
  // 里面的每一块先签好（不带身份），再签整个程序：安装工具会换成自己的签名
  for (const f of fs.readdirSync(FW)) execFileSync('codesign', ['-f', '-s', '-', '--timestamp=none', path.join(FW, f)], { stdio: 'pipe' });
  execFileSync('codesign', ['-f', '-s', '-', '--timestamp=none', APP], { stdio: 'inherit' });
  const release = path.join(ROOT, 'release');
  fs.mkdirSync(release, { recursive: true });
  if (SIM) {
    const to = path.join(release, 'ios-sim', 'Ephemera.app');
    rm(to);
    run('ditto', [APP, to]);
    console.log('完成：' + to);
    return;
  }
  const ipa = path.join(release, `Ephemera-${PKG.version}-ios.ipa`);
  rm(ipa);
  run('zip', ['-q', '-r', '-y', '-9', ipa, 'Payload'], { cwd: OUT });
  console.log(`完成：${ipa}（${(fs.statSync(ipa).size / 1048576).toFixed(1)} MB）`);
})().catch((e) => { console.error('打 iPhone 版失败：' + (e.stack || e)); process.exit(1); });
