# 开发文档

[返回首页](../README.md) · [实现说明](ARCHITECTURE.md) · [第三方代码](../NOTICE.md)

## 环境

| 项目 | 要求 |
| --- | --- |
| Node.js | 22 或更高版本 |
| Python | Windows、macOS 发行版自带 3.12；Linux 使用系统 Python 3 |
| 技术栈 | Electron、Vue 3、Vite |

```bash
npm install
npm run dev
```

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/main/` | 主进程：配置解码、源库、部署、解析、嗅探、代理、下载、同步 |
| `src/main/sites/` | 站点适配器 |
| `src/main/spider/` | JavaScript 沙箱与 Python 桥 |
| `src/renderer/` | 界面 |
| `resources/` | 爬虫运行库、drpy 引擎、Python 桥 |
| `build/` | 图标、Windows 启动器脚本 |
| `scripts/` | 打包、图标生成、Python 下载 |
| `test/` | 模拟源与测试 |

## 打包

| 命令 | 产物 |
| --- | --- |
| `npm run dist:win` | `release/win-unpacked`，免安装 |
| `npm run dist:win:setup` | Windows 安装程序 |
| `npm run dist:mac` | macOS Apple 芯片版 zip |
| `node scripts/dist-mac.js x64` | macOS Intel 版 zip |
| `npm run dist:linux` | AppImage |

- **Python**：Windows 与 macOS 打包时自动下载到 `resources/pyrt/`，不纳入版本管理
- **Windows 启动器**：在 `build/` 中执行 `makensis launcher.nsi`，产物改名为 `浮生缀影录.exe` 放在根目录；检测到 `release/win-unpacked.new` 时自动替换旧版本
- **macOS 签名**：本机签名（ad-hoc），未经 Apple 公证；非 macOS 系统打包需要 `rcodesign`
- **图标**：替换 `build/icon-source.png` 后执行 `python3 scripts/make-icon.py`，依赖 `rsvg-convert`、Pillow、opencv-python、potracer

macOS 首次打开被拦截时，在「系统设置 → 隐私与安全性」中选择「仍要打开」。

## 自动构建

| 工作流 | 触发 | 内容 |
| --- | --- | --- |
| `ci.yml` | 推送到 `main`、Pull Request | 单元、接口、界面测试 |
| `release.yml` | 推送 `v*` 标签 | 构建 Windows、macOS、Linux 并发布到 Releases |
| `release.yml` | 手动运行 | 仅构建 |

## 测试

测试使用本地模拟源。

| 命令 | 范围 |
| --- | --- |
| `npm test` | 配置解码、适配器、去广告、片库、资料库、源库、存储、局域网鉴权 |
| `npm run test:py` | Python 爬虫桥 |
| `npm run test:main` | 导入、部署、搜索、解析、嗅探、下载、同步 |
| `npm run test:e2e` | 桌面界面主要流程 |
| `npm run test:lan` | 局域网联动，桌面端与手机端 |

无桌面环境的 Linux 使用 `xvfb-run -a` 运行。界面测试截图输出到 `test/out/`。

## 数据目录

程序与启动器位于同一文件夹时，数据保存在该文件夹的 `data` 中；安装版或目录不可写时，使用系统用户数据目录。

| 路径 | 内容 |
| --- | --- |
| `*.json` | 设置、源、观看记录、收藏、片库 |
| `*.json.bak` | 上一次保存的副本，主文件损坏时自动启用 |
| `museum.db` | 剧集博物馆资料库 |
| `posters/` | 海报缓存 |
| `pylib/` | 自动安装的 Python 模块 |
| `downloads/` | 默认下载目录 |
| `chromium/` | 浏览器内核缓存 |

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `EPHEMERA_DATA_DIR` | 指定数据目录 |
| `EPHEMERA_DEVTOOLS` | 启动时打开开发者工具 |
| `EPHEMERA_NO_SANDBOX` | 关闭 Chromium 沙箱，仅用于容器与 CI |
| `EPHEMERA_APP` | 测试指定的 `app.asar` |
