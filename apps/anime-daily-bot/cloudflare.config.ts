// 動畫上新機器人（Cloudflare Workers）的上架設定
// 這支程式只做一件事：每天固定時間，把當天的「今日上新」橫式圖發到 Telegram 頻道。
// 跟影視站（oo-video）和原本的通知程式（pikpak-anime-notifier）是分開的服務，互不影響。
import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
  worker: {
    // Cloudflare 上這個服務的名字。改名會變成「另外建立一個新的服務」，不是改名
    name: "anime-daily-bot",
    // 執行環境的版本日期
    compatibilityDate: "2026-10-06",
    // 程式的入口
    entrypoint: "./src/index.js",
    // 圖片放在 public/（設定在 wrangler.config.ts）。所有網址都先交給程式判斷，圖片不直接對外公開
    assets: { runWorkerFirst: true },
    env: {
      // 讓程式讀得到 public/ 裡的圖片
      ASSETS: bindings.assets(),
      // 要發到哪裡：你的 Telegram 頻道 chat id（例如 -100 開頭的頻道代號）
      TG_CHAT_ID: bindings.text("YOUR_TELEGRAM_CHAT_ID_HERE"),
      // 機器人的金鑰、手動補發用的鑰匙、讀取每日清單用的鑰匙：不寫在這裡。上架時由 deploy.sh 從這台電腦的鑰匙圈帶上去
      TG_BOT_TOKEN: bindings.secret(),
      ADMIN_KEY: bindings.secret(),
      READ_KEY: bindings.secret(),
    },
    // 每天 09:00（世界標準時間）＝ +8 區下午 5 點
    triggers: [triggers.scheduled({ schedule: "0 9 * * *" })],
    // 開 workers.dev 的網址，給「手動補發」和「讀取每日清單」用（都要帶鑰匙才會動作，其他一律回 404）。不綁任何自己的網域
    workersDev: true,
    // 記錄與監控（Cloudflare 後台可以看每天有沒有發成功）
    observability: { enabled: true },
  },
});
