#!/bin/sh
# 把動畫上新機器人上架到 Cloudflare
# ------------------------------------------------------------
# 用法（在這個資料夾裡）：
#   sh deploy.sh --dry-run   預演：只在本機打包檢查，不會傳任何東西出去
#   sh deploy.sh             正式上架
#
# 機器人金鑰放在這台電腦的鑰匙圈（項目 tg-anime-daily-bot），不寫進任何檔案。
# 上架的那幾秒會寫一個暫存檔交給 cf，結束後自動刪掉。
SERVICE='tg-anime-daily-bot'
ROOT=$(cd "$(dirname "$0")" && pwd)
cd "$ROOT" || exit 1

if [ "$1" = "--dry-run" ]; then
  exec cf deploy --dry-run
fi

TOKEN=$(security find-generic-password -s "$SERVICE" -a bot-token -w 2>/dev/null)
if [ -z "$TOKEN" ]; then
  echo '鑰匙圈裡沒有機器人金鑰（項目 tg-anime-daily-bot／bot-token）'
  exit 1
fi

# 手動補發用的鑰匙：第一次上架時自動產生一把，存進鑰匙圈
KEY=$(security find-generic-password -s "$SERVICE" -a admin-key -w 2>/dev/null)
if [ -z "$KEY" ]; then
  KEY=$(openssl rand -hex 24)
  security add-generic-password -U -s "$SERVICE" -a admin-key -w "$KEY" || exit 1
fi

# 讀取每日清單用的鑰匙：同樣第一次自動產生、存進鑰匙圈。這把之後要放到虛擬機上
READ=$(security find-generic-password -s "$SERVICE" -a read-key -w 2>/dev/null)
if [ -z "$READ" ]; then
  READ=$(openssl rand -hex 24)
  security add-generic-password -U -s "$SERVICE" -a read-key -w "$READ" || exit 1
fi

FILE=$(mktemp "${TMPDIR:-/tmp}/anime-daily-bot-secrets.XXXXXX") || exit 1
chmod 600 "$FILE"
trap 'rm -f "$FILE"' EXIT INT TERM
# 金鑰經由環境變數交給 node 寫成 JSON，不會出現在指令或畫面上
TG_BOT_TOKEN="$TOKEN" ADMIN_KEY="$KEY" READ_KEY="$READ" node -e \
  'process.stdout.write(JSON.stringify({ TG_BOT_TOKEN: process.env.TG_BOT_TOKEN, ADMIN_KEY: process.env.ADMIN_KEY, READ_KEY: process.env.READ_KEY }))' > "$FILE"

cf deploy --secrets-file "$FILE"
