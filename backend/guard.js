/*
 * R2 影片的播放防盜（FR-064）
 * ------------------------------------------------------------
 * 目的：會員用下載工具帶著自己的登入狀態，也沒辦法幾秒鐘就把整部抓走；網址貼給別人也沒用。
 * 只管 R2 的影片（有隱形水印的一段一段播，沒有的由後台一小塊一小塊送）。PikPak 的影片是直連，不經過後台，管不到。
 * 管理員（管理端密碼登入、管理員身分的會員）不受限制：管理端要預覽、截第一幀，水印工具要抓原檔。
 *
 * 三件事：
 *   1. 播放額度（限速）：每位會員一個額度，單位是「影片的秒數」。一開始有 CAP 秒，每過 1 秒補 RATE 秒，最多補到 CAP。
 *      拿一段影片就扣掉那一段的長度（沒有水印的影片照位元組換算成秒數）。額度不夠時先讓這個請求等一下（最多 MAX_WAIT 秒）；
 *      要等更久就拒絕（429）。正常觀看每秒只用掉 1 秒，所以永遠用不完；下載工具抓一集 24 分鐘的影片要將近 10 分鐘。
 *      額度跟著會員走，不跟著畫面：一直開新的畫面也不會多拿到額度。
 *   2. 一個帳號同一時間只有一個畫面：按播放時向後台要一個「畫面代號」（sid），影片的網址都帶著它（?p=代號）。
 *      同一個帳號在別的地方按播放，就換成新的代號，舊畫面的網址立刻失效（409）。
 *   3. 短效網址：網址綁著這位會員（還要帶著他的登入狀態），畫面停用 IDLE 毫秒（沒有拿影片、也沒有回報「還開著」）就失效（410）。
 *      播放頁開著時每 45 秒回報一次；失效的畫面還是這個帳號最新的那一個時，播放頁再要一次會拿回同一個代號，網址不用換。
 * 異常通知：一個帳號短時間被拒絕好幾次、一直被放慢（一個一個抓的下載工具）、開很多個畫面、或看很多支影片，
 *   記一筆（play_alerts），管理端「狀態」頁看得到。
 *
 * 每位會員的狀態放在哪（FR-069 起）：
 *   規則只有一份：下面的 step（給「現在的狀態」和「要做的事」，算出新的狀態與答案，不碰資料庫）。狀態放在兩種地方之一：
 *   - 正式站：Durable Objects（每位會員一個的小型狀態程式，backend/guard-room.js 的 PlayGuard）。
 *     每拿一段影片只呼叫那位會員自己的那一個，不寫資料庫；5,000 人同時看就分散成 5,000 個，不會擠在同一個資料庫。
 *   - 這台電腦（開發、檢查）與沒有接上 Durable Objects 的站：資料庫的 play_guard 表（一位會員一列），和 FR-064 時一樣。
 *   異常通知一律寫進資料庫的 play_alerts（很少發生）。
 *
 * 存法（兩張表，和流量統計一樣有自己的一套結構編號 meta 的 guard_schema，放進哪個版本都不會和 schema.js 撞號）：
 *   play_guard   一位會員一列：現在的畫面代號、最後一次用到的時間、額度（tokens，補到 at 那一刻）、最近的紀錄（JSON）
 *                正式站改用 Durable Objects 之後，這張表只在第一次用到某位會員時讀一次（把舊的狀態接過去）
 *   play_alerts  異常通知，一件一列，留 KEEP_DAYS 天
 */

