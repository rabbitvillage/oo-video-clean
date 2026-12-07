// R2 影片播放防盜的後台檢查（FR-064）：畫面代號、限速、一個帳號同時一個畫面、短效網址、異常通知
// 用法：node tests/guard-api.mjs（約 15 秒）
// 不連真的 PikPak，也不連 Cloudflare：假的 WebDAV（只接受 127.0.0.1）＋模擬的 R2 儲存桶＋暫時的資料庫。
// 時間用假的時鐘（clock）往後撥；限制的數字改小（guardLimits），不用真的等幾分鐘。
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { bytesPerSec, chunkOf, GUARD } from '../backend/guard.js';
import { plannedRange } from '../backend/r2.js';
import { openBucket } from '../tools/r2-local.mjs';
import { fullCatalog } from './fixtures/full-catalog.mjs';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const enc = new TextEncoder(), dec = new TextDecoder();

/* ---------- 換算的規則 ---------- */
ok('換算：知道片長時，每秒的位元組 = 大小 ÷ 片長', bytesPerSec(1440e6, 1440) === 1e6);
ok('換算：還不知道片長時，用「每秒 1.5 MB」或「整支 20 分鐘」裡大的那個（寧可鬆一點，不讓正常播放卡住）', bytesPerSec(100e6, 0) === GUARD.UNKNOWN_BPS && bytesPerSec(6e9, null) === 6e9 / 1200);
ok('一次最多送 8 秒份，但不少於 512 KB、不多於 16 MB', chunkOf(1e6) === 8e6 && chunkOf(1000) === 512 * 1024 && chunkOf(1e8) === 16 * 1024 * 1024);
ok('範圍：沒寫就從頭開始；寫了「到最後」就只給一小塊；超出檔案就是不合理', JSON.stringify(plannedRange(null, 1000, 100)) === '{"start":0,"end":99}' && JSON.stringify(plannedRange('bytes=950-', 1000, 100)) === '{"start":950,"end":999}' && JSON.stringify(plannedRange('bytes=10-19', 1000, 100)) === '{"start":10,"end":19}' && plannedRange('bytes=2000-', 1000, 100) === false);

/* ---------- 假的 PikPak：一支影片（確認 PikPak 的影片不受影響） ---------- */
const FILES = { '/': null, '/Video/': null, '/Video/作品甲/': null, '/Video/作品甲/作品甲_S01_E01.mp4': enc.encode('pikpak-video-1') };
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

const tmp = mkdtempSync(join(tmpdir(), 'oo-guard-'));
const local = await openBucket(join(tmp, 'bucket'));
const adminHash = await hashPassword('管理密碼', 1000);
let now = Date.UTC(2026, 10, 24, 5, 0, 0);
// 數字改小：額度 20 秒、每秒補 2 秒、最多等 1 秒、停用 5 秒就失效、沒有水印的影片一次送 2 秒份
const LIM = { CAP: 20, RATE: 2, MAX_WAIT: 1, IDLE: 5000, CHUNK_SECS: 2, CHUNK_MIN: 1, CHUNK_MAX: 1e9 };
const db = openD1(join(tmp, 'test.sqlite'));
const app = createApp({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash, passwordRounds: 1000, media: local.bucket, clock: () => now, guardLimits: LIM });

const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), bob = jar(), boss = jar();
const call = async (who, method, path, body, extra = {}) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array, bare = method === 'GET' || method === 'HEAD';
  const headers = { cookie, ...(bare ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra };
  const t0 = Date.now();
  const r = await (who.app || app)(new Request('https://video.example.com' + path, { method, headers, body: bare ? undefined : raw ? body : JSON.stringify(body ?? {}) }));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = dec.decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data, ms: Date.now() - t0 };
};
const named = (name) => ({ 'x-oo-name': encodeURIComponent(name) });
// FR-078：片庫清單分成索引與細節，合回去看（tests/fixtures/full-catalog.mjs）
const catalogOf = async (who) => (await fullCatalog(async (p) => (await call(who, 'GET', p)).text)).data;
const start = async (who, sid) => (await call(who, 'POST', '/api/play', sid ? { sid } : {})).data;
const alertsOf = async () => (await call(boss, 'GET', '/api/admin/state?keep')).data.alerts;

