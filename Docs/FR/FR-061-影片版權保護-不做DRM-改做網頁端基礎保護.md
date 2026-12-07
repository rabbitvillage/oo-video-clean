# FR-061　影片版權保護：不做 DRM，改做網頁端的基礎保護

- 日期：2026-11-24
- 狀態：**規劃，還沒動工**。這次只寫文件，程式沒有改，不用上架。
- 範圍：R2 的影片（創作者影片）。PikPak 的影片是直連，檔案從 PikPak 直接送到觀眾，不經過我們的後台，這份規劃管不到。
- 版本：寫在個人APP上架版（`<專案資料夾>`）。業主版、母版要不要跟進，動工前再問。
- 這個資料夾不是 Git。這次只新增本文件，沒有改到既有的檔案。

## 1. 使用者的需求與決定（2026-11-24）

> 研究一下把創作者影片加上 DRM 的可能性。

> 我的目的是要讓他透過錄影或下載的時候，下載到純黑的檔案。

> 尋找一下網頁端使用的技術，不用 DRM，有什麼方法可以保護版權？因為這些影片不見得過得了蘋果或者其他廠商的審覈。

> 算了，你寫進 FR 吧，不做 DRM 了，但是還是要做其他的基礎建設保護。

決定：**不做 DRM**。改做不需要任何廠商審核、不需要月費的保護（第 4 節）。

## 2. 研究結論：為什麼不做 DRM

1. **錄影變黑只有 DRM 做得到。** 黑畫面是作業系統拒絕交出「受保護的畫面」，只發生在硬體等級的 DRM：iPhone、iPad、Mac 的 Safari（FairPlay），大多數 Android 手機（Widevine L1），Windows Edge（PlayReady 硬體等級）。電腦上的 Chrome、Firefox 大多是純軟體的 Widevine L3，錄影常常錄得到。網頁程式自己做不到黑畫面。
2. **不能自己架。** Widevine 的發鑰匙伺服器只有 Google 認證的業者（CWIP）能架。FairPlay 要向蘋果申請：要用開發者帳號的持有人申請，只核准「提供給消費者的串流服務」，內容要自己擁有或有授權；審核約 4–25 天，蘋果沒有承諾。
3. **要月費。** EZDRM 約每月 199.99 美元，另加設定費；Bunny 的 MediaCage Enterprise 每月 99 美元，另按播放授權收費；第三方估計小型平台每月約 100–250 美元。
4. **Cloudflare Stream 沒有 DRM**（Cloudflare 社群論壇工作人員的回答，帖子較舊），只有限時網址和水印。
5. **沒有開源的 DRM。** 開源的只有打包工具（Shaka Packager、Bento4、GPAC）和播放器（hls.js、Shaka Player、dash.js）。瀏覽器內建的 ClearKey 鑰匙是明文送到網頁，等於沒有保護。
6. **Telegram 的「禁止儲存」不是 DRM**，是 App 請作業系統不讓人截這個視窗（Android 的 FLAG_SECURE、Windows 的 SetWindowDisplayAffinity）。網頁不能用這些開關；macOS 15 以後 `sharingType = none` 有多位開發者回報失效。Telegram 桌面版和網頁版本來就不擋截圖。
7. **沒有成人內容專用的 DRM**，用的一樣是這三家。各廠商條款裡查不到成人內容的明文；FairPlay 審核要當作「可能過不了」。另外，Cloudflare 條款列出的違規內容沒有列合法的成人內容，但也沒有明文允許。
8. **只做一半的 DRM 沒有用。** 例如只拿到 Widevine，就不能讓 Safari 改播沒加密的版本，否則偷片的人假裝成 Safari 就繞過去了。
9. **手機對著螢幕翻拍，DRM 也擋不住**，只能靠隱形水印事後追查。

## 3. 修改前的行為（2026-11-24 的現況）

- 有隱形水印的 R2 影片（FR-043）：`/media/代號/index.m3u8` 是標準的分段清單，分段是沒加密的 `.ts`。後台只檢查登入，沒有速度限制，也沒有同時播放限制（`backend/wm.js` 的 `serve`、`backend/app.js` 的 `/media/` 那一段）。會員用 yt-dlp 帶著自己的登入狀態，幾秒鐘就能抓完整部，抓到的檔案可以直接播放。
- 沒有隱形水印的 R2 影片：`/media/代號` 直接送原檔，支援 Range（`backend/r2.js` 的 `send`）。會員可以直接下載整個原檔。
- 唯一的防線是事後追查：隱形水印的校驗（`node tools/wm-process.mjs identify 外流的影片 影片代號`）。

## 4. 預定的行為（要做的保護，依順序）

### 第一層：讓整部抓走變得很慢（只改後台，最優先）

