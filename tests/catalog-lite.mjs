// 片庫清單拆成索引與細節、後台算好記住（FR-078，分頁計畫第 2 步）的檢查
// 用法：node tests/catalog-lite.mjs（幾秒）
// 不連真的 PikPak，也不連 Cloudflare：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），資料庫放在暫時的資料夾；
// 機房快取（Cache API）用模擬版（tools/perf/fake-edge.mjs）。不需要先開任何伺服器。
//   第一段：拆與合（backend/catalog-lite.js）：索引沒有細節、作品共用的欄位只寫一次、合回去和原本一模一樣。
//   第二段：後台：索引與細節的入口、記住算好的那一份（第二次不再把全部影片從資料庫讀出來）、什麼時候換版本、機房快取。
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { makeStore } from '../backend/store.js';
import { splitCatalog, joinVideo, DETAIL_KEYS } from '../backend/catalog-lite.js';
import { fakeEdge } from '../tools/perf/fake-edge.mjs';
import { fullCatalog, parseCatalog } from './fixtures/full-catalog.mjs';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/* ---------- 第一段：拆與合 ---------- */
{
  const cat = {
    source: 'pikpak', categories: [{ id: 'c1', name: '動畫' }], series: [{ id: 'sA', name: '作品甲', note: '' }, { id: 'sB', name: '作品乙', note: '' }],
    tagGroups: [], featured: ['m1'], pinned: [], hot: [], sections: {}, labels: {}, hero: { auto: true, secs: 8 },
    videos: [
      { id: 'a1', src: '/media/a1', ext: 'mkv', size: '1 GB', series: 'sA', kind: 'episode', category: 'c1', title: '作品甲', season: 1, episode: 1, plot: '甲的介紹', plotFrom: 'ai', plotRef: { anilist: 'x', wiki: null }, poster: '/p/A', banner: '/b/A', logo: null, thumb: null, tags: ['熱血', '校園'], subs: [{ src: '/sub/1', lang: 'zh-Hant', label: '繁中' }], secs: 1440, orient: 'h' },
      { id: 'a2', src: '/media/a2', ext: 'mkv', size: '1 GB', series: 'sA', kind: 'episode', category: 'c1', title: '作品甲', season: 1, episode: 2, plot: '甲的介紹', plotFrom: 'ai', plotRef: { anilist: 'x', wiki: null }, poster: '/p/A', banner: '/b/A', logo: null, thumb: '/t/a2', tags: ['熱血', '校園'], secs: 1440, orient: 'h' },
      { id: 'a3', src: '/media/a3', ext: 'mp4', size: '2 GB', series: 'sA', kind: 'episode', category: 'c1', title: '作品甲', season: 1, episode: 3, plot: '第三集另外寫', plotFrom: null, plotRef: null, poster: '/p/A', banner: '/b/A', logo: null, thumb: null, tags: ['熱血'], secs: 1500, orient: 'h', probe: true },
      { id: 'b1', src: '/media/b1', ext: 'mp4', size: '3 GB', series: 'sB', kind: 'episode', category: 'c1', title: '作品乙', season: 2, episode: 1, poster: '/p/B1', banner: null, tags: [], secs: 1300, orient: 'h' },
      { id: 'b2', src: '/media/b2', ext: 'mp4', size: '3 GB', series: 'sB', kind: 'episode', category: 'c1', title: '作品乙', season: 2, episode: 2, poster: '/p/B2', banner: null, tags: [], secs: 1300, orient: 'h' },
      { id: 'm1', src: '/media/m1/index.m3u8', hls: true, guard: undefined, ext: 'mp4', size: '4 GB', series: null, kind: null, category: null, title: '一部電影', plot: '電影的介紹', year: '2026', code: 'ABC-1', poster: '/p/M', tags: ['劇情'], secs: 7200, res: '4K', orient: 'h' },
    ],
  };
  const s = splitCatalog(cat);
  const all = JSON.stringify({ ...s.head, works: s.works, videos: s.videos });
  ok('拆：索引裡沒有任何細節（介紹、出處、年份、編號、格式、大小、字幕、待查字幕）', s.videos.every((v) => DETAIL_KEYS.every((k) => !(k in v))) && !all.includes('介紹') && !all.includes('/sub/1'), s.videos);
  ok('拆：影片以外的部分原樣（分類、系列、主打…）', sameJson(s.head.series, cat.series) && sameJson(s.head.featured, ['m1']) && !('videos' in s.head));
  ok('拆：作品甲各集都一樣的（片名、形態、分類、總封面、橫幅、logo）收到作品上，標籤有一集不一樣就各自留著', sameJson(sorted(s.works.sA), sorted({ title: '作品甲', kind: 'episode', category: 'c1', poster: '/p/A', banner: '/b/A', logo: null })) && s.videos.filter((v) => v.series === 'sA').every((v) => !('title' in v) && Array.isArray(v.tags)), s.works.sA);
  ok('拆：作品乙兩集的總封面不一樣：各自留著；橫幅都是空的：收到作品上', s.works.sB && !('poster' in s.works.sB) && s.works.sB.banner === null && s.videos.find((v) => v.id === 'b1').poster === '/p/B1', s.works.sB);
  ok('拆：單支影片不屬於任何作品：欄位全部留在自己身上', s.videos.find((v) => v.id === 'm1').title === '一部電影' && s.videos.find((v) => v.id === 'm1').hls === true);
  ok('拆：細節只有這支影片有的（沒有的不寫）', sameJson(s.details.get('m1'), { ext: 'mp4', size: '4 GB', plot: '電影的介紹', year: '2026', code: 'ABC-1' }) && s.details.get('a3').probe === true && !('subs' in s.details.get('a2')), [s.details.get('m1'), s.details.get('a2')]);
  const back = s.videos.map((v) => joinVideo(s.works, v, s.details.get(v.id)));
  const want = cat.videos.map((v) => JSON.parse(JSON.stringify(v)));   // 原本送出去的樣子（undefined 的欄位本來就不會送）
  ok('合：每一支都和拆之前一模一樣（包括空的 null）', back.every((v, i) => sameJson(sorted(v), sorted(want[i]))), back.map(sorted));
  ok('合：沒有細節時（索引而已）也合得起來，只是沒有介紹', joinVideo(s.works, s.videos[0]).title === '作品甲' && !('plot' in joinVideo(s.works, s.videos[0])));
}

