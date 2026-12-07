/*
 * 檢查增量掃描（FR-076）：node tests/scan-state.mjs
 * 不連 PikPak、不用網路：資料夾是假的，資料庫是暫時的 SQLite。不吃 PikPak 流量。
 * 第一段直接檢查 backend/scan-state.js 的一輪（讀哪些、時間到停、沒變不重算）；
 * 第二段經過整個後台（backend/app.js）：片庫清單、管理端「重新讀取 PikPak」與「重新讀取這部作品」。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openD1 } from '../backend/sqlite-d1.js';
import { makeStore } from '../backend/store.js';
import { makeScanState, stepScan, sigOf, STEP } from '../backend/scan-state.js';
import { scanLibrary, buildLibrary, LIST_AT_ONCE } from '../backend/pikpak.js';
import { createApp } from '../backend/app.js';

let pass = 0;
const fails = [];
async function check(name, fn) {
  try { await fn(); pass++; console.log(`✓ ${name}`); }
  catch (e) { fails.push(name); console.log(`✗ ${name}\n  ${String(e.stack || e.message).split('\n').slice(0, 2).join(' ')}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'oo-scan-state-'));
let dbNo = 0;
const freshDb = () => openD1(join(tmp, `t${++dbNo}.sqlite`));
const quiet = async (fn) => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };

/*
 * 假的 PikPak：一棵可以改的資料夾樹。路徑都用伺服器的編碼（encodeURIComponent）。
 * 資料夾自己的修改時間存在 time；touch(dir) 才會改（模擬 PikPak 的資料夾時間有時候會跟著變、有時候不會）
 */
function fakeDrive({ works = 30, perWork = 3 } = {}) {
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const tree = new Map();    // 資料夾 → Map(名字 → { dir, bytes, modified })
  const time = new Map();    // 資料夾 → 修改時間
  let clock = 1700000000000;
  const tick = () => (clock += 1000);
  const mkdir = (parent, name) => {
    const dir = parent + enc(name) + '/';
    tree.set(dir, new Map()); time.set(dir, tick());
    if (parent) tree.get(parent).set(name, { dir: true });
    return dir;
  };
  const put = (dir, name, bytes = 100) => tree.get(dir).set(name, { dir: false, bytes, modified: tick() });
  const root = '/video/';
  tree.set(root, new Map()); time.set(root, tick());
  const workDirs = [];
  for (let w = 1; w <= works; w++) {
    const name = `作品${String(w).padStart(3, '0')}`;
    const dir = mkdir(root, name);
    workDirs.push(dir);
    for (let e = 1; e <= perWork; e++) put(dir, `${name}_S01_E${String(e).padStart(2, '0')}.mkv`);
  }
  const stat = { calls: 0, paths: [], now: 0, max: 0 };
  const drive = {
    root, tree, time, workDirs, stat, enc,
    mkdir, put, touch: (dir) => time.set(dir, tick()),
    remove(parent, name) {
      const dir = parent + enc(name) + '/';
      tree.get(parent).delete(name);
      for (const k of [...tree.keys()]) if (k.startsWith(dir)) { tree.delete(k); time.delete(k); }
    },
    fail: new Set(), delay: 0,
    reset() { stat.calls = 0; stat.paths = []; stat.max = 0; },
    // 和 backend/pikpak.js 的 listFolder 回傳一樣的樣子
    async list(_, path, { timeout = 20000 } = {}) {
      stat.calls++; stat.paths.push(path); stat.now++; stat.max = Math.max(stat.max, stat.now);
      try {
        const d = typeof drive.delay === 'function' ? drive.delay(path) : drive.delay;
        if (d) await Promise.race([wait(d), wait(timeout).then(() => { throw Object.assign(new Error('TimeoutError'), { name: 'TimeoutError' }); })]);
        if (drive.fail.has(path)) throw Object.assign(new Error('list'), { status: 504 });
        const box = tree.get(path);
        if (!box) throw Object.assign(new Error('list'), { status: 404 });
        return [...box].map(([name, x]) => (x.dir
          ? { path: path + enc(name) + '/', name, dir: true, bytes: 0, modified: time.get(path + enc(name) + '/') }
          : { path: path + enc(name), name, dir: false, bytes: x.bytes, modified: x.modified }));
      } finally { stat.now--; }
    },
  };
  return drive;
}

