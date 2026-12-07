#!/bin/zsh
# 把模擬稿 HTML 輸出成 PNG 圖片（使用本機 Playwright 快取中的無頭 Chromium）
# 用法：./render.sh <html 檔> <輸出 png> <寬> <高> [縮放倍率]
set -e
CH="$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell"
DIR="${0:A:h}"
"$CH" --screenshot="$2" --window-size="$3,$4" --hide-scrollbars --force-device-scale-factor="${5:-2}" \
  --allow-file-access-from-files --virtual-time-budget=3000 "file://$DIR/$1" 2>&1 | grep -v CVDisplayLink || true
