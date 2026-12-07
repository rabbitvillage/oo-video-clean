# FR-050　更新這台電腦的開發與上架工具：Node.js 26、cf 1.0.0-rc.2、wrangler 4.165.0

- 日期：2026-11-20
- 類型：維護（開發、檢查、打包用的工具；網站程式沒有改）
- 狀態：這台電腦已更新並檢查過。正式站沒有重新上架，下次上架時才會用新工具打包。
- 相關：`Docs/security/資安檢查-2026-11-19-個人上架版.md` 的 M6；母版做了同樣的更新（母版-FR-002）。

## 1. 這次改了什麼

| 工具 | 原本 | 現在 | 在哪裡 |
|---|---|---|---|
| Node.js（執行 JavaScript 的程式，檢查與上架工具都靠它） | v25.2.1 | v26.13.1（長期支援版） | 這台電腦（Homebrew 的 `node`） |
| cf（Cloudflare 新的命令列工具，`tools/deploy.sh` 用它上架） | 1.0.0-beta.14 | 1.0.0-rc.2 | 這台電腦的全域，和專案的 `package.json` |
| wrangler（cf 打包時交給它做） | 4.161.0（`^4.161.0`） | 4.165.0（`^4.165.0`） | 專案的 `package.json` |

跟著換掉的套件（`package-lock.json`）：

- 升 cf 那一次：13 個換版本、3 個拿掉、沒有新增。和安全有關的是 `undici`（網路連線套件）7.29.1 → 7.30.1、`zod`（資料格式檢查套件）4.6.5 → 4.6.6。其他是本機執行環境 `workerd` 1.20261006.1 → 1.20261117.1、`miniflare`、`@cloudflare/config` 0.24.1 → 1.0.0-rc.1 等。
- 升 wrangler 那一次：wrangler 自己帶的 `workerd` 1.20261110.1 → 1.20261118.1、`miniflare`、`@cloudflare/kv-asset-handler` 0.5.0 → 0.5.1；新增 43 個（wrangler 新用的 Cloudflare 官方程式庫 `cloudflare` 5.2.0，和它要用的 `node-fetch`、`form-data` 等）。

沒有動的：全域的 wrangler（4.149.0；這個專案打包、上架用的是專案裡的 wrangler）、網站程式（`site/`、`backend/`）、上架設定（`cloudflare.config.ts`）、資料庫、帳密檔、鑰匙圈。

另外，macOS 由使用者自己從 27.0.1 更新到 27.2.1（26B131），也是 M6 的一項，不是這次的檔案改動。

## 2. 為什麼要改

- 2026-11-19 的資安檢查（M6）查到：
  - Node.js 25 在 2026-06-01 停止支援。這台的 v25.2.1 比 25 版最後一次安全更新（25.8.2）還舊，之後的安全更新都沒有 25 版。
  - cf 1.0.0-beta.14 帶著的 `undici` 有 4 個高、4 個中的安全公告，`zod` 有 1 個高。
  - 這台電腦握著上架用的帳號與所有密碼，它被入侵就等於網站被接管。
- 使用者看過做法之後說「開始更新」。
- 只升 cf 的時候，部署預演停下來：`wrangler@4.161.0 is installed, but it is not compatible with cf's local runtime`（cf rc.2 要 wrangler 4.163.0 以上才能打包、上架）。問過之後，使用者選「一起升級」，wrangler 升到 4.165.0（當時 npm 上的最新版）。

## 3. 設計的取捨

- **先升 Node.js，再升 cf**：新版 cf 只支援 Node.js 22、24、26，不支援 25。
- **Node.js 選 26**：Homebrew 的 `node` 就是 26（長期支援版），一行 `brew upgrade node` 就能升，不用輸入電腦密碼。如果有工具不相容 26，退路是改裝 24 長期支援版（這次沒有用到）。
- **cf 選 rc.2**：資安檢查寫的是 rc.1；做的時候最新的是 11/19 發布的 rc.2，弱點檢查一樣是 0 個。
- **版本的寫法照舊**：cf 寫死確切版本（還沒出正式版，指令還會變，不讓 npm 自己換）；wrangler 照舊用 `^`（4.x 的小更新可以跟著來）。
- **套件安裝時要自動執行的程式沒有放行**：npm 11.20 預設會擋，這次被擋的是 `esbuild`、`fsevents`、`workerd`（兩個版本）的安裝程式。沒有放行，因為放行要改專案設定。檢查確認不跑它們，打包（用到 esbuild）與本機執行環境（workerd）照樣能用（第 8 節）。
- **來源**：cf rc.2 與 wrangler 4.165.0 在 npm 上都有出處證明（由 GitHub 上的自動流程發布）。
- **弱點檢查不送出專案名稱**：`npm audit` 在改過名字的副本上跑，名稱換成 `preview-pkg`。
- **先母版、再影視站**：更新後兩邊的 `package.json`、`package-lock.json` 一模一樣。

## 4. 修改前的行為

- Node.js v25.2.1（已停止支援，收不到安全更新）。
- cf 1.0.0-beta.14，帶著有安全公告的 `undici` 與 `zod`。
- wrangler 4.161.0。
- 部署預演、上架、檢查都正常。

## 5. 修改後的行為

