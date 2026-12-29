# 开发与打包

## 运行

Windows 上双击 `浮生缀影录.exe`。它是一个很小的启动器，负责打开 `release\win-unpacked\` 里真正的程序，
所以这两样要放在一起。旁边如果有一份 `release\win-unpacked.new`，启动器会先把它换上（程序开着的时候换不了，关掉再开就行）。两者都是构建产物，已写进 `.gitignore`；发布时把 `release\win-unpacked` 打成压缩包传到 Releases。

从源码运行需要 Node.js 22 或更新版本：

```bash
npm install
npm run dev        # 构建界面并启动
```

Python 爬虫不用另外装东西：Windows 版和 macOS 版自带 Python 3.12 和常用依赖（requests、lxml、pyquery、pycryptodome、beautifulsoup4 等），
脚本用到没带的模块时会自动用 pip 装到 `data/pylib` 再重试。Linux 版用电脑上的 Python 3。
自己从源码打包时，`npm run dist:win` 会先执行 `npm run fetch:python` 把这份 Python 下载到 `resources/pyrt/win-x64`（不进仓库）；
`npm run dist:mac` 用 `node scripts/fetch-python.js --target darwin-arm64`（Intel 是 `darwin-x64`）准备 Mac 的那两份。

AppGet / AppQi / AppFox 这三类 App 接口源在 TVBox 里靠 Jar 实现，这里按同样的接口协议原生实现了，导入配置后直接能用，地址和密钥照配置里的 `ext` 读取。

## 数据存在哪

整套程序放在一个文件夹里用（根目录的启动器加 `release\win-unpacked` 里的程序）时，所有数据都存在这个文件夹的 `data` 里，不往系统别的地方写：

| | |
| --- | --- |
| `data\*.json` | 设置、你添加的源、观看记录、收藏、片库 |
| `data\*.json.bak` | 上面这些文件上一回存下来的那一份：正在用的那份万一读不出来（存到一半断电），自动用它 |
| `data\museum.db` | 剧集博物馆的资料库 |
| `data\posters` | 海报缓存 |
| `data\pylib` | Python 爬虫用到、程序自动补装的模块（一般没有） |
| `data\downloads` | 下载的视频（没有另外指定下载目录时） |
| `data\chromium` | 界面内核自己的缓存和本地存储 |

- 以前的版本把数据存在系统的用户数据目录里：第一次打开新版本时会整个搬进来，原来的地方不留
- `data` 已经写进 `.gitignore`，不会进仓库——里面有你的源和观看记录
- 博物馆的资料库不随程序附带，是每一份程序在自己的电脑上第一次打开时自己建的（之后只做增量更新，升级程序不会重建）。
  把整个文件夹拷到另一台电脑上，数据和资料库跟着走；别人从仓库下载的是没有 `data` 的，第一次打开时建他自己的那一份
- 程序不是这样放的（比如自己打包成安装版装到了别处）、或者这个文件夹写不进去时，才退回系统的用户数据目录

## 打包

```bash
npm run dist:win         # Windows：生成 release/win-unpacked（直接可运行，启动最快）
npm run dist:win:setup   # Windows：安装程序
npm run dist:mac         # macOS：release/Ephemera-<版本>-mac-arm64.zip（在 Linux 上也能打）
npm run dist:linux       # AppImage
```

根目录的启动器由 `build/launcher.nsi` 生成：用 NSIS 的 `makensis` 编译，把得到的 `launcher.exe` 改名放到根目录。源码只有几十行。

图标是盘龙绕碑的纹样（负屃，龙生九子里好文的那一个）：设计稿是 `build/icon-source.png`，`scripts/make-icon.py` 把它描成矢量图 `build/icon.svg`，
再生成 png 和 ico（小尺寸用线条略加粗的 `icon-small.svg`）。换设计稿后重新执行这个脚本即可（需要 `rsvg-convert`、Pillow、opencv-python、potracer）。

macOS 版是一个「浮生缀影录」文件夹：里面的 `浮生缀影录.app` 和 `data` 放在一起，数据就存在这个 `data` 里（和 Windows 版一样不往系统别处写）；
只把 .app 单独拖走时数据改存到 `~/Library/Application Support/Ephemera`。文件夹里的「使用说明.txt」写了怎么选版本、怎么第一次打开。
程序包做了本机签名（ad-hoc，带 CodeResources），但没有经过苹果公证：第一次打开被系统拦下时，
在「系统设置 → 隐私与安全性」里点「仍要打开」，或在「终端」里对整个文件夹执行一次 `xattr -cr 浮生缀影录`。
`npm run dist:mac` 默认只打 Apple 芯片版（`node scripts/dist-mac.js x64` 打 Intel 版）；在 Mac 上用系统的 codesign 签名，
在别的系统上需要 `rcodesign`（`cargo install apple-codesign`），签完用 `scripts/check-macsig.py` 逐个核对。

`.github/workflows/` 里有两个 GitHub Actions：`ci.yml` 在每次推送到 `main` 时跑测试；
`release.yml` 在推送 `v*` 标签时到 Windows、macOS、Linux 上打包并上传到 Release（也可以在 Actions 页面手动运行，只打包不发布）。

## 测试

测试全部跑在本地模拟源上（`test/mock-server.js`），不访问任何真实站点。

```bash
npm test             # 配置解码、m3u8 去广告、各类适配器、博物馆的分段取数、局域网联动的校验码和放行范围、片库查询的缓存、存盘出事后的找回
npm run test:py      # Python 爬虫桥（需要 Python 3；缺模块自动补装那一项要能连上 PyPI）
npm run test:main    # 主进程接口：导入、自动部署、搜索、解析、嗅探、下载、同步
npm run test:e2e     # 启动真实窗口走一遍主要流程，截图存到 test/out/
npm run test:lan     # 局域网联动：电脑上打开，再用一个手机大小的浏览器窗口连进来走一遍，截图存到 test/out/
```

Linux 无桌面环境下用 `xvfb-run -a` 包一层；容器里若沙箱报错，加环境变量 `EPHEMERA_NO_SANDBOX=1`。
`EPHEMERA_APP=release/linux-unpacked/resources/app.asar npm run test:main` 可以对打包后的程序跑同一套接口测试。

## 目录

```
src/main/        主进程：配置解码、源库、自动部署、爬虫运行时、嗅探、本地代理、下载、同步
src/main/sites/  站点适配器（zy/ 下三个移植自 zyfun）
src/main/spider/ QuickJS 沙箱（worker 线程）与 Python 桥
src/renderer/    界面（Vue 3）：style/ 是设计变量和通用组件样式
resources/       JS 爬虫运行库（含 drpy 引擎）、Python 桥
test/            模拟源与测试
```

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `EPHEMERA_DATA_DIR` | 把数据和浏览器缓存放到指定目录（便携使用、测试） |
| `EPHEMERA_DEVTOOLS` | 启动时打开开发者工具 |
| `EPHEMERA_NO_SANDBOX` | 关闭 Chromium 沙箱（仅用于容器 / CI） |

实现细节见 [ARCHITECTURE.md](ARCHITECTURE.md)。