async function setup(opts) {
  const db = freshDb();
  const store = makeStore(db);
  const state = makeScanState({ db, store });
  const drive = fakeDrive(opts);
  const cfg = { root: '/Video', list: (c, p, o) => drive.list(c, p, o), open: async () => new Response('', { status: 404 }) };
  const step = (extra = {}) => stepScan({ cfg, state, list: drive.list, locate: async () => drive.root, ...extra });
  const libOf = async (r) => buildLibrary(cfg, r.root, await r.folders());
  return { db, store, state, drive, cfg, step, libOf };
}
const paths = (lib) => lib.videos.map((v) => decodeURIComponent(v.path)).sort();

/* ---------- 第一段：一輪增量掃描 ---------- */

await check('第一次（狀態記錄是空的）：每個資料夾都讀，記錄完整，算出來的片庫和每個都重讀的做法完全相同', async () => {
  const { drive, step, libOf, cfg } = await setup({ works: 30 });
  const r = await step();
  assert.equal(r.ready, true); assert.equal(r.complete, true); assert.equal(r.changed, true);
  assert.equal(r.stats.listed, 31);
  const a = await libOf(r);
  const b = await scanLibrary({ ...cfg, root: drive.root });
  assert.deepEqual(a.videos, b.videos);
  assert.equal(a.videos.length, 90);
});

await check(`沒有變：只讀影片資料夾＋輪流 ${STEP.roll} 個，回報「沒變」，不用重算`, async () => {
  const { drive, step } = await setup({ works: 30 });
  await step();
  drive.reset();
  const r = await step();
  assert.equal(r.changed, false);
  assert.equal(drive.stat.calls, 1 + STEP.roll);
  assert.equal(r.stats.rolled, STEP.roll);
});

await check('輪流：每一輪讀最久沒讀的，30 個作品兩輪就全部重讀過一遍', async () => {
  const { drive, step } = await setup({ works: 30 });
  await step();
  const seen = new Set();
  for (let i = 0; i < 2; i++) { drive.reset(); await step(); drive.stat.paths.forEach((p) => seen.add(p)); }
  for (const d of drive.workDirs) assert.ok(seen.has(d), decodeURIComponent(d) + ' 沒輪到');
});

await check('新放一部作品：下一輪就讀到、片庫多出來（最上層每一輪都讀）', async () => {
  const { drive, step, libOf } = await setup({ works: 30 });
  await step();
  const dir = drive.mkdir(drive.root, '新作品');
  drive.put(dir, '新作品_S01_E01.mkv'); drive.put(dir, '新作品_S01_E02.mkv');
  drive.touch(drive.root);
  const r = await step();
  assert.equal(r.changed, true);
  assert.equal(r.stats.added, 1);
  assert.equal((await libOf(r)).videos.length, 92);
});

await check('作品資料夾裡多一集、資料夾時間有變：下一輪優先讀到', async () => {
  const { drive, step, libOf } = await setup({ works: 50 });
  await step();
  const dir = drive.workDirs[44];
  drive.put(dir, '作品045_S01_E04.mkv'); drive.touch(dir);
  const r = await step();
  assert.equal(r.stats.moved, 1);
  assert.equal(r.changed, true);
  assert.ok(paths(await libOf(r)).some((p) => p.endsWith('作品045_S01_E04.mkv')));
});

await check('多一集但 PikPak 的資料夾時間沒變（真的會這樣）：最晚輪一圈也會讀到', async () => {
  const { drive, step, libOf } = await setup({ works: 50 });
  await step();
  const dir = drive.workDirs[10];
  drive.put(dir, '作品011_S01_E04.mkv');   // 不 touch
  let found = false;
  for (let i = 0; i < Math.ceil(50 / STEP.roll) && !found; i++) {
    const r = await step();
    if (r.changed) found = paths(await libOf(r)).some((p) => p.endsWith('作品011_S01_E04.mkv'));
  }
  assert.ok(found, `${Math.ceil(50 / STEP.roll)} 輪內沒讀到`);
});

