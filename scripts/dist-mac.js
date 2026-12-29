'use strict';
// 打 Mac 版，带上对应芯片的 Python。
// 用法：node scripts/dist-mac.js            Apple 芯片（arm64）
//       node scripts/dist-mac.js x64        Intel；两个都写就两种都打
// 结果：release/Ephemera-<版本>-mac-arm64.zip（Apple 芯片）、release/Ephemera-<版本>-mac-x64.zip（Intel）
// 每个 zip 里是一个文件夹：浮生缀影录.app + data（数据就存在这里，和 Windows 版一样整套放在一个文件夹里）+ 使用说明.txt。
// 打完给整个程序包做「本机签名」（ad-hoc，签名里带上 CodeResources）：在 Mac 上用系统的 codesign，
// 在别的系统上用 rcodesign（cargo install apple-codesign；也可以用 RCODESIGN 环境变量指定路径），两样都没有就报错，不出半成品。
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');
const PYRT = path.join(ROOT, 'resources', 'pyrt');
const NAME = '浮生缀影录';
const ARCHS = { arm64: { out: 'mac-arm64' }, x64: { out: 'mac' } };
const want = process.argv.slice(2).filter((a) => ARCHS[a]);
const run = (cmd, args, opts) => execFileSync(cmd, args, Object.assign({ stdio: 'inherit', cwd: ROOT }, opts));
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });

const GUIDE = (arch) => `浮生缀影录 Mac 版（${arch === 'arm64' ? 'Apple 芯片：M1 / M2 / M3 / M4 …' : 'Intel 处理器'}）

一、确认机型和系统
  点屏幕左上角苹果菜单 →「关于本机」：${arch === 'arm64' ? '要写着「芯片 Apple M…」' : '要写着「处理器 Intel …」'}，系统要 macOS 13 或更新。

二、放好
  把 zip 原样拷到 Mac 上，在 Mac 上双击解压。
  不要在 Windows 上解压、也不要在 Windows 上重新压缩再拷过去：那样程序里的链接和运行权限会丢，程序就坏了。
  解压出来的「浮生缀影录」文件夹整个放到你想放的地方（比如「应用程序」或「文稿」）。
  文件夹里的 data 是数据目录：设置、源、观看记录、收藏、海报缓存都存在这里，不往系统别的地方写。
  浮生缀影录.app 和 data 要放在一起；只把 .app 单独拖走的话，数据会改存到 ~/资源库/Application Support/Ephemera。

三、第一次打开
  这个程序没有经过苹果公证，第一次双击时系统可能提示「无法验证开发者」之类，处理一次就好：
  · 打开「系统设置」→「隐私与安全性」，在下面找到浮生缀影录，点「仍要打开」；
  · 或者打开「终端」，输入 xattr -cr 和一个空格（先不要回车），把「浮生缀影录」文件夹拖进终端窗口，再回车。
  之后双击浮生缀影录.app 就能打开。

四、其他
  · 第一次用局域网联动或投屏时，系统会问是否允许访问本地网络，选「允许」。
  · Python 爬虫用程序自带的 Python，不用另外安装。
`;

(async () => {
  const archs = want.length ? want : ['arm64'];
  const rcs = process.platform === 'darwin' ? '' : (process.env.RCODESIGN || 'rcodesign');
  if (rcs) { try { execFileSync(rcs, ['--version'], { stdio: 'ignore' }); } catch { throw new Error('没找到 rcodesign，没法给程序包签名（cargo install apple-codesign，或用 RCODESIGN 指定路径）'); } }
  run('npx', ['vite', 'build']);
  for (const arch of archs) run('node', ['scripts/fetch-python.js', '--target', 'darwin-' + arch]);

  for (const arch of archs) {
    // 每次只让这一种芯片的 Python 留在 resources/pyrt 里，别的先挪开，打完放回去
    const aside = path.join(ROOT, 'build', '.pyrt-aside');
    rm(aside); fs.mkdirSync(aside, { recursive: true });
    const moved = [];
    for (const d of fs.existsSync(PYRT) ? fs.readdirSync(PYRT) : []) if (d !== 'darwin-' + arch) { fs.renameSync(path.join(PYRT, d), path.join(aside, d)); moved.push(d); }
    try {
      // 平常的打包配置不带 Mac 的 Python（免得进了 Windows 版）：这里另写一份配置，把这一条去掉
      const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).build;
      conf.files = conf.files.filter((f) => !f.startsWith('!resources/pyrt/darwin-'));
      const confFile = path.join(ROOT, 'build', '.mac-builder.json');
      fs.writeFileSync(confFile, JSON.stringify(conf));
      try { run('npx', ['electron-builder', '--config', confFile, '--mac', 'dir', '--' + arch]); } finally { rm(confFile); }
    } finally {
      for (const d of moved) fs.renameSync(path.join(aside, d), path.join(PYRT, d));
      rm(aside);
    }

    const built = path.join(RELEASE, ARCHS[arch].out, 'Ephemera.app');
    if (!fs.existsSync(built)) throw new Error('没有打出 ' + built);
    const stage = path.join(RELEASE, 'mac-stage-' + arch);
    const folder = path.join(stage, NAME);
    rm(stage); fs.mkdirSync(path.join(folder, 'data'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'data', '.keep'), '');
    fs.renameSync(built, path.join(folder, NAME + '.app'));
    fs.writeFileSync(path.join(folder, '使用说明.txt'), GUIDE(arch));
    const app = path.join(folder, NAME + '.app');
    if (process.platform === 'darwin') {
      run('codesign', ['--force', '--deep', '--sign', '-', app]);
      run('codesign', ['--verify', '--deep', '--strict', app]);
    } else {
      run(rcs, ['sign', app]);
      // rcodesign 自带的 verify 对本机签名不可靠：用自己的脚本逐个核对（每页代码、Info.plist、CodeResources 里的每个文件）
      run('python3', ['-I', path.join(__dirname, 'check-macsig.py'), app]);
    }
    const zip = path.join(RELEASE, `Ephemera-${require('../package.json').version}-mac-${arch}.zip`);
    rm(zip);
    // 程序包里的框架靠符号链接组织，要原样存成链接；中文文件名按 UTF-8 存
    if (process.platform === 'darwin') run('ditto', ['-c', '-k', '--keepParent', NAME, zip], { cwd: stage });
    else run('python3', ['-I', path.join(__dirname, 'zipdir.py'), zip, stage, NAME]);
    rm(stage); rm(path.join(RELEASE, ARCHS[arch].out));
    console.log('完成：' + zip);
  }
})().catch((e) => { console.error('打 Mac 版失败：' + e.message); process.exit(1); });
