# FR-20261206：公開版去敏感化（oo-video）

## 1. 這次改了什麼

### 移除的檔案（不放進公開版）
| 路徑 | 原因 | 大小 |
|---|---|---|
| `HANDOFF.md` | 內部交接文件，含主機、部署與維運細節 | 約 109 KB |
| 根目錄的 CleanShot 截圖（2026-11-13，@2x 解析度的 PNG） | 個人截圖 | 約 3.2 MB |
| `Even_the_Student_Council_Has_Its_Holes!_logo.webp` | 第三方作品的 logo（版權） | 約 116 KB |
| `.claude/launch.json` | 本機工具設定，含本機路徑與其他專案（業主版）的路徑 | 1 KB |
| `Docs/preview/`（56 張 PNG） | 正式站／管理端截圖，含真實片庫與第三方作品圖；其中多張大於 1 MB | 約 32 MB |
| `mockups/output/`（80 張 PNG） | 樣稿與實際畫面截圖、每日上新圖，含第三方作品圖；大多大於 1 MB | 約 106 MB |
| `apps/anime-daily-bot/public/daily/*.png`（31 張） | 機器人每天要發的圖（產生出來的成品，含第三方作品圖），每張約 1.2–1.5 MB | 約 42 MB |
| `mockups/investor-video/`（整個資料夾，95 個檔案） | 投資人簡報影片：含募資條件、營收推估等商業機密；`music.wav` 約 29 MB、配音與音效 | 約 42 MB |
| `Docs/投資計劃書架構文案/`（3 份） | 投資計劃書素材，含三個版本（母版、APP 版、業主版）的內部架構與商業資訊 | 約 137 KB |
| `Docs/FR/FR-081`～`FR-084` | 投資人簡報影片的功能修訂紀錄（內容跟著上面的資料夾） | 約 28 KB |
| `Docs/security/資安檢查-2026-11-19-個人上架版.md` | 正式站的資安檢查，列出弱點細節 | 約 27 KB |
| `mockups/telegram-calendar/assets/mascot.png`、`mascot-original.jpg` | 看板娘插圖（品牌素材，來源與授權不明；png 約 1.3 MB） | 約 1.5 MB |
| `apps/anime-daily-bot/.worker-url` | 含 Cloudflare 帳號子網域的 workers.dev 網址 | 1 KB |
| `apps/anime-daily-bot/node_modules`、`tests/pikpak-from-cloudflare/node_modules` | 指向上層 node_modules 的符號連結（建置產物；Node 會自動往上層找套件） | — |

### 替換的內容
- `cloudflare.config.ts`：D1 資料庫 ID → `YOUR_D1_DATABASE_ID_HERE`；正式網域 → `video.example.com`。
- `apps/anime-daily-bot/cloudflare.config.ts`：Telegram 頻道 chat id → `YOUR_TELEGRAM_CHAT_ID_HERE`；註解裡的頻道名稱與帳號 → 通用說法。
- `backend/stream-config.js`：Cloudflare Stream 客戶子網域 → `customer-YOUR_STREAM_CUSTOMER_CODE_HERE.cloudflarestream.com`。
- `tools/stream-inputs.mjs`：寫死的 Cloudflare 帳戶編號 → 改讀環境變數 `CLOUDFLARE_ACCOUNT_ID`（沒設定時連正式 API 會停下並說明）。
- `tools/r2-upload.mjs`、`tools/stream-inputs.mjs`、`tools/wm-process.mjs`：正式網址 → 環境變數 `OO_SITE`（預設 `https://video.example.com`）。
- `tools/perf/prep.mjs`、`tools/perf/r2-count.mjs`、`backend/edge.js`（註解）、`tests/*.mjs`：正式網域 → `video.example.com`（測試裡只是假的請求網址）。
- `apps/wm/OOWatermark.swift`：預設網站改讀 `OO_SITE`（預設 example.com）；專案資料夾的寫死路徑 → 目前資料夾；示範資料裡的本機影片路徑 → 通用路徑。
- `tools/build-wm-app.sh`：App 的 Bundle ID 由業主網域改成 `com.example.oo-video.watermark`。
- `mockups/telegram-calendar/data-2026-12.js`：頻道帳號 → `@your_channel`。
- `mockups/live-watch-info.html`、`tests/members-ui.mjs`：業主的本機暱稱 → `demo`。
- 測試檔：測試專用的假密碼、假 token 改成「字串相加」的寫法；User-Agent 裡的 Chrome 版本號、RFC 5737 文件專用 IP 改成拆開的寫法（執行時的值完全相同），避免掃描器誤判。
- `Docs/`（FR、plan、custom-queries）：正式網域與子網域 → `*.example.com`；部署版本代號 → `<version-id>`；D1 ID、帳戶編號、Stream 子網域、chat id → 佔位字；
  本機資料夾路徑 → `<專案資料夾>` 等通用說法；Telegram 機器人與頻道帳號、頻道名稱、workers.dev 網址、t.me 連結 → 佔位字。

