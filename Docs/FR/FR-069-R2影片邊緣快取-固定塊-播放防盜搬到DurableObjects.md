# FR-069　R2 影片加邊緣快取、沒水印的影片改成固定塊、播放防盜搬到 Durable Objects

- 日期：2026-11-26
- 狀態：**APP 版 2026-11-26 已上架**，版本 `<version-id>`（第 10 節）。快取命中、iPhone 播放還沒實際確認。
- 版本：個人APP上架版（`<專案資料夾>`）。業主版、母版還沒移植（第 9 節）。
- 計畫：`Docs/plan/R2影片邊緣快取與播放防盜減壓-計畫-2026-11-26.md`。
- 這個資料夾不是 Git。改之前的檔案原樣備份在 `.local/備份-FR-069-R2邊緣快取與播放防盜減壓-2026-11-26/`（`backend`、`tests`、`meta-tests`、兩個設定檔）。

## 1. 使用者的需求與決定（2026-11-26）

使用者貼了一段「幾千人看同一部片，Worker 先查快取就扛得住」的說法，問：

> 調查我們目前三版的架構。跟 R2 有關係。……我們是這樣的狀態嗎？

查完答案是「不是」（三版都沒有邊緣快取，APP 版每一段影片還要讀寫資料庫）。使用者說「先寫計畫」，看完計畫後決定：

1. 影片、會員資料在後台記憶體留 30 秒：「好」（停權最多晚 30 秒生效）。
2. 播放額度搬到 Durable Objects：「好」。
3. 沒水印的 R2 影片改成固定塊：「固定塊是啥？有好處嗎？如果有好處的話，改。」有好處（大家拿同一塊，快取才能共用），所以改。
4. 先做 APP 版、用過再移植另外兩版：「順序沒問題，就這樣。」

## 2. 為什麼要改

1. R2 的影片一律標 `private, no-store`，後台每一段都直接去 R2 讀，沒有任何快取：很多人看同一支影片時，R2 的讀取次數跟著人數一起漲。
2. 播放防盜（FR-064）每拿一段影片都要讀、寫資料庫好幾次。Cloudflare 官方（D1 Limits 頁）寫明一個 D1 資料庫「一次只處理一個查詢」，平均 1 毫秒的查詢每秒最多 1,000 次，寫入通常要好幾毫秒。5,000 人同時看，水印片一段 4 秒，大約每秒 1,250 段，資料庫一定排隊。

## 3. 修改前的行為（2026-11-26 用 `node tools/perf/r2-count.mjs 50` 量，存在 `.local/perf/r2-count-改之前-2026-11-26.txt`）

50 位會員看同一支影片：

| | 每個請求讀資料庫 | 每個請求寫資料庫 | R2 讀了幾次 |
|---|---|---|---|
| 水印影片，每人 8 段（400 個請求） | 3.13 次 | 1.13 次 | 400 次（每個請求一次） |
| 沒水印的影片，每人 6 塊（300 個請求） | 5.17 次 | 1.17 次 | 300 次（每個請求一次） |

## 4. 修改後的行為

1. **邊緣快取**（新的 `backend/edge.js`）：用 Cloudflare 的 Cache API（`caches.default`）。
   - 先驗身分、先過播放防盜，**之後**才查快取。快取只是 R2 的近端副本，不會讓沒權限的人拿到東西。
   - 水印影片：鑰匙是儲存桶裡那一段的位置（`wm/影片/批號/a或b/第幾段.ts`），同一段只有 A、B 兩份，幾千人共用；每個人拿到的 A/B 組合照舊不同。
   - 沒水印的影片：鑰匙是「R2 檔名／大小-修改時間／第幾塊」，換了檔案就是新的鑰匙。
   - 快取只存在當地機房（官方規則），所以效果是「每個機房、每一份讀 R2 一次」。存進快取用 `waitUntil`，不讓觀眾等。
   - 同一台後台同時有好幾個人要同一份、快取裡還沒有：只讀 R2 一次，大家等同一次。
   - 送給瀏覽器的照舊 `private, no-store`。多了一個標頭 `X-OO-Edge`：`hit` 從快取拿、`miss` 這次讀了 R2、`off` 沒有快取（這台電腦）。
   - 鑰匙放在 `https://video.example.com/__edge/…`，只當鑰匙用。`/__edge/` 不在 `runWorkerFirst` 裡，外面直接打這個網址會交給網站檔案，回「找不到」。
