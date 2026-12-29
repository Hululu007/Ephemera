# 第三方代码与致谢

浮生缀影录以 AGPL-3.0-only 发布。下面是项目里用到或移植的第三方成果。

## 移植的代码

| 来源 | 许可 | 用在哪里 |
| --- | --- | --- |
| [zyfun](https://github.com/Hiram-Wong/zyfun) v3.4.7，Hiram-Wong | AGPL-3.0 | `src/main/sites/zy/` 下的 XBPQ、XYQ、AppYsV2 适配器及规则辅助函数，从其发行包的主进程代码里提取后改写接口；每个文件头部都有说明 |
| [FongMi/TV](https://github.com/FongMi/TV) | GPL-3.0 | `src/main/spider/parser.js`（`Parser.java` 的 JS 移植）、`src/main/m3u8.js` 的规则去广告；`src/main/config.js` 的配置解码按其算法实现 |
| [hjdhnx/dr_py](https://github.com/hjdhnx/dr_py) | LGPL-3.0 | drpy 引擎原样随带：`resources/jslib/` 下的 `drpy2.min.js`、`模板.js`、`jsencrypt.js`（其中 jsencrypt 是 MIT 许可的第三方库）；`test/fixtures/lib/`、`test/fixtures/js/` 下还有 `drpy2.js` 等几份未压缩的副本，只给兼容性测试用。JS 爬虫宿主接口（`req`、`pdfh`、`local` 等）按 drpy2 的约定实现 |
| [CatVodOpen](https://github.com/catvod/CatVodOpen) | — | `resources/jslib/cat.js` 的接口约定 |
| [Animeko](https://github.com/open-ani/animeko)，open-ani | AGPL-3.0 | `src/main/sites/animeko.js`：Animeko 数据源订阅里「网页规则」（web-selector）和「接口规则」（json-api）的读法（搜索词截取、三种条目格式、两种线路格式、视频地址匹配、JSONPath 取值）照它的 `SelectorMediaSourceEngine`、`JsonApiMediaSourceEngine` 等用 JS 重写 |
| drpy-node 里的 `AppGet.py`、`AppFox.py` | — | `src/main/sites/apps.js` 的接口协议（路径、请求头、加解密方式）参照它们，代码是另写的 |
| [python-build-standalone](https://github.com/astral-sh/python-build-standalone)（CPython 3.12） | PSF-2.0 等 | Windows 发行包里自带的 Python，原样随带，不在仓库里；许可文件在 `resources/pyrt/win-x64/python/LICENSE.txt` |
| requests、lxml、pyquery、pycryptodome(x)、beautifulsoup4、cachetools、ujson 及其依赖、pip | Apache-2.0 / BSD / MIT 等 | 同上，随自带的 Python 一起发，各自的许可见 `site-packages` 里的 `*.dist-info` |

功能设计上参考了 zyfun（弹幕、实验室、数据同步等模块的划分），界面是另外设计的。

「剧集博物馆」和首页的「最近新剧」「热播」读取下面几家公开提供的数据：豆瓣（`m.douban.com` 的选片、近期热门、条目详情接口，`movie.douban.com` 的片名联想接口）、
360 影视（`api.web.360kan.com` 的列表接口）、夸克（`quark.sm.cn` 的影视榜单接口）、百度（`opendata.baidu.com` 的影视排行榜）。
只取片名、海报、年份、地区、题材、主创、榜单名次这些资料，不取任何视频内容；资料存在使用者自己的电脑上，仓库里不附带。
接口的用法参考了 LunaTV、zyfun 和 drpy 的「360影视」规则。这部分可以在设置里关闭。

## 随项目分发的脚本库（`resources/jslib/`）

| 文件 | 原项目 |
| --- | --- |
| `cheerio.min.js` | [cheerio](https://github.com/cheeriojs/cheerio) |
| `crypto-js.js` | [crypto-js](https://github.com/brix/crypto-js) |
| `uri.min.js` | [jsUri](https://github.com/derek-watson/jsUri) |
| `similarity.js` | [string-similarity](https://github.com/aceakash/string-similarity) |
| `gbk.js` | [GBK.js](https://github.com/cnwhy/GBK.js) |
| `cat.js` | CatVodOpen 运行库 |
| `drpy2.min.js`、`模板.js`、`jsencrypt.js` | dr_py（见上表） |

这些文件是 JS 爬虫按约定 `import` 的公共库，随 TVBox 生态的源仓库流通，许可以各原项目为准。

## 运行时依赖

Electron（MIT）、Vue（MIT）、Vite（MIT）、hls.js（Apache-2.0）、mpegts.js（Apache-2.0）、
quickjs-emscripten（MIT）、cheerio（MIT）、iconv-lite（MIT）、json5（MIT）、opencc-js（MIT）、
qrcode（MIT）、http-proxy-agent / https-proxy-agent / socks-proxy-agent（MIT）。

## 免责声明

本项目不提供任何影视内容、接口或源地址，也不对用户自行导入的内容负责。
