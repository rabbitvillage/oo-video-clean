/*
 * PikPak 增量掃描：記下每個資料夾的狀態，沒變的不重讀（FR-076）
 * ------------------------------------------------------------
 * 為什麼：以前每一輪背景掃描都把每個資料夾重讀一次。FR-075 之後 117 個資料夾要 10.7 秒，
 * 資料夾到約 300 個就會超過 Cloudflare 背景工作的 30 秒，掃描結果存不進去（計畫：Docs/plan/PikPak增量掃描-狀態記錄-計畫-2026-12-03.md）。
 *
 * 狀態記錄：資料庫的 scan_folders 表，一個資料夾一列
 *   path     資料夾位置（伺服器給的編碼，斜線結尾）
 *   seen     上次讀它時，上一層列出它寫的修改時間（毫秒）。和現在上一層寫的不同，就優先重讀
 *   sig      裡面的檔案清單的指紋（名字、大小、修改時間；子資料夾只看名字）。指紋一樣＝內容沒變，不用重算片庫
 *   kids     裡面的子資料夾與它們的修改時間 [[位置, 時間], …]（排順序、找新的資料夾用，不用解開整份清單）
 *   items    裡面的東西（壓縮過，backend/pack.js），重算片庫時才讀
 *   checked  上次讀成功的時間（毫秒）
 * meta 的 scan_root 是影片資料夾的位置，scan_ready 是「狀態記錄完整過一次」。這張表有自己的結構編號（meta 的 scan_schema），
 * 和 backend/schema.js 那一套分開（和 backend/stats.js、guard.js 一樣），移植到別的版本不會撞號。
 *
 * 一輪背景掃描（stepScan 的 'step'）：
 *   1. 讀影片資料夾本身（每一輪都讀：新放的作品、被移走的作品、作品資料夾的時間變了，都從這裡看出來）
 *   2. 新出現的資料夾、上一層寫的時間變了的資料夾，優先讀
 *   3. 再從最久沒讀的開始輪流補查，每輪最多 STEP.roll 個
 *   4. 過了 STEP.budget 就不再開始讀新的；最晚 STEP.hard 全部結束（每個資料夾的等待時間跟著縮短）
 *   5. 讀不到的資料夾沿用上一次的內容（不會讓整部作品這一輪在網站上不見）
 * PikPak 的資料夾修改時間不可靠（2026-12-03 查過：108 個作品資料夾有 11 個沒跟著裡面的檔案變），
 * 所以只拿來決定誰先讀；第 3 步保證每個資料夾都會輪到。
 * 管理端「重新讀取 PikPak」是 'all'（每個都重讀、不限時間），「重新讀取這部作品」是 'dirs'（只重讀那幾個資料夾與底下的）。
 */
import { listFolder, findRoot, dirPath, LIST_AT_ONCE, MAX_FOLDERS } from './pikpak.js';
import { pack, unpack } from './pack.js';

export const STEP = {
  budget: 12000,   // 背景掃描開始讀新資料夾的時間上限（毫秒）。過了就不再開始讀新的
  hard: 20000,     // 讀資料夾最晚這時候全部結束；之後還要重算、存，合計在 Cloudflare 背景工作的 30 秒內
  roll: 20,        // 每一輪最多輪流補查幾個（最久沒讀的先）。新出現的、時間變了的不算在內
};

const MIGRATIONS = [
  // 第 1 組（2026-12-03，FR-076）
  [
    `CREATE TABLE IF NOT EXISTS scan_folders (
      path TEXT PRIMARY KEY,
      seen INTEGER NOT NULL DEFAULT 0,
      sig TEXT NOT NULL,
      kids TEXT NOT NULL,
      items TEXT NOT NULL,
      checked INTEGER NOT NULL
    )`,
  ],
];

const chunks = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const marks = (n) => Array.from({ length: n }, () => '?').join(', ');

