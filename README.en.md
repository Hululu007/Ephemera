<div align="center">

<img src="build/icon.png" width="112" alt="Ephemera">

# Ephemera · 浮生缀影录

A cross-platform video player for TVBox, CatVod and drpy sources

Windows · macOS · Linux · Android · iPhone

[![CI](https://github.com/JiuZhoShuKou/Ephemera/actions/workflows/ci.yml/badge.svg)](https://github.com/JiuZhoShuKou/Ephemera/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/JiuZhoShuKou/Ephemera)](https://github.com/JiuZhoShuKou/Ephemera/releases/latest) [![License](https://img.shields.io/github/license/JiuZhoShuKou/Ephemera)](LICENSE) [![Downloads](https://img.shields.io/github/downloads/JiuZhoShuKou/Ephemera/total)](https://github.com/JiuZhoShuKou/Ephemera/releases)

[简体中文](README.md) ｜ **English**

</div>

Ephemera reads the TVBox, CatVod and drpy sources you add, merges them into one library, and provides search, playback, live TV, casting and downloads. Windows, macOS, Linux, Android and iPhone run the same core with the same features. The app ships with no content sources and has no analytics or accounts.

The app interface is in Simplified Chinese.

## Highlights

| Area | Details |
| --- | --- |
| Five systems, one program | Windows, macOS, Linux, Android and iPhone run the same core and interface with the same features. The Android and iPhone apps run Node.js and Python on the device; fetching, parsing and library building all happen locally, with no computer or server involved |
| Source compatibility | TVBox configs (single, multi-repo, encrypted, image-embedded), CatVod configs, 8 interface types, drpy, XBPQ and XYQ rules, JavaScript and Python script sources, plus parser endpoints and live TV lists |
| Script runtime | JavaScript sources run in a QuickJS sandbox, isolated from the core. Python and common dependencies are bundled on every system except Linux; missing modules are installed automatically, with no setup by the user |
| Merged library | All enabled sources are merged into one library, deduplicated by title and type, up to 60,000 titles, updated every 30 minutes, with filters for category, region and year |
| Local metadata library | The Museum holds metadata for TV series, films, variety shows and animation from 1900 to the present. It does not depend on sources; opening an entry looks it up in the sources you have added |
| Playback | Quality is measured from the stream and sorted; failed playback switches source automatically and keeps the episode and position; parsing, ad removal, danmaku, intro and outro skipping, speed control and picture-in-picture are supported |
| Multiple devices | DLNA casting to TVs and boxes; local network access lets phones and tablets use the player running on a computer through a browser, sharing the same records |
| Downloads and backup | m3u8 segments are merged on download, with AES-128 decryption; data can be exported locally or backed up over WebDAV |
| Privacy | All data stays on the device. No analytics, reporting or accounts |
| Testing | Automated tests run on every commit; each version is released after launch checks pass on all five systems |

## Download

[Latest release](https://github.com/JiuZhoShuKou/Ephemera/releases/latest)

| System | Requirements | File |
| --- | --- | --- |
| Windows | 10 or later, x64 | `win-x64-setup.exe` |
| macOS | 13 or later, Apple silicon or Intel | `mac-arm64.zip`, `mac-x64.zip` |
| Linux | x64 | `linux-x86_64.AppImage` |
| Android | 8.0 or later, 64-bit; WebView 107 or later | `android-arm64.apk` |
| iPhone, iPad | iOS 16.4 or later | `ios.ipa`, signed by the user before installation |

## Installation

| System | Steps |
| --- | --- |
| Windows | Run the installer. If SmartScreen appears, choose "More info → Run anyway" |
| macOS | Unzip and open. If blocked, choose "Open Anyway" in System Settings → Privacy & Security |
| Linux | Run after `chmod +x Ephemera-*.AppImage` |
| Android | Allow your browser or file manager to install apps. If the WebView version is too old, update "Android System WebView" |
| iPhone, iPad | The package is unsigned. Sign and install it with your own Apple ID using AltStore, SideStore or Sideloadly; free accounts must re-sign every 7 days |

## Getting started

1. Read and accept the usage notice on first launch.
2. Open 源管理 → 添加源 (Sources → Add source) and paste a config link, drop a file or choose a folder.
3. The library is built automatically; live lists appear under 直播 (Live).

Without sources, the home page shows the Museum and charts for browsing only.

## Library

| Item | Details |
| --- | --- |
| Aggregation | Merges all enabled sources and removes duplicates by title and type; up to 60,000 titles |
| Updates | At launch, then every 30 minutes; on phones, script sources update every 6 hours and updates pause during playback; failed sources are retried at increasing intervals, up to 6 hours |
| Categories | TV series, films, variety shows, animation |
| Regions | Mainland China, Japan, South Korea, Hong Kong/Macao/Taiwan, Europe and America, other |
| Years | Individual years from 2010, decades before that, or any year entered manually |
| Filtering | Excludes micro-dramas, recaps and trailers; adult categories can be hidden |
| Charts | New releases and trending, from Douban, 360, Quark and Baidu, synced hourly |

## Museum

A local film and TV database that works without any source. Opening a title looks it up in your sources.

| Item | Details |
| --- | --- |
| Coverage | TV series, films, variety shows and animation, 1900 to present |
| Metadata | Title, poster, year, region, genre, cast and crew |
| First build | About 1 hour; the app stays usable |
| Updates | Current-year titles every 3 hours; the last two years rescanned every 7 days |
| Poster cache | 300 MB limit, least recently used files removed first |

## Search

- Search by title, actor or director, with results merged by title
- 6 concurrent sources by default, adjustable from 1 to 16; 15-second request timeout by default
- Suggestions while typing; the 30 most recent searches are kept

## Playback

| Item | Details |
| --- | --- |
| Formats | HLS, FLV, MPEG-TS, MP4 |
| Resolution | Measured from the stream, or inferred from source labels; 4K, 2K, 1080P, 720P, 480P, SD, sorted by quality |
| Source switching | Automatic on failure, keeping episode and position |
| Segment prefetch | For on-demand HLS, the next 1–2 segments are fetched in parallel when a single connection is too slow |
| Speed | 0.5×, 0.75×, 1×, 1.25×, 1.5×, 2×, 3× |
| Continuous play | Plays and preloads the next episode; loop supported |
| Intro and outro | Skip by seconds, or set from the current position |
| Ad removal | Source rules and detection of inserted m3u8 segments |
| Display | Full screen, picture-in-picture |
| External players | Windows, macOS, Linux: PotPlayer, VLC, mpv, IINA; Android: system app chooser; iPhone: VLC, Infuse, nPlayer, SenPlayer |

**Resolving**　JSON endpoints, web page sniffing and concurrent endpoints. Endpoints are matched by video platform, returned addresses are verified, and the last working endpoint is remembered. Default timeouts: 30 seconds for loading, 20 seconds for sniffing.

**Danmaku**　Custom endpoint and fields; 20%–100% opacity; quarter, half, three-quarter or full-screen area.

**Casting**　DLNA, with pause, resume, stop and position handover. Streams that require request headers are relayed by the player.

**Downloads**　Merges m3u8 segments with AES-128 decryption; MP4 files are downloaded directly.

## Live TV

- m3u and txt playlists with groups and multiple lines
- Program guide by URL template or XMLTV; channel logos by URL template
- Line latency test and IPv6 indicator

## Sources

Paste a link, drop a file or scan a folder (up to 3,000 files at a time). Types are detected and tested automatically. Includes folders, batch move and delete, and removal of failed sources.

| Type | Supported |
| --- | --- |
| Configurations | TVBox single and multi-repository, encrypted, image-embedded; CatVod |
| APIs | CMS (XML, JSON), T4, CatVod, AppYsV2, AppGet, AppQi, AppFox |
| Rules | drpy, XBPQ, XYQ |
| Scripts | JavaScript (drpy2, CatVodOpen, ES modules), Python |
| Other | Resolver endpoints, live playlists |

All builds except Linux include Python (3.13 on iPhone, 3.12 elsewhere) and common packages; missing modules are installed automatically. Jar sources cannot run and are removed by default.

## Local network access

- Open the library on a phone or tablet by QR code, or by address and a four-digit code; default port 9980
- Library, search, playback, history and favorites, with records shared with the device running the player
- Local addresses only, off by default; the code changes each time access is turned on

## History and favorites

- Keeps the 300 most recent records, with episode and position
- Favorites show watch progress and can be checked for updates

## Settings

| Item | Details |
| --- | --- |
| Appearance | Dark, light or system; 90%, 100%, 110% or 125% scale |
| Network | System proxy, custom proxy (HTTP, SOCKS5) or direct; DNS over HTTPS; custom User-Agent; local proxy port 9978 by default |
| System | Boss key (hide and mute), launch at startup, tray, window position, hardware acceleration (Windows, macOS, Linux) |
| Data | Local import and export, WebDAV backup and restore, cache cleanup, reset to defaults |

## Lab

| Tool | Details |
| --- | --- |
| Media sniffer | Extracts video addresses from web pages |
| Playback test | Plays a given address |
| Encoding | Base64, URL, Hex, Unicode, HTML, Gzip |
| Hashing | MD5, SHA-1, SHA-2, SHA-3, RIPEMD-160, SM3, with HMAC |
| Encryption | AES, DES, 3DES, RC4, SM4, RSA |
| Text diff | Line by line |
| Source debugging | Runs home, list, detail, search and play step by step |

Available hash and encryption algorithms depend on the runtime.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play or pause |
| `←` `→` | Seek 10 seconds; 60 seconds with `Shift` |
| `↑` `↓` | Volume, 10% steps |
| `F` | Full screen |
| `N` | Next episode |
| `Esc` | Leave playback |

## Mobile

| Item | Android | iPhone |
| --- | --- | --- |
| Features | Same as desktop, without window, tray and keyboard shortcuts | Same |
| Back | System back button or gesture | Swipe right from the left edge |
| Full screen | Rotates to match the video | Same |
| Downloads | Download/浮生缀影录 | 浮生缀影录 in the Files app |
| Background | Downloads, casting and local network access keep running | Must stay in the foreground |

## Data and privacy

| Item | Details |
| --- | --- |
| Location | Portable layout: the `data` folder next to the program. Installed: the system user-data directory. Android, iPhone: the app's own storage |
| Contents | Settings, sources, library, history, favorites and poster cache, all local files |
| Network | Only the sources you add, parser and danmaku endpoints, and the chart and metadata providers (Douban, 360 Video, Quark, Baidu) |
| Telemetry | None. No analytics, reporting or accounts |
| Backup | Local export file or WebDAV, configured by the user |

## Technical overview

| Part | Implementation |
| --- | --- |
| Desktop | Electron 45, Vue 3, Vite 8 |
| Playback | hls.js, mpegts.js, system decoders |
| JavaScript sources | QuickJS (WebAssembly) in a separate thread; a built-in script sandbox on iPhone |
| Python sources | Python 3.12 bundled on Windows, macOS and Android; 3.13 on iPhone |
| Android | System WebView plus Node.js 18 running the same core |
| iPhone, iPad | WKWebView plus Node.js 18 running the same core |

Platform differences are described in [Architecture](docs/ARCHITECTURE.md) (Chinese).

## Testing and releases

| Stage | Details |
| --- | --- |
| Checks on commits | Every push and pull request runs the unit tests, Python source tests, main-process API tests and UI end-to-end tests |
| Builds | Installers for all five systems are built on GitHub Actions; the Android package is signed by the maintainer |
| Launch checks | Windows, macOS (Apple silicon, Intel) and Linux builds are launched on the build machines; Android and iPhone builds are checked in emulators. A release is created only after all of them pass |
| Versions | Each version has a tag; changes are listed in [Releases](https://github.com/JiuZhoShuKou/Ephemera/releases) |

## Maintenance and contributing

The project is developed and maintained by [JiuZhoShuKou](https://github.com/JiuZhoShuKou).

- Report problems and suggestions in [Issues](https://github.com/JiuZhoShuKou/Ephemera/issues) with your system version, app version and steps to reproduce
- If a source is not recognized or does not play, state the source type and the error shown in the app
- Run `npm test` before opening a pull request; pull requests are reviewed by the maintainer before merging
- Code structure and packaging for each system are described in [Development](docs/DEVELOPMENT.md) (Chinese)

## Run from source

Requires Node.js 22 or later.

```bash
npm install
npm run dev
```

Documentation (in Chinese): [Development](docs/DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md) · [Third-party code](NOTICE.md)

## Disclaimer

This project does not include or provide any video sources, resolver endpoints or live sources. All content comes from sources added by the user. Comply with local laws when using it.

Released under [AGPL-3.0](LICENSE).