/* ---------- 第二段：後台 ---------- */
const enc = new TextEncoder();
const FILES = {
  '/': null,
  '/Video/': null,
  '/Video/作品甲/': null,
  '/Video/作品甲/tvshow.nfo': enc.encode('<tvshow><title>作品甲</title><plot>作品甲的介紹，很長很長。</plot></tvshow>'),
  '/Video/作品甲/作品甲_S01_E01.mp4': enc.encode('ep-1'),
  '/Video/作品甲/作品甲_S01_E02.mp4': enc.encode('ep-2'),
  '/Video/作品甲/作品甲_S01_E03.mp4': enc.encode('ep-3'),
  '/Video/作品甲/banner.jpg': enc.encode('banner'),
  '/Video/單支/': null,
  '/Video/單支/山上.mp4': enc.encode('movie'),
  '/Video/單支/山上.nfo': enc.encode('<movie><title>山上的早晨</title><plot>電影的介紹，只有播放頁要。</plot></movie>'),
};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const server = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 30 Nov 2026 00:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const body = FILES[path];
  if (!body) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-length': body.length }).end(req.method === 'HEAD' ? undefined : Buffer.from(body));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

// 資料庫：數「把全部影片讀出來」（SELECT * FROM videos）讀了幾次。記住算好的那一份之後，第二次起就不該再讀
const tmp = mkdtempSync(join(tmpdir(), 'oo-lite-'));
const raw = openD1(join(tmp, 'test.sqlite'));
let reads = 0;
const db = new Proxy(raw, { get(t, k) {
  if (k === 'prepare') return (sql) => { if (/^\s*SELECT \* FROM videos\b/.test(sql)) reads++; return t.prepare(sql); };
  const x = t[k];
  return typeof x === 'function' ? x.bind(t) : x;
} });
const store = makeStore(db);
const edgeBox = fakeEdge();
let now = Date.now();
const cfgOf = (extra = {}) => ({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash, passwordRounds: 1000, clock: () => now, ...extra });
const adminHash = await hashPassword('管理密碼', 1000);
const app = createApp(cfgOf());
const SITE = 'https://video.example.com';
let cookie = '';
const call = async (method, path, body, on = app) => {
  const r = await on(new Request(SITE + path, { method, headers: { cookie, ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}) }, body: method !== 'GET' ? JSON.stringify(body ?? {}) : undefined }));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) cookie = `${k}=${v}`; }
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, text, data };
};
const via = (r) => ((r.headers.get('server-timing') || '').match(/desc="(\w+)"/) || [])[1] || null;