2. **固定塊**（`backend/r2.js` 的 `plannedRange`、`blockOf`）：沒水印的影片從檔頭起每 4 MB 一塊（`EDGE_BLOCK`），每次送的一小塊不跨塊。整塊從快取拿，再切出瀏覽器要的那一段。
   - 每次最多送的量：原本是 8 秒份（最多 16 MB），現在另外不超過所在那一塊的結尾（最多 4 MB）。瀏覽器拿到比要的短，會自己接著要下一段。
   - 管理員照舊一次拿整個檔案，不經過固定塊。
3. **影片、會員資料記 30 秒**（`backend/app.js` 的 `recall`、`viewerOf`、`wmRow`；`backend/members.js` 的 `memberOf` 多一個參數）：只用在送影片的地方。
   - 這一台後台的管理端改了任何東西（`/api/admin/` 底下不是讀的請求），馬上全部忘掉。別台後台最多晚 30 秒才知道。
4. **播放額度搬到 Durable Objects**（新的 `backend/guard-room.js` 的 `PlayGuard`，每位會員一個）：
   - 規則只有一份：`backend/guard.js` 的 `step`（不碰資料庫），Durable Object 和這台電腦用資料庫的做法共用。
   - 正式站接上 `GUARD` 時用 Durable Objects；這台電腦、沒接上的站照舊用資料庫的 `play_guard`（同一台後台裡，同一位會員一個接一個算）。
   - Durable Object 換了畫面代號馬上存；額度、時間最多每 15 秒存一次（省寫入）。沒存到就被收起來的話，最多差 15 秒的額度與時間。
   - 第一次用到某位會員：讀一次資料庫 `play_guard` 那一列接過去，上架當下正在看的人不會被踢掉。
   - 額度不夠要等的時候，在後台入口等，不讓 Durable Object 卡著。異常通知照舊寫資料庫的 `play_alerts`。

改後（`node tools/perf/r2-count.mjs 50`，這台電腦用模擬的快取、資料庫做法）：

| | 每個請求讀資料庫 | 每個請求寫資料庫 | R2 讀了幾次 |
|---|---|---|---|
| 水印影片（400 個請求） | 1.00 次 | 1.00 次 | 16 次（8 段 × A、B） |
| 沒水印的影片（300 個請求） | 1.01 次 | 1.00 次 | 2 次（兩塊） |

剩下的每段讀一次、寫一次是播放額度，這台電腦放在資料庫；正式站在 Durable Objects 裡，資料庫是 0（`tests/edge-cache-worker.mjs` 檢查 `play_guard` 一列都沒寫）。

## 5. 影響的檔案

- 新：`backend/edge.js`、`backend/guard-room.js`、`tests/edge-cache-worker.mjs`、`meta-tests/risk/edge-cache-rules.mjs`、`tools/perf/r2-count.mjs`、`tools/perf/fake-edge.mjs`。
- 改：`backend/guard.js`（規則拆成 `step`，兩種存法）、`backend/wm.js`（分段從快取拿）、`backend/r2.js`（固定塊、從快取拿）、`backend/app.js`（接上快取、記 30 秒）、`backend/members.js`（`memberOf` 可以換查法）、`backend/worker.js`（匯出 `PlayGuard`）、`backend/worker-core.js`（傳 `GUARD`）、`cloudflare.config.ts`（`GUARD` 綁定與 `PlayGuard`）。
- 檢查：`tests/r2-api.mjs`、`tests/r2-worker.mjs`（從頭播只送到第一塊的結尾）、`meta-tests/risk/guard-rules.mjs`（規則搬到 `step`，改壞的那幾行跟著換）。另外順手修了 `meta-tests/risk/r2-rules.mjs`、`wm-rules.mjs`、`tests/wm-e2e.mjs`（第 7 節）。
- 文件：`Docs/custom-queries/README.md`、計畫文件、`HANDOFF.md`。
- 沒動：網站畫面、播放器（`site/`）、PikPak 影片、直播、會員資料、片庫清單。

## 6. 有沒有影響交易、下單、風控或資料判斷

沒有交易、下單。播放防盜（限速、一個畫面、短效網址、異常通知）的規則數字沒變；差別是：

