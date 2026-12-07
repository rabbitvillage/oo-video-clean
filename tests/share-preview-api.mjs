// 分享連結的預覽（FR-070）：播放頁 /watch?v=影片代號 的網頁開頭寫上系列名稱、第幾集、縮圖（og: 標記）
// 用法：node tests/share-preview-api.mjs（幾秒）
// 不連真的 PikPak，也不連 Cloudflare：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），資料庫放在暫時的資料夾。不需要先開任何伺服器。
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { previewOf, withPreview } from '../backend/preview.js';
import { watchPage } from '../backend/worker-core.js';
import { fullCatalog } from './fixtures/full-catalog.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const metaOf = (html, key) => { const m = html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`)); return m ? m[1] : null; };

/* ---------- 假的 PikPak：一部有橫幅的作品（兩集）、一支有縮圖的單支影片 ---------- */
const enc = new TextEncoder();
const nfo = (s) => enc.encode(s);
const FILES = {
  '/': null,
  '/Video/': null,
  '/Video/作品甲/': null,
  '/Video/作品甲/tvshow.nfo': nfo('<tvshow><title>海邊"日記"<甲></title><plot>一部作品的介紹。</plot></tvshow>'),
  '/Video/作品甲/作品甲_S01_E01.mp4': enc.encode('ep-1'),
  '/Video/作品甲/作品甲_S01_E02.mp4': enc.encode('ep-2'),
  '/Video/作品甲/banner.jpg': enc.encode('banner'),
  '/Video/單支/': null,
  '/Video/單支/山上.mp4': enc.encode('movie'),
  '/Video/單支/山上.nfo': nfo('<movie><title>山上的早晨</title><plot>' + '很長的介紹'.repeat(40) + '</plot></movie>'),
  '/Video/單支/山上-thumb.jpg': enc.encode('thumb'),
};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const server = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 16 Nov 2026 00:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const body = FILES[path];
  if (!body) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-length': body.length }).end(req.method === 'HEAD' ? undefined : Buffer.from(body));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

const tmp = mkdtempSync(join(tmpdir(), 'oo-share-'));
const db = openD1(join(tmp, 'test.sqlite'));
const app = createApp({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash: await hashPassword('管理密碼', 1000), passwordRounds: 1000 });
const SITE = 'https://video.example.com';
const html = readFileSync(join(root, 'site/watch.html'), 'utf8');