- 工具換成新版，網站本身沒有任何改變。部署預演打包出來的綁定和 `cloudflare.config.ts` 寫的一樣：`CHAT`、`DB`、`MEDIA`、`AI`、`ASSETS`。
- 弱點檢查：0 個。
- **新的 Node.js 第一次讀外接硬碟時，macOS 會跳出詢問**，問能不能讀「可卸除式卷宗」（專案放在 USB 外接硬碟 `<開發資料夾>`）。按「允許」之前，預覽伺服器（`tools/serve.mjs`）卡在讀檔那一步，頁面打不開。這次第一次跑 `node tests/run.mjs` 就因此 66 項裡 63 項沒通過；使用者允許之後恢復正常。以後再換 Node.js 版本可能又會問。設定的位置：系統設定 → 隱私權與安全性 → 檔案與檔案夾 → node → 可卸除式卷宗。

## 6. 影響的檔案

- `package.json`：`cf` `1.0.0-beta.14` → `1.0.0-rc.2`；`wrangler` `^4.161.0` → `^4.165.0`。
- `package-lock.json`：重新產生（見第 1 節）。
- `node_modules/`：重新安裝。
- `.cloudflare/`：部署預演重新打包；`.cloudflare/types/index.d.ts` 由 cf 重新產生。
- `.claude/launch.json`：檢查母版時暫時加了一組設定（在 4176 埠開母版的預覽伺服器），檢查完已還原，和原本一模一樣。
- 專案外：這台電腦的 Node.js（Homebrew 的 `node`）與全域的 cf（`/opt/homebrew/lib/node_modules/cf`）。
- 這份 FR。

萬一要退回：

- 套件檔：原本的兩個檔和母版 Git 的 `ef8cd2c` 那一版一模一樣，可以用 `git -C <母版專案資料夾> show ef8cd2c:package.json`（`package-lock.json` 同樣）拿回來，再執行 `npm install`。
- 全域的 cf：`npm install -g cf@1.0.0-beta.14`。
- Node.js 25 已經停止支援，不建議退回。

## 7. 有沒有影響交易、下單、風控或資料判斷

沒有。這個專案沒有交易與下單。這次只換了這台電腦上開發、檢查、打包用的工具；網站程式、資料庫、會員資料、影片都沒有動，正式站也沒有重新上架。

## 8. 驗證與紀錄

2026-11-20，這台電腦：

- 版本：`node --version` 是 v26.13.1；`cf --version` 在全域、影視站、母版都是 1.0.0-rc.2；專案裡的 wrangler 是 4.165.0。
- `npm audit`（改過名字的副本）：升 cf 之後、升 wrangler 之後都是 0 個弱點。
- cf 登入狀態（只讀查詢 `cf user get`）：還在登入。
- `sh tools/deploy.sh --dry-run`（不帶帳密、不上傳）：
  - 只升 cf 時：停在打包，原因是 wrangler 太舊（第 2 節）。
  - wrangler 升到 4.165.0 之後：打包完成，停在預演，沒有上傳。綁定是 `CHAT`（聊天室，Durable Object）、`DB`（D1 `oo-video`）、`MEDIA`（R2 `oo-video-media`）、`AI`、`ASSETS`；要上傳的大小 171.14 KiB（壓縮後 53.26 KiB）。兩個帳密檔維持空白。
- 第一次跑 `node tests/run.mjs`：66 項裡 63 項沒通過。原因是預覽伺服器卡在 macOS 的詢問（第 5 節），不是程式壞掉。使用者允許之後重跑，結果如下。
- 檢查（都只在這台電腦上跑，不連 PikPak、不連 Cloudflare）：

| 檢查 | 結果 |
|---|---|
| `node tests/run.mjs`（首頁與播放頁） | 289 項全過 |
| `node tests/r2-worker.mjs`（和正式站同一個引擎；workerd 的安裝程式沒跑） | 21 項全過 |
| `node tests/r2-api.mjs` | 98 項全過 |
| `node tests/frames-api.mjs` | 31 項全過 |
| `node tests/wm-api.mjs` | 58 項全過 |
| `node tests/subs-api.mjs` | 24 項全過 |
| `node tests/chat-api.mjs`（聊天室，在 miniflare 裡跑） | 33 項全過 |
| `node tests/r2-tool.mjs` | 24 項全過 |
| `node tests/stream-inputs.mjs` | 22 項全過 |

後台檢查會用到 Node.js 內建的資料庫模組（`backend/sqlite-d1.js` 用的 `node:sqlite`）。這次 Node.js 換了大版本，所以一起跑；輸出裡沒有任何警告。
- 檢查完：預覽伺服器（4173、4176）已關掉；`.claude/launch.json` 和原本一模一樣；兩個帳密檔是空的。
- 還沒驗證：
  - 正式上架：這次沒有上架。下次上架照舊先預演。
  - 這次沒跑的檢查：會讀 PikPak 的 `admin-api`、`admin-ui`、`members-api`、`members-ui`、`anilist-api`；`r2-ui`、`frames-ui`；水印的 `wm-ui`、`wm-app`、`wm-e2e`；`tests/motion/`、`tests/pikpak-from-cloudflare/`。
  - 接真的 PikPak 的本機伺服器（`site-real`，`tools/dev.mjs`）沒有開。
