// R2 影片的邊緣快取與播放防盜的 Durable Objects，在「正式站的執行環境」裡的檢查（FR-069）
// 用法：node tests/edge-cache-worker.mjs（約半分鐘）
// 用 miniflare（Cloudflare 官方的本機執行環境，和正式站是同一個引擎）跑正式站的後台入口（backend/worker-core.js），
// 接上模擬的 R2 儲存桶、D1 資料庫、真的 Cache API（caches.default）、真的 Durable Objects（PlayGuard）。
// 不連 Cloudflare、不連 PikPak（對外的連線一律回「連不上」），資料只在記憶體裡。
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { hashPassword } from '../backend/auth.js';
import { EDGE_BLOCK } from '../backend/edge.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));

// 入口：和 backend/worker.js 一樣交給 makeWorker、匯出 PlayGuard，只是帳密用假的（PikPak 反正連不上）、管理員密碼用這裡取的
const PASSWORD = 'test-only-' + '密碼';
const entry = `import { makeWorker } from '../backend/worker-core.js';\nexport { PlayGuard } from '../backend/guard-room.js';\nexport default makeWorker('Basic eDp4', ${JSON.stringify(await hashPassword(PASSWORD, 1000))});\n`;
const options = convertV4MiniflareOptions({
  modules: true, modulesRoot: root, scriptPath: join(root, 'tests/chat-worker.mjs'),   // 先借一個存在的檔案當入口，下面換掉
  compatibilityDate: '2026-10-06',   // 和 cloudflare.config.ts 相同
  r2Buckets: ['MEDIA'], d1Databases: { DB: 'edge-cache-test' },
  durableObjects: { GUARD: { className: 'PlayGuard', useSQLite: true } },
  outboundService: () => new Response(null, { status: 503 }),   // 後台對外的連線（PikPak）：一律連不上
});
options.logRequests = false;
const manifest = options.workers[0].config.manifest;
manifest.mainModule = 'tests/edge-entry.mjs';
manifest.modules = { 'tests/edge-entry.mjs': { type: 'esm', contents: entry } };
for (const f of readdirSync(join(root, 'backend'))) {
  if (f.endsWith('.js') && !['worker.js', 'chat-room.js', 'sqlite-d1.js'].includes(f)) manifest.modules['backend/' + f] = { type: 'esm', contents: readFileSync(join(root, 'backend', f), 'utf8') };
}
for (const f of ['mkv.js', 'sublabel.js']) manifest.modules['site/js/' + f] = { type: 'esm', contents: readFileSync(join(root, 'site/js', f), 'utf8') };
const mf = new Miniflare(options);
await mf.ready;

const jar = () => ({ cookies: {} });
const call = async (who, method, path, body, extra = {}) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array, bare = method === 'GET' || method === 'HEAD';
  const headers = { cookie, ...(bare ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra };
  const r = await mf.dispatchFetch('https://video.example.com' + path, { method, headers, body: bare ? undefined : raw ? body : JSON.stringify(body ?? {}) });
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  let data = null; try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, data };
};
const named = (name) => ({ 'x-oo-name': encodeURIComponent(name) });
const edgeOf = (r) => r.headers.get('x-oo-edge');
const tally = (list) => list.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});

const MB = 1024 * 1024;
const BIG = new Uint8Array(11 * MB + 321).map((_, i) => (i * 7 + (i >> 11)) % 251);
const BIG2 = BIG.map((x) => 250 - x);
const N = 8, SEG = (v, n) => new Uint8Array(300 * 1024).map((_, i) => (i * 3 + n * 11 + (v === 'a' ? 0 : 101)) % 256);

