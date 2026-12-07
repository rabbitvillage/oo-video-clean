#!/bin/sh
# 讀取某一天的「每日清單」（那一天有哪些作品更新）
# ------------------------------------------------------------
# 用法（在這個資料夾裡）：
#   sh list.sh              今天（日本時間）
#   sh list.sh 2026-12-05   指定日期
#
# 這跟虛擬機上的程式之後要做的事是同一個動作：帶著「讀取用的鑰匙」去問發圖程式。
# 服務的網址記在 .worker-url；鑰匙從這台電腦的鑰匙圈讀（項目 tg-anime-daily-bot／read-key）。
ROOT=$(cd "$(dirname "$0")" && pwd)
URL=$(cat "$ROOT/.worker-url" 2>/dev/null)
KEY=$(security find-generic-password -s 'tg-anime-daily-bot' -a read-key -w 2>/dev/null)
if [ -z "$URL" ] || [ -z "$KEY" ]; then
  echo '還沒上架，或鑰匙圈裡沒有讀取用的鑰匙。請先執行：sh deploy.sh'
  exit 1
fi

curl -s --max-time 60 -H "x-read-key: $KEY" "$URL/list${1:+?date=$1}"
echo
