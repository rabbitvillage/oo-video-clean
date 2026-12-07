/*
 * 檢查掃描影片資料夾的上限與同時讀取（FR-075）：node tests/scan-folders.mjs
 * 不連 PikPak、不用網路：資料夾是假的（cfg.list 與假的 WebDAV 回應），不吃 PikPak 流量。
 * 背景：原本最多讀 60 個資料夾、一個讀完才讀下一個。作品超過 59 部之後，排在後面的整個讀不到（網站上不見），
 * 而且 60 個一個一個讀在 Cloudflare 上就常常超過背景工作的 30 秒。
 */
import assert from 'node:assert/strict';
import { scanLibrary, MAX_FOLDERS, LIST_AT_ONCE } from '../backend/pikpak.js';

let pass = 0;
const fails = [];
async function check(name, fn) {
  try { await fn(); pass++; console.log(`✓ ${name}`); }
  catch (e) { fails.push(name); console.log(`✗ ${name}\n  ${String(e.message).split('\n')[0]}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/*
 * 做一棵假的資料夾樹，形狀照 2026-12-03 正式站的 PikPak：video 底下 108 部作品（107 部加上伊藤計劃），
 * 其中一部（伊藤計劃）底下還有 3 個子資料夾、再往下 4 層的特典資料夾；另一部有「劇場版」子資料夾。共 117 個資料夾。
 */
function makeTree({ works = 107, perWork = 3 } = {}) {
  const tree = new Map();   // 資料夾位置 → 裡面的東西
  const add = (dir, items) => tree.set(dir, items);
  const file = (dir, name, k) => ({ path: dir + encodeURIComponent(name), name, dir: false, bytes: 1000 + k, modified: 1700000000000 + k * 1000 });
  const folder = (dir, name) => ({ path: dir + encodeURIComponent(name) + '/', name, dir: true, bytes: 0, modified: 0 });
  const root = '/video/';
  const top = [];
  let k = 0;
  for (let w = 1; w <= works; w++) {
    const name = `作品${String(w).padStart(3, '0')}`;
    const f = folder(root, name);
    top.push(f);
    const inside = [];
    for (let e = 1; e <= perWork; e++) {
      const v = file(f.path, `${name} S01_E${String(e).padStart(2, '0')}.mkv`, k++);
      inside.push(v, file(f.path, `${name} S01_E${String(e).padStart(2, '0')}_Thumbnail.webp`, k++));
    }
    add(f.path, inside);
  }
  add(root, top);
  // 伊藤計劃：作品資料夾裡沒有影片，三個子資料夾各一支；其中一個底下還有 CDs/Scans 與更深的資料夾（沒有影片）
  const ito = folder(root, '伊藤計劃');
  top.push(ito);
  const subs = ['ハーモニー', '虐殺器官', '屍者の帝国'].map((n) => folder(ito.path, n));
  add(ito.path, subs);
  for (const s of subs) add(s.path, [file(s.path, s.name + '.mkv', k++)]);
  const cds = folder(subs[0].path, 'CDs'), scans = folder(subs[0].path, 'Scans');
  tree.get(subs[0].path).push(cds, scans);
  const ost = folder(cds.path, '特典CD (flac)'), book = folder(scans.path, 'Booklet');
  add(cds.path, [ost]); add(scans.path, [book]); add(ost.path, []); add(book.path, []);
  // 最後一部作品底下的「劇場版」子資料夾
  const last = top[works - 1];
  const movie = folder(last.path, '劇場版');
  tree.get(last.path).push(movie);
  add(movie.path, [file(movie.path, '劇場版 1.mkv', k++), file(movie.path, '劇場版 2.mkv', k++), file(movie.path, '劇場版 3.mkv', k++)]);
  return { tree, root };
}

// 用 cfg.list 讀假的樹（和 R2 用的是同一條路）；delay 是每讀一個資料夾要等多久，fail 是讀不到的資料夾
function fakeCfg(tree, root, { delay = () => 0, fail = new Set() } = {}) {
  const stat = { calls: 0, now: 0, max: 0, order: [] };
  const cfg = {
    root,
    list: async (_, dir) => {
      stat.calls++; stat.now++; stat.max = Math.max(stat.max, stat.now); stat.order.push(dir);
      try {
        await wait(delay(dir));
        if (fail.has(dir)) throw Object.assign(new Error('list'), { status: 504 });
        if (!tree.has(dir)) throw Object.assign(new Error('list'), { status: 404 });
        return tree.get(dir).map((x) => ({ ...x }));
      } finally { stat.now--; }
    },
    open: async () => new Response('', { status: 404 }),
  };
  return { cfg, stat };
}

const countVideos = (tree) => [...tree.values()].flat().filter((x) => !x.dir && /\.mkv$/.test(x.name)).length;

await check('117 個資料夾（和正式站一樣多）全部讀完，沒有到上限', async () => {
  const { tree, root } = makeTree();
  assert.equal(tree.size, 117);
  const { cfg } = fakeCfg(tree, root);
  const out = await scanLibrary(cfg);
  assert.deepEqual(out.read, { folders: 117, missed: 0, capped: false });
  assert.equal(out.videos.length, countVideos(tree));
});

await check('原本的 60 個上限拿掉了：第 60 部以後的作品、子資料夾裡的影片都讀得到', async () => {
  const { tree, root } = makeTree();
  const { cfg } = fakeCfg(tree, root);
  const out = await scanLibrary(cfg);
  const paths = out.videos.map((v) => decodeURIComponent(v.path));
  for (const w of ['作品060', '作品061', '作品100', '作品107']) assert.ok(paths.some((p) => p.includes(`/${w}/`)), `${w} 沒讀到`);
  assert.ok(paths.some((p) => p.includes('/作品107/劇場版/')), '最後一部的劇場版子資料夾沒讀到');
  assert.equal(paths.filter((p) => p.includes('/伊藤計劃/')).length, 3, '伊藤計劃 三個子資料夾的影片');
});

await check(`同時讀資料夾：最多 ${LIST_AT_ONCE} 個，而且真的有同時讀`, async () => {
  const { tree, root } = makeTree();
  const { cfg, stat } = fakeCfg(tree, root, { delay: () => 5 });
  await scanLibrary(cfg);
  assert.equal(stat.max, LIST_AT_ONCE);
  assert.equal(stat.calls, 117, '每個資料夾只讀一次');
});

await check('快很多：每個資料夾要 40 毫秒時，117 個一個一個讀要 4.7 秒，現在要在 2 秒內', async () => {
  const { tree, root } = makeTree();
  const { cfg } = fakeCfg(tree, root, { delay: () => 40 });
  const t = Date.now();
  await scanLibrary(cfg);
  const ms = Date.now() - t;
  assert.ok(ms < 2000, `花了 ${ms} 毫秒`);
});

await check('結果和讀取快慢無關：每個資料夾隨機慢一點，影片（含順序）與圖片都和全部馬上回來時相同', async () => {
  const { tree, root } = makeTree();
  const a = await scanLibrary(fakeCfg(tree, root).cfg);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const b = await scanLibrary(fakeCfg(tree, root, { delay: () => Math.floor(rnd() * 15) }).cfg);
  assert.deepEqual(b.videos, a.videos);
  // 圖片清單用代號查，排列順序沒有意義；改之前同樣的輸入掃兩次，順序也會不同（4 支影片同時處理），所以排序後比
  const byId = (m) => [...m].sort((x, y) => x[0].localeCompare(y[0]));
  assert.deepEqual(byId(b.assets), byId(a.assets));
});

await check('一個作品資料夾讀不到：只跳過它（記成讀不到 1 個），其他照樣讀到', async () => {
  const { tree, root } = makeTree();
  const bad = '/video/' + encodeURIComponent('作品077') + '/';
  const { cfg } = fakeCfg(tree, root, { fail: new Set([bad]) });
  const out = await scanLibrary(cfg);
  assert.deepEqual(out.read, { folders: 116, missed: 1, capped: false });
  assert.equal(out.videos.length, countVideos(tree) - 3);
});

await check('影片資料夾本身讀不到：整個掃描算失敗（和原本一樣，網站繼續用上一次的結果）', async () => {
  const { tree, root } = makeTree();
  const { cfg } = fakeCfg(tree, root, { fail: new Set([root]) });
  await assert.rejects(scanLibrary(cfg), (e) => e.status === 504);
});

await check(`資料夾比上限（${MAX_FOLDERS} 個）還多：讀到上限就停，標示「到上限」`, async () => {
  const { tree, root } = makeTree({ works: MAX_FOLDERS + 20, perWork: 1 });
  const { cfg, stat } = fakeCfg(tree, root);
  const out = await scanLibrary(cfg);
  assert.equal(out.read.capped, true);
  assert.equal(out.read.folders, MAX_FOLDERS);
  assert.equal(stat.calls, MAX_FOLDERS);
});

/*
 * 走真正的 PikPak 那條路（WebDAV 的 PROPFIND），只是回應是假的：找影片資料夾（/Video 大小寫不同也認得）、解析回應、同時讀。
 */
await check('PikPak 那條路（假的 WebDAV 回應）：找得到 video 資料夾，117 個資料夾全部讀完', async () => {
  const { tree, root } = makeTree();
  const origin = 'https://dav.test';
  const xmlOf = (dir, items) => '<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">'
    + [{ path: dir, dir: true, bytes: 0, modified: 0 }, ...items].map((x) => `<d:response><d:href>${x.path.replace(/&/g, '&amp;')}</d:href><d:propstat><d:prop>`
      + `<d:resourcetype>${x.dir ? '<d:collection/>' : ''}</d:resourcetype><d:getcontentlength>${x.bytes}</d:getcontentlength>`
      + `<d:getlastmodified>${new Date(x.modified || 0).toUTCString()}</d:getlastmodified></d:prop></d:propstat></d:response>`).join('')
    + '</d:multistatus>';
  const real = globalThis.fetch;
  let now = 0, max = 0, calls = 0;
  globalThis.fetch = async (u, o = {}) => {
    const path = new URL(u).pathname;
    assert.equal(o.method, 'PROPFIND', '掃描只會列資料夾，不會讀檔案');
    calls++; now++; max = Math.max(max, now);
    try {
      await wait(3);
      if (path === '/') return new Response(xmlOf('/', [{ path: '/video/', dir: true, bytes: 0, modified: 0 }]), { status: 207 });
      if (!tree.has(path)) return new Response('', { status: 404 });
      return new Response(xmlOf(path, tree.get(path)), { status: 207 });
    } finally { now--; }
  };
  try {
    const out = await scanLibrary({ origin, auth: 'Basic dGVzdA==', root: '/Video' });
    assert.equal(out.root, root);
    assert.deepEqual(out.read, { folders: 117, missed: 0, capped: false });
    assert.equal(out.videos.length, countVideos(tree));
    assert.equal(calls, 1 + 117, '找資料夾 1 次＋每個資料夾 1 次');
    assert.ok(max > 1 && max <= LIST_AT_ONCE, `同時 ${max} 個`);
  } finally { globalThis.fetch = real; }
});

console.log(`\n${pass} 項通過，${fails.length} 項沒過`);
if (fails.length) process.exit(1);
