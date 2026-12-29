<div align="center">

<img src="build/icon.png" width="112" alt="Ephemera">

# Ephemera · 浮生缀影录

A video player for TVBox, CatVod and drpy sources

Windows · macOS · Linux · Android · iPhone

[简体中文](README.md) ｜ **English**

</div>

The app interface is in Simplified Chinese.

## Download

[Latest release](https://github.com/JiuZhoShuKou/Ephemera/releases/latest)

| System | Requirements | File |
| --- | --- | --- |
| Windows | 10 or later, x64 | `win-x64-setup.exe` |
| macOS | 13 or later, Apple silicon or Intel | `mac-arm64.zip`, `mac-x64.zip` |
| Linux | x64 | `linux-x86_64.AppImage` |
| Android | 8.0 or later, 64-bit; WebView 107 or later | `android-arm64.apk` |
| iPhone, iPad | iOS 16.4 or later | `ios.ipa`, signed by the user before installation |

## Library

| Item | Details |
| --- | --- |
| Aggregation | Merges all enabled sources and removes duplicates by title and type; up to 60,000 titles |
| Updates | At launch, then every 30 minutes; failed sources are retried at increasing intervals, up to 6 hours |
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

## Interface

| Item | Details |
| --- | --- |
| Material | Glass navigation, overlays and controls, with edge refraction and highlights |
| Background | Flowing light, colored by the current poster |
| Motion | Cross-fading pages, stretching sliders, press ripples, pointer-tilted posters |
| Layout | One interface for all systems and mobile browsers, adapted to narrow screens; no edge refraction on iPhone or in mobile browsers |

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
