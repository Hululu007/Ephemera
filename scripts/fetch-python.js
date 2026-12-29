'use strict';
// 准备随程序一起发的 Python 运行环境，让 Python 爬虫装好就能用，不用另外装 Python。
// 用法：node scripts/fetch-python.js                       Windows x64；已经准备好就什么都不做
//       node scripts/fetch-python.js --target darwin-arm64 Mac（Apple 芯片）；darwin-x64 是 Intel 的 Mac
//       加 --force 重新下载
// 结果放在 resources/pyrt/<目标>/（不进仓库，打包时会被带进程序里）。
// Python 本体来自 astral-sh/python-build-standalone（固定版本并校验 SHA-256），依赖包来自 PyPI。
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const TAG = '20261110';
const PY = '3.12.16';
const TARGETS = {
  'win-x64': { triple: 'x86_64-pc-windows-msvc', sha256: '355ee61b8207b91574491b1c6dc9b0ebb4408fc56bfafe498f3ef439314b52dc' },
  'darwin-arm64': { triple: 'aarch64-apple-darwin', sha256: '2f11b8aa3726bdbd87dd9eb76568412faddf4f47e26913fa45d6a2e424972acd' },
  'darwin-x64': { triple: 'x86_64-apple-darwin', sha256: 'b78a4c479f1964ec484880bee567568266f68da102269fb93a05fe8716b45f91' },
};
const ti = process.argv.indexOf('--target');
const TARGET = ti > 0 ? process.argv[ti + 1] : 'win-x64';
if (!TARGETS[TARGET]) { console.error('不认识的目标：' + TARGET + '（可选 ' + Object.keys(TARGETS).join('、') + '）'); process.exit(1); }
const WIN = TARGET === 'win-x64';
const FILE = `cpython-${PY}+${TAG}-${TARGETS[TARGET].triple}-install_only_stripped.tar.gz`;
const SHA256 = TARGETS[TARGET].sha256;
const URLS = [
  process.env.EPHEMERA_PY_URL,
  `https://github.com/astral-sh/python-build-standalone/releases/download/${TAG}/${encodeURIComponent(FILE)}`,
].filter(Boolean);
// 爬虫脚本里常见的依赖；pip 也留着，遇到没带的模块时程序会自己装到 data/pylib
const PKGS = ['requests', 'lxml', 'pyquery', 'pycryptodome', 'pycryptodomex', 'beautifulsoup4', 'cachetools', 'ujson'];
const STAMP = `${PY}+${TAG} pip,${PKGS.join(',')}`;

const OUT = path.join(__dirname, '..', 'resources', 'pyrt', TARGET);
const HOME = path.join(OUT, 'python');
const PYV = PY.split('.').slice(0, 2).join('.');
const EXE = WIN ? path.join(HOME, 'python.exe') : path.join(HOME, 'bin', 'python3');
const SITE = WIN ? path.join(HOME, 'Lib', 'site-packages') : path.join(HOME, 'lib', 'python' + PYV, 'site-packages');
const run = (cmd, args, opts) => execFileSync(cmd, args, Object.assign({ stdio: ['ignore', 'inherit', 'inherit'] }, opts));
// Windows 上要用系统自带的那个：Git 带的 tar 会把盘符当成远程主机名
const TAR = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });

function ready() {
  try { return fs.readFileSync(path.join(OUT, 'VERSION'), 'utf8').trim() === STAMP && fs.existsSync(EXE); } catch { return false; }
}

async function download(dest) {
  let last;
  for (const url of URLS) {
    try {
      console.log('下载 ' + url);
      try { run('curl', ['-fsSL', '--retry', '2', '-o', dest, url]); } catch {
        const r = await fetch(url, { redirect: 'follow' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
      }
      const sum = crypto.createHash('sha256').update(fs.readFileSync(dest)).digest('hex');
      if (sum !== SHA256) throw new Error('校验不一致：' + sum);
      return;
    } catch (e) { last = e; console.log('  失败：' + e.message); }
  }
  throw last || new Error('下载失败');
}

function walk(dir, fn) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (fn(p, e) === false) continue;
    if (e.isDirectory()) walk(p, fn);
  }
}

function installDeps(tmp) {
  const site = SITE;
  if (WIN && process.platform === 'win32') {
    run(path.join(HOME, 'python.exe'), ['-I', '-m', 'pip', 'install', '--no-warn-script-location', '--disable-pip-version-check', ...PKGS]);
    return;
  }
  // 不在目标系统上：把目标系统的 wheel 下载下来直接解开
  const wheels = path.join(tmp, 'wheels');
  const pip = process.env.EPHEMERA_PIP || 'python3';
  const plats = WIN ? ['win_amd64'] : [];
  if (!WIN) {
    // Mac 的 wheel 标签里带着最低系统版本，挨个列出来（pip 只认写明的标签）；universal2 两种芯片都能用
    const cpu = TARGET === 'darwin-arm64' ? ['arm64'] : ['x86_64', 'intel'];
    // 先列只有这一种芯片的（小一半），没有再用 universal2
    for (const c of [...cpu, 'universal2']) for (const v of ['14_0', '13_0', '12_0', '11_0', '10_15', '10_14', '10_13', '10_12', '10_10', '10_9']) plats.push(`macosx_${v}_${c}`);
  }
  run(pip, ['-m', 'pip', 'download', '--disable-pip-version-check', '-q', '--only-binary=:all:', ...plats.flatMap((p) => ['--platform', p]),
    '--python-version', PYV, '--implementation', 'cp', '--abi', 'cp312', '-d', wheels, ...PKGS]);
  for (const w of fs.readdirSync(wheels).filter((f) => f.endsWith('.whl'))) run('unzip', ['-q', '-o', path.join(wheels, w), '-d', site]);
  // wheel 里 xxx.data/purelib、platlib 下的内容本该装到 site-packages 根上
  for (const d of fs.readdirSync(site).filter((f) => f.endsWith('.data'))) {
    for (const sub of ['purelib', 'platlib']) {
      const from = path.join(site, d, sub);
      if (fs.existsSync(from)) fs.cpSync(from, site, { recursive: true });
    }
    rm(path.join(site, d));
  }
}

