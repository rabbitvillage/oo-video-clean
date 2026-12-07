/*
 * 一次產出一整個月的圖：每天一張「今日上新」、每週一張「本週動畫表」，外加一份發佈安排表。
 *
 * 用法（在 mockups/telegram-calendar 資料夾裡）：
 *   node build.mjs data-2026-12.js
 *
 * 輸出到 mockups/output/<年>-<月>/
 * 只讀資料檔、只寫輸出資料夾，不連網、不發任何訊息。
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dataFile = process.argv[2] || 'data-2026-12.js';
// 本機 Playwright 快取裡的無頭 Chromium（跟 mockups/render.sh 用同一個）
const CHROME = path.join(process.env.HOME, 'Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell');

// 讀資料並展開（跟版面用同一份 schedule.js）
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, dataFile), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, 'schedule.js'), 'utf8'), ctx);
const M = ctx.window.ANIME_MONTH;
const all = ctx.window.expandSchedule(M);
const weeks = ctx.window.weeksOfMonth(M);

const WD = ['日', '一', '二', '三', '四', '五', '六'];
const pad = (n) => String(n).padStart(2, '0');
const ym = M.year + '-' + pad(M.month);
const dim = new Date(M.year, M.month, 0).getDate();
const dow = (d) => new Date(M.year, M.month - 1, d).getDay();
const outDir = path.join(HERE, '..', 'output', ym);
fs.mkdirSync(outDir, { recursive: true });

const jobs = [];
const dayFile = (d) => '每日上新-' + pad(M.month) + '-' + pad(d) + '-週' + WD[dow(d)] + '.png';
const weekFile = (w) => '本週動畫表-' + pad(M.month) + '-' + pad(w.days[0]) + '到' + pad(M.month) + '-' + pad(w.days[w.days.length - 1]) + '.png';
for (let d = 1; d <= dim; d++) jobs.push({ q: 'date=' + ym + '-' + pad(d), file: dayFile(d) });
weeks.forEach((w) => jobs.push({ q: 'week=' + ym + '-' + pad(w.days[0]), file: weekFile(w) }));

function shoot(job) {
  const url = pathToFileURL(path.join(HERE, 'list.html')).href + '?' + job.q + '&data=' + encodeURIComponent(dataFile);
  const args = ['--screenshot=' + path.join(outDir, job.file), '--window-size=1080,1440', '--hide-scrollbars',
    '--force-device-scale-factor=2', '--allow-file-access-from-files', '--virtual-time-budget=3000', url];
  return new Promise((resolve, reject) => {
    execFile(CHROME, args, { timeout: 60000 }, (err) => (err ? reject(new Error(job.file + '：' + err.message)) : resolve()));
  });
}

// 一次跑四張
let next = 0, failed = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++];
    try { await shoot(job); } catch (e) { failed++; console.error('失敗 ' + e.message); }
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);

/* 發佈安排表 */
const names = (list) => list.map((e) => e.title).join('、');
let md = '# ' + M.year + ' 年 ' + M.month + ' 月　動畫上新　每日發佈安排\n\n';
md += '- 資料：使用者 2026-12-02 提供的清單（' + M.weekly.length + ' 部每週連載＋' + M.oneoff.length + ' 部只有日期的作品），共 ' + all.length + ' 筆更新。\n';
md += '- 時間一律是' + M.tz + '。\n';
md += '- 這份表和圖片是同一支腳本（`build.mjs`）從同一份資料算出來的。\n';
md += '- 每一話的日期是推算的：清單只寫「這個月播第幾到第幾話」，這裡從該星期在這個月的第一天開始一週一話往下排。中間如果有停播，清單看不出來。\n\n';
md += '## 建議的發法\n\n';
md += '| 什麼時候 | 發哪一張 |\n|---|---|\n';
md += '| 每週一 | 「本週動畫表」：這一週每天有哪些作品、哪幾部完結 |\n';
md += '| 每天 | 「今日上新」：當天出新一話的作品，照時間排；完結、首播、劇場版會特別標出來 |\n\n';
md += '最少只發每週一那一張也看得到整週的內容；每天都發的話，當天那張字比較大、作品全名看得完整。\n\n';
weeks.forEach((w, i) => {
  const items = all.filter((e) => w.days.includes(e.day));
  md += '## 第 ' + (i + 1) + ' 週　' + M.month + '/' + w.days[0] + '（週' + WD[dow(w.days[0])] + '）–' + M.month + '/' + w.days[w.days.length - 1] + '（週' + WD[dow(w.days[w.days.length - 1])] + '）\n\n';
  md += '週圖：`' + weekFile(w) + '`　共 ' + items.length + ' 話';
  const wf = items.filter((e) => e.cat === 'finale').length;
  if (wf) md += '，完結 ' + wf + ' 部';
  md += '\n\n| 日期 | 圖片 | 部數 | 當天重點 |\n|---|---|---|---|\n';
  w.days.forEach((d) => {
    const list = all.filter((e) => e.day === d);
    const parts = [];
    const pick = (cat, label) => { const l = list.filter((e) => e.cat === cat); if (l.length) parts.push('**' + label + '**：' + names(l)); };
    pick('premiere', '首播'); pick('movie', '劇場版'); pick('special', '特別篇'); pick('finale', '完結');
    md += '| ' + M.month + '/' + d + '（' + WD[dow(d)] + '） | `' + dayFile(d) + '` | ' + list.length + ' | ' + (parts.join('<br>') || '—') + ' |\n';
  });
  md += '\n';
});
fs.writeFileSync(path.join(outDir, '每日發佈安排.md'), md);

console.log('完成：' + (jobs.length - failed) + ' 張圖（失敗 ' + failed + '）、每日 ' + dim + ' 張、每週 ' + weeks.length + ' 張');
console.log('輸出資料夾：' + outDir);
if (failed) process.exitCode = 1;
