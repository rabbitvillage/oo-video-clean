/*
 * 後台的核心：網站與管理端向它要資料
 * ------------------------------------------------------------
 *   /api/catalog.js   片庫清單。網站載入時先讀它。FR-078 起只有找片與畫卡片要的「索引」；播放頁的網址帶 ?v=影片代號 時，順便帶上那一支的細節。
 *   /api/details      影片的細節（介紹、字幕清單、檔案資訊，FR-078）：?ids=代號,代號。播放頁換到下一集時來拿。
 *   /media/影片代號    影片內容，支援拖進度。
 *   /art/圖片代號      影片的 logo、橫幅、縮圖（放在影片旁邊的圖片）。
 *   /frame/名字.jpg    沒有縮圖的影片，從它截出來的第一幀（FR-047，見 backend/frames.js）。任何人都拿得到，和縮圖一樣。
 *   /sub/字幕代號      影片旁邊的 .ass 字幕（FR-040）。和影片內容同一條規則：只給登入的會員與管理員。
 *                     MKV 內建的文字字幕（FR-054、FR-056）也從這裡給，第一次要時才抽出來存進 R2；
 *                     字型是 /sub/字幕代號/f第幾個（外掛的字幕也帶得到同一支影片抽好的字型）。見 backend/mkvsubs.js
 *                     一律由後台轉送（字幕很小；而且播放頁要用程式讀它，PikPak 的臨時網址不允許別的網站用程式讀）。
 *   /api/admin/…      管理端（見 backend/admin.js）。
 *   /api/auth/…、/api/me/…   會員：註冊、登入、觀看進度（見 backend/members.js）。
 *   /api/streams/直播代號/poster   正在播的直播的畫面，給首頁的直播輪播當底圖（見 backend/streams.js）。
 *                             正在播的直播清單不另外開網址，跟著片庫清單一起給（streams）。
 *   /api/subs/影片代號  這支影片的字幕清單（FR-057）：MKV 還沒查過裡面有哪幾條字幕的，這時才查（觀眾點開影片時，播放頁來問）。
 *                     和影片內容同一條規則。查到的存回共用的掃描結果，下一個人打開就不用再查
 *   /api/seen         流量統計：網站的頁面送來「看了哪一頁、開始播放、看了多久」（母版-FR-006，見 backend/stats.js）。
 *                     管理端看統計是 /api/admin/stats（經過管理端的登入檢查）。
 *   /api/play         R2 影片的播放防盜（FR-064，見 backend/guard.js）：按播放時要一個畫面代號（POST { sid 舊代號 }）；
 *   /api/play/alive   播放頁開著時回報「還開著」（POST { sid }）。R2 影片的網址都要帶著代號（?p=），管理員不用
 *
 * 這份程式不管跑在哪裡都一樣：自己的電腦（tools/dev.mjs）或 Cloudflare（backend/worker.js）。
 * 帳密、資料庫、要讀哪個資料夾，都由外面傳進來（cfg），這裡不保存、不印出。
 * 影片的檔名與在網路硬碟裡的位置，不會送到網站上（只有登入後的管理端看得到）。
 *
 * 有資料庫（cfg.db）時：網站只看得到管理端「已上架」的影片，內容以管理端填的為準；
 *   影片內容只有登入的會員（或管理員）拿得到；片庫清單會順便帶上「目前登入的是誰」與他的觀看進度。
 * 沒有資料庫時：PikPak 資料夾裡的影片全部顯示（最早的做法，保留給沒有資料庫的情況）。
 *
 * 影片有兩個來源（FR-041）：PikPak（下面兩種送法），與 R2（cfg.media 是 R2 儲存桶；獨立的上片管線，見 backend/r2.js）。
 *   R2 的影片、圖片、字幕一律由後台從儲存桶送，沒有直連。網址一樣是 /media、/art、/sub 加代號，網站不用分辨是哪一種。
 *
 * PikPak 的檔案有兩種送法（cfg.mode）：
 *   relay     轉送：後台邊從 PikPak 讀、邊送給瀏覽器。
 *   redirect  直連：後台只告訴瀏覽器 PikPak 的臨時網址，檔案從 PikPak 直接到瀏覽器。正式網站用這個。
 */
import { scanLibrary, buildLibrary, openMedia, resolveLink } from './pikpak.js';
import { makeScanState, stepScan } from './scan-state.js';
import { makeStore } from './store.js';
import { merge, movedVideos, publicCatalog, publicVideo, adminState, sizeText, dirOf } from './library.js';
import { makePool, scopeOf, scanDiff } from './pool.js';
import { makeAdmin } from './admin.js';
import { makeSessions } from './auth.js';
import { makeMembers, publicMember, modeOf } from './members.js';
import { makeAniList } from './anilist.js';
import { makeStreams } from './streams.js';
import { makeR2, withR2, isR2, plannedRange } from './r2.js';
import { makeWm, wmInfo, wmActive } from './wm.js';
import { makeEdge } from './edge.js';
import { makeFrames } from './frames.js';
import { makeMkvSubs, PROBE_V } from './mkvsubs.js';
import { pack, unpack, PACK_LIMIT } from './pack.js';
import { makeStats } from './stats.js';
import { makeGuard, bytesPerSec, chunkOf } from './guard.js';
import { previewOf } from './preview.js';
import { splitCatalog, joinVideo } from './catalog-lite.js';

// 副檔名對應的內容類型。PikPak 給的類型是通用的二進位檔，轉送時自己補上正確的。
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif',
};
const reason = (e) => (e.status === 401 || e.status === 403 ? 'auth' : e.status === 404 ? 'folder' : 'offline');