export const GUARD = {
  CAP: 180,              // 額度最多幾秒（一開始也是這麼多）：夠開頭先讀一段、拖幾次進度
  RATE: 2,               // 每過 1 秒補幾秒：正常觀看用掉 1 秒，多的慢慢存回去
  MAX_WAIT: 8,           // 額度不夠時，一個請求最多等幾秒（播放器等太久會當成逾時，hls.js 是 10 秒）
  IDLE: 3 * 60 * 1000,   // 畫面停用多久網址就失效（毫秒）
  CHUNK_SECS: 8,         // 沒有水印的影片：一次最多送幾秒份的資料
  CHUNK_MIN: 512 * 1024, CHUNK_MAX: 16 * 1024 * 1024,
  // 還不知道片長的影片（管理端還沒讀過）：假設每秒這麼多位元組，或「整支 20 分鐘」，取大的
  UNKNOWN_BPS: 1.5 * 1024 * 1024, UNKNOWN_SECS: 1200,
};
// 異常的門檻：在 WINDOW 毫秒裡超過 LIMIT 次就記一筆；同一位會員同一種異常，一小時只記一筆
export const ALERTS = {
  deny: { name: '抓得太快，被拒絕', limit: 3, window: 10 * 60 * 1000 },
  // 一個一個抓的下載工具不會被拒絕，只會一直被放慢；正常觀看（每秒只用掉 1 秒）只有連續拖很多次進度才會被放慢
  waits: { name: '一直抓到上限，被放慢', limit: 30, window: 10 * 60 * 1000 },
  screens: { name: '開了很多個畫面', limit: 8, window: 10 * 60 * 1000 },
  videos: { name: '短時間看了很多支影片', limit: 8, window: 30 * 60 * 1000 },
};
const KEEP_DAYS = 90;
const SID = /^[0-9a-f]{32}$/;
export const newSid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = (raw) => { if (Array.isArray(raw)) return raw; try { const x = JSON.parse(raw || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
// 一串時間（或 [影片, 時間]）只留 window 以內的，加上這一次
const recent = (raw, window, now, item) => [...list(raw).filter((x) => (Array.isArray(x) ? x[1] : x) > now - window), item];

const MIGRATIONS = [
  [
    `CREATE TABLE IF NOT EXISTS play_guard (member TEXT PRIMARY KEY, sid TEXT NOT NULL, last INTEGER NOT NULL, tokens REAL NOT NULL, at INTEGER NOT NULL,
      starts TEXT NOT NULL DEFAULT '[]', videos TEXT NOT NULL DEFAULT '[]', denies TEXT NOT NULL DEFAULT '[]', waits TEXT NOT NULL DEFAULT '[]')`,
    `CREATE TABLE IF NOT EXISTS play_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, member TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '')`,
    `CREATE INDEX IF NOT EXISTS play_alerts_at ON play_alerts (at)`,
  ],
];

// 一支沒有水印的影片：每一秒大約幾個位元組（拿來把「送了多少位元組」換算成「影片的幾秒」）
export function bytesPerSec(bytes, secs, g = GUARD) {
  if (secs > 0 && bytes > 0) return bytes / secs;
  return Math.max(g.UNKNOWN_BPS, (bytes || 0) / g.UNKNOWN_SECS);
}
// 沒有水印的影片一次最多送多少位元組
export const chunkOf = (bps, g = GUARD) => Math.round(Math.max(g.CHUNK_MIN, Math.min(g.CHUNK_MAX, bps * g.CHUNK_SECS)));

/*
 * 規則本身（兩種存法共用）：一位會員的狀態 st（沒有就是 null）＋要做的事 → 結果。不碰資料庫，也不等待。
 *   st：{ sid, last, tokens, at, starts, videos, denies, waits, cur }（cur：這個畫面上次拿的是哪支影片，換了影片才記「看了哪幾支」）
 *   op：'start'（args：old 播放頁手上的舊代號、fresh 新的代號）
 *       'check'（args：sid、touch 要不要算成「用過了」）
 *       'take' （args：sid、video、cost 這一段幾秒）
 * 回傳 { st 新的狀態, out 答案, alerts 要記的異常 [[種類, 說明]], wait 要先等幾毫秒, dirty 狀態有沒有變 }
 */
export function step(st, op, args, now, g = GUARD) {
  const alerts = [];
  const done = (out, extra = {}) => ({ st, out, alerts, wait: 0, dirty: false, ...extra });

  if (op === 'start') {
    if (st && SID.test(String(args.old || '')) && st.sid === args.old) return done({ sid: args.old }, { st: { ...st, last: now }, dirty: true });
    const starts = recent(st && st.starts, ALERTS.screens.window, now, now);
    const next = st ? { ...st, sid: args.fresh, last: now, starts, cur: null }
      : { sid: args.fresh, last: now, tokens: g.CAP, at: now, starts, videos: [], denies: [], waits: [], cur: null };
    if (starts.length > ALERTS.screens.limit) alerts.push(['screens', `${Math.round(ALERTS.screens.window / 60000)} 分鐘內開了 ${starts.length} 個畫面`]);
    return { st: next, out: { sid: args.fresh }, alerts, wait: 0, dirty: true };
  }

  // 這個畫面還能不能用：null 可以；不行時是 { status, error }（409 別的畫面在播、410 停用太久、403 代號不對）
  const refuse = (sid) => {
    if (!SID.test(String(sid || ''))) return { status: 403, error: 'bad' };
    if (!st) return { status: 403, error: 'bad' };
    if (st.sid !== sid) return { status: 409, error: 'other' };
    if (now - st.last > g.IDLE) return { status: 410, error: 'expired' };
    return null;
  };

  if (op === 'check') {
    const no = refuse(args.sid);
    if (no || !args.touch) return done(no);
    return done(null, { st: { ...st, last: now }, dirty: true });
  }

  if (op === 'take') {
    const no = refuse(args.sid);
    if (no) return done(no);
    const next = { ...st };
    if (next.cur !== args.video) {
      next.cur = args.video;
      const vids = recent(next.videos, ALERTS.videos.window, now, [args.video, now]);
      next.videos = [...new Map(vids.map((x) => [x[0], x])).values()];
      if (next.videos.length > ALERTS.videos.limit) alerts.push(['videos', `${Math.round(ALERTS.videos.window / 60000)} 分鐘內看了 ${next.videos.length} 支影片`]);
    }
    // 額度：先補到現在，再扣掉這一段。可以先欠一點（最多 MAX_WAIT 秒份），欠多少就等多少
    const have = Math.min(g.CAP, next.tokens + Math.max(0, now - next.at) / 1000 * g.RATE);
    const left = have - args.cost;
    if (left < -(g.RATE * g.MAX_WAIT)) {
      // 欠太多了：拒絕。記下這一次，短時間被拒絕好幾次就通知管理員
      next.denies = recent(next.denies, ALERTS.deny.window, now, now);
      if (next.denies.length >= ALERTS.deny.limit) alerts.push(['deny', `${Math.round(ALERTS.deny.window / 60000)} 分鐘內被拒絕 ${next.denies.length} 次（最後一次在影片 ${args.video}）`]);
      return { st: next, out: { status: 429, error: 'fast', retry: Math.ceil(g.MAX_WAIT) }, alerts, wait: 0, dirty: true };
    }
    Object.assign(next, { tokens: left, at: now, last: now });
    let wait = 0;
    if (left < 0) {
      // 額度不夠、要等：記下這一次，短時間被放慢很多次就通知管理員
      next.waits = recent(next.waits, ALERTS.waits.window, now, now);
      if (next.waits.length > ALERTS.waits.limit) alerts.push(['waits', `${Math.round(ALERTS.waits.window / 60000)} 分鐘內被放慢 ${next.waits.length} 次（最後一次在影片 ${args.video}）`]);
      wait = Math.min(g.MAX_WAIT * 1000, (-left / g.RATE) * 1000);
    }
    return { st: next, out: null, alerts, wait, dirty: true };
  }
  throw new Error('不認得的動作：' + op);
}

// 資料庫的一列 ↔ 狀態
export const stateOfRow = (row) => (row ? { sid: row.sid, last: Number(row.last), tokens: Number(row.tokens), at: Number(row.at),
  starts: list(row.starts), videos: list(row.videos), denies: list(row.denies), waits: list(row.waits), cur: null } : null);

/*
 * db：資料庫（D1 或 backend/sqlite-d1.js）；store：backend/store.js（meta 這張表由它建）
 * clock：現在幾點（毫秒），檢查用它把時間往後撥；limits：檢查用，把 GUARD 的數字換掉（例如等待改短）
 * rooms：Durable Objects（backend/guard-room.js 的 PlayGuard，FR-069）。有就把每位會員的狀態放在那裡；沒有就放資料庫的 play_guard
 */
export function makeGuard({ db, store, clock = Date.now, limits = {}, rooms = null }) {
  const g = { ...GUARD, ...limits };
  const q = (sql, ...a) => db.prepare(sql).bind(...a);
  const one = (sql, ...a) => q(sql, ...a).first();
  let ready = null;
  const init = () => (ready ||= (async () => {
    await store.init();
    const row = await one("SELECT value FROM meta WHERE key = 'guard_schema'");
    for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
      await db.batch([...MIGRATIONS[v].map((sql) => db.prepare(sql)),
        q("INSERT INTO meta (key, value) VALUES ('guard_schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(v + 1))]);
    }
  })().catch((e) => { ready = null; throw e; }));

  // 記一筆異常（同一位會員同一種，一小時內已經記過就不再記）
  async function alert(member, kind, detail) {
    await init();
    const now = clock();
    if (await one('SELECT 1 AS x FROM play_alerts WHERE member = ? AND kind = ? AND at > ?', member, kind, now - 3600000)) return;
    await db.batch([
      q('INSERT INTO play_alerts (at, member, kind, detail) VALUES (?, ?, ?, ?)', now, member, kind, String(detail || '').slice(0, 200)),
      q('DELETE FROM play_alerts WHERE at < ?', now - KEEP_DAYS * 86400000),
    ]);
  }

  /*
   * 放在資料庫的做法：讀那一列 → 算 → 寫回。同一台後台裡，同一位會員的請求一個接一個算（不會兩個同時讀到同一個額度）
   */
  const queue = new Map();   // 會員 → 他最後一個還沒算完的請求
  function inDb(member, op, args) {
    const prev = queue.get(member) || Promise.resolve();
    const job = prev.catch(() => {}).then(async () => {
      await init();
      const r = step(stateOfRow(await one('SELECT * FROM play_guard WHERE member = ?', member)), op, args, clock(), g);
      if (r.dirty) {
        const s = r.st;
        await q(`INSERT INTO play_guard (member, sid, last, tokens, at, starts, videos, denies, waits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(member) DO UPDATE SET sid = excluded.sid, last = excluded.last, tokens = excluded.tokens, at = excluded.at,
            starts = excluded.starts, videos = excluded.videos, denies = excluded.denies, waits = excluded.waits`,
        member, s.sid, s.last, s.tokens, s.at, JSON.stringify(s.starts), JSON.stringify(s.videos), JSON.stringify(s.denies), JSON.stringify(s.waits)).run();
      }
      return r;
    });
    queue.set(member, job);
    job.finally(() => { if (queue.get(member) === job) queue.delete(member); }).catch(() => {});
    return job;
  }
  // 放在 Durable Objects 的做法：交給那位會員自己的那一個算（它一次只處理一件，不會兩個同時讀到同一個額度）
  const inRoom = (member, op, args) => rooms.getByName(member).run(member, op, args, g);

  // 算完：記異常、等一下（額度不夠時，在這裡等，不讓 Durable Object 卡著），回傳答案
  async function run(member, op, args) {
    const r = await (rooms ? inRoom : inDb)(member, op, args);
    for (const [kind, detail] of r.alerts || []) await alert(member, kind, detail);
    if (r.wait > 0) await sleep(r.wait);
    return r.out;
  }

  return {
    GUARD: g,

    /*
     * 按播放：給這位會員一個畫面代號。old 是播放頁手上的舊代號：它還是這個帳號最新的那一個，就沿用（網址不用換），只是重新算時間；
     * 否則換一個新的，舊畫面的網址從此失效。額度跟著會員，不會因為換畫面補滿。
     */
    start: (member, old) => run(member, 'start', { old: old || null, fresh: newSid() }),
    // 這個畫面還能不能用：null 可以；不行時回傳 { status, error }（409 別的畫面在播、410 停用太久、403 代號不對）
    check: (member, sid, touch = true) => run(member, 'check', { sid: sid || null, touch }),
    /*
     * 要拿一段影片：從額度扣掉 cost 秒。回傳 null 可以送（額度不夠時已經在這裡等過）；不行時回傳 { status, error, retry }。
     * 額度可以先欠一點（最多 MAX_WAIT 秒份），欠多少就等多少：同時來的好幾個請求會排隊，不會一起衝過去。
     */
    take: (member, sid, video, cost) => run(member, 'take', { sid: sid || null, video, cost }),

    /* ---------- 管理端用的 ---------- */
    // 最近的異常通知（新的在前），附上會員的名字
    async alerts(limit = 50) {
      await init();
      const rows = (await q(`SELECT a.id, a.at, a.member, a.kind, a.detail, m.name, m.email FROM play_alerts a LEFT JOIN members m ON m.id = a.member ORDER BY a.at DESC, a.id DESC LIMIT ?`, limit).all()).results || [];
      return rows.map((r) => ({ id: r.id, at: new Date(r.at).toISOString(), member: r.member, name: r.name || '（已刪除的會員）', email: r.email || '', kind: r.kind, what: (ALERTS[r.kind] || { name: r.kind }).name, detail: r.detail }));
    },
    async clearAlerts() { await init(); await q('DELETE FROM play_alerts').run(); return { ok: true }; },
  };
}