await check('作品被刪掉或移走：狀態記錄刪掉、片庫少掉；改名就是一個新的加一個不見', async () => {
  const { drive, step, libOf, db } = await setup({ works: 10 });
  await step();
  drive.remove(drive.root, '作品003');
  let r = await step();
  assert.equal(r.changed, true); assert.equal(r.stats.removed, 1);
  assert.equal((await libOf(r)).videos.length, 27);
  // 改名：作品004 → 作品004改
  const box = drive.tree.get(drive.workDirs[3]);
  drive.remove(drive.root, '作品004');
  const dir = drive.mkdir(drive.root, '作品004改');
  for (const [name] of box) drive.put(dir, name);
  r = await step();
  assert.equal(r.stats.added, 1); assert.equal(r.stats.removed, 1);
  assert.equal((await libOf(r)).videos.length, 27);
  const rows = (await db.prepare('SELECT COUNT(*) AS n FROM scan_folders').first()).n;
  assert.equal(rows, 1 + 9);
});

await check('某個資料夾這一輪讀不到：沿用上一次的內容，影片不會不見', async () => {
  const { drive, step, libOf } = await setup({ works: 10 });
  await step();
  drive.fail.add(drive.workDirs[2]);
  drive.touch(drive.workDirs[2]);   // 讓它一定排到
  const r = await step();
  assert.equal(r.stats.missed, 1);
  assert.equal((await libOf(r)).videos.length, 30);
});

await check('影片資料夾本身讀不到：這一輪算失敗（網站繼續用上一次的結果）', async () => {
  const { drive, step } = await setup({ works: 5 });
  await step();
  drive.fail.add(drive.root);
  await assert.rejects(step(), (e) => e.status === 504);
});

await check('時間預算：資料夾很慢時，過了預算就不再開始讀新的，最晚在 hard 之前結束；下一輪接著讀，讀完才算「完整」', async () => {
  const { drive, step } = await setup({ works: 120 });
  drive.delay = 40;
  const limits = { budget: 150, hard: 400, roll: 20 };
  const t = Date.now();
  const r1 = await step({ limits });
  const ms = Date.now() - t;
  assert.ok(ms < 400 + 150, `花了 ${ms} 毫秒`);
  assert.equal(r1.ready, false, '第一輪讀不完，不能算完整');
  assert.ok(r1.stats.listed < 121);
  let r = r1;
  for (let i = 0; i < 20 && !r.ready; i++) r = await step({ limits });
  assert.equal(r.ready, true);
  assert.equal(r.complete, true);
});

await check(`同時讀：最多 ${LIST_AT_ONCE} 個`, async () => {
  const { drive, step } = await setup({ works: 40 });
  drive.delay = 5;
  await step();
  assert.equal(drive.stat.max, LIST_AT_ONCE);
});

await check('資料很多也一樣快：600 部作品，沒變的一輪只讀 1＋20 個', async () => {
  const { drive, step } = await setup({ works: 600, perWork: 1 });
  await step({ limits: { ...STEP, budget: 60000, hard: 120000 } });   // 第一次建（不限時間）
  drive.reset();
  drive.delay = 20;
  const t = Date.now();
  const r = await step();
  assert.equal(r.changed, false);
  assert.equal(drive.stat.calls, 21);
  assert.ok(Date.now() - t < 1000, `花了 ${Date.now() - t} 毫秒`);
});