function trim() {
  if (!WIN) return trimMac();
  const lib = path.join(HOME, 'Lib');
  for (const d of ['test', 'idlelib', 'tkinter', 'turtledemo', 'ensurepip', 'lib2to3', 'pydoc_data', 'site-packages/setuptools', 'site-packages/pkg_resources', 'site-packages/_distutils_hack']) rm(path.join(lib, d));
  for (const d of ['tcl', 'Scripts', 'include', 'libs', 'share']) rm(path.join(HOME, d));
  const junk = [];
  walk(HOME, (p, e) => {
    if (e.isDirectory() && (e.name === '__pycache__' || e.name === 'tests' && p.includes('site-packages'))) { junk.push(p); return false; }
    if (e.isDirectory() && /^setuptools-.*\.dist-info$/.test(e.name)) { junk.push(p); return false; }
    if (e.isFile() && /\.(pdb|pyc|pyo|lib|a|h|chm)$/i.test(e.name)) junk.push(p);
    if (e.isFile() && /^(_tkinter\.pyd|tcl\d+t?\.dll|tk\d+t?\.dll|pythonw\.exe)$/i.test(e.name)) junk.push(p);
    return true;
  });
  junk.forEach(rm);
}

function trimMac() {
  const lib = path.join(HOME, 'lib', 'python' + PYV);
  for (const d of ['test', 'idlelib', 'tkinter', 'turtledemo', 'ensurepip', 'lib2to3', 'pydoc_data', 'config-' + PYV + '-darwin', 'site-packages/setuptools', 'site-packages/pkg_resources', 'site-packages/_distutils_hack']) rm(path.join(lib, d));
  for (const d of ['include', 'share', path.join('lib', 'pkgconfig')]) rm(path.join(HOME, d));
  for (const f of fs.readdirSync(path.join(HOME, 'lib'))) if (/^(tcl|tk|itcl|thread|Tix)|^lib(tcl|tk)/i.test(f)) rm(path.join(HOME, 'lib', f));
  // bin 里只留解释器本身。python3 原本是指向 python3.x 的链接：换成真文件，打包、拷来拷去都不会丢
  const bin = path.join(HOME, 'bin');
  const real = path.join(bin, 'python' + PYV);
  for (const f of fs.readdirSync(bin)) if (f !== 'python' + PYV) rm(path.join(bin, f));
  fs.copyFileSync(real, path.join(bin, 'python3'));
  fs.chmodSync(path.join(bin, 'python3'), 0o755);
  rm(real);
  // 解释器是静态链接的，用不着 libpython 动态库（扩展模块也不链接它）
  rm(path.join(HOME, 'lib', 'libpython' + PYV + '.dylib'));
  const junk = [];
  walk(HOME, (p, e) => {
    if (e.isDirectory() && (e.name === '__pycache__' || e.name === 'tests' && p.includes('site-packages'))) { junk.push(p); return false; }
    if (e.isDirectory() && /^setuptools-.*\.dist-info$/.test(e.name)) { junk.push(p); return false; }
    if (e.isFile() && /\.(pyc|pyo|a|h)$/i.test(e.name)) junk.push(p);
    if (e.isFile() && /^_tkinter\..*\.so$/.test(e.name)) junk.push(p);
    return true;
  });
  junk.forEach(rm);
  // 程序包里不能有链接（签名、拷贝都容易出问题）：剩下的链接换成它指向的文件
  walk(HOME, (p, e) => {
    if (e.isSymbolicLink()) { const t = fs.realpathSync(p); rm(p); if (fs.statSync(t).isDirectory()) fs.cpSync(t, p, { recursive: true }); else fs.copyFileSync(t, p); }
    return true;
  });
}

function size(dir) { let n = 0; walk(dir, (p, e) => { if (e.isFile()) n += fs.statSync(p).size; return true; }); return n; }

(async () => {
  if (!process.argv.includes('--force') && ready()) { console.log('内置 Python 已经准备好：' + STAMP); return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jz-py-'));
  try {
    const tgz = process.env.EPHEMERA_PY_FILE || path.join(tmp, 'python.tar.gz');
    if (!process.env.EPHEMERA_PY_FILE) await download(tgz);
    else if (crypto.createHash('sha256').update(fs.readFileSync(tgz)).digest('hex') !== SHA256) throw new Error('本地文件校验不一致');
    rm(OUT);
    fs.mkdirSync(OUT, { recursive: true });
    run(TAR, ['-xzf', tgz, '-C', OUT]);
    if (!fs.existsSync(WIN ? EXE : path.join(HOME, 'bin', 'python' + PYV))) throw new Error('压缩包里没有 Python 解释器');
    console.log('安装依赖：' + PKGS.join(' '));
    installDeps(tmp);
    trim();
    fs.writeFileSync(path.join(OUT, 'VERSION'), STAMP + '\n');
    console.log(`完成：${OUT}（${(size(OUT) / 1048576).toFixed(1)} MB）`);
  } finally { rm(tmp); }
})().catch((e) => { console.error('准备内置 Python 失败：' + e.message); process.exit(1); });
