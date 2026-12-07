// 首頁「影片」區分頁的畫面檢查（FR-077）
// 用法：node tests/pager-ui.mjs [--shots]     （--shots 把畫面與換頁過渡的每一格存成圖，會印出位置）
// 不連 Cloudflare、不連 PikPak：自己開一個小伺服器，送 site/ 的檔案和一份假的片庫清單（110 部作品＋電影＋單支影片），
// 用無畫面的瀏覽器（一律靜音）以真的滑鼠點擊操作。約一分鐘。
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const SHOTS = process.argv.includes('--shots');
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'oo-pager-'));

/* ---------- 假的片庫：110 部作品（每部 3 集）、一部 60 集的長篇、5 部有總封面的電影、6 支橫式單支、4 支直式短片 ---------- */
const hex = (n) => n.toString(16).padStart(12, '0');
const videos = [], series = [];
const cats = [{ id: 'c1', name: '動畫' }, { id: 'c2', name: '電影' }, { id: 'c3', name: '其他' }];
let n = 0;
const day = (i) => new Date(Date.UTC(2026, 10, 30) - i * 3600000).toISOString().slice(0, 10);
const add = (o) => videos.push({ id: hex(++n), kind: o.series ? 'episode' : null, date: day(n), orient: 'h', secs: 1440, tags: [], src: '/media/' + hex(n), poster: null, thumb: null, banner: null, logo: null, ...o });
for (let w = 1; w <= 110; w++) {
  const sid = 's' + w;
  series.push({ id: sid, name: `作品${String(w).padStart(3, '0')}` });
  for (let e = 1; e <= 3; e++) add({ title: `作品${String(w).padStart(3, '0')}`, series: sid, category: w % 9 === 0 ? 'c3' : 'c1', season: 1, episode: e });
}
series.push({ id: 'long', name: '長篇作品' });
for (let e = 1; e <= 60; e++) add({ title: '長篇作品', series: 'long', category: 'c1', season: 1, episode: e });
for (let m = 1; m <= 5; m++) add({ title: `電影${m}`, category: 'c2', poster: '/art/none' + m });
for (let s = 1; s <= 6; s++) add({ title: `單支影片${s}`, category: 'c3' });
for (let s = 1; s <= 4; s++) add({ title: `直式短片${s}`, category: 'c3', orient: 'v', secs: 40 });
const CATALOG = { source: 'pikpak', videos, series, categories: cats, tagGroups: [], featured: [], pinned: [], hot: [], sections: {}, labels: {}, hero: { auto: false, secs: 8 }, auth: false, me: null, progress: {}, registration: 'open', streams: [] };
const ENTRIES = 111 + 5 + 6;   // 海報（作品 111＋電影 5）＋橫式單支 6

