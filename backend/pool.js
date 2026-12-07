/*
 * 片庫的「舊池」與「新池」（FR-079，計畫：Docs/plan/片庫舊池新池-只加入的增量更新-計畫-2026-12-03.md）
 * ------------------------------------------------------------
 * 使用者（2026-12-03）：「舊的池子裏頭會一直持續新增東西進去。新池只是一個暫存區，用來區分跟新版的舊池的資料落差。
 *   …只更新新池，不會去更新舊池，只有加入的動作。我們的新池會一直保持着淨空的狀態，就是導入完就刪乾淨。」
 *
 *   舊池（pool）：每一筆是「某一支影片在某個時間的公開資料」（網站片庫清單裡那一支的樣子，加上排序用的時間）。
 *     只加入：沒有修改、沒有刪除。同一支影片以最後加入的那一筆為準。下架、檔案不見、從清單移除，也是加一筆「下架了」（gone）。
 *   新池（pool_inbox）：這一次有變動、要比對的那幾支。導入：和舊池裡同一支的最後一筆比，不一樣的加進舊池，同一步清空新池。
 *     導入是同一次資料庫交易：要嘛全部成功，要嘛全部不算（新池原樣留著，下次再導入），不會只導一半。
 *
 * 第 1 步（FR-079）網站還照用 FR-078 的片庫清單；這裡只把舊池建起來、每次變動走新池導入、定時對帳（見 backend/app.js）。
 * 這個檔只管兩張表的讀寫與「管理端改了什麼 → 哪幾支要重算」的對照，不碰 PikPak、不碰網站。
 */

// 舊池裡每一筆的格式。改了「一筆裡放什麼」就加 1：舊格式的那幾筆會被當成「不一樣」，下一次對帳照新格式各加一筆
export const POOL_FORMAT = 1;

const SCHEMA = [
  // seq：加入的順序（只會變大）。vid：影片代號。gone：1 = 這一筆是「下架了」。body：公開資料（JSON 字串），下架的是空的
  `CREATE TABLE IF NOT EXISTS pool (seq INTEGER PRIMARY KEY AUTOINCREMENT, vid TEXT NOT NULL, fmt INTEGER NOT NULL, at INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS pool_vid ON pool (vid, seq)`,
  // 新池：同一支影片只放最新的一份（後放的蓋掉先放的，還沒導入前都只是暫存）
  `CREATE TABLE IF NOT EXISTS pool_inbox (vid TEXT PRIMARY KEY, at INTEGER NOT NULL, gone INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL DEFAULT '')`,
];
const SCHEMA_V = '1';

/*
 * db：Cloudflare D1（這台電腦是 backend/sqlite-d1.js，用法一樣）
 * 回傳：
 *   put(records)   records：[{ vid, body }（現在的樣子） 或 { vid, gone: true }（下架了）]。放進新池、導入，回傳舊池多了幾筆
 *   importInbox()  只導入（新池裡有上一次沒導完的也一起）。回傳舊池多了幾筆
 *   latest(ids?)   每支影片的最後一筆：Map 代號 → { gone, body, fmt }。不給 ids 就是全部
 *   sync(records)  對帳：records 是「現在全部已上架的」。舊池裡不一樣的、新的放進新池，舊池裡有、現在沒有的放「下架了」，導入。
 *                  回傳 { before 舊池裡算上架的有幾支, fresh 新的, changed 內容不同, gone 該下架, added 舊池多了幾筆 }
 *   stats()        { rows 舊池幾筆, live 算上架的幾支, inbox 新池幾筆 }
 *   claimCheck(now, every)  對帳的佔位：該對帳了就記下這一次、回傳為什麼（first 舊池還沒建、dirty 被標成要盡快、due 超過 every 毫秒），
 *                  還不用就回傳 null。先讀再寫：平常只有一個讀，真的要對帳才寫（兩台同時搶，只有一台寫得進去）
 *   markDirty()    標成「要盡快對帳」（只算有關的那幾支出錯、或改了會影響很多支的東西時）
 */