try {
  /* ---------- 準備：一支沒有水印的 R2 影片、一支 8 段的水印影片、12 位會員 ---------- */
  const boss = jar();
  await call(boss, 'POST', '/api/admin/login', { password: PASSWORD });
  for (const [name, data] of [['甲/甲_S01_E01.mp4', BIG], ['乙/乙_S01_E01.mp4', BIG]]) {
    const up = await call(boss, 'POST', '/api/admin/r2/upload', {}, named(name));
    const parts = [];
    for (let n = 1, off = 0; off < data.length; n++, off += 5 * MB) parts.push((await call(boss, 'PUT', `/api/admin/r2/upload/${up.data.id}/${n}`, data.slice(off, off + 5 * MB), named(name))).data);
    await call(boss, 'POST', `/api/admin/r2/upload/${up.data.id}`, { parts }, named(name));
  }
  let s = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data;
  const byTitle = (t) => s.videos.find((v) => v.source === 'r2' && v.title === t).id;
  const plain = byTitle('甲'), marked = byTitle('乙');   // 甲：沒有水印（後面會換內容）；乙：做成水印影片
  for (const id of [plain, marked]) {
    await call(boss, 'PATCH', '/api/admin/videos/' + id, { status: 'published' });
    await call(boss, 'POST', `/api/admin/videos/${id}/facts`, { secs: 60, width: 1920, height: 1080 });   // 11 MB、60 秒：每秒約 190 KB，一次最多 8 秒份（約 1.5 MB）
  }
  const rev = (await call(boss, 'POST', `/api/admin/videos/${marked}/watermark/begin`, {})).data.rev;
  for (let n = 0; n < N; n++) for (const v of ['a', 'b']) await call(boss, 'PUT', `/api/admin/r2/wm/${marked}/${rev}/${v}/${n}`, SEG(v, n));
  const rd = await call(boss, 'POST', `/api/admin/videos/${marked}/watermark/ready`, { rev, durs: Array(N).fill(4) });
  ok('準備：兩支影片上架、水印影片做好', !!plain && !!marked && rd.status === 200, rd.data);
  const people = [];
  for (let i = 0; i < 12; i++) {
    const p = jar();
    await call(p, 'POST', '/api/auth/register', { email: `p${i}@example.com`, name: '觀眾' + i, password: 'password123' });
    p.sid = (await call(p, 'POST', '/api/play', {})).data?.sid;
    people.push(p);
  }
  ok('12 位會員都拿到畫面代號（播放防盜在 Durable Objects 裡）', people.every((p) => /^[0-9a-f]{32}$/.test(p.sid || '')), people.map((p) => p.sid));

  /* ---------- 水印影片：12 個人都拿 8 段 ---------- */
  const marks = [];
  let right = true;
  for (const p of people) {
    p.got = [];
    for (let n = 0; n < N; n++) {
      const r = await call(p, 'GET', `/media/${marked}/${n}.ts?p=${p.sid}`);
      marks.push(edgeOf(r));
      const ab = same(r.bytes, SEG('a', n)) ? 'a' : same(r.bytes, SEG('b', n)) ? 'b' : '?';
      p.got.push(ab);
      if (r.status !== 200 || ab === '?' || r.headers.get('cache-control') !== 'private, no-store') right = false;
    }
  }
  const tm = tally(marks);
  ok('每個人每一段：200，內容是那一段的 A 或 B，送給瀏覽器的照舊不准留快取', right, people.map((p) => p.got.join('')));
  ok(`96 段裡只有第一次拿到的 A、B 讀了 R2（最多 16 次 miss），其他都從快取拿（hit）`, (tm.miss || 0) <= 16 && (tm.hit || 0) >= 80 && !tm.off, tm);
  ok('每個人拿到的 A/B 組合不一樣（快取沒有讓大家拿到同一個人的組合）', new Set(people.map((p) => p.got.join(''))).size >= 10, people.map((p) => p.got.join('')));
  const again = [];
  for (let n = 0; n < N; n++) again.push((await call(people[0], 'GET', `/media/${marked}/${n}.ts?p=${people[0].sid}`)).bytes);
  ok('同一個人再拿一次：每一段的 A/B 和第一次一樣', again.every((b, n) => same(b, SEG(people[0].got[n], n))), people[0].got.join(''));
  let r = await call(people[1], 'GET', `/media/${marked}/3.ts?p=${people[1].sid}`, undefined, { range: 'bytes=10-99' });
  ok('分段的一部分（Range）：206，剛好那一段', r.status === 206 && same(r.bytes, SEG(people[1].got[3], 3).slice(10, 100)) && r.headers.get('content-range') === `bytes 10-99/${300 * 1024}`, { status: r.status, range: r.headers.get('content-range') });

  /* ---------- 沒有水印的影片：固定塊 ---------- */
  const media = `/media/${plain}`;
  const p0 = people[0], p1 = people[1];
  r = await call(p0, 'GET', `${media}?p=${p0.sid}`, undefined, { range: 'bytes=0-' });
  const first = Number(r.headers.get('content-range').split(/[-/]/)[1]);
  ok('從頭播：206，一次只給一小塊，內容正確，不准留快取，這一次讀了 R2（miss）', r.status === 206 && first < EDGE_BLOCK && same(r.bytes, BIG.slice(0, first + 1)) && r.headers.get('cache-control') === 'private, no-store' && edgeOf(r) === 'miss', { status: r.status, range: r.headers.get('content-range'), edge: edgeOf(r) });
  r = await call(p1, 'GET', `${media}?p=${p1.sid}`, undefined, { range: 'bytes=0-' });
  ok('別人也從頭播：同一塊，從快取拿（hit），內容一樣', r.status === 206 && same(r.bytes, BIG.slice(0, first + 1)) && edgeOf(r) === 'hit', { status: r.status, edge: edgeOf(r) });
  r = await call(p1, 'GET', `${media}?p=${p1.sid}`, undefined, { range: `bytes=${first + 1}-` });
  ok('接著播下一小塊：還在第一塊裡，從快取拿', r.status === 206 && same(r.bytes, BIG.slice(first + 1, first + 1 + r.bytes.length)) && edgeOf(r) === 'hit', { status: r.status, edge: edgeOf(r) });
  const nearEdge = EDGE_BLOCK - 1000;
  r = await call(p0, 'GET', `${media}?p=${p0.sid}`, undefined, { range: `bytes=${nearEdge}-` });
  ok('快到一塊的結尾：只給到這一塊的結尾（不跨塊）', r.status === 206 && r.headers.get('content-range') === `bytes ${nearEdge}-${EDGE_BLOCK - 1}/${BIG.length}` && same(r.bytes, BIG.slice(nearEdge, EDGE_BLOCK)), r.headers.get('content-range'));
  const mid = 2 * EDGE_BLOCK + 12345;
  r = await call(p0, 'GET', `${media}?p=${p0.sid}`, undefined, { range: `bytes=${mid}-${mid + 999}` });
  const r2nd = await call(p1, 'GET', `${media}?p=${p1.sid}`, undefined, { range: `bytes=${mid + 5000}-${mid + 5999}` });
  ok('拖到中間：內容正確；別人拖到同一塊的別的位置也從快取拿', same(r.bytes, BIG.slice(mid, mid + 1000)) && same(r2nd.bytes, BIG.slice(mid + 5000, mid + 6000)) && edgeOf(r) === 'miss' && edgeOf(r2nd) === 'hit', [edgeOf(r), edgeOf(r2nd)]);
  r = await call(p0, 'GET', `${media}?p=${p0.sid}`, undefined, { range: `bytes=${BIG.length - 100}-` });
  ok('最後一塊（不滿 4 MB）：給到檔案結尾，內容正確', r.status === 206 && same(r.bytes, BIG.slice(-100)) && r.headers.get('content-range') === `bytes ${BIG.length - 100}-${BIG.length - 1}/${BIG.length}`, r.headers.get('content-range'));
  r = await call(boss, 'GET', media);
  ok('管理員：整個檔案照舊（不經過固定塊）', r.status === 200 && same(r.bytes, BIG), { status: r.status, len: r.bytes.length });

  /* ---------- 換了檔案：鑰匙跟著換，不會送舊的 ---------- */
  await call(boss, 'DELETE', '/api/admin/r2/file', {}, named('甲/甲_S01_E01.mp4')).catch(() => {});
  const up = await call(boss, 'POST', '/api/admin/r2/upload', {}, named('甲/甲_S01_E01.mp4'));
  const parts = [];
  for (let n = 1, off = 0; off < BIG2.length; n++, off += 5 * MB) parts.push((await call(boss, 'PUT', `/api/admin/r2/upload/${up.data.id}/${n}`, BIG2.slice(off, off + 5 * MB), named('甲/甲_S01_E01.mp4'))).data);
  await call(boss, 'POST', `/api/admin/r2/upload/${up.data.id}`, { parts }, named('甲/甲_S01_E01.mp4'));
  s = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data;
  const plain2 = s.videos.find((v) => v.source === 'r2' && v.title === '甲');
  await call(boss, 'PATCH', '/api/admin/videos/' + plain2.id, { status: 'published' });
  r = await call(p0, 'GET', `/media/${plain2.id}?p=${p0.sid}`, undefined, { range: 'bytes=0-999' });
  ok('同一個檔名換了內容、同步之後：拿到新的內容（不是快取裡舊的）', r.status === 206 && same(r.bytes, BIG2.slice(0, 1000)), { status: r.status, edge: edgeOf(r) });

  /* ---------- 快取只是 R2 的副本：把關照舊 ---------- */
  const guest = jar();
  r = await call(guest, 'GET', `/media/${marked}/0.ts?p=${p0.sid}`);
  ok('沒登入拿著別人的代號拿分段：401（快取裡有也一樣）', r.status === 401, r.status);
  r = await call(p1, 'GET', `/media/${marked}/0.ts?p=${p0.sid}`);
  ok('會員乙拿著會員甲的代號：被擋', r.status >= 400 && r.status < 500, r.status);
  const old = p0.sid;
  p0.sid = (await call(p0, 'POST', '/api/play', {})).data.sid;
  r = await call(p0, 'GET', `/media/${marked}/0.ts?p=${old}`);
  ok('同一個帳號在別的地方按播放：舊畫面的網址立刻失效（409）', r.status === 409 && r.headers.get('x-oo-guard') === 'other', r.status);
  await call(boss, 'PATCH', '/api/admin/videos/' + marked, { status: 'unpublished' });
  r = await call(p0, 'GET', `/media/${marked}/0.ts?p=${p0.sid}`);
  ok('影片下架之後：會員拿分段 404（同一台後台的管理端改了東西，記著的資料馬上忘掉）', r.status === 404, r.status);
  const me = people[2];
  const mid2 = (await call(boss, 'GET', '/api/admin/state?keep')).data.members;
  const m2 = mid2.find((x) => x.email === 'p2@example.com');
  await call(boss, 'PATCH', '/api/admin/members/' + m2.id, { status: 'disabled' });
  r = await call(me, 'GET', `${media}?p=${me.sid}`, undefined, { range: 'bytes=0-' });
  ok('會員被停用之後：拿不到影片', r.status === 401, r.status);
  r = await call(guest, 'GET', '/__edge/wm/' + marked);
  ok('外面直接打快取鑰匙的網址：後台不處理（正式站交給網站檔案，回「找不到」），拿不到影片', r.status !== 200 && r.status !== 206, r.status);

  /* ---------- 播放防盜的狀態不寫資料庫；舊的狀態接得過去 ---------- */
  const db = await mf.getD1Database('DB');
  let rows = null;
  try { rows = (await db.prepare('SELECT COUNT(*) AS n FROM play_guard').first()).n; } catch { rows = 0; }   // 沒有這張表也算 0
  ok('上面所有的播放、拖進度：資料庫的 play_guard 一列都沒寫（都在 Durable Objects 裡）', rows === 0, rows);
  const legacy = 'f'.repeat(32);
  await db.prepare(`CREATE TABLE IF NOT EXISTS play_guard (member TEXT PRIMARY KEY, sid TEXT NOT NULL, last INTEGER NOT NULL, tokens REAL NOT NULL, at INTEGER NOT NULL,
      starts TEXT NOT NULL DEFAULT '[]', videos TEXT NOT NULL DEFAULT '[]', denies TEXT NOT NULL DEFAULT '[]', waits TEXT NOT NULL DEFAULT '[]')`).run();
  // 一位完全沒用過播放的會員，假裝他在上架這一版之前（FR-064 時）就在資料庫裡有一列
  const fresh = jar();
  await call(fresh, 'POST', '/api/auth/register', { email: 'legacy@example.com', name: '舊觀眾', password: 'password123' });
  const mf2 = (await call(boss, 'GET', '/api/admin/state?keep')).data.members;
  const mLegacy = mf2.find((x) => x.email === 'legacy@example.com');
  await db.prepare('INSERT INTO play_guard (member, sid, last, tokens, at) VALUES (?, ?, ?, ?, ?)').bind(mLegacy.id, legacy, Date.now(), 180, Date.now()).run();
  r = await call(fresh, 'GET', `${media}?p=${legacy}`, undefined, { range: 'bytes=0-' });
  ok('上架這一版時正在看的人（狀態還在資料庫裡）：拿著原本的代號照樣能播（Durable Object 第一次用到時接過去）', r.status === 206, { status: r.status, guard: r.headers.get('x-oo-guard') });
} catch (e) {
  bad_++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await mf.dispose();
}
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