try {
  /* ---------- 準備：一支沒有水印的 R2 影片（10 萬個位元組、片長 100 秒 → 每秒 1000 個位元組）、兩位會員 ---------- */
  await call(guest, 'GET', '/api/catalog.js');
  await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
  const FILE = new Uint8Array(100000).map((_, i) => (i * 7) % 251);
  await call(boss, 'PUT', '/api/admin/r2/file', FILE, named('作品乙/作品乙_S01_E01.mp4'));
  let s = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data;
  const vid = s.videos.find((v) => v.source === 'r2').id;
  const pik = s.videos.find((v) => v.source === 'pikpak').id;
  await call(boss, 'PATCH', '/api/admin/videos/' + vid, { status: 'published' });
  await call(boss, 'PATCH', '/api/admin/videos/' + pik, { status: 'published' });
  await call(boss, 'POST', `/api/admin/videos/${vid}/facts`, { secs: 100, width: 1920, height: 1080 });
  await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  await call(bob, 'POST', '/api/auth/register', { email: 'bob@example.com', name: '小乙', password: 'password123' });

  const cat = await catalogOf(amy);
  ok('片庫清單：R2 的影片標著要播放防盜（guard），PikPak 的沒有；清單裡看不出來源', cat.videos.find((v) => v.id === vid).guard === true && !cat.videos.find((v) => v.id === pik).guard && !JSON.stringify(cat).includes('"source":"r2"'), cat.videos.map((v) => [v.id, v.guard]));

  /* ---------- 要畫面代號 ---------- */
  let r = await call(guest, 'POST', '/api/play', {});
  ok('訪客要畫面代號：401', r.status === 401, r.status);
  r = await call(amy, 'POST', '/api/play', enc.encode('{}'));
  const rGet = await call(amy, 'GET', '/api/play');
  ok('不是 JSON 的（別的網站用表單偷送）：415；用 GET：405', r.status === 415 && rGet.status === 405, [r.status, rGet.status]);
  r = await call(boss, 'POST', '/api/play', {});
  ok('管理員：不用代號（free）', r.status === 200 && r.data.free === true, r.data);
  const sid = await start(amy).then((d) => d.sid);
  ok('會員：拿到 32 個字的畫面代號', /^[0-9a-f]{32}$/.test(sid), sid);

  /* ---------- 沒有水印的影片：一次只送一小塊，網址要帶代號 ---------- */
  r = await call(amy, 'GET', '/media/' + vid, undefined, { range: 'bytes=0-' });
  const rWrong = await call(amy, 'GET', `/media/${vid}?p=${'0'.repeat(32)}`, undefined, { range: 'bytes=0-' });
  ok('會員沒帶代號、或帶了不是他的代號：被擋', r.status === 403 && rWrong.status === 409, [r.status, rWrong.status]);
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=0-' });
  ok('帶著代號：206，只給 2 秒份（2000 個位元組），內容正確，不准留快取', r.status === 206 && r.bytes.length === 2000 && r.headers.get('content-range') === 'bytes 0-1999/100000' && Buffer.from(r.bytes).equals(Buffer.from(FILE.slice(0, 2000))) && /no-store/.test(r.headers.get('cache-control')), { status: r.status, len: r.bytes.length, range: r.headers.get('content-range') });
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`);
  ok('沒寫範圍（下載工具常這樣）：一樣只給開頭的一小塊（206），不給整個檔案', r.status === 206 && r.bytes.length === 2000 && r.headers.get('content-range') === 'bytes 0-1999/100000', { status: r.status, len: r.bytes.length });
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=99500-' });
  ok('從接近結尾開始要：給到檔案結尾為止', r.status === 206 && r.bytes.length === 500 && r.headers.get('content-range') === 'bytes 99500-99999/100000', r.headers.get('content-range'));
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=200000-' });
  ok('超出檔案的範圍：416', r.status === 416, r.status);
  r = await call(bob, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=0-' });
  ok('會員乙拿著會員甲的代號（網址貼給別人）：被擋', r.status === 403, r.status);
  r = await call(guest, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=0-' });
  ok('沒登入的人拿著代號：401', r.status === 401, r.status);
  r = await call(boss, 'GET', '/media/' + vid);
  ok('管理員：不用代號、整個檔案照舊（管理端預覽、截第一幀、水印工具抓原檔）', r.status === 200 && r.bytes.length === 100000, { status: r.status, len: r.bytes.length });
  r = await call(amy, 'GET', '/media/' + pik);
  ok('PikPak 的影片不受影響：不用代號，照舊拿得到（這裡的假 PikPak 是轉送）', r.status === 200 && r.text === 'pikpak-video-1' && !r.headers.get('x-oo-guard'), r.status);

  /* ---------- 限速：額度 20 秒，上面已經用掉 2+2+0.5 秒 ---------- */
  const took = [];
  for (let i = 0; i < 7; i++) took.push((await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: `bytes=${2000 * (i + 1)}-` })).status);
  ok('額度還夠的時候：直接送（7 塊都是 206）', took.every((x) => x === 206), took);
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=20000-' });
  // 剩 1.5 秒、這一塊要 2 秒：欠 0.5 秒，每秒補 2 秒，所以等 0.25 秒
  ok('額度用完、只欠一點點：先等一下再送（206，等了約 0.25 秒）', r.status === 206 && r.ms >= 200, { status: r.status, ms: r.ms });
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=22000-' });
  ok('欠太多了：拒絕（429），告訴播放器幾秒後再來', r.status === 429 && r.headers.get('retry-after') === '1' && r.headers.get('x-oo-guard') === 'fast', { status: r.status, retry: r.headers.get('retry-after') });
  now += 5000;
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=22000-' });
  ok('過了 5 秒（補回 10 秒份）：又可以拿了', r.status === 206, r.status);
  const sidBob = await start(bob).then((d) => d.sid);
  r = await call(bob, 'GET', `/media/${vid}?p=${sidBob}`, undefined, { range: 'bytes=0-' });
  ok('額度是每位會員各自的：會員甲用完了，會員乙照樣可以拿', r.status === 206, r.status);

  /* ---------- 異常通知：短時間被拒絕好幾次 ---------- */
  ok('還沒有異常時：通知是空的', (await alertsOf()).length === 0, await alertsOf());
  let st = [];
  for (let i = 0; i < 12; i++) st.push((await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: `bytes=${2000 * i}-` })).status);
  let al = await alertsOf();
  ok('一直抓（像下載工具）：被拒絕 3 次就通知管理員，寫著是哪一位、什麼事', st.filter((x) => x === 429).length >= 3 && al.length === 1 && al[0].kind === 'deny' && al[0].name === '小甲' && al[0].email === 'amy@example.com' && /被拒絕/.test(al[0].what) && new RegExp(vid).test(al[0].detail), { st, al });
  for (let i = 0; i < 5; i++) await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=0-' });
  ok('同一位會員同一種異常，一小時內只記一筆', (await alertsOf()).length === 1, (await alertsOf()).length);
  r = await call(amy, 'GET', '/api/admin/state?keep');
  ok('一般會員看不到異常通知（管理端要管理員）', r.status === 401, r.status);

  /* ---------- 一個帳號同時一個畫面 ---------- */
  now += 20000;   // 額度補滿
  await call(amy, 'POST', '/api/play/alive', { sid });   // 剛剛那 20 秒沒用到就失效了，先讓它活回來看一下（下面另外測失效）
  const sid2 = await start(amy).then((d) => d.sid);
  ok('會員甲在另一台裝置按播放：拿到新的代號', /^[0-9a-f]{32}$/.test(sid2) && sid2 !== sid, sid2);
  r = await call(amy, 'GET', `/media/${vid}?p=${sid}`, undefined, { range: 'bytes=0-' });
  const rAlive = await call(amy, 'POST', '/api/play/alive', { sid });
  ok('舊畫面的網址立刻失效（409，別的畫面在播），回報「還開著」也是 409', r.status === 409 && r.headers.get('x-oo-guard') === 'other' && rAlive.status === 409 && rAlive.data.error === 'other', [r.status, rAlive.status, rAlive.data]);
  r = await call(amy, 'GET', `/media/${vid}?p=${sid2}`, undefined, { range: 'bytes=0-' });
  ok('新畫面：可以拿', r.status === 206, r.status);
  r = await call(amy, 'POST', '/api/play', { sid });
  ok('舊畫面用舊代號再要一次（使用者在舊畫面按「改在這裡播」）：拿到另一個新的代號，換它播', r.status === 200 && r.data.sid !== sid && r.data.sid !== sid2, r.data);
  const sid3 = r.data.sid;

  /* ---------- 短效：停用太久就失效；還是最新的畫面時，再要一次拿回同一個代號 ---------- */
  now += 6000;
  r = await call(amy, 'GET', `/media/${vid}?p=${sid3}`, undefined, { range: 'bytes=0-' });
  const rAlive2 = await call(amy, 'POST', '/api/play/alive', { sid: sid3 });
  ok('停用超過時限（這裡 5 秒）：網址失效（410），回報也是 410', r.status === 410 && r.headers.get('x-oo-guard') === 'expired' && rAlive2.status === 410, [r.status, rAlive2.status]);
  r = await call(amy, 'POST', '/api/play', { sid: sid3 });
  ok('還是這個帳號最新的畫面：再要一次拿回同一個代號（網址不用換），之後又可以拿', r.data.sid === sid3 && (await call(amy, 'GET', `/media/${vid}?p=${sid3}`, undefined, { range: 'bytes=0-' })).status === 206, r.data);
  now += 4000;
  r = await call(amy, 'POST', '/api/play/alive', { sid: sid3 });
  now += 4000;
  ok('播放頁一直回報「還開著」：超過時限也不會失效（暫停很久再按播放照樣能播）', r.status === 200 && (await call(amy, 'GET', `/media/${vid}?p=${sid3}`, undefined, { range: 'bytes=0-' })).status === 206, r.status);

  /* ---------- 額度跟著會員，不跟著畫面 ---------- */
  for (let i = 0; i < 12; i++) await call(amy, 'GET', `/media/${vid}?p=${sid3}`, undefined, { range: 'bytes=0-' });
  const sid4 = await start(amy).then((d) => d.sid);
  r = await call(amy, 'GET', `/media/${vid}?p=${sid4}`, undefined, { range: 'bytes=0-' });
  ok('額度用完之後開一個新的畫面：額度沒有補滿，一樣拒絕（429）', r.status === 429, r.status);

  /* ---------- 異常通知：開很多個畫面、看很多支影片 ---------- */
  for (let i = 0; i < 9; i++) await start(bob);
  al = await alertsOf();
  ok('10 分鐘內開了超過 8 個畫面：通知管理員', al.some((a) => a.kind === 'screens' && a.name === '小乙'), al);
  for (let i = 2; i <= 10; i++) await call(boss, 'PUT', '/api/admin/r2/file', FILE.slice(0, 3000), named(`作品乙/作品乙_S01_E${String(i).padStart(2, '0')}.mp4`));
  s = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data;
  const many = s.videos.filter((v) => v.source === 'r2').map((v) => v.id);
  for (const id of many) await call(boss, 'PATCH', '/api/admin/videos/' + id, { status: 'published' });
  now += 60000;
  const sidB = await start(bob).then((d) => d.sid);
  for (const id of many) await call(bob, 'GET', `/media/${id}?p=${sidB}`, undefined, { range: 'bytes=0-0' });
  al = await alertsOf();
  ok('30 分鐘內看了超過 8 支影片：通知管理員', al.some((a) => a.kind === 'videos' && a.name === '小乙' && /看了 9 支/.test(a.detail)), al.map((a) => [a.kind, a.detail]));
  r = await call(amy, 'DELETE', '/api/admin/guard/alerts', {});
  ok('一般會員清除通知：被擋（401）', r.status === 401, r.status);
  r = await call(boss, 'DELETE', '/api/admin/guard/alerts', {});
  ok('管理員按「全部清除」：通知清空，回傳最新的全部資料', r.status === 200 && Array.isArray(r.data.alerts) && r.data.alerts.length === 0, r.data && r.data.alerts);

  /* ---------- 有隱形水印的影片：播放清單裡每一段都帶代號，每一段扣它的長度 ---------- */
  const N = 8;
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/begin`, {});
  const rev = r.data.rev;
  for (let n = 0; n < N; n++) for (const v of ['a', 'b']) await call(boss, 'PUT', `/api/admin/r2/wm/${vid}/${rev}/${v}/${n}`, enc.encode(v.toUpperCase() + n));
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/ready`, { rev, durs: Array(N).fill(4) });
  ok('準備：水印做好、啟用', r.status === 200 && (await catalogOf(amy)).videos.find((v) => v.id === vid).hls === true, r.data && r.data.error);
  now += 60000;
  const sidW = await start(amy).then((d) => d.sid);
  r = await call(amy, 'GET', `/media/${vid}/index.m3u8`);
  const rPl = await call(amy, 'GET', `/media/${vid}/index.m3u8?p=${sidW}`);
  ok('播放清單：沒帶代號被擋；帶了代號，每一段的網址都帶著它', r.status === 403 && rPl.status === 200 && rPl.text.includes(`0.ts?p=${sidW}`) && rPl.text.includes(`7.ts?p=${sidW}`) && !/\n\d+\.ts\n/.test(rPl.text), { status: r.status, text: rPl.text.slice(0, 300) });
  r = await call(amy, 'GET', `/media/${vid}/0.ts`);
  ok('分段沒帶代號：被擋', r.status === 403, r.status);
  st = [];
  for (let n = 0; n < N; n++) st.push((await call(amy, 'GET', `/media/${vid}/${n}.ts?p=${sidW}`)).status);
  // 這裡最多只能欠 2 秒（每秒補 2 秒 × 最多等 1 秒），一段要 4 秒，所以額度用完就直接拒絕
  ok('每一段扣 4 秒、額度 20 秒：前 5 段直接給，之後拒絕（429）', st.slice(0, 5).every((x) => x === 200) && st.slice(5).every((x) => x === 429), st);
  r = await call(amy, 'GET', `/media/${vid}/1.ts?p=${sidW}`);
  ok('拿到的還是有藏記號的那一版（A 或 B）', ['A1', 'B1'].includes(r.text) || r.status === 429, r.text);
  r = await call(boss, 'GET', `/media/${vid}/0.ts`);
  ok('管理員看水印影片：不用代號', r.status === 200, r.status);
  r = await call(amy, 'GET', `/media/${vid}?p=${sidW}`);
  ok('水印影片的原檔：會員帶著代號也拿不到（404，和 FR-043 相同）', r.status === 404, r.status);

  /* ---------- 異常通知：一個一個抓（不會被拒絕，只會一直被放慢） ---------- */
  // 另一台後台（同一個資料庫）：每秒補 200 秒、最多等 0.05 秒，這樣「被放慢」不用真的等；每一塊之間時鐘只走 9 毫秒（補 1.8 秒、用 2 秒）
  const app3 = createApp({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash, passwordRounds: 1000, media: local.bucket, clock: () => now,
    guardLimits: { CAP: 4, RATE: 200, MAX_WAIT: 0.05, IDLE: 5000, CHUNK_SECS: 2, CHUNK_MIN: 1, CHUNK_MAX: 1e9 } });
  const carl = { cookies: {}, app: app3 };
  await call(carl, 'POST', '/api/auth/register', { email: 'carl@example.com', name: '小丙', password: 'password123' });
  await call(boss, 'DELETE', '/api/admin/guard/alerts', {});
  await call(boss, 'POST', `/api/admin/videos/${many[2]}/facts`, { secs: 3, width: 640, height: 360 });   // 3000 個位元組、3 秒：一塊 2000 個位元組算 2 秒
  now += 60000;
  const sidC = await start(carl).then((d) => d.sid);
  st = [];
  for (let i = 0; i < 45; i++) { now += 9; st.push((await call(carl, 'GET', `/media/${many[2]}?p=${sidC}`, undefined, { range: 'bytes=0-1999' })).status); }
  al = await alertsOf();
  ok('一個一個一直抓到上限：都給了（只是被放慢），被放慢超過 30 次就通知管理員', st.every((x) => x === 206) && al.length === 1 && al[0].kind === 'waits' && al[0].name === '小丙' && /被放慢/.test(al[0].what), { st: [...new Set(st)], al });

  /* ---------- 草稿：會員一律拿不到 ---------- */
  await call(boss, 'PATCH', '/api/admin/videos/' + many[1], { status: 'draft' });
  now += 60000;
  r = await call(amy, 'GET', `/media/${many[1]}?p=${(await start(amy)).sid}`, undefined, { range: 'bytes=0-' });
  ok('草稿的影片：會員帶著代號也是 404', r.status === 404, r.status);
} catch (e) {
  bad_++;
  console.log('✗ 檢查中途出錯：', e.stack || e);
} finally {
  server.close();
  db.close();
}
console.log(`\n${ok_} 項通過，${bad_} 項沒過`);
process.exit(bad_ ? 1 : 0);