// 檔案清單的指紋：照位置排好再算，伺服器回傳的順序不同也一樣。子資料夾只看位置（它的時間另外記在 kids，不算內容變了）
export async function sigOf(items) {
  const rows = items.map((it) => (it.dir ? [dirPath(it.path), 1] : [it.path, 0, it.bytes || 0, it.modified || 0]))
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows)));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}
const kidsOfItems = (items) => items.filter((it) => it.dir).map((it) => [dirPath(it.path), it.modified || 0]);
const sameKids = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 資料庫裡的狀態記錄。store：backend/store.js（先讓它把 meta 表建好）
export function makeScanState({ db, store }) {
  const q = (sql, ...a) => db.prepare(sql).bind(...a);
  let ready = null;
  const init = () => (ready ||= (async () => {
    if (store) await store.init();
    const row = await q("SELECT value FROM meta WHERE key = 'scan_schema'").first();
    for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
      await db.batch([...MIGRATIONS[v].map((sql) => db.prepare(sql)),
        q("INSERT INTO meta (key, value) VALUES ('scan_schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(v + 1))]);
    }
  })().catch((e) => { ready = null; throw e; }));

  return {
    init,
    // 每個資料夾的狀態（不含檔案清單），影片資料夾的位置，狀態記錄有沒有完整過
    async index() {
      await init();
      const [rows, meta] = (await db.batch([
        q('SELECT path, seen, sig, kids, checked FROM scan_folders'),
        q("SELECT key, value FROM meta WHERE key IN ('scan_root', 'scan_ready')"),
      ])).map((r) => r.results || []);
      const m = Object.fromEntries(meta.map((r) => [r.key, r.value]));
      const map = new Map();
      for (const r of rows) {
        let kids = [];
        try { kids = JSON.parse(r.kids); } catch { /* 壞了就當成沒有子資料夾，下一次讀它時補 */ }
        map.set(r.path, { seen: Number(r.seen) || 0, sig: r.sig, kids, checked: Number(r.checked) || 0 });
      }
      return { root: m.scan_root || null, ready: m.scan_ready === '1', rows: map };
    },
    // 幾個資料夾的檔案清單（重算片庫用）。回傳 位置 → 清單；解不開的那一個當成沒有
    async items(paths) {
      await init();
      const out = new Map();
      const parts = chunks(paths, 90);
      if (!parts.length) return out;
      const res = await db.batch(parts.map((p) => q(`SELECT path, items FROM scan_folders WHERE path IN (${marks(p.length)})`, ...p)));
      for (const r of res) {
        for (const row of r.results || []) {
          try { out.set(row.path, JSON.parse(await unpack(row.items))); } catch { /* 下一輪重讀這個資料夾就好了 */ }
        }
      }
      return out;
    },
    // 寫回這一輪的結果：put 新的或內容變了的、touch 內容沒變（只更新讀的時間；時間或子資料夾變了的順便更新）、drop 不見了的
    async write({ put = [], touch = [], drop = [], root, ready: done, at }) {
      await init();
      const list = [];
      for (const p of chunks(drop, 90)) list.push(q(`DELETE FROM scan_folders WHERE path IN (${marks(p.length)})`, ...p));
      const rows = await Promise.all(put.map(async (r) => [r.path, r.seen, r.sig, JSON.stringify(r.kids), await pack(JSON.stringify(r.items)), at]));
      for (const p of chunks(rows, 16)) {
        list.push(q(`INSERT INTO scan_folders (path, seen, sig, kids, items, checked) VALUES ${p.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}
          ON CONFLICT(path) DO UPDATE SET seen = excluded.seen, sig = excluded.sig, kids = excluded.kids, items = excluded.items, checked = excluded.checked`, ...p.flat()));
      }
      for (const p of chunks(touch.filter((t) => !t.update).map((t) => t.path), 90)) list.push(q(`UPDATE scan_folders SET checked = ? WHERE path IN (${marks(p.length)})`, at, ...p));
      for (const t of touch.filter((x) => x.update)) list.push(q('UPDATE scan_folders SET checked = ?, seen = ?, kids = ? WHERE path = ?', at, t.seen, JSON.stringify(t.kids), t.path));
      const put1 = (key, value) => q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
      list.push(put1('scan_root', root), put1('scan_ready', done ? '1' : '0'));
      await db.batch(list);
    },
  };
}

/*
 * 一輪增量掃描。mode：
 *   'step'  背景（以及管理端打開時清單超過一分鐘）：照上面 1～5 步，時間到就停
 *   'all'   每個資料夾都重讀（管理端「重新讀取 PikPak」），不限時間；也重新找一次影片資料夾
 *   'dirs'  只重讀 dirs 這幾個資料夾與它們底下的（管理端「重新讀取這部作品」），不限時間
 * 回傳：
 *   root      影片資料夾的位置
 *   changed   狀態記錄有沒有變（有資料夾新增、不見或內容變了）：有變才要重算片庫
 *   complete  每個找得到的資料夾都有內容（這一輪讀到的，或狀態記錄裡上一次的）
 *   ready     狀態記錄完整過一次（剛上架、第一次建的時候還沒）
 *   stats     記錄用的數字
 *   folders() 全部資料夾的內容（一層一層的順序，和 readFolders 相同），重算片庫用
 * 影片資料夾本身讀不到就丟出錯誤（這一輪算失敗，網站繼續用上一次的結果，和以前一樣）。
 */
export async function stepScan({ cfg, state, mode = 'step', dirs = [], clock = Date.now, limits = STEP, list = listFolder, locate = findRoot }) {
  const t0 = clock();
  const idx = await state.index();
  let root = mode === 'all' || !idx.root ? await locate(cfg) : idx.root;
  const fresh = new Map();   // 這一輪讀到的：位置 → { items, kids, seen }
  const tried = new Set(), failed = new Set();
  const counts = { root: 0, forced: 0, added: 0, moved: 0, rolled: 0 };
  const only = (dirs || []).map(dirPath);
  const forced = (p) => mode === 'all' || only.some((d) => p.startsWith(d));
  const known = (p) => fresh.has(p) || idx.rows.has(p);
  const kidsOf = (p) => (fresh.has(p) ? fresh.get(p).kids : idx.rows.get(p)?.kids) || [];

  // 從影片資料夾往下找得到的每一個資料夾（一層一層的順序）。reported：上一層列出它時寫的修改時間
  let capped = false;
  function reach() {
    const out = [], seen = new Set([root]), queue = [{ path: root, reported: 0 }];
    for (let i = 0; i < queue.length; i++) {
      if (out.length >= MAX_FOLDERS) { capped = true; break; }
      const f = queue[i];
      out.push(f);
      if (!known(f.path)) continue;
      for (const [k, m] of kidsOf(f.path)) if (!seen.has(k)) { seen.add(k); queue.push({ path: k, reported: m }); }
    }
    return out;
  }

  // 下一個要讀的：指定要重讀的 → 新出現的 → 上一層寫的時間變了的 → 最久沒讀的（每輪最多 limits.roll 個）
  function pick() {
    let best = null;
    for (const f of reach()) {
      if (tried.has(f.path)) continue;
      const row = idx.rows.get(f.path);
      let rank;
      if (forced(f.path)) rank = 1;
      else if (mode === 'dirs') continue;
      else if (!row) rank = 2;
      else if (f.reported !== row.seen) rank = 3;
      else if (counts.rolled < limits.roll) rank = 4;
      else continue;
      const age = rank === 4 ? row.checked : 0;
      if (!best || rank < best.rank || (rank === best.rank && age < best.age)) best = { ...f, rank, age };
    }
    if (best) { tried.add(best.path); counts[['', 'forced', 'added', 'moved', 'rolled'][best.rank]]++; }
    return best;
  }

  async function readOne(f) {
    const timeout = mode === 'step' ? Math.max(1000, Math.min(20000, t0 + limits.hard - clock())) : 20000;
    const items = await list(cfg, f.path, { timeout });
    fresh.set(f.path, { items, kids: kidsOfItems(items), seen: f.reported });
  }

  // 1. 影片資料夾本身（'dirs' 不用）。記著的位置讀不到（被改名或搬走）就重新找一次
  if (mode !== 'dirs') {
    tried.add(root);
    counts.root = 1;
    try {
      await readOne({ path: root, reported: 0 });
    } catch (e) {
      if (mode !== 'step' || e.status !== 404) throw e;
      root = await locate(cfg);
      tried.add(root);
      await readOne({ path: root, reported: 0 });
    }
  }

  // 2～4. 同時讀 LIST_AT_ONCE 個；沒有可讀的但還有人在讀，就等它讀完（它可能帶出新的子資料夾）
  let busy = 0, waiters = [];
  const late = () => mode === 'step' && clock() - t0 > limits.budget;
  async function lane() {
    for (;;) {
      if (late()) return;
      const f = pick();
      if (!f) {
        if (!busy) return;
        await new Promise((r) => waiters.push(r));
        continue;
      }
      busy++;
      try { await readOne(f); } catch { failed.add(f.path); } finally {
        busy--;
        const w = waiters; waiters = []; w.forEach((r) => r());
      }
    }
  }
  await Promise.all(Array.from({ length: LIST_AT_ONCE }, lane));

  // 5. 寫回：內容變了的整列寫回，沒變的只記讀的時間；找不到的（被刪掉或移走）刪掉
  const reached = reach();
  const reachSet = new Set(reached.map((f) => f.path));
  const put = [], touch = [], drop = [];
  for (const [p, f] of fresh) {
    if (!reachSet.has(p)) continue;
    const sig = await sigOf(f.items);
    const row = idx.rows.get(p);
    if (!row || row.sig !== sig) put.push({ path: p, seen: f.seen, sig, kids: f.kids, items: f.items });
    else touch.push({ path: p, seen: f.seen, kids: f.kids, update: f.seen !== row.seen || !sameKids(f.kids, row.kids) });
  }
  for (const p of idx.rows.keys()) if (!reachSet.has(p)) drop.push(p);
  const complete = reached.every((f) => known(f.path));
  const changed = put.length > 0 || drop.length > 0 || root !== idx.root;
  const ready = idx.ready || complete;
  await state.write({ put, touch, drop, root, ready, at: clock() });

  return {
    root, changed, complete, ready,
    stats: { mode, listed: fresh.size + failed.size, ...counts, missed: failed.size, changedFolders: put.length, removed: drop.length, total: reached.length, capped, ms: clock() - t0 },
    async folders() {
      const need = reached.map((f) => f.path).filter((p) => !fresh.has(p) && idx.rows.has(p));
      const got = await state.items(need);
      const out = new Map();
      for (const f of reached) {
        const items = fresh.has(f.path) ? fresh.get(f.path).items : got.get(f.path);
        if (items) out.set(f.path, items);
      }
      return out;
    },
  };
}
