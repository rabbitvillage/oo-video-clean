// 片庫的舊池與新池（FR-079 第 1 步）的檢查
// 用法：node tests/pool.mjs（約十幾秒）
// 不連真的 PikPak，也不連 Cloudflare：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），資料庫放在暫時的資料夾。不需要先開任何伺服器。
//   第一段：兩張表本身（backend/pool.js）：只加入、一樣的不加、下架也是加一筆、導入失敗新池原樣留著、清空新池、對帳的佔位。
//   第二段：後台（backend/app.js）：第一次對帳把舊池建起來，舊池每支的最後一筆和網站片庫清單一模一樣；
//           每一種變動（新影片、刪除、下架、改片名、改作品、改標籤、PikPak 的檔案不見、版位）之後，
//           「只算有關的那幾支」做完再對帳，補上的都是 0（沒有漏算）。整個過程舊池只加入，前面的每一筆都沒被改過。
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { makePool, scopeOf, scanDiff, POOL_FORMAT } from '../backend/pool.js';
import { fullCatalog } from './fixtures/full-catalog.mjs';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-pool-'));
const sorted = (o) => JSON.stringify(Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])));
// 不讓記錄洗版：[pool] 的行收起來，需要時再看
const logs = [];
const origLog = console.log, origWarn = console.warn;
console.log = (...a) => { if (String(a[0]).startsWith('[pool]') || String(a[0]).startsWith('[scan]')) logs.push(a.join(' ')); else origLog(...a); };
console.warn = (...a) => { if (String(a[0]).startsWith('[pool]')) logs.push('（警告）' + a.join(' ')); else origWarn(...a); };

