// 片庫清單拆成索引與細節（FR-078）的畫面檢查：網站拿到的只有索引，畫面要和以前一樣
// 用法：node tests/catalog-lite-ui.mjs     （約半分鐘）
// 不連 Cloudflare、不連真的 PikPak：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），再開一台開發伺服器（暫時的資料庫），
// 用無畫面的瀏覽器（一律靜音）打開首頁與播放頁。
//   首頁：作品的海報卡片片名、橫幅都對（作品共用的欄位合回每一集）；首頁不去拿任何細節。
//   播放頁：介紹、檔案資訊都在，而且是跟著片庫清單一起來的（不多問一次）；別集的細節用 SITE.need 拿得到。
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, stat } from 'node:fs/promises';
import { extname, normalize, resolve, sep } from 'node:path';
import { open } from '../tools/browser.mjs';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const tmp = mkdtempSync(join(tmpdir(), 'oo-lite-ui-'));

/* ---------- 假的 PikPak：開站時只有一支單支影片；之後放進一部三集的作品（有介紹、有橫幅） ---------- */
const enc = new TextEncoder();
const WORK = '/Video/作品甲/';
const FILES = {
  '/': null, '/Video/': null,
  '/Video/單支/': null,
  '/Video/單支/山上.mp4': enc.encode('movie'),
  '/Video/單支/山上.nfo': enc.encode('<movie><title>山上的早晨</title><plot>電影的介紹，只有播放頁要。</plot></movie>'),
};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const dav = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 30 Nov 2026 10:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const body = FILES[path];
  if (!body) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-length': body.length }).end(req.method === 'HEAD' ? undefined : Buffer.from(body));
});
await new Promise((r) => dav.listen(0, '127.0.0.1', r));