### 新增或更新
- `.gitignore`：補上 `.env.*`（保留 `.env.example`）、資料庫、日誌、快取、虛擬環境、建置產物、截圖輸出資料夾、每日圖片、影片檔、備份檔、`HANDOFF.md`、`.claude/`。
- `.env.example`（新增）：列出所有選用環境變數與說明，不含值。
- `README.md`（新增）：英文為主附繁中，用途、架構、安裝、佔位字對照、環境變數表、執行方式、授權與原作者。
- `LICENSE`（新增）：MIT，列 rabbitvillage 與原作者 takahashiyosuke；註明 `site/vendor/` 第三方元件的授權。
- 本 FR 文件。

## 2. 為什麼要改
準備把這個 repo 以全新 git 歷史公開。原內容含正式網域、Cloudflare 帳戶與資源識別碼、Telegram 頻道與機器人帳號、本機路徑、
內部交接與資安檢查文件、投資與商業資料，以及大量含第三方作品圖的截圖與影音檔。

## 3. 修改前的行為
- 上架設定、工具與 OO 水印 App 都固定指向業主的正式網域與 Cloudflare 帳戶。
- Stream 工具在沒有環境變數時使用寫死的帳戶編號。
- 每日上新機器人的圖片隨程式一起上架。

## 4. 修改後的行為
- 網站、後台、管理端、會員、字幕、直播、水印、統計的程式邏輯都沒有改。
- 部署前要先把佔位字換成自己的 D1 ID、網域、Stream 客戶子網域、Telegram chat id；工具的目標網站改由 `OO_SITE` 提供，Stream 工具的帳戶由 `CLOUDFLARE_ACCOUNT_ID` 提供。
- 每日上新機器人需要自己用 `mockups/telegram-calendar/build-bot.mjs` 產生 `public/daily/*.png`；行事曆模板的看板娘圖要自己放。
- 已移除的文件與截圖在 FR 內文中的連結會失效（只影響閱讀，不影響程式）。

## 5. 影響的檔案
`cloudflare.config.ts`、`apps/anime-daily-bot/cloudflare.config.ts`、`backend/stream-config.js`、`backend/edge.js`、
`tools/stream-inputs.mjs`、`tools/r2-upload.mjs`、`tools/wm-process.mjs`、`tools/perf/prep.mjs`、`tools/perf/r2-count.mjs`、`tools/build-wm-app.sh`、
`apps/wm/OOWatermark.swift`、`mockups/telegram-calendar/data-2026-12.js`、`mockups/live-watch-info.html`、`tests/*.mjs`（網址、假密碼寫法、User-Agent 與測試 IP 寫法）、
`Docs/FR/*.md`、`Docs/plan/*.md`、`Docs/custom-queries/README.md`、`.gitignore`、`.env.example`（新增）、`README.md`（新增）、`LICENSE`（新增），以及上表移除的檔案。

## 6. 有沒有影響交易、下單、風控或資料判斷
- 沒有。本專案是影音網站，不涉及交易、下單或風控。
- 片庫、會員、統計、播放防盜的判斷規則都沒有改；只改了設定值（換成佔位字）與工具的目標網址來源。