/* ---------- 小伺服器 ---------- */
const root = resolve(fileURLToPath(new URL('../site', import.meta.url)));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/api/catalog.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end('window.OO_CATALOG = ' + JSON.stringify(CATALOG) + ';'); return; }
  if (path.startsWith('/api/') || path.startsWith('/art/') || path.startsWith('/media/')) { res.writeHead(404).end(); return; }
  try {
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const SITE = `http://127.0.0.1:${server.address().port}`;

// 頁面裡記下程式錯誤
const SPY = `window.__errs = []; addEventListener('error', (e) => window.__errs.push(String(e.message))); addEventListener('unhandledrejection', (e) => window.__errs.push(String(e.reason)));`;
const STATE = `const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const pg = $('#pager'); const cur = pg && pg.querySelector('[aria-current="page"]');
  return { works: $$('#works > .card').length, grid: $$('#grid > .card').length, shelf: $$('#shelf > .card').length,
    first: ($('#works > .card, #grid > .card') || {}).textContent?.trim().slice(0, 12) || null,
    pagerShown: !!pg && !pg.hidden, current: cur ? +cur.dataset.goto : null, note: (pg && pg.querySelector('.pager__note') || {}).textContent || '',
    libNote: $('#lib-note').textContent, url: location.search, vt: document.documentElement.className.split(' ').filter((c) => c.startsWith('vt-')).join(' '),
    secTop: Math.round($('#videos').getBoundingClientRect().top), errs: window.__errs };`;

let b = null, phone = null;
try {
  b = await open({ url: `${SITE}/index.html`, width: 1440, height: 900, wait: 1500, init: SPY });
  const st = () => b.run(STATE);
  const clickPage = async (sel) => {
    const at = await b.run(`const el = document.querySelector('${sel}'); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    if (!at) return false;
    await sleep(400);
    const at2 = await b.run(`const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
    await b.click(at2[0], at2[1]);
    return true;
  };

  /* ---------- 電腦寬度：一排 5 部，每頁 20 部 ---------- */
  let s = await st();
  const pages = Math.ceil(ENTRIES / 20);
  ok('一開始：第 1 頁只畫 20 張海報（以前一次畫全部）', s.works === 20 && s.grid === 0, s);
  ok(`頁碼列出現、目前是第 1 頁；底下寫「第 1 頁 · 共 ${pages} 頁 · 每頁 20 部」`, s.pagerShown && s.current === 1 && s.note === `第 1 頁 · 共 ${pages} 頁 · 每頁 20 部`, s);
  ok(`標題旁寫「共 ${ENTRIES} 部」`, s.libNote === `共 ${ENTRIES} 部`, s.libNote);
  ok('直式短片那一排不分頁（4 支都在）', s.shelf === 4, s.shelf);
  const prevDisabled = await b.run(`return document.querySelector('#pager [aria-label="上一頁"]').disabled;`);
  ok('第 1 頁時「上一頁」不能按', prevDisabled === true, prevDisabled);
  if (SHOTS) { await b.run(`document.querySelector('#pager').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`); await sleep(400); await b.shot(join(tmp, 'pager-1-第1頁.png')); }

  // 按「下一頁」（真的滑鼠點擊），錄下過渡的每一格
  const firstBefore = s.first;
  await b.run(`window.__stay = 1; return true;`);
  if (SHOTS) await b.castStart();
  await clickPage('#pager [aria-label="下一頁"]');
  await sleep(60);
  const mid = await st();
  ok('換頁的過渡：往後換頁時掛著 vt-next（卡片往左滑走、新的從右邊進來）', mid.vt.includes('vt-next'), mid.vt);
  await sleep(900);
  if (SHOTS) {
    const frames = await b.castStop();
    frames.forEach((f, i) => writeFileSync(join(tmp, `cast-下一頁-${String(i).padStart(3, '0')}.png`), Buffer.from(f.data, 'base64')));
    console.log(`  （錄到 ${frames.length} 格）`);
  }
  s = await st();
  ok('換到第 2 頁：還是 20 張、內容換了、目前頁是 2、沒有整頁重新載入', (await b.run(`return window.__stay === 1;`)) && s.works === 20 && s.current === 2 && s.first !== firstBefore, s);
  ok('網址記著 ?p=2', /[?&]p=2(&|$)/.test(s.url), s.url);
  ok('畫面回到「影片」區的開頭（找片列固定在上方）', s.secTop <= 41 && s.secTop > -400, s.secTop);
  ok('過渡結束後沒有留下 vt- 類別', s.vt === '', s.vt);
  if (SHOTS) await b.shot(join(tmp, 'pager-2-第2頁.png'));

  // 最後一頁：剩下的海報＋6 支橫式單支
  await clickPage(`#pager [data-goto="${pages}"]`);
  await sleep(900);
  s = await st();
  // 海報 116 張在前、橫式 6 張在後排成一串：第 6 頁是海報 101～116＋橫式 1～4，第 7 頁剩橫式 5～6
  ok(`最後一頁（第 ${pages} 頁）：剩下 2 張橫式卡片，「下一頁」不能按`, s.current === pages && s.works === 0 && s.grid === 2 && await b.run(`return document.querySelector('#pager [aria-label="下一頁"]').disabled;`), s);

  // 瀏覽器的上一頁：回到第 2 頁（往前換頁的過渡）
  await b.run(`history.back(); return true;`);
  await sleep(60);
  const back = await st();
  await sleep(900);
  s = await st();
  ok('按瀏覽器的上一頁：回到第 2 頁，過渡是往前（vt-prev）', s.current === 2 && back.vt.includes('vt-prev') && /[?&]p=2/.test(s.url), [back.vt, s.current, s.url]);

  // 打字搜尋：回到第 1 頁，網址記著搜尋的字
  await b.run(`const i = document.querySelector('#find-input'); i.focus(); i.value = '作品01'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await sleep(700);
  s = await st();
  ok('打字搜尋「作品01」：只剩 10 部、一頁放得下，頁碼列收起來，網址沒有 p', s.works === 10 && !s.pagerShown && !/[?&]p=/.test(s.url) && /q=/.test(s.url), s);
  await b.run(`const i = document.querySelector('#find-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await sleep(700);
  s = await st();
  ok('清掉搜尋：回到第 1 頁', s.current === 1 && s.works === 20, s);

  // 打開一部 60 集的作品：各集也分頁（橫式卡片一排幾部 × 4 排）。它排在後面的頁，先搜尋「長篇」找到它
  await b.run(`const i = document.querySelector('#find-input'); i.focus(); i.value = '長篇'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await sleep(700);
  await b.run(`const c = [...document.querySelectorAll('#works [data-work]')].find((a) => a.dataset.work === 'long'); if (c) { c.scrollIntoView({ block: 'center', behavior: 'instant' }); } return !!c;`);
  await sleep(300);
  const longAt = await b.run(`const c = [...document.querySelectorAll('#works [data-work]')].find((a) => a.dataset.work === 'long'); if (!c) return null; const r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  await b.run(`window.__stay = 1; return true;`);   // 點下去之後還在同一頁（不是照連結整頁重新載入）才算在原頁打開
  if (longAt) await b.click(longAt[0], longAt[1]);
  await sleep(900);
  s = await st();
  const cols = await b.run(`return getComputedStyle(document.querySelector('#probe-cards')).gridTemplateColumns.split(' ').length;`);
  const stayed = await b.run(`return window.__stay === 1;`);
  ok(`打開 60 集的作品：在原頁打開（沒有整頁重新載入），第 1 頁 ${cols * 4} 集、共 ${Math.ceil(60 / (cols * 4))} 頁，網址記著作品`, longAt && stayed && s.grid === cols * 4 && s.current === 1 && s.note.includes(`共 ${Math.ceil(60 / (cols * 4))} 頁`) && /work=long/.test(s.url), [longAt, s, cols]);

  // 直接打開帶頁數的網址：從第 3 頁開始；頁數超過了就停在最後一頁，網址跟著改
  await b.run(`location.href = '/index.html?p=3'; return true;`);
  await sleep(1500);
  s = await st();
  ok('打開 ?p=3：直接在第 3 頁', s.current === 3 && s.works === 20, s);
  await b.run(`location.href = '/index.html?p=99'; return true;`);
  await sleep(1500);
  s = await st();
  ok('打開 ?p=99：停在最後一頁，網址改成最後一頁', s.current === pages && new RegExp(`[?&]p=${pages}(&|$)`).test(s.url), s);

  // 從第 3 頁點進播放頁，再按上一頁回來：還在第 3 頁
  await b.run(`location.href = '/index.html?p=3'; return true;`);
  await sleep(1500);
  await b.run(`location.href = '/watch.html?v=' + ${JSON.stringify(videos[0].id)}; return true;`);
  await sleep(1500);
  await b.run(`history.back(); return true;`);
  await sleep(1800);
  s = await st();
  ok('從第 3 頁點進播放頁、按上一頁回來：還在第 3 頁', s.current === 3, s);
  ok('整個過程頁面沒有程式錯誤', !s.errs || !s.errs.length, s.errs);

  /* ---------- 手機寬度：一排 3 部，每頁 12 部，頁碼收成「‹ 1 / N ›」 ---------- */
  phone = await open({ url: `${SITE}/index.html`, width: 390, height: 844, wait: 1500, init: SPY });
  const ps = await phone.run(STATE);
  const vis = await phone.run(`const see = (el) => el && getComputedStyle(el).display !== 'none'; const pg = document.querySelector('#pager'); return { nums: see(pg.querySelector('.pager__nums')), count: see(pg.querySelector('.pager__count')), text: pg.querySelector('.pager__count').textContent };`);
  ok('手機：每頁 12 部（一排 3 部 × 4 排）', ps.works === 12, ps);
  ok(`手機：頁碼收成「1 / ${Math.ceil(ENTRIES / 12)}」，不列每一頁`, !vis.nums && vis.count && vis.text === `1 / ${Math.ceil(ENTRIES / 12)}`, vis);
  if (SHOTS) { await phone.run(`document.querySelector('#pager').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`); await sleep(400); await phone.shot(join(tmp, 'pager-3-手機.png')); }
} catch (e) {
  bad_++; console.log('✗ 出錯：', e.message);
} finally {
  if (b) b.close();
  if (phone) phone.close();
  server.close();
}
if (SHOTS) console.log('畫面存在：' + tmp);
console.log(`\n${bad_ ? '有沒過的' : '全部通過'}（${ok_} 項通過，${bad_} 項沒過）`);
process.exit(bad_ ? 1 : 0);