/* ---------- 開發伺服器 ---------- */
const PORT = await freePort(), SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), ADMIN_PASSWORD: PASSWORD, DAV_URL: `http://127.0.0.1:${dav.address().port}`, DAV_AUTH: 'Basic eDp4', PIKPAK_ROOT: '/Video', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) resolve(); });
  server.on('exit', (c) => reject(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => reject(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過三分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 180000);

let cookie = '';
const admin = async (method, path, body) => {
  const r = await fetch(SITE + '/api/admin' + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, data: await r.json().catch(() => null) };
};
// 頁面裡記下程式錯誤
const SPY = `window.__errs = []; addEventListener('error', (e) => window.__errs.push(String(e.message))); addEventListener('unhandledrejection', (e) => window.__errs.push(String(e.reason)));`;
// 這一頁向後台要了哪些東西（只看 /api/）
const ASKED = `return performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname + new URL(r.name).search).filter((p) => p.startsWith('/api/'));`;

let b = null;
try {
  await admin('POST', '/login', { password: PASSWORD });
  await admin('GET', '/state');   // 第一次：開站的影片自動上架
  FILES[WORK] = null;
  FILES[`${WORK}tvshow.nfo`] = enc.encode('<tvshow><title>作品甲</title><plot>作品甲的介紹，三集都一樣。</plot></tvshow>');
  FILES[`${WORK}banner.jpg`] = enc.encode('banner');
  for (const n of [1, 2, 3]) FILES[`${WORK}作品甲_S01_E0${n}.mp4`] = enc.encode('a' + n);
  const st = (await admin('GET', '/state?rescan')).data;
  const fresh = st.videos.filter((v) => v.status === 'new');
  const imp = await admin('POST', '/import', { ids: fresh.map((v) => v.id), status: 'published' });
  const sid = imp.data && (imp.data.series.find((s) => s.name === '作品甲') || {}).id;
  ok('準備：作品甲 3 集匯入成系列', imp.status === 200 && !!sid, imp.data && imp.data.series);
  const all = (await admin('GET', '/state')).data.videos;
  const eps = all.filter((v) => v.edit && v.edit.seriesId === sid || v.series === sid).sort((x, y) => (x.episode || 0) - (y.episode || 0));
  const movie = all.find((v) => v.title === '山上的早晨');
  const ep = (n) => (eps.find((v) => v.episode === n) || {}).id;
  ok('準備：三集與單支影片的代號', ep(1) && ep(2) && ep(3) && movie, all.map((v) => [v.title, v.episode, v.series]));

  /* ---------- 首頁 ---------- */
  b = await open({ url: `${SITE}/`, width: 1440, height: 900, wait: 2000, init: SPY });
  let s = await b.run(`
    const card = document.querySelector('#works [data-work="${sid}"]');
    const v1 = SITE.byId(${JSON.stringify(ep(1))});
    return { lite: !!window.OO_CATALOG.lite, card: card ? card.textContent.replace(/\\s+/g, ' ').trim() : null, img: card ? (card.querySelector('img') || {}).getAttribute?.('src') : null,
      title: v1 && v1.title, banner: v1 && v1.banner, cat: v1 && v1.cat, full: v1 && v1.full, plot: v1 && v1.plot,
      movie: !!document.querySelector('[href*="${movie.id}"]'), errs: window.__errs };`);
  ok('首頁：拿到的是索引（lite）', s.lite === true, s);
  ok('首頁：作品甲的海報卡片在，片名是作品甲（作品共用的片名合回來了）', s.card && s.card.includes('作品甲'), s.card);
  ok('首頁：作品甲的卡片用作品的橫幅（作品共用的橫幅合回來了）', s.img && /^\/art\/[0-9a-f]{12}$/.test(s.img) && s.img === s.banner, [s.img, s.banner]);
  ok('首頁：每一集的片名、橫幅都補回來了；細節還沒拿（full 是 false、沒有介紹）', s.title === '作品甲' && !!s.banner && s.full === false && s.plot === '', s);
  ok('首頁：單支影片的卡片在', s.movie);
  let asked = await b.run(ASKED);
  ok('首頁：只拿了片庫清單，沒有去拿任何細節', asked.some((p) => p.startsWith('/api/catalog.js')) && !asked.some((p) => p.startsWith('/api/details')), asked);
  ok('首頁：沒有程式錯誤', !s.errs.length, s.errs);
  b.close(); b = null;

  /* ---------- 播放頁：一集 ---------- */
  b = await open({ url: `${SITE}/watch.html?v=${ep(1)}`, width: 1440, height: 900, wait: 2000, init: SPY });
  s = await b.run(`const d = document.querySelector('#desc'); const v = SITE.byId(${JSON.stringify(ep(1))});
    return { desc: d ? d.textContent : null, full: v.full, file: (document.querySelector('#file-list') || {}).textContent || '', errs: window.__errs };`);
  ok('播放頁：介紹出來了', s.desc && s.desc.includes('作品甲的介紹，三集都一樣。'), s);
  ok('播放頁：檔案資訊有格式（MP4，細節裡的）', /MP4/.test(s.file), s.file);
  asked = await b.run(ASKED);
  ok('播放頁：細節跟著片庫清單一起來（catalog.js?v=這一集），沒有多問一次', asked.includes(`/api/catalog.js?v=${ep(1)}`) && !asked.some((p) => p.startsWith('/api/details')) && s.full === true, asked);
  // 別集的細節：要用時才拿（播放頁換下一集用的就是這個）
  s = await b.run(`const a = SITE.byId(${JSON.stringify(ep(2))}), c = SITE.byId(${JSON.stringify(ep(3))}); const before = [a.full, c.full];
    await Promise.all([SITE.need([a.id, c.id]), SITE.need([a.id])]);
    return { before, after: [a.full, c.full], plot: a.plot, ext: c.ext };`);
  ok('播放頁：別集一開始沒有細節，SITE.need 拿到後補上（介紹、格式）', s.before.join() === 'false,false' && s.after.join() === 'true,true' && s.plot === '作品甲的介紹，三集都一樣。' && s.ext === 'mp4', s);
  asked = await b.run(ASKED);
  ok('播放頁：兩集一起問、同時又問一次也只問了一趟', asked.filter((p) => p.startsWith('/api/details')).length === 1, asked);
  s = await b.run(`const again = SITE.need([${JSON.stringify(ep(2))}]); await again; return performance.getEntriesByType('resource').filter((r) => r.name.includes('/api/details')).length;`);
  ok('播放頁：已經拿到的不再問', s === 1, s);
  ok('播放頁：沒有程式錯誤', !(await b.run(`return window.__errs;`)).length, await b.run(`return window.__errs;`));
  b.close(); b = null;

  /* ---------- 播放頁：片庫清單沒有帶細節（例如後台送播放頁時沒寫上 ?v=）：播放頁自己去拿，拿到才畫 ---------- */
  // 一個小伺服器：網站的檔案原樣送；片庫清單只有索引（沒有 more）；/api/details 慢一點才回（看播放頁有沒有等它）
  const site = resolve(fileURLToPath(new URL('../site', import.meta.url)));
  const liteText = await (await fetch(SITE + '/api/catalog.js', { headers: { cookie: '' } })).text();
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  let detailCalls = 0;
  const side = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/catalog.js') { res.writeHead(200, { 'content-type': types['.js'] }).end(liteText); return; }
    if (u.pathname === '/api/details') { detailCalls++; await sleep(400); const d = await (await fetch(SITE + u.pathname + u.search)).text(); res.writeHead(200, { 'content-type': 'application/json' }).end(d); return; }
    if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/art/') || u.pathname.startsWith('/media/')) { res.writeHead(404).end(); return; }
    try {
      let file = normalize(join(site, decodeURIComponent(u.pathname)));
      if (file !== site && !file.startsWith(site + sep)) { res.writeHead(403).end(); return; }
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' }).end(await readFile(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => side.listen(0, '127.0.0.1', r));
  try {
    b = await open({ url: `http://127.0.0.1:${side.address().port}/watch.html?v=${movie.id}`, width: 1440, height: 900, wait: 2500, init: SPY });
    s = await b.run(`const d = document.querySelector('#desc'); return { more: 'more' in window.OO_CATALOG, desc: d ? d.textContent : null, full: SITE.byId(${JSON.stringify(movie.id)}).full, file: (document.querySelector('#file-list') || {}).textContent || '', errs: window.__errs };`);
    ok('播放頁（片庫清單沒帶細節）：自己去拿了一次，等到了才畫，介紹與檔案格式都在', !s.more && detailCalls === 1 && s.full === true && s.desc && s.desc.includes('電影的介紹，只有播放頁要。') && /MP4/.test(s.file), { ...s, detailCalls });
    ok('播放頁（片庫清單沒帶細節）：沒有程式錯誤', !s.errs.length, s.errs);
    b.close(); b = null;
  } finally { side.close(); }

  /* ---------- 播放頁：單支影片 ---------- */
  b = await open({ url: `${SITE}/watch.html?v=${movie.id}`, width: 390, height: 844, wait: 2000, init: SPY });
  s = await b.run(`const d = document.querySelector('#desc'); return { desc: d ? d.textContent : null, title: document.title, errs: window.__errs };`);
  ok('播放頁（手機）：單支影片的介紹出來了、標題對', s.desc && s.desc.includes('電影的介紹，只有播放頁要。') && s.title.startsWith('山上的早晨'), s);
  ok('播放頁（手機）：沒有程式錯誤', !s.errs.length, s.errs);
} catch (e) {
  bad_++; console.log('✗ 出錯：', e.stack || e.message);
} finally {
  if (b) b.close();
  clearTimeout(watchdog);
  server.kill('SIGTERM');
  dav.close();
}
console.log(`\n${bad_ ? '有沒過的' : '全部通過'}（${ok_} 項通過，${bad_} 項沒過）`);
process.exit(bad_ ? 1 : 0);
