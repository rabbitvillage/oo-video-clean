#!/bin/sh
# 手動補發（或檢查）某一天的「今日上新」
# ------------------------------------------------------------
# 用法（在這個資料夾裡）：
#   sh send.sh 2026-12-02 --dry   只檢查：那天的圖在不在、說明文字是什麼，不會發出去
#   sh send.sh 2026-12-02         真的發到頻道
#   sh send.sh                    發今天（日本時間）那一張
#
# 服務的網址記在 .worker-url（上架後寫入）；鑰匙從這台電腦的鑰匙圈讀。
ROOT=$(cd "$(dirname "$0")" && pwd)
URL=$(cat "$ROOT/.worker-url" 2>/dev/null)
KEY=$(security find-generic-password -s 'tg-anime-daily-bot' -a admin-key -w 2>/dev/null)
if [ -z "$URL" ] || [ -z "$KEY" ]; then
  echo '還沒上架，或鑰匙圈裡沒有補發用的鑰匙。請先執行：sh deploy.sh'
  exit 1
fi

Q=''
[ -n "$1" ] && [ "$1" != "--dry" ] && Q="date=$1"
case " $* " in *" --dry "*) Q="${Q:+$Q&}dry=1" ;; esac

curl -s --max-time 60 -X POST -H "x-admin-key: $KEY" "$URL/send${Q:+?$Q}"
echo