export function createApp(cfg) {
  let cache = null;               // 這一台後台手上的掃描結果（見下面「PikPak 的掃描結果」）
  const nfoCache = new Map();     // .nfo 的內容，檔案沒改就不重讀
  const links = new Map();        // 檔案位置 → 臨時網址（直連時用）
  const store = cfg.db ? makeStore(cfg.db) : null;
  // PikPak 每個資料夾的狀態記錄（FR-076，增量掃描，見 backend/scan-state.js）。要有資料庫才有
  const scanState = store ? makeScanState({ db: cfg.db, store }) : null;
  const sessions = makeSessions(cfg.adminHash);
  const members = store && makeMembers({ store, passwordRounds: cfg.passwordRounds });
  // 直播：要有資料庫（綁定存在那裡）與 Cloudflare Stream 的客戶子網域（cfg.streamHost）才有；沒有就是整站沒有直播
  const streams = store && cfg.streamHost ? makeStreams({ store, host: cfg.streamHost, fetcher: cfg.streamFetch, ttl: cfg.streamTtl }) : null;
  // MKV 內建的字幕（FR-054、FR-056）：掃描時查有哪幾條，第一次要時才抽；抽好的存在 R2（沒有 R2 時這一台自己記著）。見 backend/mkvsubs.js
  // FR-056 起 R2 的 MKV 也查（同步時），抽好的記在資料庫（store）
  const mkvSubs = makeMkvSubs({ cfg, bucket: cfg.media || null, store });
  // R2 的影片（FR-041）：獨立的一條上片管線，見 backend/r2.js。要有資料庫與 R2 儲存桶（cfg.media）才有；沒有就是整站沒有 R2 的影片
  // 邊緣快取（FR-069，見 backend/edge.js）：Cloudflare 上用 Cache API；這台電腦沒有，除非檢查傳了模擬版（cfg.edgeCache）
  const edge = makeEdge(cfg.edgeCache !== undefined ? cfg.edgeCache : (globalThis.caches && globalThis.caches.default) || null);
  const r2 = store && cfg.media ? makeR2({ bucket: cfg.media, store, subs: mkvSubs, edge }) : null;
  // 隱形水印（FR-043）：R2 影片的可選項目，見 backend/wm.js。有 R2 才有
  const wm = r2 ? makeWm({ store, bucket: cfg.media, edge }) : null;
  // 第一幀縮圖（FR-047）：圖存在 R2 儲存桶，所以也要有 R2 才有；沒有就是沒有縮圖的影片照舊用橫幅
  const frames = store && cfg.media ? makeFrames({ store, bucket: cfg.media }) : null;
  // R2 影片的播放防盜（FR-064）：限速、一個帳號同時一個畫面、短效網址、異常通知。見 backend/guard.js。有 R2 才有
  const guard = r2 ? makeGuard({ db: cfg.db, store, clock: cfg.clock, limits: cfg.guardLimits, rooms: cfg.guardRooms || null }) : null;
  // 是不是管理員：這台電腦開發時免登入、用管理端密碼登入、或是有「管理員」身分的會員
  /*
   * 只讀的資料在這一台後台記 30 秒（FR-069）：送影片時每一段都要查「影片上架了沒、有沒有水印」「會員停用了沒」，
   * 每次都問資料庫的話，幾千人同時看會擠在同一個資料庫。代價：別台後台停用會員、下架影片，這一台最多晚 30 秒才知道。
   * 這一台的管理端改了任何東西（/api/admin/ 底下不是讀的請求），馬上全部忘掉。只用在送影片的地方，其他地方照舊直接問資料庫
   */
  const MEMO_MS = 30000, memo = new Map(), clock = cfg.clock || Date.now;
  const recall = async (kind, id, read) => {
    const k = kind + '|' + id, now = clock(), x = memo.get(k);
    if (x && x.until > now) return x.value;
    const value = await read();
    if (memo.size > 20000) memo.clear();
    memo.set(k, { value, until: now + MEMO_MS });
    return value;
  };
  const viewerOf = (request) => members.memberOf(request, (id) => recall('member', id, () => store.memberById(id)));
  const wmRow = (id) => recall('wm', id, () => store.wmOf(id));
  const isAdmin = async (request, me) => !!cfg.adminOpen || (await sessions.check(request)) || (me || (await members.memberOf(request)))?.role === 'admin';
  // 流量統計（母版-FR-006，原站 FR-055）：要有資料庫才有，見 backend/stats.js。
  // 看的人是誰：管理員自己的瀏覽不算（用管理端密碼登入、或管理員身分的會員；這台電腦「免登入」的開發模式不算管理員，才看得到數字）
  const stats = store && makeStats({
    db: cfg.db, store, clock: cfg.clock,
    who: async (request) => {
      if (await sessions.check(request)) return 'admin';
      const me = await members.memberOf(request);
      return me ? (me.role === 'admin' ? 'admin' : 'member') : 'guest';
    },
  });

  /*
   * PikPak 的掃描結果（裡面有哪些影片與圖片）存一份在資料庫，每一台後台共用（FR-039）。
   * 以前每一台後台各記各的、超過一分鐘就自己重掃，而 Cloudflare 上同時有很多台、隨時會換新的，
   * 結果是網站的片庫清單常常要先等一輪 PikPak（實測中位 1.6 秒）才回應。
   * cache 是這一台手上的那一份；at 是掃描的時間，用它和資料庫裡那一份比新舊。
   */
  const STALE = 60000;            // 掃描結果超過一分鐘就算舊了
  const EMPTY = { at: 0, videos: [], assets: new Map(), byId: new Map() };
  // 把一份掃描結果（剛掃到的，或從資料庫讀回來的）變成這一台手上的那一份
  const adopt = (data) => (cache = { at: data.at, root: data.root, videos: data.videos, assets: new Map(data.assets), byId: new Map(data.videos.map((v) => [v.id, v])) });

  // 資料庫裡存的那一段 → 一份掃描結果（FR-057 起是壓縮過的；以前沒壓縮的也讀得懂，見 backend/pack.js）
  const fromRaw = async (raw) => JSON.parse(await unpack(raw));

  // 把一份新的掃描結果存進資料庫給每一台用，並換成這一台手上的那一份
  // before：存之前的影片清單（比對哪幾支有變，FR-079）；沒給就用這一台手上的
  async function share(data, before = null) {
    const old = before || (cache ? cache.videos : null);
    if (store) {
      // 壓縮後再存（FR-057）：以前沒壓縮、超過 600 KB 就不存，影片一多每一台都要各自重新掃描。
      // 資料庫一格最多放 2 MB；壓縮後還是太大才不存（這一台自己記著，其他台各自掃描，只是慢）
      const packed = await pack(JSON.stringify(data));
      if (packed.length < PACK_LIMIT) await store.saveScan(data.at, packed).catch(() => {});
      else console.warn('[scan] 掃描結果壓縮後仍太大，這次不存進資料庫：', packed.length);
    }
    const out = adopt(data);
    // 舊池與新池（FR-079）：有變的那幾支（新的、不見的、內容變了的）重算、導入。不知道存之前是什麼樣子：交給對帳
    if (pool) await poolUpdate(old ? { ids: scanDiff(old, data.videos) } : { all: true }, 'PikPak 或 R2 的檔案有變');
    return out;
  }
  // 資料庫裡共用的那一份，時間用 meta 的 scan_at（FR-076：內容沒變時只更新時間，不重存整份）。沒有就是 null
  async function sharedNow() {
    const s = await store.loadScanWithAt();
    return s.raw ? adopt({ ...(await fromRaw(s.raw)), at: s.at }) : null;
  }

  /*
   * 去 PikPak 看有沒有變，有變就重算片庫、存進資料庫給每一台用（FR-076：增量掃描，見 backend/scan-state.js）。
   * mode：'step' 只重讀影片資料夾、新的、時間變了的與輪到的（背景與管理端打開時）；'all' 每個資料夾都重讀（管理端「重新讀取 PikPak」）；
   *       'dirs' 只重讀 dirs 這幾個資料夾與底下的（管理端「重新讀取這部作品」）。
   * 沒有資料庫時（這台電腦最早的做法）沒有狀態記錄，每次每個資料夾都重讀。
   */
  async function rescan(mode = 'step', dirs = []) {
    const started = Date.now();
    if (!scanState) {
      const { videos, assets, root, read } = await scanLibrary(cfg, nfoCache);
      console.log(`[scan] PikPak 全部重讀：資料夾 ${read.folders} 個、讀不到 ${read.missed} 個${read.capped ? '（到上限，沒讀完）' : ''}、影片 ${videos.length} 支、花 ${Date.now() - started} 毫秒`);
      return publish(videos, assets, root);
    }
    const step = await stepScan({ cfg, state: scanState, mode, dirs, limits: cfg.scanLimits });
    const s = step.stats;
    // 每一輪寫一行（FR-075、FR-076）：正式站上看得到這一輪讀了哪些、花多久、有沒有變（Cloudflare 背景工作只有 30 秒）。只有數字，沒有檔名
    const note = (what) => console.log(`[scan] PikPak ${{ step: '增量', all: '全部重讀', dirs: '重讀作品' }[mode]}：讀 ${s.listed} 個資料夾（影片資料夾 ${s.root}、新的 ${s.added}、時間變了 ${s.moved}、輪流 ${s.rolled}、指定 ${s.forced}）、讀不到 ${s.missed} 個、內容變了 ${s.changedFolders} 個、不見 ${s.removed} 個、資料夾共 ${s.total} 個${s.capped ? '（到上限）' : ''}${step.ready ? '' : '、狀態記錄還在建'}；${what}；花 ${Date.now() - started} 毫秒`);
    const base = cache && cache.root === step.root ? cache : await sharedNow().catch(() => null);
    const usable = base && base.root === step.root;
    // 狀態記錄第一次建、還沒建完：先繼續用原本那一份，建完那一輪才換（不會先少一半）
    if (!step.ready && usable && mode === 'step') { note('沿用原本的片庫'); return base; }
    // 沒有變：片庫不用重算，只記下「剛剛看過」，別台與管理端的「清單讀取時間」跟著更新
    if (!step.changed && usable && mode === 'step') {
      const at = Date.now();
      await store.touchScan(at).catch(() => {});
      cache = { ...base, at };
      note(`沒有變，影片 ${base.videos.filter((v) => v.source !== 'r2').length} 支`);
      return cache;
    }
    // 有變（或管理端要求重讀、手上沒有可用的）：用全部資料夾的內容重算片庫。只讀資料庫裡的清單，不再連 PikPak
    const folders = await step.folders();
    const { videos, assets } = await buildLibrary(cfg, step.root, folders, nfoCache);
    note(`重算片庫，影片 ${videos.length} 支`);
    return publish(videos, assets, step.root);
  }
  // 一份新的片庫：接上查過的 MKV 字幕與 R2 的影片，存進資料庫給每一台用。
  // R2 的影片不用重新列儲存桶：把上片管線存好的那一份併進來（FR-041）
  async function publish(videos, assets, root) {
    // MKV 內建的字幕（FR-054、FR-056）：掃描時只沿用查過的，不讀任何影片檔。
    // 還沒查過的，等觀眾點開那一集時才查（FR-057，/api/subs/影片代號）。以前掃描時順便查新的，每一輪最多多等 15 秒，
    // 管理端打開時要等掃描做完才看得到畫面，影片一多就整頁空白好幾秒
    const prev = await latestVideos();
    const part = r2 ? await r2.load().catch(() => null) : null;
    await mkvSubs.attach(videos, assets, prev, { limit: 0 }).catch(() => {});
    return share(withR2({ at: Date.now(), root, videos, assets: [...assets] }, part), prev);
  }
  // 管理端「重新讀取這部作品」（FR-076）：這幾支影片所在的資料夾，加上它們在影片資料夾底下的第一層（作品的資料夾，可能有新的季資料夾），
  // 只重讀這些與底下的。R2 的影片不算（不在 PikPak）
  async function rescanVideos(ids) {
    const lib = await library(false);
    const root = lib.root || '';
    const dirs = new Set();
    for (const id of ids || []) {
      const v = lib.byId.get(String(id));
      if (!v || v.source === 'r2' || !root || !v.path.startsWith(root)) continue;
      dirs.add(v.path.replace(/[^/]+$/, ''));
      const top = v.path.slice(root.length).split('/');
      if (top.length > 1) dirs.add(root + top[0] + '/');
    }
    if (!dirs.size) throw Object.assign(new Error('這部作品沒有 PikPak 的影片。'), { status: 400 });
    return rescan('dirs', [...dirs]);
  }
  // 沿用查過的 MKV 字幕時，拿最新的那一份比：別台後台剛查到、存回資料庫的，不會因為這一台手上的比較舊而丟掉
  async function latestVideos() {
    if (store) {
      try {
        const s = await store.loadScanWithAt(cache ? cache.at : null);
        if (s.raw && (!cache || s.at > cache.at)) return (await fromRaw(s.raw)).videos;
      } catch { /* 讀不到就用手上的 */ }
    }
    return cache ? cache.videos : [];
  }
  // R2 的上片管線同步（FR-041）：重新列一次儲存桶，把新的那一份併進共用的掃描結果。
  // PikPak 的部分沿用資料庫裡共用的那一份，不為了 R2 重掃（R2 的影片不靠 PikPak）；全新的資料庫會先掃一次，掃不到就從空的開始
  // 時間只比原本那一份多 1 毫秒：夠讓別台後台知道「有新的」而換上（它們比的是誰比較新），
  // 又不會把 PikPak 的掃描時間變成「剛剛」——那會讓過期的 PikPak 清單被當成新的，PikPak 連不上時管理端還誤顯示正常
  async function syncR2() {
    const part = await r2.sync();
    const base = (await library('db').catch(() => null)) || EMPTY;
    await share(withR2({ at: (base.at || 0) + 1, root: base.root, videos: base.videos, assets: [...base.assets] }, part), base.videos);
    return part;
  }

  /*
   * 點開影片才查 MKV 內建的字幕（FR-057）
   * 掃描與 R2 同步都不再讀影片檔；播放頁打開一支還沒查過的 MKV 時來問（/api/subs/影片代號），這時才讀檔頭與索引（約 0.3 到 1 MB）。
   * 查到的寫回共用的掃描結果（PikPak 的）或 R2 的同步結果（R2 的），之後片庫清單直接帶著，下一個人打開就不用再查。
   * 同一台後台同時有好幾個人打開同一支，只查一次。
   */
  const probing = new Map();
  const needsProbe = (v) => v && v.ext === 'mkv' && !(v.mkv && v.mkv.v === PROBE_V);
  // 改共用的那一份：讀資料庫最新的一份 → change(data) → 時間沒被別台換掉才存（被換掉就重讀再改一次）
  async function patchShared(change) {
    if (!store) { if (cache) { const data = { at: cache.at, root: cache.root, videos: cache.videos, assets: [...cache.assets] }; if (await change(data)) adopt(data); } return; }
    for (let i = 0; i < 3; i++) {
      const s = await store.loadScanWithAt();
      if (!s.raw) return;
      const data = await fromRaw(s.raw);
      const before = pool ? structuredClone(data.videos) : null;   // 改之前的樣子（FR-079：比對哪幾支有變）
      if (!(await change(data))) return;
      data.at = s.at + 1;   // 和 R2 同步一樣只多 1 毫秒：別台知道「有新的」而換上，又不把 PikPak 的掃描時間變成「剛剛」
      const packed = await pack(JSON.stringify(data));
      if (packed.length >= PACK_LIMIT) return;
      if (await store.saveScanIf(data.at, packed, s.at)) {
        adopt(data);
        if (pool) await poolUpdate({ ids: scanDiff(before, data.videos) }, '影片的字幕查好了');
        return;
      }
    }
  }
  async function probeNow(v) {
    const mkv = await mkvSubs.probe(v, { retries: 1 });   // 讀不到（逾時、斷線）會丟出錯誤：不記下來，下一個人打開時再查
    const same = (x) => x.path === v.path && x.bytes === v.bytes && x.modified === v.modified;
    if (v.source === 'r2') {
      if (!r2) return;
      const part = await r2.keepMkv(v, mkv);
      if (part) await patchShared(async (data) => { Object.assign(data, withR2(data, part)); return true; });
      return;
    }
    await patchShared(async (data) => {
      const x = data.videos.find(same);
      if (!x) return false;
      const assets = new Map(data.assets);
      await mkvSubs.attach([x], assets, [{ ...x, mkv }], { limit: 0 });
      data.assets = [...assets];
      return true;
    });
  }
  // 這支影片（片庫裡的那一份），需要的話先查好它的 MKV 字幕。回傳 { video, checked 查好了沒 }；找不到回傳 null
  async function withSubs(id) {
    let lib = await library(false), v = lib.byId.get(id);
    if (!v && store) { lib = await library('db'); v = lib.byId.get(id); }
    if (!v) return null;
    if (!needsProbe(v)) return { video: v, checked: true };
    if (!probing.has(id)) probing.set(id, probeNow(v).finally(() => probing.delete(id)));
    try { await probing.get(id); } catch (e) {
      console.warn('[mkvsubs] 點開時查不到，下一次打開再查：', id, (e && (e.name || e.message)) || e);   // 記錄裡只有影片代號，沒有檔名
      return { video: v, checked: false };
    }
    const now = (await library(false)).byId.get(id) || v;
    return { video: now, checked: !needsProbe(now) };
  }

  // 在背景重新掃描。先在資料庫佔位，半分鐘內已經有別台在掃就不重複掃。失敗就繼續用舊的那一份，下一次再試
  async function refresh() {
    try { if (await store.claimScan(Date.now(), 30000)) await rescan(); } catch { /* 下一次再試 */ }
  }

  // 給「送影片、送圖片」與沒有資料庫時用：拿一份掃描結果。
  //   how：false 手上有就用手上的；'db' 重新向資料庫要共用的那一份；true 重新掃描 PikPak
  async function library(how) {
    if (!store) {   // 沒有資料庫：只記在這一台，一分鐘內不重掃（最早的做法）
      if (how !== true && cache && Date.now() - cache.at < STALE) return cache;
      return rescan();
    }
    if (how === true) return rescan();   // 找不到的影片代號（可能是剛放的檔案）：增量的一輪就夠，不用每個資料夾都重讀
    if (how !== 'db' && cache) return cache;
    return (await sharedNow()) || rescan();
  }

  /*
   * PikPak 的影片加上資料庫的設定。第一次使用資料庫時，把 PikPak 裡現有的影片全部設成「已上架」，網站看起來和以前一樣。
   * how：這一次要多新的 PikPak 清單
   *   true     一定重新掃描（管理端按「重新讀取 PikPak」）
   *   'fresh'  超過一分鐘就先重新掃描再回應（打開管理端：管理員要看到剛放進去的檔案）
   *   'lazy'   先用記著的那一份馬上回應；超過一分鐘的話，回應之後在背景重新掃描，下一次就是新的（網站的片庫清單，FR-039）
   *   'keep'   記著的那一份不管多久都用（存完東西回傳資料：存的是設定，PikPak 裡的檔案沒有變，FR-037）
   * later：把「回應之後才做的事」交出去的方法（Cloudflare 上是 waitUntil，不交出去的話回應一送出工作就被中斷）；
   *        沒給就讓它自己在背景跑（這台電腦）
   */
  async function combined(how, admin = false, later = null) {
    // 全部資料一趟讀完（管理端要的會員、直播等也在這一趟），資料庫裡共用的掃描結果也順便看：比手上的新才換
    const read = () => store.snapshot({ admin, scanAt: cache ? cache.at : 0 });
    let snap = await read();
    // 時間用 meta 的 scan_at（FR-076：內容沒變的那幾輪只更新時間）
    if (snap.scan.raw && snap.scan.at > (cache ? cache.at : 0)) { try { adopt({ ...(await fromRaw(snap.scan.raw)), at: snap.scan.at }); } catch { /* 存壞了就當成沒有，下面會重掃 */ } }
    let lib = cache, error = null;
    const old = !lib || Date.now() - lib.at > STALE;
    if (how === true || !lib || (how !== 'keep' && how !== 'lazy' && old)) {
      // 掃不到（PikPak 連不上、帳密不對）：有上一次的就繼續用上一次的，並把原因帶出去
      // how === true 是管理端「重新讀取 PikPak」：每個資料夾都重讀（FR-076）
      try { lib = await rescan(how === true ? 'all' : 'step'); } catch (e) { error = reason(e); lib = lib || EMPTY; }
    } else if (how === 'lazy' && old) {
      const job = refresh();
      if (later) later(job);
    }
    // lib.root：PikPak 真的掃到過才算數。手上只有 R2 那一份時（PikPak 還沒掃成功過）先不做，免得把「第一次」用掉、PikPak 的影片之後不會自動上架
    if (!snap.settings.bootstrapped && !error && (lib.root || !r2)) {
      // 只有 PikPak 的影片：R2 的影片一律從草稿開始，由上片管線登記（FR-041）。
      // 「資料庫裡還沒有影片」也只看 PikPak 的：先登記過 R2 的草稿，不算
      if (!snap.videos.some((r) => !isR2(r.path)) && lib.videos.length) await store.importVideos(lib.videos.filter((v) => v.source !== 'r2').map((v) => ({ id: v.id, path: v.path })), 'published');
      await store.setSetting('bootstrapped', true);
      snap = await read();
    }
    // 檔案被搬到別的資料夾（例如改成一部作品一個資料夾）：把原本的設定接到新的位置，不必重新匯入、重新上架
    if (!error && lib.videos.length) {
      // R2 的影片不參加（FR-041）：兩條線各管各的，不會因為檔名一樣，就把 PikPak 影片的設定（包含「已上架」）接到 R2 的影片上
      const moved = movedVideos(lib.videos.filter((v) => v.source !== 'r2'), snap.videos.filter((r) => !isR2(r.path)));
      if (moved.length) {
        for (const m of moved) await store.moveVideo(m.from, m.to, m.path);
        snap = await read();
        if (pool) { const job = poolUpdate({ ids: moved.flatMap((m) => [m.from, m.to]) }, '檔案搬了位置'); if (later) later(job); }
      }
    }
    return { lib, snap, items: merge(lib, snap), error };
  }

  // 片庫裡的一支 MKV（管理端準備內建字幕用，FR-056）。手上那一份沒有就向資料庫要共用的那一份
  async function mkvVideo(id) {
    let v = (await library(false)).byId.get(id);
    if (!v && store) v = (await library('db')).byId.get(id);
    if (!v || v.ext !== 'mkv') throw Object.assign(new Error('找不到這支 MKV。'), { status: 404 });
    return v;
  }

  const admin = store && makeAdmin({
    store,
    adminHash: cfg.adminHash,
    isAdmin,
    members,
    anilist: makeAniList(),            // 整理管理端頁面交來的 AniList 資料（backend/anilist.js）；後台不自己連 AniList
    ai: cfg.ai || null,                // Workers AI：把英文介紹翻成日文。沒有時改用日文維基百科的介紹
    r2: r2 && { handle: r2.handle, sync: syncR2, remove: r2.remove },   // R2 的上片管線（FR-041）與刪除（FR-042）；沒有接上 R2 儲存桶時是 null
    wm,                                // 隱形水印（FR-043）；沒有接上 R2 儲存桶時是 null
    frames,                            // 第一幀縮圖（FR-047）；沒有接上 R2 儲存桶時是 null
    stats,                             // 流量統計（母版-FR-006）：/api/admin/stats/…
    guard,                             // 播放防盜（FR-064）：異常通知 /api/admin/guard/alerts；沒有接上 R2 儲存桶時是 null
    rescanWork: rescanVideos,          // 「重新讀取這部作品」（FR-076）：只重讀這幾支影片所在的 PikPak 資料夾
    // MKV 內建的字幕（FR-056）：/api/admin/subs/…。管理端頁面在背景替還沒抽好的影片準備（請後台抽，或交瀏覽器抽好的）
    subs: {
      prepare: async (id) => {
        const v = await mkvVideo(id);
        try { await mkvSubs.ensure(v); } catch (e) {
          if (e.status) throw e;   // 自己判斷的（沒有字幕、看不懂…）照原本的說
          // 讀影片檔逾時、斷線：說清楚是哪裡讀不到（管理端寫在「字幕」一段，PikPak 的會出現「用這台電腦準備」）
          throw Object.assign(new Error(`${isR2(v.path) ? 'R2' : 'PikPak'} 太慢或暫時連不上`), { status: 502 });
        }
        return { ok: true };
      },
      putFile: async (id, name, buf) => mkvSubs.putFile(await mkvVideo(id), name, buf),
      finish: async (id, info) => mkvSubs.finish(await mkvVideo(id), info),
    },
    // 現況：合併好的影片清單與資料庫的全部設定（改影片、匯入前先看一眼用）
    load: async (how) => { const { items, snap } = await combined(how); return { items, snap }; },
    state: async (how) => {
      const { items: every, snap, error } = await combined(how, true);
      // R2 的影片不走「從 PikPak 匯入」：還沒登記的（上片管線傳到一半）先不列出來，同步完就會登記成草稿（FR-041）
      const items = every.filter((v) => !(v.source === 'r2' && v.status === 'new'));
      const lives = new Map(snap.lives.map((l) => [l.member_id, l]));   // 一個帳號一個直播：用會員代號就找得到
      return {
        // 來源狀態：PikPak 連不連得上、讀的是哪個資料夾、裡面有幾支影片、清單是什麼時候讀的；
        // r2 是有沒有接上 R2 儲存桶、裡面有幾支影片（沒接上是 null）
        ...adminState(items, snap, { ok: !error, error, root: cfg.root, files: items.filter((v) => !v.missing && v.source !== 'r2').length, scannedAt: cache && cache.root ? new Date(cache.at).toISOString() : null, direct: cfg.mode === 'redirect',   // cache.root：PikPak 真的讀成功過才有時間；手上只有 R2 那一份時是「還沒讀過」
          r2: r2 ? { files: items.filter((v) => v.source === 'r2' && !v.missing).length } : null }),
        stats: snap.stats,
        members: snap.members.map((m) => ({ id: m.id, email: m.email, name: m.name, status: m.status, role: m.role, invite: m.invite, createdAt: m.created_at, lastLoginAt: m.last_login_at,
          // 這個帳號的直播（沒有綁就是 null）：直播代號、Cloudflare 的直播輸入識別碼、節目名稱
          live: lives.has(m.id) ? { id: lives.get(m.id).id, inputId: lives.get(m.id).input_id, title: lives.get(m.id).title, about: lives.get(m.id).about || '', bio: lives.get(m.id).bio || '' } : null })),
        // 即時輸入的清單（Cloudflare 上有哪些）：memberId 是 null 的就是待用的，「綁定直播」從這些裡面挑
        liveInputs: snap.liveInputs.map((i) => ({ id: i.input_id, name: i.name, createdAt: i.created_at, memberId: i.member_id || null })),
        invites: snap.invites.map((i) => ({ code: i.code, note: i.note || '', maxUses: i.max_uses, used: i.used })),
        registration: modeOf(snap.settings),
        // 播放防盜的異常通知（FR-064）：新的在前，最多 50 筆。沒有 R2 時是 null（狀態頁不顯示那一段）
        alerts: guard ? await guard.alerts().catch(() => []) : null,
      };
    },
  });

  /*
   * 片庫的舊池與新池（FR-079，計畫：Docs/plan/片庫舊池新池-只加入的增量更新-計畫-2026-12-03.md；表的讀寫見 backend/pool.js）。
   * 第 1 步：網站照用下面 FR-078 的片庫清單，觀眾看不出差別；這裡在背景把舊池建起來、維持到最新：
   *   - 有變動時「只算有關的那幾支」放進新池、導入（poolUpdate）：管理端存了東西（handle 裡，照 pool.js 的 scopeOf 對照）、
   *     PikPak 或 R2 的檔案有變（share、patchShared，比對存之前與存之後）、檔案搬了位置（combined）。
   *   - 每小時對帳一次（reconcile）：用以前「算全部」的方法算一次，和舊池每支的最後一筆比，不一樣的補上，並寫一行記錄。
   *     「只算有關的」做得對，補上的應該一直是 0；不是 0 就是漏了某一種情況。對帳連續幾天都是 0，才進第 2 步讓網站改用舊池。
   * 這些都在回應之後做，出錯只寫記錄、標成要盡快對帳，不影響網站。
   */
  const pool = store ? makePool({ db: cfg.db }) : null;
  const POOL_CHECK_MS = 60 * 60 * 1000;   // 對帳：每小時一次（使用者 2026-12-03：照建議）
  let poolLook = 0;
  // 舊池的一筆：網站片庫清單裡那一支的樣子（publicVideo），加上排序用的上架時間與檔案時間（_o；第 2 步網站排順序用）
  const bodyOf = (v) => JSON.stringify({ ...publicVideo(v), _o: [v.publishedAt || '', v.modified || 0] });
  // 手上的掃描結果比資料庫裡的舊就換上（別台剛掃到的），免得用舊的算出來的一筆蓋掉新的
  async function freshLibrary() {
    const s = await store.loadScanWithAt(cache ? cache.at : null);
    if (s.raw && (!cache || s.at > cache.at)) adopt({ ...(await fromRaw(s.raw)), at: s.at });
    return cache || EMPTY;
  }
  // 加上同一部作品、同一個資料夾的：
  //   同一部作品：改一集的分類、標籤、AniList，存在作品上，每一集一起變（就算各季放在不同的資料夾）。
  //   同一個資料夾：改了一支的系列，同資料夾其他集「照資料夾自動歸的系列」可能跟著變（library.js 的 folderSeries）
  function widen(ids, series, lib, places) {
    const out = new Set(ids), sids = new Set(series), dirs = new Set();
    for (const p of places) if (out.has(p.id) && p.series_id) sids.add(p.series_id);
    for (const p of places) if (out.has(p.id) || sids.has(p.series_id)) { out.add(p.id); dirs.add(dirOf(p.path)); }
    for (const id of ids) { const v = lib.byId.get(id); if (v) dirs.add(dirOf(v.path)); }
    for (const p of places) if (dirs.has(dirOf(p.path))) out.add(p.id);
    for (const v of lib.videos) if (dirs.has(dirOf(v.path))) out.add(v.id);
    return [...out];
  }
  // 這幾支影片現在的樣子：只讀它們自己的資料（store.snapshotFor），和「算全部」用同一套合併（merge）與整理（publicVideo）
  async function recordsFor(ids, lib) {
    const snap = await store.snapshotFor(ids);
    const scan = { root: lib.root, videos: ids.map((id) => lib.byId.get(id)).filter(Boolean) };
    const items = new Map(merge(scan, snap).map((v) => [v.id, v]));
    return ids.map((id) => {
      const v = items.get(id);
      return v && v.status === 'published' && !v.missing ? { vid: id, body: bodyOf(v) } : { vid: id, gone: true };
    });
  }
  // 有變動：只算有關的那幾支，放進新池、導入。scope 見 pool.js 的 scopeOf；範圍不好說的（all）交給對帳
  async function poolUpdate(scope, why) {
    if (!pool || !scope) return;
    const started = Date.now();
    try {
      if (scope.all) { await pool.markDirty(); console.log(`[pool] ${why}：影響的範圍不好說，交給對帳（盡快）`); return; }
      if (!(scope.ids || []).length && !(scope.series || []).length) return;
      const lib = await freshLibrary();
      const ids = widen(scope.ids || [], scope.series || [], lib, await store.videoPlaces());
      const added = await pool.put(await recordsFor(ids, lib));
      console.log(`[pool] 導入（${why}）：算了 ${ids.length} 支，舊池多了 ${added} 筆；花 ${Date.now() - started} 毫秒`);
    } catch (e) {
      console.warn('[pool] 導入出錯，交給對帳（盡快）：', (e && e.message) || e);
      await pool.markDirty().catch(() => {});
    }
  }
  // 對帳：用以前的方法把全部算一次，和舊池比，不一樣的補上（第一次就是把舊池建起來）
  async function reconcile(why) {
    const started = Date.now();
    try {
      const { items } = await combined('keep');
      const live = items.filter((v) => v.status === 'published' && !v.missing);
      const r = await pool.sync(live.map((v) => ({ vid: v.id, body: bodyOf(v) })));
      const st = await pool.stats();
      console.log(`[pool] 對帳（${why}）：片庫 ${live.length} 支、對帳前舊池裡上架的 ${r.before} 支；補了 ${r.added} 筆（新的 ${r.fresh}、內容不同 ${r.changed}、該下架 ${r.gone}）；舊池共 ${st.rows} 筆、上架的 ${st.live} 支、新池 ${st.inbox} 筆；花 ${Date.now() - started} 毫秒`);
      return r;
    } catch (e) {
      console.warn('[pool] 對帳出錯，下一次再試：', (e && e.message) || e);
      await pool.markDirty().catch(() => {});
      return null;
    }
  }
  // 網站有人來時順便看一下要不要對帳（和 PikPak 的背景掃描一樣），一台後台一分鐘最多看一次；同一時間只有一台做
  function maybeReconcile(later) {
    if (!pool) return;
    const now = Date.now();
    if (now < poolLook) return;
    poolLook = now + 60000;
    const job = (async () => {
      const why = await pool.claimCheck(now, POOL_CHECK_MS);
      if (why) await reconcile({ first: '第一次，建舊池', dirty: '有改動要盡快', due: '每小時' }[why] || why);
    })().catch(() => {});
    if (later) later(job);
  }

  /*
   * 網站的片庫清單算好一次就記住（FR-078，分頁計畫第 2 步）。
   * 以前每一個來看網站的人、每打開一頁：從資料庫讀出全部影片（2,231 支）與設定、和 PikPak 的清單合起來、整理成 3.3 MB 再送出，
   * 正式站每次要等 1.6～2 秒（2026-12-03 量的）。現在：
   *   1. 先問資料庫一個很小的問題「版本是多少」（store.publicKey：PikPak 內容的版本＋管理端改東西的次數）。
   *   2. 這一台記著的那一份是同一個版本（而且不超過 PUB_MS）：直接用。
   *   3. 不是的話，拿同一個 Cloudflare 機房裡別台算好的（Cache API，見 backend/edge.js；這台電腦沒有）。
   *   4. 都沒有才自己算（和以前同一套算法），算好記住、也放進機房的快取。
   * 算好的拆成兩份（backend/catalog-lite.js）：索引（/api/catalog.js 給，找片、排序、分頁、畫卡片用）與細節（播放頁才要）。
   * 播放熱度（推薦影片的順序）沒有算在版本裡：最多晚 PUB_MS 才換。管理端改了東西馬上換版本（handle 裡的 bumpPublic）。
   */
  const PUB_MS = 10 * 60 * 1000;
  const LITE_FORMAT = 'l1';   // 拆法改了就換這個：機房快取裡舊格式的那一份不會被拿來用
  let pub = null, building = null;
  const enc = (text) => new TextEncoder().encode(text), dec = (bytes) => new TextDecoder().decode(bytes);

  // 自己算一份：和以前片庫清單同一套算法（'lazy'：用記著的 PikPak 清單，舊了就在背景更新，FR-039），再拆成索引與細節
  async function buildPublic(key, later) {
    const { items, snap, error, lib } = await combined('lazy', false, later);
    const registration = modeOf(snap.settings);   // 現在的註冊方式（網站據此決定註冊視窗的樣子）
    // 掃不到 PikPak、手上也沒有任何一份（第一次）：照實說原因。這一份不記住，下一個人再試
    if (error && !lib.at) return { keep: false, liteJson: JSON.stringify({ source: 'pikpak', videos: [], error, registration }), details: new Map() };
    const part = splitCatalog(publicCatalog(items, snap));
    return { keep: true, liteJson: JSON.stringify({ ...part.head, registration, v: key, lite: true, works: part.works, videos: part.videos }), details: part.details };
  }

  // 一份算好的片庫清單：liteJson 索引（字串，直接接在回應裡）、index() 拆開的索引、detailsOf() 幾支影片的細節
  function makePub(ekey, key, liteJson, details, via) {
    let ix = null, det = details || null, loading = null;
    return {
      ekey, key, liteJson, via,
      index() {
        if (!ix) { const o = JSON.parse(liteJson); ix = { works: o.works || {}, series: o.series || [], byId: new Map((o.videos || []).map((v) => [v.id, v])) }; }
        return ix;
      },
      // { 代號: 細節 }，不在片庫裡的代號不列。從機房快取拿的那一份沒有帶細節：用到時才去拿（機房快取沒有就自己算）
      async detailsOf(ids, origin, later) {
        if (!det) {
          loading ||= (async () => {
            const got = ekey && await edge.get(origin, `catalog/${ekey}/details`, async () => enc(JSON.stringify(Object.fromEntries((await buildPublic(key, later)).details))), later);
            det = got ? new Map(Object.entries(JSON.parse(dec(got.bytes)))) : (await buildPublic(key, later)).details;
          })().finally(() => { loading = null; });
          await loading;
        }
        const out = {};
        for (const id of ids) if (det.has(id)) out[id] = det.get(id);
        return out;
      },
    };
  }

  // 現在這個版本的片庫清單。via：mem 這一台記著的、edge 機房快取的、build 剛算的
  async function publicNow(request, later) {
    const k = await store.publicKey();
    const now = clock();
    const ekey = `${LITE_FORMAT}/${k.key}.${Math.floor(now / PUB_MS)}`;
    // PikPak 的清單超過一分鐘：回應之後在背景看一下有沒有變（和以前一樣，FR-039；自己算的那一種在 combined 裡已經看過）
    const freshen = () => { if (now - k.scanAt > STALE) { const job = refresh(); if (later) later(job); } };
    if (pub && pub.ekey === ekey) { freshen(); pub.via = 'mem'; return pub; }
    if (!building || building.ekey !== ekey) {
      const origin = new URL(request.url).origin;
      const job = (async () => {
        let built = null;
        const got = await edge.get(origin, `catalog/${ekey}/lite`, async () => {
          built = await buildPublic(k.key, later);
          return built.keep ? enc(built.liteJson) : null;
        }, later);
        if (!got) return makePub(null, k.key, built.liteJson, built.details, 'build');   // 讀不到 PikPak 的那一種：不記住
        if (built) {
          pub = makePub(ekey, k.key, built.liteJson, built.details, 'build');
          // 細節也放進機房快取給別台用：回應之後才做（這台電腦沒有機房快取，就不做）
          if (edge.on) {
            const details = built.details;
            const put = edge.get(origin, `catalog/${ekey}/details`, async () => enc(JSON.stringify(Object.fromEntries(details))), later).catch(() => {});
            if (later) later(put);
          }
        } else {
          pub = makePub(ekey, k.key, dec(got.bytes), null, 'edge');
          freshen();
        }
        return pub;
      })().finally(() => { if (building && building.job === job) building = null; });
      building = { ekey, job };
    }
    return building.job;
  }

  // 片庫清單：寫成一小段程式，網頁用一行 <script> 就能在其他程式執行前拿到資料
  async function catalogScript(request, later) {
    const started = Date.now();
    let body, via = '';
    try {
      if (store) {
        // 播放頁（FR-078）：網址帶著 ?v=影片代號（後台送出播放頁時寫上的，見 backend/preview.js 的 withPreview），順便帶上那一支的細節
        const url = new URL(request.url), want = url.searchParams.get('v');
        const [p, me] = await Promise.all([publicNow(request, later), members.memberOf(request)]);
        via = p.via;
        const [progress, live, more] = await Promise.all([
          // 會員：目前登入的是誰、他的觀看進度
          me ? store.progressOf(me.id) : {},
          // 正在播的直播（一個帳號一個）。問不到就當成沒有，不影響片庫清單。
          // 播放用的網址只給登入的會員與管理員（和影片內容同一條規則）
          streams ? (async () => streams.list(!!me || (await isAdmin(request, me))))().catch(() => []) : [],
          want && /^[0-9a-f]{12}$/.test(want) ? p.detailsOf([want], url.origin, later) : null,
        ]);
        const extra = { auth: true, me: publicMember(me), progress, streams: live };
        if (more && Object.keys(more).length) extra.more = more;
        // 索引是記著的字串，不再重新整理一次：把這個人的部分接在後面
        body = p.liteJson.slice(0, -1) + ',' + JSON.stringify(extra).slice(1);
        maybeReconcile(later);   // 舊池的對帳（FR-079）：回應之後才做
      } else {
        const { videos } = await library();
        data = {
          source: 'pikpak',
          videos: videos.map((v) => ({
            id: v.id, src: '/media/' + v.id, ext: v.ext, size: sizeText(v.bytes), date: v.date,
            kind: v.kind, title: v.title, epTitle: v.epTitle, season: v.season, episode: v.episode,
            plot: v.plot, year: v.year, logo: v.logo, banner: v.banner, thumb: v.thumb,
            subs: v.subs && v.subs.length ? v.subs : undefined,
          })),
        };
        body = JSON.stringify(data);
      }
    } catch (e) {
      // 讀不到時仍然回應，讓網站顯示原因，而不是退回示範資料
      body = JSON.stringify({ source: 'pikpak', videos: [], error: reason(e) });
    }
    const headers = { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' };
    // 花了多久、片庫清單從哪裡來（FR-078）：瀏覽器的開發者工具看得到，上架後量快慢用
    if (via) headers['Server-Timing'] = `catalog;desc="${via}";dur=${Date.now() - started}`;
    return new Response('window.OO_CATALOG = ' + body + ';\n', { headers });
  }

  // /api/details?ids=代號,代號（FR-078）：影片的細節 { v 片庫清單的版本, more: { 代號: 細節 } }。播放頁換到下一集時來拿
  async function detailsJson(request, later) {
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (request.method !== 'GET') return new Response(null, { status: 405 });
    if (!store) return json({ error: 'not found' }, 404);
    const url = new URL(request.url);
    const ids = [...new Set((url.searchParams.get('ids') || '').split(','))].filter((x) => /^[0-9a-f]{12}$/.test(x)).slice(0, 100);
    try {
      const p = await publicNow(request, later);
      return json({ v: p.key, more: await p.detailsOf(ids, url.origin, later) });
    } catch {
      return json({ error: 'upstream error' }, 502);
    }
  }

  // /api/subs/影片代號（FR-057）：{ subs 和片庫清單裡同一種寫法, checked 這支 MKV 查好了沒（false：這次讀不到，下次打開再查） }
  async function subsList(request, id) {
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', Vary: 'Cookie' } });
    try {
      let row = null;
      if (store) {
        // 先看人，再查檔案：沒資格看這支影片的人，不會讓後台去讀 PikPak
        const me = await members.memberOf(request);
        const admin = await isAdmin(request, me);
        if ((await store.statusOf(id)) !== 'published') { if (!admin) return json({ error: 'not found' }, 404); }
        else if (!me && !admin) return json({ error: '請先登入' }, 401);
        row = await store.wmOf(id).catch(() => null);
      }
      const got = await withSubs(id);
      if (!got) return json({ error: 'not found' }, 404);
      const v = got.video, fp = `${v.bytes}-${v.modified}`;
      const ready = store ? (await store.subsReadyOf(id)) === fp : false;
      // 和片庫清單（backend/library.js）同樣的整理：抽好的標 ready；開了隱形水印的不列要從影片檔讀的圖片字幕
      let subs = (v.subs || []).map((x) => (x.from === 'mkv' && x.format === 'ass' && ready ? (({ prep, ...rest }) => ({ ...rest, ready: true }))(x) : x));
      if (wmActive(wmInfo(row && row.wm))) subs = subs.filter((x) => x.format !== 'pgs');
      return json({ subs, checked: got.checked });
    } catch (e) {
      return json({ error: 'upstream error' }, e.status >= 400 ? e.status : 502);
    }
  }

  // 把一個檔案送給瀏覽器（直連或轉送）
  async function send(request, path, ext, mode, image, sub = false) {
    if (sub) {
      // 字幕：原封不動轉送，文字編碼（UTF-8、UTF-16、GBK、Big5）由播放頁自己判斷（site/js/subs.js）
      const up = await openMedia(cfg, path, { signal: request.signal });
      if (!up.ok) { await up.body?.cancel().catch(() => {}); return new Response('upstream error', { status: up.status >= 400 ? up.status : 502 }); }
      // 網址帶著字幕檔的版本（?v=，FR-056）：換了檔案網址就不同，可以記久一點；沒帶的（舊的網頁）照舊只記 10 分鐘
      const keep = new URL(request.url).searchParams.has('v') ? 'private, max-age=86400' : 'private, max-age=600';
      // 先整份讀進來再送（字幕很小，最大幾 MB）：直接接著上游的串流送，中間又要等 R2 查字型時，
      // 這台電腦的 Node 偶爾會把沒人參考的上游回應回收、順手取消它的內容，字幕就送不出去（2026-11-22 檢查時遇到）
      if (request.method === 'HEAD') { await up.body?.cancel().catch(() => {}); return new Response(null, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': keep, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' } }); }
      const buf = await up.arrayBuffer();
      return new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': keep, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(buf.byteLength) } });
    }
    if (mode === 'redirect') {
      let hit = links.get(path);
      if (!hit || hit.until < Date.now()) {
        const url = await resolveLink(cfg, path);
        hit = url ? { url, until: Date.now() + 10 * 60 * 1000 } : null;
        if (hit) links.set(path, hit);
      }
      // Vary: Cookie：瀏覽器記住的轉址只在同一個登入狀態下有效，登出之後不會沿用
      if (hit) return new Response(null, { status: 302, headers: { Location: hit.url, 'Cache-Control': 'private, max-age=300', Vary: 'Cookie' } });
      // 拿不到臨時網址，就退回轉送
    }
    const head = request.method === 'HEAD';
    const up = await openMedia(cfg, path, { range: request.headers.get('range') || undefined, method: head ? 'HEAD' : 'GET', signal: request.signal });
    const headers = new Headers({
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': image ? 'private, max-age=600' : 'private, no-store',
    });
    for (const k of ['content-length', 'content-range']) {
      const x = up.headers.get(k);
      if (x) headers.set(k, x);
    }
    return new Response(head ? null : up.body, { status: up.status, headers });
  }

  /*
   * 聊天室的通行證：這個請求的人是誰、能不能發言、能不能刪別人的訊息。
   * 聊天室本身（backend/chat-room.js）跑在 Cloudflare 的另一個執行環境裡，讀不到登入狀態，所以由這裡先查好交給它。
   * 正式站的入口（worker-core.js）與這台電腦的開發伺服器（tools/dev.mjs）都呼叫這一個，判斷只有一套。
   *   status 404：沒有這場直播，或它沒有在播（沒在播就沒有聊天室）
   *   who.role：host 主播（這場直播綁的那個帳號）、admin 管理員、member 會員、guest 訪客（只能看）
   *   session：這一場的代號。換了一場，聊天室會把上一場的內容清掉
   */
  async function chat(request, liveId) {
    const s = streams ? await streams.find(liveId) : null;
    if (!s) return { status: 404 };
    const me = await members.memberOf(request);
    const admin = await isAdmin(request, me);
    const who = me ? { id: me.id, name: me.name, role: me.id === s.member ? 'host' : admin ? 'admin' : 'member', post: true, mod: admin }
      : admin ? { id: 'admin', name: '管理員', role: 'admin', post: true, mod: true }   // 用管理端密碼登入、沒有會員身分
      : { id: '', name: '', role: 'guest', post: false, mod: false };
    return { status: 200, who, session: s.video || s.id };
  }

  /*
   * 分享連結的預覽（FR-070，見 backend/preview.js）：播放頁 /watch?v=影片代號 送出之前，查這支影片的標題、系列名稱、縮圖。
   * 用和網站片庫清單同一份資料（'lazy'：記著的那一份，不讓來抓預覽的程式等掃描）。只有已上架的影片；查不到或出錯是 null，網頁照原樣送
   */
  async function preview(request, later = null) {
    const id = new URL(request.url).searchParams.get('v') || '';
    if (!store || !/^[0-9a-f]{12}$/.test(id)) return null;
    try {
      // 用記住的片庫清單（FR-078）：不再為了一個預覽把全部影片重算一次
      const p = await publicNow(request, later);
      const ix = p.index(), lite = ix.byId.get(id);
      if (!lite) return null;
      const origin = new URL(request.url).origin;
      const more = await p.detailsOf([id], origin, later);
      return previewOf({ videos: [joinVideo(ix.works, lite, more[id])], series: ix.series }, id, origin);
    } catch { return null; }
  }

  handle.chat = chat;   // 後台除了處理請求的 handle，另外帶著 chat 這個工具
  handle.preview = preview;   // 和分享連結的預覽（FR-070）
  // 舊池（FR-079）：檢查用（tests/pool.mjs）與第 2 步網站改用舊池時用。沒有資料庫時是 null
  handle.pool = pool && { reconcile, update: poolUpdate, stats: () => pool.stats(), latest: (ids) => pool.latest(ids) };
  return handle;

  /*
   * 播放防盜（FR-064）的兩個入口。
   *   POST /api/play        { sid 播放頁手上的舊代號（沒有就不給）} → { sid }；管理員回 { free: true }（網址不用帶代號）
   *   POST /api/play/alive  { sid } → { ok: true }；別的畫面在播 409 { error: 'other' }；停用太久 410 { error: 'expired' }
   * 要登入的會員；沒有 R2 的站一律回 { free: true }（沒有要保護的影片）
   */
  async function play(request, alive) {
    const out = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (!(request.headers.get('content-type') || '').includes('application/json')) return out({ error: '格式不對。' }, 415);
    let body = {};
    try { body = await request.json(); } catch { /* 沒有內容 */ }
    if (!guard) return out({ free: true });
    try {
      const me = await members.memberOf(request);
      if (await isAdmin(request, me)) return out({ free: true });
      if (!me) return out({ error: '請先登入。' }, 401);
      if (!alive) return out(await guard.start(me.id, body && body.sid));
      const no = await guard.check(me.id, body && body.sid);
      return no ? out({ error: no.error }, no.status) : out({ ok: true });
    } catch (e) {
      return out({ error: '暫時連不上。' }, 502);
    }
  }
  // 播放防盜不給的時候：403 代號不對、409 別的畫面在播、410 停用太久、429 抓得太快。內容是簡短的原因，播放頁看狀態碼就知道怎麼辦
  function refuse(no) {
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-OO-Guard': no.error };
    if (no.retry) headers['Retry-After'] = String(no.retry);
    return new Response(no.error, { status: no.status, headers });
  }

  // 回傳 null 代表「這個網址不歸後台管」，由呼叫的人去找網站的檔案
  // later：把「回應之後才做的事」交出去的方法（Cloudflare 上是 waitUntil）；這台電腦不用給
  async function handle(request, later = null) {
    const url = new URL(request.url);
    if (url.pathname === '/api/catalog.js') {
      return request.method === 'GET' ? catalogScript(request, later) : new Response(null, { status: 405 });
    }
    if (url.pathname === '/api/details') return detailsJson(request, later);
    // 流量統計（母版-FR-006）：網站的頁面送來的一件事。寫進資料庫的工作交給 later，回應不用等它
    if (url.pathname === '/api/seen') return stats ? stats.hit(request, url, later) : new Response('not found', { status: 404 });
    if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/admin') {
      const writes = !['GET', 'HEAD'].includes(request.method);
      if (writes) memo.clear();   // 管理端改了東西：記著的影片、會員資料全部忘掉（FR-069）
      if (!admin) return new Response(JSON.stringify({ error: '後台沒有接上資料庫。' }), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
      // 舊池（FR-079）：這次改的會影響哪幾支（pool.js 的 scopeOf）。匯入要看請求內容裡的 ids，先複製一份請求來讀
      const scope = writes && pool ? scopeOf(request.method, url.pathname.replace(/^\/api\/admin/, '') || '/') : null;
      const peek = scope && scope.body ? request.clone().json().catch(() => ({})) : null;
      const res = await admin(request, url);
      // 改成功了（FR-078）：網站的片庫清單換一個版本，每一台後台下一次都重算，網站馬上看得到（不用等 10 分鐘）
      if (writes && res.status < 400) {
        pub = null;
        await store.bumpPublic().catch(() => {});
        if (scope) {
          const sc = scope.body ? { ids: (((await peek) || {}).ids || []).map(String).slice(0, 5000), why: scope.why } : scope;
          const job = poolUpdate(sc, sc.why);
          if (later) later(job); else await job;   // Cloudflare 上回應之後才做；這台電腦（與檢查）等它做完
        }
      }
      // 管理端「重新讀取 PikPak」（每個資料夾都重讀）：之後對帳一次（使用者 2026-12-03 照建議）
      if (pool && request.method === 'GET' && url.pathname === '/api/admin/state' && url.searchParams.has('rescan') && res.status < 400) {
        const job = pool.markDirty().catch(() => {});
        if (later) later(job); else await job;
      }
      return res;
    }
    if (members && (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/me/'))) return members.handle(request, url);
    const poster = url.pathname.match(/^\/api\/streams\/(l[0-9a-f]{10})\/poster$/);
    if (poster) return streams && request.method === 'GET' ? streams.poster(poster[1]) : new Response('not found', { status: 404 });
    // 播放防盜（FR-064）：按播放時要一個畫面代號；播放頁開著時回報「還開著」。只收 JSON（別的網站用表單偷送的會被擋下）
    if (url.pathname === '/api/play' || url.pathname === '/api/play/alive') return play(request, url.pathname.endsWith('/alive'));
    // 這支影片的字幕清單（FR-057）：還沒查過的 MKV 這時才查。誰能拿和影片內容同一條規則
    const subsAsk = url.pathname.match(/^\/api\/subs\/([0-9a-f]{12})$/);
    if (subsAsk) {
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      return subsList(request, subsAsk[1]);
    }
    // 開了隱形水印的影片（FR-043）：/media/代號/index.m3u8 是播放清單，/media/代號/第幾段.ts 是一段影片。
    // 誰能看和一般影片同一條規則；每一段給 A 版還是 B 版，由後台依「看的人」決定（backend/wm.js）
    const seg = url.pathname.match(/^\/media\/([0-9a-f]{12})\/(index\.m3u8|(\d{1,5})\.ts)$/);
    if (seg) {
      if (!wm) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try {
        const row = await wmRow(seg[1]);
        const info = row ? wmInfo(row.wm) : null;
        if (!row || !wmActive(info)) return new Response('not found', { status: 404 });
        const me = await viewerOf(request);
        const admin = await isAdmin(request, me);
        if (row.status !== 'published') { if (!admin) return new Response('not found', { status: 404 }); }
        else if (!me && !admin) return new Response('請先登入', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        const n = seg[3] === undefined ? null : Number(seg[3]);
        // 播放防盜（FR-064）：管理員以外，要帶著這個帳號現在的畫面代號；每一段從額度扣掉它的長度（播放清單不扣）
        let sid = null;
        if (!admin) {
          sid = url.searchParams.get('p');
          const no = n === null || request.method === 'HEAD' ? await guard.check(me.id, sid) : await guard.take(me.id, sid, seg[1], Number(info.ready.durs[n]) || 0);
          if (no) return refuse(no);
        }
        // 看的人：會員用自己的代號；用管理端密碼登入、沒有會員身分的，記成 admin
        return await wm.serve(request, seg[1], info.ready, n, me ? me.id : 'admin', sid, later);
      } catch (e) {
        return new Response('upstream error', { status: e.status >= 400 ? e.status : 502 });
      }
    }
    // 第一幀縮圖（FR-047）：和影片旁邊的縮圖一樣，誰都拿得到
    const fr = url.pathname.match(/^\/frame\/([0-9a-z-]{1,40})\.jpg$/);
    if (fr) {
      if (!frames) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try { return await frames.send(request, fr[1]); } catch { return new Response('upstream error', { status: 502 }); }
    }
    // 第三段只有字幕的字型才有：/sub/字幕代號/f第幾個（FR-054、FR-056）
    const m = url.pathname.match(/^\/(media|art|sub)\/([0-9a-f]{12})(?:\/f(\d{1,3}))?$/);
    if (!m || (m[3] !== undefined && m[1] !== 'sub')) return null;
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    // 開發時可以在網址後面加 ?mode=redirect 或 ?mode=relay，臨時換一種送法來比較
    const ask = cfg.allowModeOverride ? url.searchParams.get('mode') : null;
    const mode = ask === 'redirect' || ask === 'relay' ? ask : cfg.mode || 'relay';
    try {
      let lib = null;   // 找到它的那一份掃描結果（字幕要用它找所屬的影片）
      const find = async (how) => {
        lib = await library(how);
        if (m[1] === 'media') return lib.byId.get(m[2]);
        const a = lib.assets.get(m[2]);
        // 字幕只從 /sub/ 給、圖片只從 /art/ 給：字幕不能繞過會員檢查，從圖片的網址拿到
        return a && (a.kind === 'sub') === (m[1] === 'sub') ? a : null;
      };
      // 手上那一份找不到：可能是別台後台剛掃到的新檔案，先向資料庫要共用的那一份；
      // 還是沒有、而且那一份已經超過一分鐘，才重新掃描 PikPak（一分鐘內不為了找不到的代號重掃，免得亂打的網址讓後台一直去掃）
      let item = await find(false);
      if (!item && store) item = await find('db');
      if (!item && (!cache || Date.now() - cache.at > STALE)) item = await find(true);
      if (!item) return new Response('not found', { status: 404 });
      // 影片內容：已上架的給登入的會員與管理員；還沒上架的只給管理員（管理端要預覽）
      // 字幕跟著它的影片走：影片是不是已上架、看的人有沒有登入
      if (store && m[1] !== 'art') {
        const me = await viewerOf(request);
        const admin = await isAdmin(request, me);
        const vid = m[1] === 'sub' ? item.video : m[2];
        if ((await recall('status', vid, () => store.statusOf(vid))) !== 'published') { if (!admin) return new Response('not found', { status: 404 }); }
        else if (!me && !admin) return new Response('請先登入', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      // 字幕（母版-FR-008，FR-056，backend/mkvsubs.js）
      if (m[1] === 'sub') {
        const font = m[3] === undefined ? null : Number(m[3]);
        // MKV 內建的字幕與它的字型（FR-054）
        if (item.track != null) return await mkvSubs.serve(request, item, m[2], font);
        const video = lib && lib.byId.get(item.video);
        // 外掛字幕所屬的影片抽好的字型（後製的 .ass 常是從影片裡拿出來改的，用得到字幕組的字型）
        if (font !== null) return await mkvSubs.fontOf(request, video, font);
        // 外掛的字幕本身：照原本的方式送（R2 從儲存桶、PikPak 轉送），另外帶上影片抽好的字型
        const res = item.source === 'r2' ? (r2 ? await r2.send(request, item, 'sub') : new Response('not found', { status: 404 })) : await send(request, item.path, item.ext, mode, false, true);
        const fonts = res.ok ? await mkvSubs.fontsFor(video, m[2]).catch(() => null) : null;
        if (fonts) res.headers.set('X-OO-Fonts', fonts);
        return res;
      }
      // R2 的影片、圖片（FR-041）：一律由後台從儲存桶送，沒有直連，也不給任何可以轉傳的網址
      if (item.source === 'r2') {
        // 開了隱形水印的影片（FR-043）：沒有藏記號的原檔只給管理員（處理工具要抓它）；會員只能拿一段一段、藏了記號的
        if (m[1] === 'media' && wm && store) {
          const row = await wmRow(m[2]);
          const me = await viewerOf(request);
          if (!(await isAdmin(request, me))) {
            if (row && wmActive(wmInfo(row.wm))) return new Response('not found', { status: 404 });
            // 播放防盜（FR-064）：一次只送一小塊（CHUNK_SECS 秒份），送多少從額度扣多少（照位元組換算成影片的秒數）
            const bps = bytesPerSec(item.bytes, row ? Number(row.secs) || 0 : 0, guard.GUARD);
            const part = plannedRange(request.headers.get('range'), item.bytes, chunkOf(bps, guard.GUARD));
            if (part === false) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${item.bytes}` } });
            const sid = url.searchParams.get('p');
            const no = request.method === 'HEAD' ? await guard.check(me.id, sid) : await guard.take(me.id, sid, m[2], (part.end - part.start + 1) / bps);
            if (no) return refuse(no);
            return await r2.send(request, item, m[1], request.method === 'HEAD' ? null : part, later);
          }
        }
        return r2 ? await r2.send(request, item, m[1]) : new Response('not found', { status: 404 });
      }
      return await send(request, item.path, item.ext, mode, m[1] === 'art', false);
    } catch (e) {
      return new Response('upstream error', { status: e.status >= 400 ? e.status : 502 });
    }
  }
}
