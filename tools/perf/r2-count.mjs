// 數一數：會員看 R2 影片時，每拿一段影片要打幾次資料庫（D1）、讀幾次 R2（FR-069）
// 用法：node tools/perf/r2-count.mjs [人數，預設 50]
// 在這台電腦上跑正式站的後台程式（backend/app.js），接暫時的資料庫與模擬的 R2 儲存桶，不連 Cloudflare、不連 PikPak。
// 模擬很多位會員看同一支影片：有隱形水印的（一段一段播），和沒有水印的（一小塊一小塊送）。
// 邊緣快取（Cloudflare 的 Cache API）在這台電腦上沒有，用 tools/perf/fake-edge.mjs 的模擬版代替；
// 模擬版只能看出「R2 讀了幾次」，真正的快取行為看 tests/edge-cache-worker.mjs（Cloudflare 官方的本機執行環境）。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../backend/app.js';
import { openD1 } from '../../backend/sqlite-d1.js';
import { hashPassword } from '../../backend/auth.js';
import { openBucket } from '../r2-local.mjs';
import { fakeEdge } from './fake-edge.mjs';

const PEOPLE = Number(process.argv[2]) || 50;
const enc = new TextEncoder();
const tmp = mkdtempSync(join(tmpdir(), 'oo-r2count-'));

// 資料庫：每執行一句就記一筆（讀：SELECT；寫：其他）
const count = { read: 0, write: 0, r2: 0 };
const raw = openD1(join(tmp, 'count.sqlite'));
const kind = (sql) => (/^\s*(SELECT|WITH)\b/i.test(sql) ? 'read' : 'write');
const wrap = (sql, s) => ({
  bind: (...a) => wrap(sql, s.bind(...a)),
  all: () => (count[kind(sql)]++, s.all()), first: (c) => (count[kind(sql)]++, s.first(c)), run: () => (count[kind(sql)]++, s.run()),
  now: () => (count[kind(sql)]++, s.now()), sql,
});
const db = { prepare: (sql) => wrap(sql, raw.prepare(sql)), batch: (list) => raw.batch(list), close: () => raw.close() };
// R2：每次 get 記一筆
const local = await openBucket(join(tmp, 'bucket'));
const bucket = new Proxy(local.bucket, { get: (t, k) => (k === 'get' ? (...a) => (count.r2++, t.get(...a)) : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });

const edge = process.argv.includes('--no-edge') ? undefined : fakeEdge();
const app = createApp({ origin: 'http://127.0.0.1:9', auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash: await hashPassword('管理密碼', 1000),
  passwordRounds: 1000, media: bucket, edgeCache: edge, guardLimits: { CAP: 1e6, MAX_WAIT: 0 } });

const jar = () => ({ cookies: {} });
const call = async (who, method, path, body, extra = {}) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const bin = body instanceof Uint8Array, bare = method === 'GET' || method === 'HEAD';
  const r = await app(new Request('https://video.example.com' + path, { method, headers: { cookie, ...(bare ? {} : { 'content-type': bin ? 'application/octet-stream' : 'application/json' }), ...extra },
    body: bare ? undefined : bin ? body : JSON.stringify(body ?? {}) }));
  for (const sc of r.headers.getSetCookie()) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  let data = null; try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, data };
};
const named = (name) => ({ 'x-oo-name': encodeURIComponent(name) });

// 準備：兩支 R2 影片（12 MB、片長 120 秒），其中一支做成 8 段的水印影片
const boss = jar();
await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
const FILE = new Uint8Array(12 * 1024 * 1024).map((_, i) => i % 251);
await call(boss, 'PUT', '/api/admin/r2/file', FILE, named('甲/甲_S01_E01.mp4'));
await call(boss, 'PUT', '/api/admin/r2/file', FILE, named('乙/乙_S01_E01.mp4'));
const vids = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data.videos.filter((v) => v.source === 'r2').map((v) => v.id);
for (const id of vids) {
  await call(boss, 'PATCH', '/api/admin/videos/' + id, { status: 'published' });
  await call(boss, 'POST', `/api/admin/videos/${id}/facts`, { secs: 120, width: 1920, height: 1080 });
}
const [plain, marked] = vids, N = 8, SEG = new Uint8Array(1024 * 1024);
const rev = (await call(boss, 'POST', `/api/admin/videos/${marked}/watermark/begin`, {})).data.rev;
for (let n = 0; n < N; n++) for (const v of ['a', 'b']) await call(boss, 'PUT', `/api/admin/r2/wm/${marked}/${rev}/${v}/${n}`, SEG.map((_, i) => (i + n + (v === 'a' ? 0 : 7)) % 256));
await call(boss, 'POST', `/api/admin/videos/${marked}/watermark/ready`, { rev, durs: Array(N).fill(4) });

const people = [];
for (let i = 0; i < PEOPLE; i++) {
  const p = jar();
  await call(p, 'POST', '/api/auth/register', { email: `p${i}@example.com`, name: '觀眾' + i, password: 'password123' });
  p.sid = (await call(p, 'POST', '/api/play', {})).data.sid;
  people.push(p);
}
// 暖機：每個人先拿一次播放清單（第一次會建表、算鑰匙，不算進去）
for (const p of people) await call(p, 'GET', `/media/${marked}/index.m3u8?p=${p.sid}`);

async function measure(name, each) {
  Object.assign(count, { read: 0, write: 0, r2: 0 });
  let asks = 0, bad = 0, hit = 0;
  for (const p of people) for (const job of each(p)) { const r = await job(); asks++; if (r.status >= 300) bad++; if (r.headers.get('x-oo-edge') === 'hit') hit++; }
  const per = (x) => (x / asks).toFixed(2);
  console.log(`${name}：${PEOPLE} 人共 ${asks} 個請求${bad ? `（${bad} 個失敗）` : ''}`);
  console.log(`  每個請求：資料庫讀 ${per(count.read)} 次、寫 ${per(count.write)} 次；R2 一共讀了 ${count.r2} 次；快取命中 ${hit} 次`);
}
await measure('水印影片，每人拿 8 段', (p) => Array.from({ length: N }, (_, n) => () => call(p, 'GET', `/media/${marked}/${n}.ts?p=${p.sid}`)));
await measure('沒水印的影片，每人從頭拿 6 塊', (p) => {
  let at = 0;
  return Array.from({ length: 6 }, () => async () => { const r = await call(p, 'GET', `/media/${plain}?p=${p.sid}`, undefined, { range: `bytes=${at}-` }); at = Number((r.headers.get('content-range') || '').split(/[-/]/)[1]) + 1 || at; return r; });
});
db.close();
process.exit(0);   // 後台裡有背景的計時器，不關掉的話程式不會自己結束