await check("'all'：每個資料夾都重讀；'dirs'：只重讀指定的資料夾與底下的，不讀影片資料夾", async () => {
  const { drive, step, libOf } = await setup({ works: 30 });
  await step();
  drive.reset();
  await step({ mode: 'all' });
  assert.equal(drive.stat.calls, 31);
  // 作品007 底下多一個季資料夾（作品資料夾的時間沒變）
  const season = drive.mkdir(drive.workDirs[6], 'S2');
  drive.put(season, '作品007_S02_E01.mkv');
  drive.reset();
  const r = await step({ mode: 'dirs', dirs: [drive.workDirs[6]] });
  assert.deepEqual(drive.stat.paths.sort(), [drive.workDirs[6], season].sort());
  assert.equal(r.changed, true);
  assert.ok(paths(await libOf(r)).some((p) => p.endsWith('S2/作品007_S02_E01.mkv')));
});

await check('記著的影片資料夾不見了（被改名）：重新找一次', async () => {
  const { drive, state, cfg } = await setup({ works: 3 });
  await stepScan({ cfg, state, list: drive.list, locate: async () => drive.root });
  // 把整棵樹搬到 /Video2/
  const moved = new Map([...drive.tree].map(([k, v]) => [k.replace(/^\/video\//, '/Video2/'), v]));
  drive.tree.clear(); for (const [k, v] of moved) drive.tree.set(k, v);
  for (const [k, v] of [...drive.time]) { drive.time.delete(k); drive.time.set(k.replace(/^\/video\//, '/Video2/'), v); }
  const r = await stepScan({ cfg, state, list: drive.list, locate: async () => '/Video2/' });
  assert.equal(r.root, '/Video2/');
  assert.equal(r.changed, true);
});

await check('檔案清單的指紋：順序不同一樣；大小或時間不同就不一樣；子資料夾的時間不算', async () => {
  const a = [{ path: '/v/a.mkv', bytes: 1, modified: 1 }, { path: '/v/b/', dir: true, modified: 5 }];
  assert.equal(await sigOf(a), await sigOf([a[1], a[0]]));
  assert.notEqual(await sigOf(a), await sigOf([{ ...a[0], bytes: 2 }, a[1]]));
  assert.notEqual(await sigOf(a), await sigOf([{ ...a[0], modified: 2 }, a[1]]));
  assert.equal(await sigOf(a), await sigOf([a[0], { ...a[1], modified: 9 }]));
});

/* ---------- 第二段：經過整個後台 ---------- */

// 把假的 PikPak 接到後台用的 WebDAV（PROPFIND）上
function davFetch(drive, origin) {
  const real = globalThis.fetch;
  const xml = (dir, items) => '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">'
    + [{ path: dir, dir: true, bytes: 0, modified: 0 }, ...items].map((x) => `<d:response><d:href>${x.path.replace(/&/g, '&amp;')}</d:href><d:propstat><d:prop>`
      + `<d:resourcetype>${x.dir ? '<d:collection/>' : ''}</d:resourcetype><d:getcontentlength>${x.bytes || 0}</d:getcontentlength>`
      + `<d:getlastmodified>${new Date(x.modified || 0).toUTCString()}</d:getlastmodified></d:prop></d:propstat></d:response>`).join('') + '</d:multistatus>';
  globalThis.fetch = async (u, o = {}) => {
    const url = new URL(typeof u === 'string' ? u : u.url);
    if (url.origin !== origin) return real(u, o);
    if (o.method !== 'PROPFIND') return new Response('', { status: 404 });
    const path = url.pathname;
    if (path === '/') return new Response(xml('/', [{ path: drive.root, dir: true, modified: drive.time.get(drive.root) }]), { status: 207 });
    try { return new Response(xml(path, await drive.list(null, path)), { status: 207 }); } catch (e) { return new Response('', { status: e.status || 500 }); }
  };
  return () => { globalThis.fetch = real; };
}

await check('整個後台：第一次打開網站，片庫清單有全部影片；狀態記錄建好了', async () => {
  const drive = fakeDrive({ works: 25 });
  const origin = 'https://dav.test';
  const restore = davFetch(drive, origin);
  try {
    const db = freshDb();
    const app = createApp({ origin, auth: 'Basic dGVzdA==', root: '/Video', mode: 'redirect', db, adminOpen: true });
    const res = await quiet(() => app(new Request('https://site.test/api/admin/state')));
    const s = await res.json();
    assert.equal(s.videos.length, 75, JSON.stringify(s.error || ''));
    const n = (await db.prepare('SELECT COUNT(*) AS n FROM scan_folders').first()).n;
    assert.equal(n, 26);
  } finally { restore(); }
});

await check('整個後台：清單舊了、PikPak 沒變 → 背景那一輪不重存整份片庫，只更新讀取時間', async () => {
  const drive = fakeDrive({ works: 25 });
  const origin = 'https://dav.test';
  const restore = davFetch(drive, origin);
  try {
    const db = freshDb();
    const app = createApp({ origin, auth: 'Basic dGVzdA==', root: '/Video', mode: 'redirect', db, adminOpen: true });
    await quiet(() => app(new Request('https://site.test/api/admin/state')));
    const before = await db.prepare("SELECT value FROM meta WHERE key = 'scan'").first();
    // 把掃描時間撥回兩分鐘前，讓網站的片庫清單覺得舊了（在背景更新）
    const old = Date.now() - 120000;
    await db.prepare("UPDATE meta SET value = ? WHERE key = 'scan_at'").bind(String(old)).run();
    const jobs = [];
    const app2 = createApp({ origin, auth: 'Basic dGVzdA==', root: '/Video', mode: 'redirect', db, adminOpen: true });
    await quiet(async () => {
      const res = await app2(new Request('https://site.test/api/catalog.js'), (p) => jobs.push(p));
      await res.text();
      await Promise.all(jobs);
    });
    const after = await db.prepare("SELECT value FROM meta WHERE key = 'scan'").first();
    const at = Number((await db.prepare("SELECT value FROM meta WHERE key = 'scan_at'").first()).value);
    assert.ok(jobs.length >= 1, '沒有背景更新');
    assert.equal(after.value, before.value, '整份片庫被重存了');
    assert.ok(at > old + 60000, '讀取時間沒有更新');
  } finally { restore(); }
});

await check('整個後台：管理端「重新讀取這部作品」只讀那部作品的資料夾，新的一集馬上出現', async () => {
  const drive = fakeDrive({ works: 25 });
  const origin = 'https://dav.test';
  const restore = davFetch(drive, origin);
  try {
    const db = freshDb();
    const app = createApp({ origin, auth: 'Basic dGVzdA==', root: '/Video', mode: 'redirect', db, adminOpen: true });
    const s0 = await (await quiet(() => app(new Request('https://site.test/api/admin/state')))).json();
    const dir = drive.workDirs[20];
    drive.put(dir, '作品021_S01_E04.mkv');   // 資料夾時間不變
    const ids = s0.videos.filter((v) => decodeURIComponent(v.path || '').includes('/作品021/')).map((v) => v.id);
    assert.equal(ids.length, 3, '找不到作品021 的影片代號（管理端資料裡要有 path）');
    drive.reset();
    const res = await quiet(() => app(new Request('https://site.test/api/admin/rescan-work', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) })));
    assert.equal(res.status, 200);
    const s1 = await res.json();
    assert.deepEqual(drive.stat.paths, [dir]);
    assert.equal(s1.videos.length, 76);
    assert.ok(s1.videos.some((v) => v.status === 'new'), '新的一集要出現在「從 PikPak 匯入」');
  } finally { restore(); }
});

await check('整個後台：「重新讀取這部作品」給了不認得的代號 → 說清楚，不讀 PikPak', async () => {
  const drive = fakeDrive({ works: 3 });
  const origin = 'https://dav.test';
  const restore = davFetch(drive, origin);
  try {
    const app = createApp({ origin, auth: 'Basic dGVzdA==', root: '/Video', mode: 'redirect', db: freshDb(), adminOpen: true });
    await quiet(() => app(new Request('https://site.test/api/admin/state')));
    drive.reset();
    const res = await app(new Request('https://site.test/api/admin/rescan-work', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: ['000000000000'] }) }));
    assert.equal(res.status, 400);
    assert.equal(drive.stat.calls, 0);
  } finally { restore(); }
});

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} 項通過，${fails.length} 項沒過`);
if (fails.length) process.exit(1);
