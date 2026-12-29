# 第三方代码

[返回首页](README.md) · [开发文档](docs/DEVELOPMENT.md) · [实现说明](docs/ARCHITECTURE.md)

本项目以 AGPL-3.0-only 发布，使用了以下第三方成果。

## 移植与参考

| 项目 | 许可 | 用途 |
| --- | --- | --- |
| [zyfun](https://github.com/Hiram-Wong/zyfun) 3.4.7，Hiram-Wong | AGPL-3.0 | `src/main/sites/zy/`：XBPQ、XYQ、AppYsV2 适配器及规则函数，提取自发行包并修改接口；功能划分参考 |
| [FongMi/TV](https://github.com/FongMi/TV) | GPL-3.0 | `src/main/spider/parser.js`：由 `Parser.java` 移植；`src/main/m3u8.js` 的规则去广告；`src/main/config.js` 的配置解码算法 |
| [dr_py](https://github.com/hjdhnx/dr_py)，hjdhnx | LGPL-3.0 | drpy 引擎，未修改；`resources/jslib/` 与 `test/fixtures/` |
| [Animeko](https://github.com/open-ani/animeko)，open-ani | AGPL-3.0 | `src/main/sites/animeko.js`：规则解析逻辑，以 JavaScript 重写 |
| [CatVodOpen](https://github.com/catvod/CatVodOpen) | 未声明 | `resources/jslib/cat.js` 及其接口约定 |
| drpy-node：`AppGet.py`、`AppFox.py` | 未声明 | `src/main/sites/apps.js` 的接口协议参考 |

## 随附脚本库

位于 `resources/jslib/`，许可以各原项目为准。

| 文件 | 项目 |
| --- | --- |
| `cheerio.min.js` | [cheerio](https://github.com/cheeriojs/cheerio) |
| `crypto-js.js` | [crypto-js](https://github.com/brix/crypto-js) |
| `uri.min.js` | [jsUri](https://github.com/derek-watson/jsUri) |
| `similarity.js` | [string-similarity](https://github.com/aceakash/string-similarity) |
| `gbk.js` | [GBK.js](https://github.com/cnwhy/GBK.js) |
| `cat.js` | [CatVodOpen](https://github.com/catvod/CatVodOpen) |
| `drpy2.min.js`、`模板.js` | [dr_py](https://github.com/hjdhnx/dr_py) |
| `jsencrypt.js` | jsencrypt（MIT），随 dr_py 分发 |

## 发行包附带

| 项目 | 许可 |
| --- | --- |
| [python-build-standalone](https://github.com/astral-sh/python-build-standalone)（CPython 3.12） | PSF-2.0 等，许可文件随附 |
| requests、lxml、pyquery、pycryptodome、pycryptodomex、beautifulsoup4、cachetools、ujson、pip 及其依赖 | Apache-2.0、BSD、MIT 等，见各包 `*.dist-info` |
| [nodejs-mobile](https://github.com/nodejs-mobile/nodejs-mobile) 18.20.4（Android、iPhone） | MIT |
| [Chaquopy](https://github.com/chaquo/chaquopy)（Android 的 CPython 3.12） | MIT |
| [Python-Apple-support](https://github.com/beeware/Python-Apple-support)（iPhone 的 CPython 3.13） | MIT、PSF-2.0；编译的依赖取自 [pypi.flet.dev](https://docs.flet.dev/reference/binary-packages-android-ios) |
| AndroidX WebKit | Apache-2.0 |

## 运行时依赖

| 许可 | 项目 |
| --- | --- |
| MIT | Electron、Vue、Vite、quickjs-emscripten、cheerio、iconv-lite、json5、opencc-js、qrcode、http-proxy-agent、https-proxy-agent、socks-proxy-agent |
| Apache-2.0 | hls.js、mpegts.js |

## 数据来源

剧集博物馆与榜单读取豆瓣、360 影视、夸克、百度的公开数据，仅包含片名、海报、年份、地区、题材、主创和榜单名次，保存在用户本机，可在设置中关闭。

## 声明

本项目不提供影视内容、接口或源地址，不对用户导入的内容负责。