try {
  // 先讀一次片庫清單：第一次使用資料庫時，PikPak 裡現有的影片全部設成已上架（和正式站一樣）
  // FR-078：片庫清單分成索引與細節，合回去看（tests/fixtures/full-catalog.mjs）
  const { data } = await fullCatalog(async (p) => (await app(new Request(SITE + p))).text());
  const ep1 = data.videos.find((v) => v.episode === 1), ep2 = data.videos.find((v) => v.episode === 2), movie = data.videos.find((v) => v.title === '山上的早晨');
  ok('準備：片庫清單有兩集與一支單支影片', ep1 && ep2 && movie, data.videos.map((v) => v.title));

  /* ---------- 預覽的內容 ---------- */
  const p1 = await app.preview(new Request(`${SITE}/watch?v=${ep1.id}`));
  ok('一集：標題是「系列名稱 第幾季 · 第幾集」', p1 && p1.title === '海邊"日記"<甲> 第 1 季 · 第 1 集', p1);
  ok('一集：帶著系列名稱', p1 && p1.series === '海邊"日記"<甲>', p1);
  ok('一集：沒有自己的縮圖 → 用作品的橫幅，完整網址', p1 && p1.image === SITE + ep1.banner && /^https:\/\/video\.example\.com\/art\/[0-9a-f]{12}$/.test(p1.image), p1);
  ok('一集：網址是 /watch?v=這一集', p1 && p1.url === `${SITE}/watch?v=${ep1.id}`, p1);
  const p2 = await app.preview(new Request(`${SITE}/watch.html?v=${ep2.id}`));
  ok('另一集：第 2 集', p2 && p2.title.endsWith('第 1 季 · 第 2 集'), p2);
  const pm = await app.preview(new Request(`${SITE}/watch?v=${movie.id}`));
  ok('單支影片：標題是片名，沒有系列', pm && pm.title === '山上的早晨' && pm.series === '', pm);
  ok('單支影片：用自己的縮圖', pm && pm.image === SITE + movie.thumb, { pm, thumb: movie.thumb });
  ok('單支影片：介紹太長截到 120 字', pm && pm.desc.length === 120 && pm.desc.endsWith('…'), pm && pm.desc.length);
  ok('找不到的代號 → 沒有預覽', (await app.preview(new Request(`${SITE}/watch?v=000000000000`))) === null);
  ok('亂打的代號 → 沒有預覽（不去查）', (await app.preview(new Request(`${SITE}/watch?v=../../x`))) === null);
  ok('沒有代號 → 沒有預覽', (await app.preview(new Request(`${SITE}/watch`))) === null);

  // 下架之後就沒有預覽（預覽只看已上架的，和片庫清單一樣）
  // 直接改資料庫，所以自己換片庫清單的版本（FR-078；從管理端下架時，後台會自己換）
  const bump = () => db.prepare("INSERT INTO meta (key, value) VALUES ('pub_v', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(meta.value AS INTEGER) + 1").run();
  await db.prepare("UPDATE videos SET status = 'hidden' WHERE id = ?").bind(movie.id).run();
  await bump();
  ok('下架的影片 → 沒有預覽', (await app.preview(new Request(`${SITE}/watch?v=${movie.id}`))) === null);
  await db.prepare("UPDATE videos SET status = 'published' WHERE id = ?").bind(movie.id).run();
  await bump();

  /* ---------- 寫進網頁 ---------- */
  const out = withPreview(html, p1);
  ok('網頁：og:title', metaOf(out, 'og:title') === '海邊&quot;日記&quot;&lt;甲&gt; 第 1 季 · 第 1 集', metaOf(out, 'og:title'));
  ok('網頁：og:image 與 twitter 大圖', metaOf(out, 'og:image') === p1.image && metaOf(out, 'twitter:card') === 'summary_large_image');
  ok('網頁：og:site_name、og:url、og:description', metaOf(out, 'og:site_name') === 'OO影視站' && metaOf(out, 'og:url') === p1.url && metaOf(out, 'og:description') === '一部作品的介紹。', [metaOf(out, 'og:url'), metaOf(out, 'og:description')]);
  ok('網頁：<title> 換成這一集', out.includes('<title>海邊&quot;日記&quot;&lt;甲&gt; 第 1 季 · 第 1 集｜OO影視站</title>'));
  ok('網頁：description 只有一個', (out.match(/name="description"/g) || []).length === 1);
  ok('網頁：特殊字元都轉成安全的寫法（沒有多出來的標籤）', (out.match(/<甲>/g) || []).length === 0);
  // 讀片庫清單的那一行帶著這支影片的代號（FR-078：後台順便帶上它的介紹、字幕清單，播放頁不用再問一次）
  ok('網頁：讀片庫清單的那一行帶著影片代號（?v=）', out.includes(`<script src="api/catalog.js?v=${ep1.id}"></script>`) && !out.includes('<script src="api/catalog.js"></script>'));
  ok('網頁：其他部分原樣（程式、樣式都還在）', out.includes('<script src="js/watch.js"></script>') && out.replace(/<title>[\s\S]*?<meta name="theme-color"/, '').replace(/api\/catalog\.js\?v=[0-9a-f]{12}/, 'api/catalog.js') === html.replace(/<title>[\s\S]*?<meta name="theme-color"/, ''));
  ok('網頁：沒有預覽時原樣送出', withPreview(html, null) === html);
  const noPic = withPreview(html, { ...p1, image: null });
  ok('網頁：沒有圖時不放 og:image，卡片改成小的', metaOf(noPic, 'og:image') === null && metaOf(noPic, 'twitter:card') === 'summary');

  /* ---------- 正式站的入口（backend/worker-core.js 的 watchPage）：網站的檔案交給 ASSETS ---------- */
  const assets = (status = 200, type = 'text/html', body = html) => ({ fetch: async () => new Response(body, { status, headers: { 'content-type': type, 'content-length': String(enc.encode(body).length), etag: '"x"' } }) });
  const r = await watchPage(new Request(`${SITE}/watch?v=${ep1.id}`), { ASSETS: assets() }, app, null);
  const body = await r.text();
  ok('入口：200、網頁裡有這一集的 og:title', r.status === 200 && metaOf(body, 'og:title')?.endsWith('第 1 季 · 第 1 集'), r.status);
  ok('入口：舊的長度與版本記號拿掉了', !r.headers.get('content-length') && !r.headers.get('etag'), [...r.headers]);
  ok('入口：內容類型還是網頁', (r.headers.get('content-type') || '').includes('text/html'));
  const r404 = await watchPage(new Request(`${SITE}/watch?v=000000000000`), { ASSETS: assets() }, app, null);
  ok('入口：找不到的影片 → 原樣送出', (await r404.text()) === html && r404.headers.get('etag') === '"x"');
  const rRedir = await watchPage(new Request(`${SITE}/watch?v=${ep1.id}`), { ASSETS: { fetch: async () => new Response(null, { status: 307, headers: { location: '/watch?v=1' } }) } }, app, null);
  ok('入口：不是網頁（轉址）→ 原樣送出', rRedir.status === 307);
  const rHead = await watchPage(new Request(`${SITE}/watch?v=${ep1.id}`, { method: 'HEAD' }), { ASSETS: assets() }, app, null);
  ok('入口：HEAD 沒有內容', rHead.status === 200 && (await rHead.text()) === '');
} finally {
  server.close();
}
console.log(`\n${ok_} 項通過，${bad_} 項沒過`);
process.exit(bad_ ? 1 : 0);
