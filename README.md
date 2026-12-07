# oo-video

A self-hosted video streaming site that runs on **Cloudflare Workers**. It lists and plays videos stored in a
PikPak cloud drive (via WebDAV) or in a private Cloudflare R2 bucket, with an admin console, member accounts,
subtitles (external `.ass` and embedded MKV tracks), live streaming with chat, an invisible-watermark pipeline,
traffic statistics, and a small Telegram bot that posts a daily "new episodes" image.

> This is a cleaned, standalone copy of a private project. Screenshots, generated images, media files,
> internal hand-off notes and deployment identifiers were removed. No videos are included.

## Architecture

```
Browser ──> Cloudflare Worker (backend/worker.js)
              ├─ /api/*   catalog, admin, members, stats, chat   ── D1 database (schema created automatically)
              ├─ /media/* /art/* /sub/*  video, artwork, subtitles
              │            ├─ PikPak WebDAV (credentials injected at deploy time)
              │            └─ R2 bucket (private, upload via tools/r2-upload.mjs)
              ├─ /watch    share-link preview (Open Graph)
              ├─ Durable Objects: ChatRoom (live chat), PlayGuard (per-member playback guard)
              ├─ Workers AI: translate AniList descriptions (admin-only)
              └─ everything else → static site in site/ (index, watch, live, admin)

apps/anime-daily-bot/   separate Worker: cron job that posts a daily image to a Telegram channel
apps/wm/                macOS SwiftUI app ("OO Watermark") that drives tools/wm-process.mjs
mockups/                HTML mock-ups and the Telegram calendar image templates
tools/                  local dev server, deploy helpers, uploaders, screenshot/perf tools
tests/, meta-tests/     functional tests and rule checks for the tests themselves
Docs/                   feature refinement records (FR), plans and a custom command reference (Traditional Chinese)
```

## Requirements

- Node.js 26+ (tests use `node:sqlite`)
- npm (installs `cf` and `wrangler`, which bundle Miniflare for local Worker tests)
- macOS Keychain (`security` command) for the credential helper scripts
- Optional: `ffmpeg` (watermark / MKV subtitle tests), Xcode command line tools (`swiftc`) for the watermark app,
  a headless Chromium (Playwright's `chromium_headless_shell`, or set `CHROME`) for UI tests

## Installation

```bash
npm install
```

Then replace the placeholders with your own values:

| File | Placeholder | What it is |
|---|---|---|
| `cloudflare.config.ts` | `YOUR_D1_DATABASE_ID_HERE` | ID of the D1 database |
| `cloudflare.config.ts` | `video.example.com` | Custom domain for the Worker |
| `backend/stream-config.js` | `customer-YOUR_STREAM_CUSTOMER_CODE_HERE.cloudflarestream.com` | Cloudflare Stream customer subdomain (empty string disables live streaming) |
| `apps/anime-daily-bot/cloudflare.config.ts` | `YOUR_TELEGRAM_CHAT_ID_HERE` | Telegram channel/chat to post to |

Store secrets in the macOS Keychain (never in files):

```bash
sh tools/dav-login.sh      # PikPak WebDAV account + password
sh tools/admin-login.sh    # admin console password (stored hashed on deploy)
sh tools/stream-login.sh   # Cloudflare Stream API token (only for tools/stream-inputs.mjs)
```

## Environment variables

All optional; see `.env.example` for the full list.

| Name | Used by | Description |
|---|---|---|
| `OO_SITE` | `tools/r2-upload.mjs`, `tools/stream-inputs.mjs`, `tools/wm-process.mjs`, watermark app | Public URL of your deployment |
| `CLOUDFLARE_ACCOUNT_ID` | `tools/stream-inputs.mjs` | Cloudflare account ID (required for the real Stream API) |
| `PIKPAK_ROOT` | `tools/dev.mjs` | PikPak folder to list (default `/Video`) |
| `MEDIA_MODE` | `tools/dev.mjs` | `relay` (default) or `redirect` |
| `DAV_URL`, `DAV_AUTH` | `tools/dev.mjs` | Use another WebDAV server / credentials (tests) |
| `ADMIN_PASSWORD`, `OO_ADMIN_PASSWORD` | dev server, tools | Local admin password instead of the Keychain |
| `OO_DB` | `tools/dev.mjs` | Local SQLite file (default `.local/oo-video.sqlite`) |
| `NO_AI`, `NO_R2`, `STREAM_FAKE` | `tools/dev.mjs` | Disable AI translation / simulated R2 / fake live streams |
| `CHROME`, `SITE` | `tools/browser.mjs`, `tests/run.mjs` | Headless browser path and site under test |

## Running

```bash
node tools/serve.mjs          # static preview with demo data → http://localhost:4173
node tools/dev.mjs            # site + backend with your PikPak library → http://localhost:4175
node tests/run.mjs            # home-page functional checks (needs tools/serve.mjs running)
node tests/<name>.mjs         # individual API / worker / UI tests
node meta-tests/risk/<name>.mjs
```

Deployment uses the Cloudflare `cf` CLI (`tools/deploy.sh --dry-run` first). See
`Docs/custom-queries/README.md` for every command, its parameters and how to read the output.

The Telegram daily bot (`apps/anime-daily-bot/`) expects one image per day in `public/daily/YYYY-MM-DD.png`,
generated from the templates in `mockups/telegram-calendar/` (`build-bot.mjs`). The generated images are not
included in this repository.
The templates also expect a mascot illustration at `mockups/telegram-calendar/assets/mascot.png`; the original
artwork is not included, so provide your own (or the image will be blank).

## Content notice

This repository contains **code only**. You are responsible for making sure you have the rights to any video,
subtitle or artwork you serve with it. Anime titles that appear in tests and docs are used only as sample metadata.

## Authors

- Original author: **takahashiyosuke**
- Maintained / published by: rabbitvillage

## License

MIT, see [LICENSE](LICENSE). Bundled third-party files under `site/vendor/` keep their own licenses
(Video.js and hls.js: Apache-2.0; JASSUB: MIT; Noto Sans CJK: SIL OFL 1.1).

---

## 繁體中文說明

OO影視站是一個跑在 Cloudflare Workers 上的自架影音網站：影片來源可以是 PikPak 網路硬碟（經 WebDAV）或私有的
Cloudflare R2 儲存桶；有管理端（上下架、版位、文案、標籤與系列）、會員、外掛 `.ass` 與 MKV 內建字幕、直播與聊天室、
隱形水印、流量統計，另外有一支每天把「今日上新」圖片發到 Telegram 頻道的小機器人。

這份是去除敏感資料後的公開版本：截圖、產生的圖片、影音檔、內部交接文件與部署用的識別碼都已移除，不含任何影片。

安裝：`npm install`，把上表的佔位字（D1 資料庫 ID、網域、Stream 客戶子網域、Telegram chat id）換成自己的值；
PikPak 帳密、管理端密碼、Stream 金鑰用 `tools/*-login.sh` 存進 macOS 鑰匙圈，不寫進任何檔案。
本機預覽 `node tools/serve.mjs`，連真實片庫 `node tools/dev.mjs`。完整指令與解讀方式見 `Docs/custom-queries/README.md`。

本專案只提供程式碼；用它播放的影片、字幕、圖片，請自行確認擁有合法權利。

原作者：takahashiyosuke。授權：MIT（`site/vendor/` 內的第三方元件維持各自授權）。
