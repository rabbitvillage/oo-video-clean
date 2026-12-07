# FR-014　上架到 Cloudflare Workers（video.example.com）

- 日期：2026-11-13
- 類型：新增（上架設定；網站本身的畫面與功能沒有改）
- 狀態：**已上架**（使用者看過預演結果後確認，2026-11-13 執行 `cf deploy`）
- 上架版本編號：`<version-id>`
- 備註：FR-013 保留給播放頁（由另一個工作階段進行中），所以這份是 014。

## 1. 這次改了什麼
把專案設定成可以用 `cf`『Cloudflare 新的命令列工具』上架到 Cloudflare Workers，網址是 `video.example.com`。只上架 `site/` 裡的靜態檔案，沒有後端程式。

上架設定的內容：
| 項目 | 設定 |
|---|---|
| 服務名稱（Cloudflare 後台看到的名字） | `oo-video` |
| 正式網址 | `https://video.example.com` |
| 上架的資料夾 | `site/`（13 個檔案，約 240KB） |
| 備用網址 `oo-video.<帳號>.workers.dev` | 關閉，只走自己的網域 |
| 不上架的檔案 | `.DS_Store`（macOS 自動產生的資料夾設定檔） |

## 2. 為什麼要改
使用者要求先把目前的 UI 上架到 Cloudflare 的 Workers，網域用 `video.example.com`。

專案原本沒有任何 wrangler『Cloudflare 原本的命令列工具』設定檔，依照全域規則與 Cloudflare 官方建議，這種情況用 `cf`。`cf` 對純靜態網站的做法是：自己不打包，交給專案內安裝的 wrangler 來整理檔案，所以專案裡會同時有 `cloudflare.config.ts` 和 `wrangler.config.ts` 兩個設定檔（這是 `cf` 自動設定產生的格式，不是傳統的 wrangler 專案）。

## 3. 修改前的行為
網站只能在自己的電腦上用 `node tools/serve.mjs` 預覽，沒有對外的網址。專案根目錄沒有任何上架設定。

## 4. 修改後的行為
- 執行 `cf deploy --dry-run` 可以預演：整理要上架的檔案並檢查設定，不會傳任何東西到 Cloudflare。
- 執行 `cf deploy` 會正式上架。第一次執行（已完成）做了這些事：
  1. 在 Cloudflare 帳號裡新建一個名為 `oo-video` 的 Worker（事先確認過帳號裡沒有同名或名稱相近的服務）。
  2. 把 `site/` 的 13 個檔案傳上去。
  3. 把 `video.example.com` 設成這個 Worker 的網址，Cloudflare 自動建立 DNS 記錄與憑證（事先確認過 `video.example.com` 沒有任何記錄，沒有蓋掉既有的東西）。
  4. 網站從此可以公開瀏覽，任何知道網址的人都看得到。
- 之後再執行 `cf deploy`，只會更新有改動的檔案，網址和服務名稱不變。
- 本機預覽不受影響。

## 5. 影響的檔案
| 檔案 | 改動 |
|---|---|
| `cloudflare.config.ts` | 新增：服務名稱、正式網址等上架設定 |
| `wrangler.config.ts` | 新增：指定要上架的資料夾是 `site/` |
| `package.json`、`package-lock.json` | 新增：記錄上架需要的兩個工具（`cf` 1.0.0-beta.14、`wrangler` 4.161.0） |
| `node_modules/` | 新增：上述工具本身，約 400MB（只在本機，不會被上架） |
| `.cloudflare/` | 新增：工具整理出來的暫存檔，每次預演或上架都會重新產生 |
| `site/.assetsignore` | 新增：列出不要上架的檔案 |
| `Docs/custom-queries/README.md` | 新增預演與上架的指令 |

## 6. 是否影響交易、下單、風控或資料判斷
沒有。本專案沒有交易功能。
需要注意的是「對外公開」這件事：
- 會員功能仍是示範，沒有真正的帳號與權限；影片也都是示範圖片。上架後任何人都能打開。
- 沒有設定阻擋搜尋引擎，網址被別的網頁連結到之後可能會被收錄。
- `site/` 裡沒有密碼、金鑰或個人資料（上架前檢查過檔案清單）。

## 7. 驗證
上架前：
- `cf deploy --dry-run` 成功：建置完成、讀到 `site/` 的檔案、設定內容正確。
- 正式環境的現況只做了讀取：`example.com` 在目前登入的帳號內而且運作中；`video.example.com` 沒有 DNS 記錄；沒有名稱含 `video` 的 Worker。
- 確認預演之後 `site/` 沒有被改過（同一個資料夾裡另有播放頁的工作階段），上架的內容和預演一致。

上架後：
- `https://video.example.com/` 回應 200，憑證有效，內容和本機的 `index.html` 一模一樣（1538 bytes）。
- 其餘 12 個檔案都回應 200，大小和本機完全相同。
- `/index.html` 回應 307，會轉到 `/`：這是 Cloudflare 的預設行為（網址不顯示 `index.html`），不是錯誤。
- 不該公開的檔案都是 404：`.DS_Store`、`.assetsignore`、`cloudflare.config.ts`、`package.json`。上架紀錄也顯示只傳了 13 個網站檔案。
- `SITE=https://video.example.com/ node tests/run.mjs`：41 項功能檢查在正式網址上全部通過。
- 在瀏覽器實際打開正式網址：主打圖 3 張都載入、影片 21 張、沒有任何錯誤訊息。

沒有驗證的部分：只用 Chromium 開過正式網址；沒有用 Safari、Firefox 和真實手機打開過。

## 8. 已知的限制
- `cf` 還在測試階段，`cloudflare.config.ts` 與 `wrangler.config.ts` 的格式日後可能會變。
- 安裝工具時 npm 提示相依套件有已知弱點警告。這些只是本機的建置工具，不會成為網站的一部分。
- 要撤下網站，需要刪除 `oo-video` 這個 Worker 和它的網域設定；那是會改動正式環境的操作，要另外確認後才做。