1. **分段速度限制**：每位會員只能比自己的播放進度多抓幾段，超過就拒絕或放慢。下載工具抓完整部要花跟看完一樣久。
2. **短效分段網址**：每段網址帶簽章，綁定這位會員，幾分鐘就過期。網址貼給別人也沒用。
3. **同時播放限制**：一個帳號同一時間只能有一個畫面在播。
4. **異常通知**：一個帳號短時間抓很多段或很多集，通知管理員。

注意：iPhone 的 Safari 是用系統內建播放器，預先抓多少由系統決定。限制要放寬到正常觀看不會卡，要實測。

### 第二層：嚇阻錄影（只改前端）

5. **看得見的動態浮水印**：畫面上用約 20–35% 的透明度顯示會員的識別資訊，不定時移動位置。它是疊在影片上的網頁元素，懂開發者工具的人能先刪掉再錄，所以只是嚇阻；追查還是靠隱形水印。

### 第三層：抓到也不能直接用（工程最大，看前兩層效果再決定）

6. **自訂加密分段**：上片時在 Mac 上先加密，播放時由網頁程式解開再交給 hls.js。一般下載工具抓到的是打不開的檔案；但鑰匙在網頁程式裡，擋不住懂技術的人。iPhone 要改走網頁播放的路線（依我所知要 iOS 17.1 以後），舊 iPhone 可能播不了，要實測。

### 第四層：事後追查（已經有了）

7. 隱形水印（FR-043）照舊。另外搭配會員條款、停權、向外流網站提出下架通知。

### 不做的

- DRM（Widevine、FairPlay、PlayReady）。
- HLS 標準的 AES-128 加密：yt-dlp 帶登入狀態就能自己解開。
- 禁止右鍵、偵測開發者工具、混淆網頁程式：只擋一般人，不算真正的障礙。

## 5. 動工前要確認的事

1. 先做哪個版本：個人APP上架版、業主版、母版。
2. 限制的數字：比播放進度多抓幾段、一個帳號同時幾個畫面、多少算異常。
3. 可見浮水印顯示什麼：會員編號、信箱的一部分，還是別的。
4. 沒有隱形水印的 R2 影片目前是直送原檔：要不要一律改成分段播放，讓第一層的限制也套得上。
5. iPhone 內建播放器的預先抓取行為，先實測再定限制。

## 6. 影響的檔案

- 這次：只新增本文件。
- 動工時預計會動（還沒動）：`backend/wm.js`、`backend/r2.js`、`backend/app.js`（分段網址、速度與同時播放限制、異常通知）、`site/js/watch.js`（可見浮水印；第三層的解密）、`tools/wm-process.mjs`、`tools/r2-upload.mjs`（第三層的上片加密）。

## 7. 有沒有影響交易、下單、風控或資料判斷

- 沒有交易、下單或風控。
- 這次只寫文件，沒有影響資料判斷。
- 動工後會改變「誰在什麼時候拿得到哪一段影片」的判斷：限制太緊會擋到正常觀看的會員，每一項都要先在這台電腦上測過正常觀看、拖進度、iPhone 播放。

## 8. 檢查與驗證

這次沒有程式改動，沒有檢查要跑。研究的依據在第 9 節。

## 9. 資料來源

- [Cloudflare 社群：Stream DRM Support](https://community.cloudflare.com/t/cloudflare-stream-drm-support/835626)
- [EZDRM 價格](https://www.ezdrm.com/service-pricing)
- [Bunny MediaCage Enterprise](https://bunny.net/stream/media-cage-enterprise-multi-drm-digital-rights-management)
- [Apple FairPlay Streaming](https://developer.apple.com/streaming/fps)
- [Widevine 認證合作夥伴](https://developer.widevine.com/training)
- [Axinom：DRM 與螢幕錄影](https://docs.axinom.com/services/drm/technical-articles/drm-protection-and-screen-recording/)
- [web.dev：EME 是什麼](https://web.dev/articles/media-eme)
- [Telegram：Protected Content](https://telegram.org/blog/protected-content-delete-by-date-and-more)
- [Telegram 問題回報：桌面版不擋截圖](https://bugs.telegram.org/c/12076)
- [Apple 開發者論壇：macOS 15.4+ 的 sharingNone 仍被錄到](https://developer.apple.com/forums/thread/792152)
- [Mux：If someone can watch it, they can steal it](https://www.mux.com/blog/if-someone-can-watch-it-they-can-steal-it-securing-video-content-on-the-internet)
- [Gumlet：動態浮水印](https://www.gumlet.com/learn/dynamic-watermark-video-email/)
- [VdoCipher：動態浮水印](https://www.vdocipher.com/dynamic-watermarking/)
- [Miracuves：成人創作者平台軟體](https://miracuves.com/blog/adult-creator-platform-software/)
- [Cloudflare 開發者平台服務條款](https://www.cloudflare.com/service-specific-terms-developer-platform/)
