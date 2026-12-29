'use strict';
// 数据放哪。整套程序放在一个文件夹里用的时候（根目录的启动器 + release\win-unpacked 里的程序），
// 所有数据都存在这个文件夹的 data 里：设置、源、观看记录、片库、博物馆的资料库、海报缓存、浏览器自己的缓存，
// 不往系统别的地方写。只有找不到这种布局、或者那个文件夹写不进去的时候，才退回系统给的用户数据目录。
const fs = require('fs');
const path = require('path');

/** 整套程序所在的文件夹；不是这种放法返回空串 */
function projectRoot(app, devRoot, platform = process.platform) {
  if (!app.isPackaged) return devRoot; // 开发的时候就是项目根目录
  // Mac：程序是一个「浮生缀影录.app」，和它放在同一个文件夹里的 data 就是数据目录（发出去的就是这样一个文件夹）。
  // 只把 .app 拖进「应用程序」这种放法，旁边没有 data：退回系统给的目录（~/Library/Application Support）
  if (platform === 'darwin') {
    const bundle = path.resolve(path.dirname(process.execPath), '..', '..');
    if (!/\.app$/i.test(bundle)) return '';
    const root = path.dirname(bundle);
    try { return fs.statSync(path.join(root, 'data')).isDirectory() ? root : ''; } catch { return ''; }
  }
  const exeDir = path.dirname(process.execPath);
  const rel = path.dirname(exeDir);
  if (path.basename(rel).toLowerCase() !== 'release') return '';
  const root = path.dirname(rel);
  try { return fs.existsSync(path.join(root, 'package.json')) || fs.readdirSync(root).some((f) => /\.exe$/i.test(f)) ? root : ''; } catch { return ''; }
}

function writable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-test-' + process.pid);
    fs.writeFileSync(probe, '');
    fs.rmSync(probe, { force: true });
    return true;
  } catch { return false; }
}

// 程序自己的数据（其余的是浏览器内核的缓存、本地存储这些）
const OWN = (name) => /\.json(\.tmp|\.bak|\.broken)?$/.test(name) || ['museum.db', 'posters', 'cache', 'local', 'jslib', 'pylib'].includes(name);

/**
 * 以前数据存在系统的用户数据目录里：整个搬进项目文件夹，原来的地方不留。
 * 搬不动（比如旧版本还开着、文件被占着）就先把要紧的几样复制过来，记一笔，下次打开时再把原来那份删掉。
 * 返回 'moved' 搬过来了 / 'copied' 先复制了要紧的 / '' 没有要搬的
 */
function migrate(oldDir, dir) {
  const note = path.join(dir, '.old-data');
  try {
    // 上次没搬干净的：现在再删一次原来那份
    if (fs.existsSync(note)) {
      const left = fs.readFileSync(note, 'utf8').trim();
      try { if (left && path.resolve(left) !== path.resolve(dir)) fs.rmSync(left, { recursive: true, force: true }); fs.rmSync(note, { force: true }); } catch { /* 还占着，下次再说 */ }
    }
    if (!oldDir || path.resolve(oldDir) === path.resolve(dir) || !fs.existsSync(path.join(oldDir, 'settings.json')) || fs.existsSync(path.join(dir, 'settings.json'))) return '';
    const chromium = path.join(dir, 'chromium');
    const lift = () => { for (const name of fs.readdirSync(chromium)) if (OWN(name)) fs.renameSync(path.join(chromium, name), path.join(dir, name)); };
    if (!fs.existsSync(chromium)) {
      try {
        fs.renameSync(oldDir, chromium); // 同一个盘上是一瞬间的事
        lift();
        return 'moved';
      } catch (e) {
        if (e.code === 'EXDEV') { // 不在同一个盘上：整个复制过来，再把原来的删掉
          try { fs.cpSync(oldDir, chromium, { recursive: true }); lift(); fs.rmSync(oldDir, { recursive: true, force: true }); return 'moved'; } catch { /* 走下面 */ }
        }
      }
    }
    for (const name of fs.readdirSync(oldDir)) {
      if (!OWN(name) || ['posters', 'cache'].includes(name)) continue;
      fs.cpSync(path.join(oldDir, name), path.join(dir, name), { recursive: true, force: false, errorOnExist: false });
    }
    fs.writeFileSync(note, oldDir);
    return 'copied';
  } catch { return ''; }
}

/** { dir 数据目录, local 是不是在项目文件夹里, moved 这次有没有把旧数据搬过来 } */
function resolve(app, devRoot, platform) {
  if (process.env.EPHEMERA_DATA_DIR) return { dir: process.env.EPHEMERA_DATA_DIR, local: true, moved: '' };
  const fallback = app.getPath('userData');
  const root = projectRoot(app, devRoot, platform);
  const dir = root ? path.join(root, 'data') : '';
  if (!dir || !writable(dir)) return { dir: fallback, local: false, moved: '' };
  return { dir, local: true, moved: migrate(fallback, dir), fallback };
}

/** 系统目录里那个同名的空文件夹（启动时自动建出来的）用不着：删掉。里面有东西就不动 */
function tidy(where) {
  if (!where.local || !where.fallback || path.resolve(where.fallback) === path.resolve(where.dir)) return;
  try { fs.rmdirSync(where.fallback); } catch { /* 不是空的，或者本来就没有 */ }
}

module.exports = { resolve, migrate, projectRoot, tidy };