try {
  // 準備：第一次讀片庫清單（全部上架），登入管理端，建一個系列、三集放進去（作品共用的欄位才會收到作品上）
  let r = await call('GET', '/api/catalog.js');
  let c = parseCatalog(r.text);
  const ep = (n) => c.videos.find((v) => v.episode === n);
  const movie = c.videos.find((v) => v.title === '山上的早晨');
  ok('準備：片庫清單有三集與一支單支影片', ep(1) && ep(2) && ep(3) && movie, c.videos);
  await call('POST', '/api/admin/login', { password: '管理密碼' });
  const made = await call('POST', '/api/admin/series', { name: '作品甲' });
  const sid = made.data && (made.data.id || (made.data.series || []).find((s) => s.name === '作品甲')?.id);
  for (const n of [1, 2, 3]) await call('PATCH', `/api/admin/videos/${ep(n).id}`, { form: 'episode', seriesId: sid });
  ok('準備：建好系列、三集放進去', !!sid, made.data && Object.keys(made.data));

  /* ---------- 索引 ---------- */
  r = await call('GET', '/api/catalog.js');
  c = parseCatalog(r.text);
  const { raw: fullRaw, data: full } = await fullCatalog(async (p) => (await call('GET', p)).text);
  ok('索引：標著 lite、帶著版本（v）', c.lite === true && typeof c.v === 'string' && c.v.length > 0, { lite: c.lite, v: c.v });
  ok('索引：沒有介紹（介紹的字不在裡面）', !r.text.includes('作品甲的介紹') && !r.text.includes('電影的介紹') && c.videos.every((v) => !('plot' in v)));
  ok('索引：作品甲三集都一樣的欄位（片名、分類、橫幅）只在作品上寫一次', c.works[sid] && c.works[sid].title === '作品甲' && 'banner' in c.works[sid] && c.videos.filter((v) => v.series === sid).every((v) => !('title' in v) && !('banner' in v)), c.works);
  ok('索引：每支影片還是有找片、排序、畫卡片要的（代號、播放網址、日期、季集）', c.videos.every((v) => v.id && v.src && 'date' in v) && c.videos.filter((v) => v.series === sid).map((v) => v.episode).sort().join() === '1,2,3');
  ok('索引：還是有會員、直播、註冊方式這些每個人不同的部分', c.auth === true && 'me' in c && 'progress' in c && Array.isArray(c.streams) && typeof c.registration === 'string', Object.keys(c));
  ok('合回去：介紹都在（作品甲每一集、電影）', full.videos.filter((v) => v.series === sid).every((v) => v.plot === '作品甲的介紹，很長很長。') && full.videos.find((v) => v.id === movie.id).plot === '電影的介紹，只有播放頁要。');
  ok('索引比完整的小', r.text.length < fullRaw.length, [r.text.length, fullRaw.length]);

  /* ---------- 算好記住 ---------- */
  let before = reads;
  r = await call('GET', '/api/catalog.js');
  ok('記住：第二次用這一台記著的那一份（Server-Timing 寫 mem），沒有再把全部影片從資料庫讀出來', via(r) === 'mem' && reads === before, { via: via(r), reads: reads - before });
  const key0 = parseCatalog(r.text).v;

  /* ---------- 細節 ---------- */
  r = await call('GET', `/api/details?ids=${ep(1).id},${movie.id},000000000000,../x,${ep(1).id}`);
  ok('細節：/api/details 給問的那幾支（介紹、檔案格式），不在片庫的、亂打的不列', r.status === 200 && r.data && Object.keys(r.data.more).sort().join() === [ep(1).id, movie.id].sort().join() && r.data.more[movie.id].plot === '電影的介紹，只有播放頁要。' && r.data.more[ep(1).id].ext === 'mp4', r.data);
  ok('細節：帶著片庫清單的版本', r.data && r.data.v === key0, r.data && r.data.v);
  ok('細節：沒有把全部影片從資料庫讀出來', reads === before, reads - before);
  ok('細節：不能用 POST', (await call('POST', '/api/details?ids=' + movie.id)).status === 405);
  ok('細節：沒有代號時是空的', sameJson((await call('GET', '/api/details')).data.more, {}));
  r = await call('GET', `/api/catalog.js?v=${movie.id}`);
  c = parseCatalog(r.text);
  ok('播放頁的片庫清單（?v=）：順便帶上那一支的細節，其他的沒有', c.more && Object.keys(c.more).join() === movie.id && c.more[movie.id].plot === '電影的介紹，只有播放頁要。', c.more);
  ok('播放頁的片庫清單：亂打的代號就不帶', !('more' in parseCatalog((await call('GET', '/api/catalog.js?v=../../x')).text)));

  /* ---------- 什麼時候換版本 ---------- */
  // 管理端改了片名：網站馬上看得到（不等 10 分鐘）
  r = await call('PATCH', `/api/admin/videos/${movie.id}`, { title: '山上的早晨（新）' });
  ok('準備：管理端改片名成功', r.status === 200, r.status);
  before = reads;
  r = await call('GET', '/api/catalog.js');
  c = parseCatalog(r.text);
  ok('管理端改了東西：版本換了、重算一次，網站馬上看到新片名', c.v !== key0 && via(r) === 'build' && reads === before + 1 && c.videos.find((v) => v.id === movie.id).title === '山上的早晨（新）', { v: c.v, via: via(r), reads: reads - before });
  const key1 = c.v;
  // 管理端只是讀（GET）：版本不換
  await call('GET', '/api/admin/state');
  r = await call('GET', '/api/catalog.js');
  ok('管理端只是讀：版本不換、不重算', parseCatalog(r.text).v === key1 && via(r) === 'mem', via(r));
  // PikPak 每一輪看過沒有變（FR-076 只把掃描時間往後挪）：版本不換
  const k1 = await store.publicKey();
  await store.touchScan(Date.now() + 1000);
  const k2 = await store.publicKey();
  ok('PikPak 看過沒有變（只挪掃描時間）：版本不換', k2.key === k1.key && k2.scanAt > k1.scanAt, [k1, k2]);
  // PikPak 的內容真的換了（存了新的一份）：版本換
  const cur = await store.loadScanWithAt();
  await store.saveScanIf(cur.at + 5000, cur.raw, cur.at);
  const k3 = await store.publicKey();
  ok('PikPak 的內容換了（存了新的一份）：版本換', k3.key !== k2.key, [k2, k3]);
  // 別台搶先存了（時間對不上，沒換成）：版本不換
  await store.saveScanIf(cur.at + 9000, cur.raw, cur.at);
  ok('別台搶先存了、這一次沒換成：版本不換', (await store.publicKey()).key === k3.key);
  // 過了 10 分鐘：就算什麼都沒改也重算一次（播放熱度、推薦影片的順序）
  r = await call('GET', '/api/catalog.js');
  ok('準備：內容換了之後重算一次', via(r) === 'build', via(r));
  before = reads;
  now += 10 * 60 * 1000 + 1000;
  r = await call('GET', '/api/catalog.js');
  ok('過了 10 分鐘：重算一次（播放熱度跟著更新）', via(r) === 'build' && reads === before + 1, { via: via(r), reads: reads - before });

  /* ---------- 機房快取（Cloudflare 的 Cache API；這裡用模擬版） ---------- */
  // 兩台後台、同一個資料庫、同一個機房：A 算好放進快取，B 直接拿，不用把全部影片從資料庫讀出來
  const appA = createApp(cfgOf({ edgeCache: edgeBox })), appB = createApp(cfgOf({ edgeCache: edgeBox }));
  now += 10 * 60 * 1000;   // 換一個時段，兩台都從頭來
  r = await call('GET', '/api/catalog.js', undefined, appA);
  ok('機房快取：A 自己算（build）', via(r) === 'build', via(r));
  await new Promise((res) => setTimeout(res, 50));   // 細節是回應之後才放進快取的
  ok('機房快取：索引與細節都放進去了', [...edgeBox.box.keys()].some((k) => /\/__edge\/catalog\/l1\/.+\/lite$/.test(k)) && [...edgeBox.box.keys()].some((k) => /\/details$/.test(k)), [...edgeBox.box.keys()]);
  before = reads;
  r = await call('GET', `/api/catalog.js?v=${movie.id}`, undefined, appB);
  c = parseCatalog(r.text);
  ok('機房快取：B 直接拿（edge），連那一支的細節也是，沒有把全部影片從資料庫讀出來', via(r) === 'edge' && reads === before && c.more && c.more[movie.id] && c.more[movie.id].plot === '電影的介紹，只有播放頁要。', { via: via(r), reads: reads - before, more: c.more });
  r = await call('GET', '/api/catalog.js', undefined, appB);
  ok('機房快取：B 第二次就是自己記著的（mem）', via(r) === 'mem', via(r));
  ok('機房快取：A、B 給的索引一模一樣', parseCatalog(r.text).v === parseCatalog((await call('GET', '/api/catalog.js', undefined, appA)).text).v);

  /* ---------- 分享連結的預覽也用記住的那一份 ---------- */
  before = reads;
  const pv = await appB.preview(new Request(`${SITE}/watch?v=${movie.id}`));
  ok('分享連結的預覽：用記住的那一份（片名、介紹都對），沒有把全部影片從資料庫讀出來', pv && pv.title === '山上的早晨（新）' && pv.desc === '電影的介紹，只有播放頁要。' && pv.id === movie.id && reads === before, { pv, reads: reads - before });

  /* ---------- 讀不到 PikPak（第一次就讀不到）：照實說原因，這一份不記住 ---------- */
  const dead = createApp({ origin: 'http://127.0.0.1:9', auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db: openD1(join(tmp, 'dead.sqlite')), adminHash, passwordRounds: 1000 });
  const d1 = await call('GET', '/api/catalog.js', undefined, dead), d2 = await call('GET', '/api/catalog.js', undefined, dead);
  const dc = parseCatalog(d1.text);
  ok('讀不到 PikPak：片庫清單照實寫原因、沒有影片，會員的部分照樣有', dc.error && dc.videos.length === 0 && dc.auth === true && !dc.lite, dc);
  ok('讀不到 PikPak：這一份不記住，下一個人再試一次', via(d1) === 'build' && via(d2) === 'build', [via(d1), via(d2)]);
} catch (e) {
  bad_++;
  console.log('✗ 出錯：', e.stack || e.message);
} finally {
  server.close();
}
console.log(`\n${ok_} 項通過，${bad_} 項沒過`);
process.exit(bad_ ? 1 : 0);