export function makePool({ db }) {
  let ready = null;
  const q = (sql, ...a) => db.prepare(sql).bind(...a);
  const init = () => (ready ||= (async () => {
    await db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
    const row = await db.prepare("SELECT value FROM meta WHERE key = 'pool_schema'").first();
    if (row && row.value === SCHEMA_V) return;
    await db.batch([...SCHEMA.map((sql) => db.prepare(sql)), q("INSERT INTO meta (key, value) VALUES ('pool_schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", SCHEMA_V)]);
  })().catch((e) => { ready = null; throw e; }));

  // 導入：新池裡每一支和舊池裡同一支的最後一筆比。
  //   下架了：舊池裡本來就沒有、或最後一筆已經是下架 → 不用加。
  //   現在的樣子：最後一筆內容一樣（而且是同一種格式）→ 不用加。
  // 其餘照放進新池的先後加在舊池最後面，然後清空新池
  async function importInbox() {
    await init();
    const res = await db.batch([
      q(`INSERT INTO pool (vid, fmt, at, gone, body)
         SELECT i.vid, ?, i.at, i.gone, i.body FROM pool_inbox i
         LEFT JOIN pool p ON p.seq = (SELECT MAX(seq) FROM pool WHERE vid = i.vid)
         WHERE NOT (i.gone = 1 AND (p.seq IS NULL OR p.gone = 1))
           AND NOT (i.gone = 0 AND p.seq IS NOT NULL AND p.gone = 0 AND p.fmt = ? AND p.body = i.body)
         ORDER BY i.at, i.vid`, POOL_FORMAT, POOL_FORMAT),
      q('DELETE FROM pool_inbox'),
    ]);
    return (res[0].meta && res[0].meta.changes) || 0;
  }

  async function put(records) {
    await init();
    const at = Date.now();
    const list = [];
    // 一句最多放 16 支（D1 一句最多 100 個參數；每支 4 個）
    for (let i = 0; i < records.length; i += 16) {
      const part = records.slice(i, i + 16);
      list.push(q(`INSERT OR REPLACE INTO pool_inbox (vid, at, gone, body) VALUES ${part.map(() => '(?, ?, ?, ?)').join(', ')}`,
        ...part.flatMap((r) => [r.vid, at, r.gone ? 1 : 0, r.gone ? '' : r.body])));
    }
    for (let i = 0; i < list.length; i += 50) await db.batch(list.slice(i, i + 50));
    return importInbox();
  }

  async function latest(ids = null) {
    await init();
    const out = new Map();
    const pick = (rows) => rows.forEach((r) => out.set(r.vid, { gone: !!r.gone, body: r.body, fmt: r.fmt }));
    const LAST = 'SELECT p.vid, p.gone, p.body, p.fmt FROM pool p JOIN (SELECT vid, MAX(seq) AS m FROM pool';
    if (!ids) pick((await q(`${LAST} GROUP BY vid) l ON p.seq = l.m`).all()).results || []);
    else for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      pick((await q(`${LAST} WHERE vid IN (${part.map(() => '?').join(', ')}) GROUP BY vid) l ON p.seq = l.m`, ...part).all()).results || []);
    }
    return out;
  }

  async function sync(records) {
    const last = await latest();
    const now = new Set(records.map((r) => r.vid));
    const counts = { before: 0, fresh: 0, changed: 0, gone: 0 };
    for (const x of last.values()) if (!x.gone) counts.before++;
    const diff = [];
    for (const r of records) {
      const x = last.get(r.vid);
      if (!x || x.gone) { counts.fresh++; diff.push(r); }
      else if (x.body !== r.body || x.fmt !== POOL_FORMAT) { counts.changed++; diff.push(r); }
    }
    for (const [vid, x] of last) if (!x.gone && !now.has(vid)) { counts.gone++; diff.push({ vid, gone: true }); }
    counts.added = diff.length ? await put(diff) : await importInbox();
    return counts;
  }

  async function stats() {
    await init();
    const [a, b, c] = (await db.batch([
      q('SELECT COUNT(*) AS n FROM pool'),
      q('SELECT COUNT(*) AS n FROM pool p JOIN (SELECT vid, MAX(seq) AS m FROM pool GROUP BY vid) l ON p.seq = l.m WHERE p.gone = 0'),
      q('SELECT COUNT(*) AS n FROM pool_inbox'),
    ])).map((r) => (r.results && r.results[0] ? r.results[0].n : 0));
    return { rows: a, live: b, inbox: c };
  }

  async function claimCheck(now, every) {
    await init();
    const row = await q("SELECT value FROM meta WHERE key = 'pool_check_at'").first();
    const last = row ? Number(row.value) : null;
    if (last !== null && last >= now - every) return null;
    const r = await q("INSERT INTO meta (key, value) VALUES ('pool_check_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(meta.value AS INTEGER) < ?", String(now), now - every).run();
    if (!(r.meta && r.meta.changes)) return null;
    return last === null ? 'first' : last === 1 ? 'dirty' : 'due';
  }
  // 標成「要盡快對帳」：時間寫成 1（很久以前），下一個來看的就會對帳
  async function markDirty() {
    await init();
    await q("INSERT INTO meta (key, value) VALUES ('pool_check_at', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
  }

  return { put, importInbox, latest, sync, stats, claimCheck, markDirty };
}