/* ---------- 第一段：兩張表本身 ---------- */
{
  // 對照：管理端改了什麼 → 哪幾支要重算
  const cases = [
    ['PATCH', '/videos/0123456789ab', { ids: ['0123456789ab'] }],
    ['DELETE', '/videos/0123456789ab', { ids: ['0123456789ab'] }],
    ['POST', '/videos/0123456789ab/anilist', { ids: ['0123456789ab'] }],
    ['POST', '/videos/0123456789ab/watermark/ready', { ids: ['0123456789ab'] }],
    ['POST', '/subs/0123456789ab/done', { ids: ['0123456789ab'] }],
    ['PUT', '/subs/0123456789ab/t1.ass', null],
    ['PUT', '/r2/wm/0123456789ab/abcdef01/a/3', null],
    ['POST', '/import', { body: 'ids' }],
    ['PATCH', '/series/s1', { series: ['s1'] }],
    ['DELETE', '/series/s1', { all: true }],
    ['PATCH', '/tags/t1', { all: true }],
    ['PATCH', '/categories/c1', null],
    ['DELETE', '/categories/c1', { all: true }],
    ['PATCH', '/groups/g1', null],
    ['PUT', '/placements', null],
    ['POST', '/login', null],
    ['POST', '/r2/sync', null],
    ['GET', '/videos/0123456789ab', null],
    ['POST', '/something-new', { all: true }],
  ];
  const bad = cases.filter(([m, p, want]) => { const got = scopeOf(m, p); const strip = got && Object.fromEntries(Object.entries(got).filter(([k]) => k !== 'why')); return JSON.stringify(strip) !== JSON.stringify(want); });
  ok('對照表：管理端每一種改動 → 舊池要重算哪幾支（字幕檔、水印的一小段不算；改標籤、刪分類、刪作品、沒見過的交給對帳）', !bad.length, bad.map(([m, p]) => [m, p, scopeOf(m, p)]));
  ok('掃描結果比一比：新的、不見的、內容變了的都抓得到，沒變的不算', scanDiff([{ id: 'a', x: 1 }, { id: 'b', x: 1 }, { id: 'c', x: 1 }], [{ id: 'a', x: 1 }, { id: 'b', x: 2 }, { id: 'd', x: 1 }]).sort().join() === 'b,c,d');

  // 資料庫：故意讓「導入」那一次失敗（看新池有沒有原樣留著）
  const raw = openD1(join(tmp, 'unit.sqlite'));
  let breakImport = false;
  const db = new Proxy(raw, { get(t, k) {
    if (k === 'batch') return async (list) => { if (breakImport && list.some((s) => /INSERT INTO pool \(/.test(String(s.__sql || '')))) { breakImport = false; throw new Error('故意失敗'); } return t.batch(list); };
    if (k === 'prepare') return (sql) => { const s = t.prepare(sql); s.__sql = sql; const bind = s.bind.bind(s); s.bind = (...a) => { const b = bind(...a); b.__sql = sql; return b; }; return s; };
    const x = t[k];
    return typeof x === 'function' ? x.bind(t) : x;
  } });
  const pool = makePool({ db });
  const rows = async () => (await raw.prepare('SELECT seq, vid, gone, body FROM pool ORDER BY seq').all()).results;
  const inbox = async () => (await pool.stats()).inbox;

  let n = await pool.put([{ vid: 'a', body: '{"t":1}' }, { vid: 'b', body: '{"t":1}' }]);
  ok('導入：兩支新的 → 舊池多 2 筆，新池清空', n === 2 && (await rows()).length === 2 && (await inbox()) === 0, n);
  n = await pool.put([{ vid: 'a', body: '{"t":1}' }, { vid: 'b', body: '{"t":2}' }]);
  ok('導入：一支一樣（丟掉）、一支變了（加一筆）', n === 1 && (await rows()).length === 3, n);
  let last = await pool.latest();
  ok('每支以最後一筆為準', last.get('a').body === '{"t":1}' && last.get('b').body === '{"t":2}', [...last]);
  n = await pool.put([{ vid: 'zzz', gone: true }]);
  ok('下架一支舊池裡本來就沒有的：不用加', n === 0);
  const before = await rows();
  n = await pool.put([{ vid: 'a', gone: true }]);
  last = await pool.latest();
  ok('下架：加一筆「下架了」，前面的紀錄原封不動', n === 1 && last.get('a').gone === true && JSON.stringify((await rows()).slice(0, before.length)) === JSON.stringify(before), await rows());
  n = await pool.put([{ vid: 'a', gone: true }]);
  ok('已經下架的再下架一次：不用加', n === 0);
  n = await pool.put([{ vid: 'a', body: '{"t":1}' }]);
  ok('下架後又上架（內容和下架前一樣）：還是要加一筆', n === 1 && (await pool.latest(['a'])).get('a').gone === false);
  // 導入失敗：新池原樣留著，下一次導入補上
  breakImport = true;
  let threw = false;
  try { await pool.put([{ vid: 'c', body: '{"t":1}' }]); } catch { threw = true; }
  ok('導入失敗：舊池一筆都沒加，新池原樣留著（不會只導一半）', threw && (await inbox()) === 1 && !(await pool.latest(['c'])).has('c'));
  n = await pool.importInbox();
  ok('下一次導入：把留著的補上，新池清空', n === 1 && (await inbox()) === 0 && (await pool.latest(['c'])).get('c').body === '{"t":1}');
  // 格式換了（舊格式的那一筆）：內容一樣也加一筆新格式的
  await raw.prepare('INSERT INTO pool (vid, fmt, at, gone, body) VALUES (?, ?, ?, 0, ?)').bind('d', POOL_FORMAT - 1, 1, '{"t":1}').run();
  n = await pool.put([{ vid: 'd', body: '{"t":1}' }]);
  ok('舊格式的那一筆：內容一樣也照新格式加一筆', n === 1 && (await pool.latest(['d'])).get('d').fmt === POOL_FORMAT);
  // 對帳：現在全部上架的是 a（變了）、b（一樣）、e（新的）；舊池裡 c、d 上架但現在沒有 → 下架
  const r = await pool.sync([{ vid: 'a', body: '{"t":9}' }, { vid: 'b', body: '{"t":2}' }, { vid: 'e', body: '{"t":1}' }]);
  ok('對帳：新的 1、內容不同 1、該下架 2，舊池多 4 筆', r.fresh === 1 && r.changed === 1 && r.gone === 2 && r.added === 4 && r.before === 4, r);
  ok('對帳完：舊池上架的就是現在這三支', (await pool.stats()).live === 3);
  const r2 = await pool.sync([{ vid: 'a', body: '{"t":9}' }, { vid: 'b', body: '{"t":2}' }, { vid: 'e', body: '{"t":1}' }]);
  ok('再對帳一次：什麼都不用補', r2.added === 0 && r2.fresh + r2.changed + r2.gone === 0, r2);
  // 對帳的佔位
  const t0 = 1_000_000_000_000;
  ok('對帳佔位：第一次是 first', (await pool.claimCheck(t0, 3600000)) === 'first');
  ok('對帳佔位：一小時內不用再對帳', (await pool.claimCheck(t0 + 60000, 3600000)) === null);
  await pool.markDirty();
  ok('對帳佔位：被標成要盡快 → dirty', (await pool.claimCheck(t0 + 120000, 3600000)) === 'dirty');
  ok('對帳佔位：剛對完又不用了', (await pool.claimCheck(t0 + 180000, 3600000)) === null);
  ok('對帳佔位：過了一小時 → due', (await pool.claimCheck(t0 + 120000 + 3600001, 3600000)) === 'due');
}

/* ---------- 第二段：後台 ---------- */
const enc = new TextEncoder();
const WORK = '/Video/作品甲/';
const FILES = {
  '/': null, '/Video/': null,
  [WORK]: null,
  [WORK + 'tvshow.nfo']: enc.encode('<tvshow><title>作品甲</title><plot>作品甲的介紹。</plot></tvshow>'),
  [WORK + '作品甲_S01_E01.mp4']: enc.encode('ep-1'),
  [WORK + '作品甲_S01_E02.mp4']: enc.encode('ep-2'),
  [WORK + '作品甲_S01_E03.mp4']: enc.encode('ep-3'),
  [WORK + 'banner.jpg']: enc.encode('banner'),
  '/Video/單支/': null,
  '/Video/單支/山上.mp4': enc.encode('movie'),
  '/Video/單支/山上.nfo': enc.encode('<movie><title>山上的早晨</title><plot>電影的介紹。</plot></movie>'),
  '/Video/單支/海邊.mp4': enc.encode('movie-2'),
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

const dbFile = join(tmp, 'app.sqlite');
const rawDb = openD1(dbFile);
const app = createApp({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db: rawDb, adminHash: await hashPassword('管理密碼', 1000), passwordRounds: 1000 });
const SITE = 'https://video.example.com';
let cookie = '';
// 每個請求都把「回應之後才做的事」收起來，等它們做完（和 Cloudflare 的 waitUntil 一樣，只是這裡要等到）
const call = async (method, path, body) => {
  const jobs = [];
  const r = await app(new Request(SITE + path, { method, headers: { cookie, ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}) }, body: method !== 'GET' ? JSON.stringify(body ?? {}) : undefined }), (j) => jobs.push(j));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) cookie = `${k}=${v}`; }
  const text = await r.text();
  await Promise.all(jobs);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, text, data };
};
const allRows = async () => (await rawDb.prepare('SELECT seq, vid, gone, body FROM pool ORDER BY seq').all()).results;
// 舊池每支的最後一筆（上架的）和網站片庫清單（合回去的完整版）比：每一支都一模一樣、支數一樣
async function same() {
  const { data } = await fullCatalog(async (p) => (await call('GET', p)).text);
  const last = await app.pool.latest();
  const live = [...last].filter(([, x]) => !x.gone);
  const diff = data.videos.filter((v) => { const x = last.get(v.id); if (!x || x.gone) return true; const { _o, ...rest } = JSON.parse(x.body); return sorted(rest) !== sorted(v); });
  return { ok: !diff.length && live.length === data.videos.length, site: data.videos.length, pool: live.length, diff: diff.map((v) => v.id) };
}
// 「只算有關的」之後對帳：補上的要是 0
const check = async () => app.pool.reconcile('檢查');

