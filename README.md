<div align="center">

<img src="build/icon.png" width="112" alt="Ephemera">

# 浮生缀影录 · Ephemera

跨平台影视播放器，兼容 TVBox、CatVod、drpy 源

Windows · macOS · Linux · Android · iPhone

[![CI](https://github.com/JiuZhoShuKou/Ephemera/actions/workflows/ci.yml/badge.svg)](https://github.com/JiuZhoShuKou/Ephemera/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/JiuZhoShuKou/Ephemera)](https://github.com/JiuZhoShuKou/Ephemera/releases/latest) [![License](https://img.shields.io/github/license/JiuZhoShuKou/Ephemera)](LICENSE) [![Downloads](https://img.shields.io/github/downloads/JiuZhoShuKou/Ephemera/total)](https://github.com/JiuZhoShuKou/Ephemera/releases)

**简体中文** ｜ [English](README.en.md)

</div>

浮生缀影录读取用户添加的 TVBox、CatVod、drpy 源，把多个源的内容合并成一个片库，提供搜索、播放、直播、投屏和下载。Windows、macOS、Linux、Android、iPhone 运行同一套主程序，功能一致。软件不内置任何内容源，不含统计与账号系统。

## 项目特点

| 方面 | 说明 |
| --- | --- |
| 五个系统，同一套程序 | Windows、macOS、Linux、Android、iPhone 运行同一套主程序和界面，功能一致。Android、iPhone 版在设备内运行 Node.js 和 Python，源的抓取、解析和片库整理都在本机完成，不依赖电脑或服务器 |
| 源兼容范围 | TVBox 配置（单仓、多仓、加密配置、图片隐写）、CatVod 配置，8 种接口，drpy、XBPQ、XYQ 规则，JavaScript 与 Python 脚本源，以及解析接口和直播列表 |
| 脚本源运行环境 | JavaScript 源在 QuickJS 沙箱中运行，与主程序隔离。除 Linux 外自带 Python 和常用依赖，缺少的模块自动安装，不需要用户配置环境 |
| 聚合片库 | 把所有已启用的源合并为一个片库，按片名与类型去重，最多收录 60,000 部，每 30 分钟更新，可按分类、地区、年份筛选 |
| 本地影视资料库 | 剧集博物馆收录 1900 年至今的电视剧、电影、综艺、动画资料，不依赖源，点开条目后在已添加的源中查找片源 |
| 播放 | 清晰度读取码流实测并按画质排序；播放失败自动换源，保留集数与进度；支持解析、去广告、弹幕、跳过片头片尾、倍速、画中画 |
| 多设备 | DLNA 投屏到电视或盒子；局域网联动让手机、平板通过浏览器使用电脑上的播放器，记录共用 |
| 下载与备份 | m3u8 分片合并下载，支持 AES-128 解密；数据可本地导出或通过 WebDAV 备份 |
| 隐私 | 数据全部保存在本地，不含统计、上报与账号系统 |
| 测试 | 每次提交运行自动测试；每个版本在五个系统上通过启动检查后发布 |

## 下载

[前往 Releases](https://github.com/JiuZhoShuKou/Ephemera/releases/latest)

| 系统 | 要求 | 文件 |
| --- | --- | --- |
| Windows | 10 及以上，x64 | `win-x64-setup.exe` |
| macOS | 13 及以上，Apple 芯片或 Intel | `mac-arm64.zip`、`mac-x64.zip` |
| Linux | x64 | `linux-x86_64.AppImage` |
| Android | 8.0 及以上，64 位；WebView 107 及以上 | `android-arm64.apk` |
| iPhone、iPad | iOS 16.4 及以上 | `ios.ipa`，需自行签名安装 |

## 安装

| 系统 | 步骤 |
| --- | --- |
| Windows | 运行安装程序；SmartScreen 提示时选择「更多信息 → 仍要运行」 |
| macOS | 解压后打开；被拦截时在「系统设置 → 隐私与安全性」中选择「仍要打开」 |
| Linux | `chmod +x Ephemera-*.AppImage` 后运行 |
| Android | 允许浏览器或文件管理器安装应用；提示 WebView 版本过低时，更新「Android System WebView」 |
| iPhone、iPad | 安装包未签名，使用 AltStore、SideStore 或 Sideloadly 以自己的 Apple ID 签名安装；免费账号每 7 天需重新签名 |

## 开始使用

1. 首次启动阅读并同意使用须知。
2. 进入「源管理 → 添加源」，粘贴配置链接、拖入文件或选择文件夹。
3. 添加完成后，片库自动整理；直播列表出现在「直播」。

未添加源时，首页显示剧集博物馆与榜单，可浏览，不能播放。

## 片库

| 项目 | 说明 |
| --- | --- |
| 聚合 | 合并所有已启用的源，按片名与类型去重，最多收录 60,000 部 |
| 更新 | 启动时更新，之后每 30 分钟一次；手机上脚本源每 6 小时一次，播放视频时暂停更新；失效源重试间隔逐次延长，最长 6 小时 |
| 分类 | 电视剧、电影、综艺、动画 |
| 地区 | 中国大陆、日本、韩国、港澳台、欧美、其他 |
| 年份 | 2010 年起逐年筛选，更早按年代；可直接输入年份 |
| 过滤 | 排除短剧、解说、预告；可隐藏成人分类 |
| 榜单 | 最近新剧、热播，取自豆瓣、360 影视、夸克、百度，每小时同步 |

## 剧集博物馆

不依赖源的本地影视资料库，点开条目后在已添加的源中查找片源。

| 项目 | 说明 |
| --- | --- |
| 范围 | 1900 年至今的电视剧、电影、综艺、动画 |
| 资料 | 片名、海报、年份、地区、题材、主创 |
| 首次建库 | 约 1 小时，期间可正常使用 |
| 更新 | 每 3 小时检查当年新片，每 7 天重扫近两年 |
| 海报缓存 | 上限 300 MB，超出后清理最久未用的部分 |

## 搜索

- 按片名、演员、导演搜索，结果按片名合并
- 默认 6 个源并发，可设 1–16；单次请求超时默认 15 秒
- 输入联想，保留最近 30 条搜索记录

## 播放

| 项目 | 说明 |
| --- | --- |
| 格式 | HLS、FLV、MPEG-TS、MP4 |
| 清晰度 | 读取码流实测，无法实测时按源标注推断；4K、2K、1080P、720P、480P、标清，按画质排序 |
| 换源 | 播放失败自动切换，保留集数与进度 |
| 分片预取 | 点播 HLS 单条连接速度不足时，同时预取后面的 1 至 2 个分片 |
| 倍速 | 0.5、0.75、1、1.25、1.5、2、3 倍 |
| 连播 | 自动播放下一集，提前加载；支持循环播放 |
| 片头片尾 | 按秒设置跳过时长，也可取当前播放位置 |
| 去广告 | 配置规则过滤、m3u8 插播分片识别 |
| 画面 | 全屏、画中画 |
| 外部播放器 | Windows、macOS、Linux：PotPlayer、VLC、mpv、IINA；Android：系统应用选择；iPhone：VLC、Infuse、nPlayer、SenPlayer |

**解析**　支持 JSON 接口、网页嗅探和多接口并发。按视频平台匹配接口，校验返回地址，并记住上次成功的接口。加载超时默认 30 秒，嗅探超时默认 20 秒。

**弹幕**　自定义接口与字段；不透明度 20%–100%，显示区域为 1/4 屏、半屏、3/4 屏或全屏。

**投屏**　通过 DLNA 投到电视或盒子，支持暂停、继续、停止与进度衔接；需要请求头的视频由播放器中转。

**下载**　m3u8 分片合并，支持 AES-128 解密；MP4 直接下载。

## 直播

- m3u、txt 列表，支持分组与多线路
- 节目单支持地址模板与 XMLTV，台标支持地址模板
- 线路延迟检测，IPv6 标识

## 源管理

粘贴链接、拖入文件或扫描文件夹（单次最多 3,000 个文件），自动识别类型并检测可用性。支持文件夹归类、批量移动与删除、失效源清理。

| 类型 | 支持 |
| --- | --- |
| 配置 | TVBox 单仓、多仓、加密配置、图片隐写；CatVod |
| 接口 | CMS（XML、JSON）、T4、CatVod、AppYsV2、AppGet、AppQi、AppFox |
| 规则 | drpy、XBPQ、XYQ |
| 脚本 | JavaScript（drpy2、CatVodOpen、ES 模块）、Python |
| 其他 | 解析接口、直播列表 |

除 Linux 外均自带 Python（iPhone 为 3.13，其他为 3.12）及常用依赖，缺少的模块自动安装。Jar 源无法运行，默认自动清除。

## 局域网联动

- 手机、平板通过扫码或地址加四位校验码访问，默认端口 9980
- 支持片库、搜索、播放、历史与收藏，记录与运行播放器的设备共用
- 仅接受局域网地址，默认关闭；校验码每次开启时更换

## 历史与收藏

- 保留最近 300 条观看记录，包括集数与进度
- 收藏显示观看进度，可检查更新

## 设置

| 项目 | 说明 |
| --- | --- |
| 外观 | 深色、浅色、跟随系统；界面缩放 90%、100%、110%、125% |
| 网络 | 系统代理、自定义代理（HTTP、SOCKS5）、直连；DNS over HTTPS；自定义 User-Agent；本地代理端口默认 9978 |
| 系统 | 老板键（隐藏并静音）、开机自启、托盘、记住窗口位置、硬件加速（Windows、macOS、Linux） |
| 数据 | 本地导入导出、WebDAV 备份与恢复、缓存清理、恢复默认设置 |

## 实验室

| 工具 | 说明 |
| --- | --- |
| 媒体嗅探 | 提取网页中的视频地址 |
| 播放测试 | 直接播放指定地址 |
| 编解码 | Base64、URL、Hex、Unicode、HTML、Gzip |
| 哈希 | MD5、SHA-1、SHA-2、SHA-3、RIPEMD-160、SM3，支持 HMAC |
| 加解密 | AES、DES、3DES、RC4、SM4、RSA |
| 文本对比 | 按行比较 |
| 写源调试 | 逐步运行首页、列表、详情、搜索、播放 |

加解密与哈希的可用算法以运行环境支持为准。

## 快捷键

| 按键 | 功能 |
| --- | --- |
| `空格` | 播放、暂停 |
| `←` `→` | 快退、快进 10 秒；加 `Shift` 为 60 秒 |
| `↑` `↓` | 音量增减 10% |
| `F` | 全屏 |
| `N` | 下一集 |
| `Esc` | 退出播放 |

## 手机版

| 项目 | Android | iPhone |
| --- | --- | --- |
| 功能 | 与桌面版相同，不含窗口、托盘和快捷键 | 同左 |
| 返回 | 系统返回键或手势 | 从屏幕左边缘右滑 |
| 全屏 | 随视频方向旋转 | 同左 |
| 下载位置 | 下载/浮生缀影录 | 「文件」中的「浮生缀影录」 |
| 后台 | 下载、投屏、局域网联动持续运行 | 需保持在前台 |

## 数据与隐私

| 项目 | 说明 |
| --- | --- |
| 存储位置 | 免安装方式运行时保存在程序旁的 `data` 文件夹；安装版保存在系统用户数据目录；Android、iPhone 保存在应用自身的存储空间 |
| 内容 | 设置、源、片库、历史、收藏、海报缓存，均为本地文件 |
| 联网 | 仅访问已添加的源、解析与弹幕接口，以及榜单和剧集资料的来源（豆瓣、360 影视、夸克、百度） |
| 统计 | 不含统计、上报与账号系统 |
| 备份 | 本地导出文件或 WebDAV，由用户自行配置 |

## 技术构成

| 部分 | 实现 |
| --- | --- |
| 桌面端 | Electron 45、Vue 3、Vite 8 |
| 播放 | hls.js、mpegts.js、系统解码 |
| JavaScript 源 | QuickJS（WebAssembly），在独立线程中运行；iPhone 上使用内置的脚本沙箱 |
| Python 源 | Windows、macOS、Android 自带 Python 3.12，iPhone 为 3.13 |
| Android | 系统 WebView 加 Node.js 18，运行同一套主程序 |
| iPhone、iPad | WKWebView 加 Node.js 18，运行同一套主程序 |

各系统的差异见[实现说明](docs/ARCHITECTURE.md)。

## 测试与发布

| 环节 | 内容 |
| --- | --- |
| 提交检查 | 每次推送和 Pull Request 运行单元测试、Python 源测试、主程序接口测试和界面端到端测试 |
| 构建 | 五个系统的安装包在 GitHub Actions 上构建，Android 安装包由维护者签名 |
| 启动检查 | Windows、macOS（Apple 芯片、Intel）、Linux 在构建机上实际启动；Android、iPhone 在模拟器上运行检查。全部通过后才生成发布 |
| 版本 | 每个版本对应一个标签，更新内容写在 [Releases](https://github.com/JiuZhoShuKou/Ephemera/releases) |

## 维护与贡献

本项目由 [JiuZhoShuKou](https://github.com/JiuZhoShuKou) 开发和维护。

- 问题与建议提交到 [Issues](https://github.com/JiuZhoShuKou/Ephemera/issues)，请附系统版本、软件版本和复现步骤
- 源无法识别或无法播放时，请说明源的类型和界面上的报错
- Pull Request 提交前请运行 `npm test`，合并前由维护者审查
- 代码结构和各系统的打包方法见[开发文档](docs/DEVELOPMENT.md)

## 从源码运行

需要 Node.js 22 或更高版本。

```bash
npm install
npm run dev
```

[开发文档](docs/DEVELOPMENT.md) · [实现说明](docs/ARCHITECTURE.md) · [第三方代码](NOTICE.md)

## 声明

本项目不内置、不提供任何影视源、解析接口或直播源，内容均来自用户自行添加的源。使用时请遵守当地法律法规。

以 [AGPL-3.0](LICENSE) 许可发布。