/*
 * 管理端改了東西（/api/admin 底下不是讀的請求）→ 舊池裡哪幾支要重算。
 * path 是 /api/admin 後面那一段。回傳：
 *   null                      舊池不用動（登入、版位、區塊開關、名稱、會員、邀請碼、統計…；分類改名、新增、排順序：舊池只記分類的代號）
 *   { ids: [代號], why }      這幾支（後台會再加上同資料夾、同作品的，見 backend/app.js 的 poolUpdate）
 *   { body: 'ids', why }      請求內容裡的 ids（匯入）
 *   { series: [系列代號], why } 這部作品的每一集
 *   { all: true, why }        影響的範圍不好說（改標籤、刪分類、沒見過的入口）：標成「要盡快對帳」，由對帳全部比一次
 * PikPak、R2 的檔案有變（重新讀取、上片同步、刪檔）不在這裡：存掃描結果的時候比對前後，就知道是哪幾支（backend/app.js 的 share）。
 * 使用者 2026-12-03：「除了刪除之外，我不太會去動已經上架的東西」——所以影響很多支的少見動作直接交給對帳。
 */
export function scopeOf(method, path) {
  if (method === 'GET' || method === 'HEAD') return null;
  let m;
  if ((m = path.match(/^\/videos\/([0-9a-f]{12})(?:\/(?:facts|frame|anilist|watermark(?:\/begin|\/ready|\/identify)?))?$/))) return { ids: [m[1]], why: '管理端改了一支影片' };
  // 字幕：一個一個交上來的字幕檔、字型（t1.ass、f1）不用；請後台準備（prepare）、交完了（done）才算一次
  if ((m = path.match(/^\/subs\/([0-9a-f]{12})\/(prepare|done)$/))) return { ids: [m[1]], why: '字幕準備好了' };
  if (/^\/subs\/[0-9a-f]{12}\//.test(path)) return null;
  // 隱形水印：一段一段傳上來的影片（/r2/wm/…）不用；啟用（/videos/代號/watermark/ready）時網站上的樣子才變，上面那一條會算
  if (path === '/import') return { body: 'ids', why: '匯入' };
  // 作品：改名稱（每一集的片名就是作品名稱）→ 這部作品的每一集。刪掉作品：刪完之後資料庫已經查不到哪幾集原本屬於它，交給對帳
  if ((m = path.match(/^\/series\/([\w-]+)$/))) return method === 'DELETE' ? { all: true, why: '刪了一部作品' } : { series: [m[1]], why: '改了一部作品' };
  if (/^\/(series|categories|tags|groups)$/.test(path)) return null;          // 新增、排順序
  if (/^\/categories\/[\w-]+$/.test(path)) return method === 'DELETE' ? { all: true, why: '刪了分類' } : null;
  if (/^\/groups\/[\w-]+$/.test(path)) return null;                            // 標籤分組只在網站的小清單裡
  if (/^\/tags\/[\w-]+$/.test(path)) return { all: true, why: '改了標籤' };   // 每支影片記著標籤的名字
  if (['/login', '/logout', '/placements', '/sections', '/labels', '/hero', '/registration', '/live-inputs', '/invites', '/guard/alerts', '/rescan-work'].includes(path)) return null;
  if (/^\/(members|invites|stats|r2)\//.test(path)) return null;               // R2 的檔案有變：存掃描結果時比對（share）
  return { all: true, why: '其他（' + method + ' ' + path.replace(/[0-9a-f]{12}/g, '…') + '）' };
}

// 兩份掃描結果（影片清單）比一比：哪幾支是新的、不見了、內容（路徑、大小、.nfo、圖、字幕…）變了
export function scanDiff(before, after) {
  const old = new Map((before || []).map((v) => [v.id, JSON.stringify(v)]));
  const out = new Set();
  for (const v of after || []) { const s = old.get(v.id); if (s !== JSON.stringify(v)) out.add(v.id); old.delete(v.id); }
  for (const id of old.keys()) out.add(id);
  return [...out];
}