1. 會員停用、影片下架，別台後台最多晚 30 秒生效（使用者同意）。
2. Durable Object 被收起來前沒存到的，最多 15 秒的額度與時間（額度會多一點點、停用早一點點算）。

## 7. 檢查

2026-11-26 在這台電腦跑：

| 檢查 | 結果 |
|---|---|
| `node tests/edge-cache-worker.mjs`（新，miniflare：真的 Cache API 與 Durable Objects） | 23 項全過 |
| `node meta-tests/risk/edge-cache-rules.mjs`（新，7 條規則改壞都抓得到） | 8 項全過 |
| `node tests/guard-api.mjs`、`node meta-tests/risk/guard-rules.mjs` | 48、15 項全過 |
| `node tests/r2-api.mjs`、`node tests/r2-worker.mjs` | 98、21 項全過（從頭播改成只送到第一塊的結尾） |
| `node meta-tests/risk/r2-rules.mjs`、`node meta-tests/risk/wm-rules.mjs` | 17、10 項全過 |
| wm-api 58、wm-app 21、wm-e2e 14、frames-api 32、stats-api 93、stats-worker 11、mkv-subs-api 95、subs-api 24、chat-api 33、r2-tool 24、stream-inputs 22 | 全過 |
| 畫面：guard-ui 16、wm-ui 23、r2-ui 46、r2-art-ui 28 | 全過 |
| `node tests/members-api.mjs`、`node tests/admin-api.mjs` | 中途出錯；**改之前就這樣**（用備份的程式跑，同樣的錯） |
| `sh tools/deploy.sh --dry-run` | 打包成功，綁定多了 `env.GUARD (PlayGuard)`；預演不送任何東西出去 |

`node tests/run.mjs`（網站畫面）沒重跑：這次沒動 `site/`。

順手修的舊問題（都是檢查本身，不是網站）：
1. `meta-tests/risk/r2-rules.mjs`、`wm-rules.mjs` 複製到暫存資料夾時少了 `site/js`（FR-058 起後台要用），對照組一直跑不起來；補上一行。`r2-rules` 裡「R2 的影片一律由後台從儲存桶送」那一條，預期沒過的項目改成「草稿：管理員可以預覽」（會員的影片從 FR-064 起走播放防盜那一條，那一行送的是管理員預覽與圖片）。
2. `tests/wm-e2e.mjs` 抓水印影片時沒先拿畫面代號（FR-064 之後就抓不到）；補上。

## 8. 還沒驗證、要注意的

1. 真的 Cloudflare 上的快取命中：上架後用 `X-OO-Edge` 看（查法在 `Docs/custom-queries/README.md`「看 R2 影片有沒有從邊緣快取拿」）。
2. iPhone Safari：沒水印的 R2 影片一次最多 4 MB，要播一支、拖一次進度（FR-064 的這部分本來就還沒在 iPhone 上試）。
3. 沒有對正式站做幾千人的壓力測試（會花錢、會打到真的資料庫）。
4. Durable Object 的請求另外算錢：每拿一段影片一次，加上播放頁每 45 秒回報一次。

## 9. 業主版、母版（還沒做）

兩版都還沒有播放防盜（FR-064 沒移植），快取與固定塊可以先移植；Durable Objects 要等 FR-064 移植之後。兩版資料夾裡有別的對話還沒提交的修改，移植前先問使用者。

## 10. 上架（2026-11-26）

使用者看過預演後說「正式上架」。執行 `sh tools/deploy.sh`：

- 版本 `<version-id>`，網域 video.example.com。
- Cloudflare 回報 `Durable Object exports reconciliation: Created: PlayGuard`，綁定清單有 `env.GUARD (PlayGuard)`。
- **一起送上去的別的修改**：網站檔案 `site/css/home.css`、`site/js/home.js`（2026-11-25 FR-067 首頁流暢度，原本還沒上架，`node tests/run.mjs` 308 項那時已全過）。這個資料夾不是 Git，上架會把資料夾裡現有的檔案全部送上去。
- 上架後從外面確認（沒登入）：首頁 200；`/__edge/r2/x/1-2/0` 回 404（快取鑰匙的網址外面打不到）。
- 還沒確認：要用一般會員帳號看 `X-OO-Edge`（查法在 `Docs/custom-queries/README.md`），以及 iPhone Safari 播沒水印的 R2 影片、拖進度。這台電腦不能替使用者登入。
