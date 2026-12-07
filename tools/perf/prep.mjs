// 準備效能量測要用的檔案（FR-067），全部放在 .local/perf/：
//   test.webm         60 秒、沒有聲音的測試影片（VP9：檢查用的精簡版瀏覽器播不了 H.264）
//   prod.js           正式站的片庫清單（訪客看到的那一份），圖片換成本機的示範圖，字幕與播放防盜拿掉
//   prod-member.js    同一份，但當成「已登入的會員」（播放頁才會出現播放器）
// 用法：node tools/perf/prep.mjs
// 只讀正式站的 /api/catalog.js 一次（約 70 KB 壓縮後），不讀任何圖片或影片，不會用到 PikPak 的流量。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../../.local/perf/', import.meta.url));
mkdirSync(dir, { recursive: true });

if (!existsSync(dir + 'test.webm')) {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '60', '-an',
    '-c:v', 'libvpx-vp9', '-b:v', '1M', '-deadline', 'realtime', '-cpu-used', '8', dir + 'test.webm']);
  console.log('做好測試影片 test.webm（沒有聲音）');
}

const raw = await (await fetch((process.env.OO_SITE || 'https://video.example.com') + '/api/catalog.js')).text();
const data = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
const imgs = ['media/v01.webp', 'media/v04.webp', 'media/v05.webp'];
let n = 0;
// 站內的圖（/art/、/frame/、/media/xxx.圖檔）換成本機的示範圖；/media/影片代號 留著，由 tools/perf/serve.mjs 送測試影片。
// AniList 的圖（s4.anilist.co）照舊，瀏覽器會直接向 AniList 拿
const fix = (u) => (typeof u === 'string' && /^\/(art|frame|media)\//.test(u) && !/^\/media\/[^./]+$/.test(u) ? imgs[n++ % 3] : u);
const walk = (o) => {
  if (Array.isArray(o)) return o.map(walk);
  if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) {
      if (k === 'subs' || k === 'guard' || k === 'hls') { delete o[k]; continue; }
      if (k === 'logo' && typeof o[k] === 'string') { o[k] = 'media/favicon.svg'; continue; }
      o[k] = typeof o[k] === 'string' ? fix(o[k]) : walk(o[k]);
    }
  }
  return o;
};
walk(data);
data.me = null;
writeFileSync(dir + 'prod.js', 'window.OO_CATALOG = ' + JSON.stringify(data) + ';\n');
data.me = { name: '測試' };
writeFileSync(dir + 'prod-member.js', 'window.OO_CATALOG = ' + JSON.stringify(data) + ';\n');
const series = {};
for (const v of data.videos) if (v.series) (series[v.series] = series[v.series] || []).push(v);
const big = Object.values(series).sort((a, b) => b.length - a.length)[0];
console.log(`片庫 ${data.videos.length} 支，換掉站內圖片 ${n} 張。集數最多的作品：${big ? `${big[0].title}（${big.length} 集，代號 ${big[0].id}）` : '沒有'}`);
