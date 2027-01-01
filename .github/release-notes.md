更新内容：

- 修复失效的源占满域名解析名额，导致视频分片和海报加载慢的问题
- 手机上播放视频时，暂停片库更新和片源搜索；脚本源改为每 6 小时更新一次
- 点播 HLS 单条连接速度不足时，同时预取后面的分片
- 修复后台更新时会关闭正在使用的脚本源的问题
- 修复长时间播放中多次短暂断网后被判定为播放失败的问题
- 修复暂停较久后视频连接被断开的问题
- 当前片源无法播放时，搜索到新的片源后自动切换
- 下载时分片失败增加重试次数，支持按字节范围切分的播放列表
- 片库较大时，打开软件后界面显示更快；手机上闲置的脚本源自动关闭，减少内存占用

| 系统 | 文件 |
| --- | --- |
| Windows 10 及以上，x64 | `Ephemera-*-win-x64-setup.exe` |
| macOS 13 及以上，Apple 芯片 | `Ephemera-*-mac-arm64.zip` |
| macOS 13 及以上，Intel | `Ephemera-*-mac-x64.zip` |
| Linux，x64 | `Ephemera-*-linux-x86_64.AppImage` |
| Android 8.0 及以上，64 位 | `Ephemera-*-android-arm64.apk` |
| iOS 16.4 及以上，iPhone、iPad | `Ephemera-*-ios.ipa` |

安装与首次打开：

- **Windows**　在 SmartScreen 提示中选择「更多信息 → 仍要运行」
- **macOS**　在「系统设置 → 隐私与安全性」中选择「仍要打开」
- **Linux**　先赋予执行权限：`chmod +x Ephemera-*.AppImage`
- **Android**　允许浏览器或文件管理器安装应用；提示 WebView 版本过低时，更新「Android System WebView」
- **iPhone**　安装包未签名，使用 AltStore、SideStore、Sideloadly 等工具以自己的 Apple ID 签名安装；免费账号每 7 天需重新签名

本软件不内置任何影视源，首次启动后在「源管理 → 添加源」中导入配置。