try {
  // 準備：第一次讀片庫清單（全部上架；回應之後第一次對帳，把舊池建起來）
  let r = await call('GET', '/api/catalog.js');
  let s = await same();
  ok('第一次對帳把舊池建起來：每一支都和網站片庫清單一模一樣', s.ok && s.pool === 5, s);
  ok('記錄：第一次對帳寫了一行（片庫幾支、補了幾筆、花多久）', logs.some((l) => /\[pool\] 對帳（第一次，建舊池）：片庫 5 支.*補了 5 筆（新的 5/.test(l)), logs.filter((l) => l.includes('對帳')));
  const appendOnly = [];   // 每一步之前的舊池，最後檢查都沒被改過
  const snap = async () => appendOnly.push(await allRows());

  await call('POST', '/api/admin/login', { password: '管理密碼' });
  let st = (await call('GET', '/api/admin/state')).data;
  const epOf = (n) => st.videos.find((v) => v.path && decodeURIComponent(v.path).endsWith(`作品甲_S01_E0${n}.mp4`)).id;
  const E1 = epOf(1), E2 = epOf(2), E3 = epOf(3), M = st.videos.find((v) => v.path && decodeURIComponent(v.path).endsWith('山上.mp4')).id;
  const M2 = st.videos.find((v) => v.path && decodeURIComponent(v.path).endsWith('海邊.mp4')).id;

  // 1. 建一個作品、三集放進去（管理端改影片）
  await snap();
  const made = await call('POST', '/api/admin/series', { name: '作品甲' });
  const sid = made.data.made;
  for (const id of [E1, E2, E3]) await call('PATCH', `/api/admin/videos/${id}`, { form: 'episode', seriesId: sid });
  let c = await check();
  ok('管理端把三集放進一個作品：只算有關的就夠了（對帳補 0）', c && c.added === 0, c);
  ok('…舊池和網站一模一樣', (s = await same()).ok, s);

  // 2. 改片名
  await snap();
  await call('PATCH', `/api/admin/videos/${M}`, { title: '山上的早晨（新）' });
  let last = await app.pool.latest([M]);
  ok('改片名：舊池那一支的最後一筆是新片名', JSON.parse(last.get(M).body).title === '山上的早晨（新）');
  c = await check();
  ok('…對帳補 0', c && c.added === 0, c);

  // 3. 下架、再上架
  await snap();
  await call('PATCH', `/api/admin/videos/${M2}`, { status: 'unpublished' });
  ok('下架：舊池那一支的最後一筆是「下架了」', (await app.pool.latest([M2])).get(M2).gone === true);
  c = await check();
  ok('…對帳補 0', c && c.added === 0, c);
  await call('PATCH', `/api/admin/videos/${M2}`, { status: 'published' });
  ok('再上架：又加一筆現在的樣子', (await app.pool.latest([M2])).get(M2).gone === false);

  // 4. 作品的分類（存在作品上，三集一起變）
  await snap();
  const cat = (await call('POST', '/api/admin/categories', { name: '動畫' })).data.made;
  const before4 = (await allRows()).length;
  await call('PATCH', `/api/admin/videos/${E2}`, { categoryId: cat });
  const after4 = await allRows();
  ok('改一集的分類（整部作品共用）：三集各加一筆', after4.length - before4 === 3 && [E1, E2, E3].every((id) => after4.slice(before4).some((x) => x.vid === id)), after4.slice(before4).map((x) => x.vid));
  c = await check();
  ok('…對帳補 0', c && c.added === 0, c);

  // 5. 作品改名（每一集的片名就是作品名稱）
  await snap();
  await call('PATCH', `/api/admin/series/${sid}`, { name: '作品甲・改名' });
  last = await app.pool.latest([E1, E2, E3]);
  ok('作品改名：三集的片名都換了', last.size === 3 && [...last.values()].every((x) => JSON.parse(x.body).title === '作品甲・改名'), [...last.values()].map((x) => JSON.parse(x.body).title));
  c = await check();
  ok('…對帳補 0', c && c.added === 0, c);

  // 6. 版位、區塊開關：舊池不用動
  await snap();
  const before6 = (await allRows()).length;
  await call('PUT', '/api/admin/placements', { featured: [M], pinned: [] });
  ok('改版位：舊池一筆都沒加', (await allRows()).length === before6);

  // 7. 改標籤的名字：範圍不好說 → 交給對帳；對帳之後每一支都對
  await snap();
  await call('PATCH', `/api/admin/videos/${M}`, { tags: ['new:風景'] });
  const tag = (await call('GET', '/api/admin/state')).data.tags.find((t) => t.name === '風景').id;
  c = await check();
  ok('加標籤：只算有關的就夠了（對帳補 0）', c && c.added === 0, c);
  await call('PATCH', `/api/admin/tags/${tag}`, { name: '山景' });
  ok('改標籤名字：寫一行「交給對帳」', logs.some((l) => l.includes('改了標籤：影響的範圍不好說，交給對帳')));
  c = await check();
  ok('…對帳把用到這個標籤的那一支補上（1 筆）', c && c.added === 1 && c.changed === 1, c);
  ok('…補完舊池和網站一模一樣', (s = await same()).ok, s);

  // 8. PikPak 裡放了新的一集 → 重新讀取 → 匯入上架（最常見的情況）
  await snap();
  FILES[WORK + '作品甲_S01_E04.mp4'] = enc.encode('ep-4');
  st = (await call('GET', '/api/admin/state?rescan')).data;
  const E4 = st.videos.find((v) => v.status === 'new').id;
  ok('新的一集還沒匯入：舊池沒有它', !(await app.pool.latest([E4])).has(E4));
  await call('POST', '/api/admin/import', { ids: [E4], status: 'published' });
  last = await app.pool.latest([E4]);
  ok('匯入上架：舊池多了這一集', last.has(E4) && last.get(E4).gone === false && JSON.parse(last.get(E4).body).episode === 4);
  c = await check();
  ok('…對帳補 0', c && c.added === 0, c);

  // 9. PikPak 裡的檔案不見了（使用者最常做的：刪除）→ 重新讀取
  await snap();
  delete FILES[WORK + '作品甲_S01_E02.mp4'];
  await call('GET', '/api/admin/state?rescan');
  ok('PikPak 裡刪了一集：舊池那一集的最後一筆是「下架了」', (await app.pool.latest([E2])).get(E2).gone === true);
  c = await check();
  ok('…對帳補 0', c && c.added === 0, c);

  // 10. 管理端從清單移除一支（刪除）
  await snap();
  await call('DELETE', `/api/admin/videos/${M2}`);
  ok('從清單移除：舊池那一支的最後一筆是「下架了」', (await app.pool.latest([M2])).get(M2).gone === true);
  c = await check();
  ok('…對帳補 0', c && c.added === 0, c);
  ok('最後：舊池和網站一模一樣', (s = await same()).ok, s);

  // 整個過程：舊池只加入，每一步之前的每一筆都沒被改過、沒被刪
  const now = await allRows();
  ok('舊池只加入：每一步之前的每一筆都原封不動', appendOnly.every((b) => JSON.stringify(now.slice(0, b.length)) === JSON.stringify(b)), appendOnly.map((b) => b.length));
  ok('新池最後是空的', (await app.pool.stats()).inbox === 0);
  ok('整個過程沒有出錯的記錄', !logs.some((l) => l.includes('出錯')), logs.filter((l) => l.includes('出錯')));
} catch (e) {
  bad_++;
  origLog('✗ 出錯：', e.stack || e.message);
} finally {
  server.close();
}
console.log = origLog;
if (process.argv.includes('--logs')) logs.forEach((l) => origLog('  ' + l));
origLog(`\n${ok_} 項通過，${bad_} 項沒過`);
process.exit(bad_ ? 1 : 0);
