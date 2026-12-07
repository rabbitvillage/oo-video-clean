/*
 * 產出機器人每天要發的圖：一整個月的橫式「今日上新」，外加每張圖下面的說明文字。
 *
 * 用法（在 mockups/telegram-calendar 資料夾裡）：
 *   node build-bot.mjs data-2026-12.js               產圖＋說明文字＋每日清單
 *   node build-bot.mjs data-2026-12.js --data-only   不重新產圖，只更新說明文字和每日清單
 *
 * 輸出到 apps/anime-daily-bot/public/daily/
 *   2026-12-02.png   那一天的圖（2560 × 1440）
 *   captions.json    每一天的說明文字（已有的其他月份會保留）
 *   lists.json       每一天的清單，給其他程式讀（已有的其他月份會保留）
 * 只讀資料檔、只寫上面那個資料夾，不連網、不發任何訊息。產完要重新上架，機器人才會用到新的圖。
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dataOnly = args.includes('--data-only');
const dataFile = args.find((a) => !a.startsWith('--')) || 'data-2026-12.js';
const CHROME = path.join(process.env.HOME, 'Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell');

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, dataFile), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(HERE, 'schedule.js'), 'utf8'), ctx);
const M = ctx.window.ANIME_MONTH;
const all = ctx.window.expandSchedule(M);

const WD = ['日', '一', '二', '三', '四', '五', '六'];
const pad = (n) => String(n).padStart(2, '0');
const ym = M.year + '-' + pad(M.month);
const dim = new Date(M.year, M.month, 0).getDate();
const outDir = path.join(HERE, '..', '..', 'apps', 'anime-daily-bot', 'public', 'daily');
fs.mkdirSync(outDir, { recursive: true });

function shoot(date) {
  const url = pathToFileURL(path.join(HERE, 'wide.html')).href + '?date=' + date + '&data=' + encodeURIComponent(dataFile);
  const args = ['--screenshot=' + path.join(outDir, date + '.png'), '--window-size=1920,1080', '--hide-scrollbars',
    '--force-device-scale-factor=1.33334', '--allow-file-access-from-files', '--virtual-time-budget=3000', url];
  return new Promise((resolve, reject) => {
    execFile(CHROME, args, { timeout: 60000 }, (err) => (err ? reject(new Error(date + '：' + err.message)) : resolve()));
  });
}

const dates = [];
for (let d = 1; d <= dim; d++) dates.push(ym + '-' + pad(d));
let next = 0, failed = 0;
async function worker() {
  while (next < dates.length) {
    const date = dates[next++];
    try { await shoot(date); } catch (e) { failed++; console.error('失敗 ' + e.message); }
  }
}
if (!dataOnly) await Promise.all([worker(), worker(), worker(), worker()]);

/* 說明文字：日期、部數，以及當天的完結／首播／劇場版 */
const capFile = path.join(outDir, 'captions.json');
const captions = fs.existsSync(capFile) ? JSON.parse(fs.readFileSync(capFile, 'utf8')) : {};
for (let d = 1; d <= dim; d++) {
  const list = all.filter((e) => e.day === d);
  const dow = new Date(M.year, M.month - 1, d).getDay();
  const lines = [M.month + '/' + d + '（週' + WD[dow] + '）今日上新｜共 ' + list.length + ' 部'];
  const pick = (cat, label) => {
    const l = list.filter((e) => e.cat === cat);
    if (l.length) lines.push(label + '：' + l.map((e) => e.title).join('、'));
  };
  pick('premiere', '🆕 首播');
  pick('movie', '🎬 劇場版');
  pick('special', '✨ 特別篇');
  pick('finale', '🔚 完結');
  lines.push('時間為' + M.tz);
  captions[ym + '-' + pad(d)] = lines.join('\n');
}
fs.writeFileSync(capFile, JSON.stringify(captions, null, 2) + '\n');

/*
 * 每日清單：把當天每一筆整理成一個名字，加上第幾話、時間、種類，給其他程式讀。
 * 跟圖片、說明文字用的是同一份推算結果，所以三樣東西不會對不上。
 */
const TYPE_NAME = { update: '更新', finale: '完結', premiere: '首播', movie: '劇場版', special: '特別篇', rerun: '重播', delay: '延期', break: '停播' };

/*
 * 從清單上的名稱拆出「作品名」「第幾季」「第幾部分」。
 *   「藥屋少女的呢喃 第三季」        → 作品名 藥屋少女的呢喃、第 3 季
 *   「夜櫻家的大作戰 第二季 第2部分」 → 作品名 夜櫻家的大作戰、第 2 季、第 2 部分
 * 只認「第○季／第○期」（季）和「第○部分／第○季度／第○部」（部分）這幾種寫法；
 * 名稱裡沒寫第幾季的，season 是 null（不猜它是第 1 季）。其他副標題一律不動。
 */
const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function splitName(name) {
  let season = null, part = null;
  const title = name.replace(/\s*第\s*([0-9]+|[一二三四五六七八九十])\s*(季度|部分|季|期|部)/g, (m, num, unit) => {
    const n = CN_NUM[num] || Number(num);
    if (unit === '季' || unit === '期') season = n; else part = n;
    return ' ';
  }).replace(/\s+/g, ' ').trim();
  return { title: title, season: season, part: part };
}
const listFile = path.join(outDir, 'lists.json');
const lists = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, 'utf8')) : {};
for (let d = 1; d <= dim; d++) {
  const date = ym + '-' + pad(d);
  const list = all.filter((e) => e.day === d);
  lists[date] = {
    version: 1,
    date: date,
    weekday: WD[new Date(M.year, M.month - 1, d).getDay()],
    timezone: 'Asia/Tokyo', // 時間與日期都是日本時間（+09:00）
    count: list.length,
    items: list.map((e) => Object.assign({ name: e.title.replace(/\s+/g, ' ').trim() }, splitName(e.title.replace(/\s+/g, ' ').trim()), {
      episode: e.ep, // 第幾話；劇場版這類沒有話數的是 null
      total: e.total, // 全幾話；不知道的是 null
      time: e.time || null, // 播出時間（日本時間）；沒有固定時間的是 null
      airAt: e.time ? date + 'T' + e.time + ':00+09:00' : null,
      type: e.cat, // update 更新、finale 完結、premiere 首播、movie 劇場版、special 特別篇
      typeName: TYPE_NAME[e.cat] || e.cat,
      note: e.tag || null, // 平台之類的補充（例如 Netflix 配信）
    })),
  };
}
fs.writeFileSync(listFile, JSON.stringify(lists, null, 2) + '\n');

console.log('完成：' + (dataOnly ? '沒有重新產圖' : (dates.length - failed) + ' 張圖（失敗 ' + failed + '）') +
  '＋說明文字 ' + Object.keys(captions).length + ' 天＋每日清單 ' + Object.keys(lists).length + ' 天');
console.log('輸出資料夾：' + outDir);
if (failed) process.exitCode = 1;
