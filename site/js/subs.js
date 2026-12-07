/*
 * 播放頁的字幕（FR-040、母版-FR-008）
 * ------------------------------------------------------------
 * 一支影片的字幕清單（片庫清單的 subs，後台排好）：影片旁邊同名的字幕檔（外掛，from: 'file'）在前，
 * MKV 裡內建的（from: 'mkv'）在後。內建的有兩種格式：
 *   ass  文字字幕（MKV 裡的 ASS、SSA、SRT 都抽成 .ass）：交給 JASSUB（開源，把 libass 編譯成瀏覽器能跑的版本，
 *        放在 vendor/jassub/，版本 2.5.38，更新方式見 tools/vendor-jassub.mjs）畫在影片上面的一層畫布上，
 *        字型、外框、位置、特效、卡拉 OK 歌詞都照原本的樣子
 *   pgs  藍光的圖片字幕：每一句是一張圖，交給 js/pgs.js，照 MKV 的索引只讀現在時間附近的那幾句
 *
 * 開關與選字幕用播放器原本的字幕按鈕：每一個字幕在 <video> 裡放一條「空的」字幕軌（media/empty.vtt），
 * 播放器看到字幕軌就會出現字幕按鈕與設定選單裡的「字幕」；哪一條被打開，這裡就把那一個畫出來；全部關掉就把畫布淡出。
 *
 * 字幕從哪裡拿：
 *   外掛的、已經抽好的內建字幕（ready）  直接向後台要（/sub/代號）
 *   還沒抽好的內建文字字幕（prep）       後台第一次要時才抽（十幾秒）。打開影片時就先送一個 HEAD 請求叫它先抽
 *     而且瀏覽器讀得到影片檔（pull，PikPak 的影片）：同時由這台瀏覽器自己照索引讀——先讀「現在時間附近」的幾句，
 *     字幕馬上出現；其餘在背景讀完再換成完整的一份。後台抽好或自己讀完，先到的那一份為準（Cloudflare 讀 PikPak 常卡住，原站 FR-054 第 12 節）
 *   圖片字幕（pgs）                      一律由這台瀏覽器從影片檔讀（後台不存，太大）
 * 要等的時候（超過半秒），畫面下方出現一個小提示「字幕準備中」；讀不到時改成「字幕暫時無法顯示」，可以再試一次。
 *
 * 字型：.ass 裡附的字型照用；MKV 裡包著的字型（後台抽好時用回應標頭 X-OO-Fonts 列出網址；瀏覽器自己讀時直接讀附件）也交給 JASSUB；
 * 指定的字型網站上沒有時，中日文一律用思源黑體（vendor/jassub/cjk.woff2，約 11 MB），英文的 Arial 用官方附的 Liberation Sans。
 * 字幕元件、字型、字幕檔都只在「這支影片有字幕、而且按了播放」之後才下載（只看封面的人用不到）。
 *
 * 記得上一次的選擇（這台瀏覽器的 localStorage 的 oo.subs）：關掉（off），或選了哪一個（名字與語言）。
 * 下一支影片：有外掛的同語言字幕就先用外掛的（後製放進去的就是要用的），沒有才照名字、語言找內建的；都沒有就開第一個。
 *
 * 播放器的控制列出現時（滑鼠移到影片上、暫停），整層字幕以上緣為準等比例縮小，讓下方的字幕移到控制列上面；
 * 上方的字幕留在原位。控制列收起來就變回原本的大小。兩種變化都是過渡過去的。
 *
 * 已知的限制：iPhone 進全螢幕時改用手機內建的播放器，畫布不會跟著進去，那時看不到字幕。
 */
(function () {
  const HERE = document.currentScript.src;
  const BASE = new URL('../vendor/jassub/', HERE).href;
  const EMPTY = new URL('../media/empty.vtt', HERE).href;
  const MKV = new URL('mkv.js', HERE).href;
  const PGS = new URL('pgs.js', HERE).href;
  const LABEL = new URL('sublabel.js', HERE).href;
  const KEY = 'oo.subs';
  // 記著的選擇：'off'，或 { label, lang }。以前只記名字（一段文字），照樣讀得懂
  const pref = {
    get() {
      let raw = null;
      try { raw = localStorage.getItem(KEY); } catch (e) { return null; }
      if (!raw) return null;
      if (raw === 'off') return 'off';
      try { const o = JSON.parse(raw); if (o && typeof o === 'object' && typeof o.label === 'string') return o; } catch (e) { /* 舊的寫法 */ }
      return { label: raw, lang: '' };
    },
    set(x) { try { localStorage.setItem(KEY, x === 'off' ? 'off' : JSON.stringify(x)); } catch (e) { /* 這次有效、下次不記得 */ } },
  };
  // 名字 → 語言（舊的記錄只有名字時用）。只看括號前面那一段，例如「繁體中文（UHA-WINGS）」→ zh-Hant
  const LANG_OF = { 繁體中文: 'zh-Hant', 簡體中文: 'zh-Hans', 日文: 'ja', 英文: 'en', 中文: 'zh' };
  const langOfLabel = (label) => LANG_OF[String(label || '').split(/[（＋ ]/)[0]] || '';
  // 畫字幕要用到的瀏覽器功能。缺一樣（很舊的瀏覽器）就整個不放字幕軌，免得出現按了沒反應的字幕按鈕
  const able = () => !!(window.Worker && window.WebAssembly && window.OffscreenCanvas && HTMLCanvasElement.prototype.transferControlToOffscreen);

  let lib = null;   // JASSUB 的程式，第一次用到時才載入
  const load = () => (lib ||= import(BASE + 'jassub.js').then((m) => m.default));
  let mkvLib = null;
  const loadMkv = () => (mkvLib ||= import(MKV).catch((e) => { mkvLib = null; throw e; }));
  let labelLib = null;
  const loadLabel = () => (labelLib ||= import(LABEL).catch((e) => { labelLib = null; throw e; }));

  /* 字幕檔的文字編碼：字幕組的 .ass 不一定是 UTF-8，也常見 UTF-16、GBK（簡體）、Big5（繁體）。
     有開頭標記（BOM）就照標記；沒有就先試 UTF-8；不是 UTF-8 的話，GBK 與 Big5 各解一次，看哪一個解出來的常用字多 */
  const COMMON = '的一是不了人我在有他這个們们中來来上大為为和國国到說说你要就也會会時时們那麼么沒没什';
  function decode(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { /* 不是 UTF-8 */ }
    const score = (t) => { let n = 0; for (const ch of t) if (COMMON.includes(ch)) n++; else if (ch === '�') n -= 5; return n; };
    const gbk = new TextDecoder('gb18030').decode(b), big5 = new TextDecoder('big5').decode(b);
    return score(big5) > score(gbk) ? big5 : gbk;
  }
  // 向後台要一個字幕。回傳 { text, fonts }：fonts 是這支影片抽好的字型網址（MKV 才有，見 backend/mkvsubs.js）
  async function fetchText(src, signal) {
    const r = await fetch(src, { credentials: 'same-origin', signal });
    if (!r.ok) throw Object.assign(new Error('字幕讀不到（' + r.status + '）'), { status: r.status });
    const fonts = (r.headers.get('X-OO-Fonts') || '').split(',').filter((u) => /^\/sub\/[0-9a-f]{12}\/f\d{1,3}(\?v=[\w-]{1,60})?$/.test(u)).map((u) => new URL(u, location.href).href);
    return { text: decode(await r.arrayBuffer()), fonts };
  }

  // 影片檔真正的網址：/media/代號 會轉到 PikPak 的臨時網址（直連），之後每一段都直接向它要，不必每一段都先經過後台
  async function directUrl(src) {
    const r = await fetch(src, { headers: { Range: 'bytes=0-0' }, credentials: 'same-origin' });
    await r.body?.cancel().catch(() => {});
    if (!r.ok) throw Object.assign(new Error('影片檔讀不到（' + r.status + '）'), { status: r.status });
    return r.url || new URL(src, location.href).href;
  }

  /*
   * 後台查不到的 MKV（FR-058）：這台瀏覽器自己讀檔頭與索引（約 0.3 到 1 MB），查有哪幾條內建字幕。
   * 正式站的後台在 Cloudflare 上，向 PikPak 讀常常逾時（FR-057 上架後點開時幾乎每次都逾時），觀眾的瀏覽器直接讀 PikPak 則讀得到。
   * 做法和後台的查法一樣（backend/mkvsubs.js 的 probe 與 place）：只列「索引裡查得到每一句位置」的軌道，名字用同一份規則（js/sublabel.js），
   * 排法也一樣（文字在前、圖片在後，同一群裡繁體中文第一），名字撞在一起照樣加「（內建）」。
   * media：影片的網址（/media/代號）；base：手上已有的字幕（外掛的）。回傳完整的字幕清單；讀不到（逾時、斷線）丟出錯誤。
   * 查到的只給這一頁用、不交給後台（後台不收觀眾的瀏覽器交上來的東西）；這些字幕沒有後台的網址（沒有 src），一律由這台瀏覽器從影片檔讀
   */
  async function probe(media, base = [], signal = null) {
    const [M, L] = await Promise.all([loadMkv(), loadLabel()]);
    const r = await fetch(media, { headers: { Range: 'bytes=0-0' }, credentials: 'same-origin', signal });
    await r.body?.cancel().catch(() => {});
    if (!r.ok) throw Object.assign(new Error('影片檔讀不到（' + r.status + '）'), { status: r.status });
    const url = r.url || new URL(media, location.href).href;
    // 檔案大小：先看 Content-Range；PikPak 的臨時網址不讓網頁讀這個標頭（實測是空的），改看網址裡的 f（就是檔案大小，和後台掃描到的一樣）。
    // 都沒有就當作不知道（最後一段可能讀超過檔尾）
    const pik = (() => { try { const x = new URL(url); return /(^|\.)mypikpak\.(net|com)$/.test(x.hostname) ? Number(x.searchParams.get('f')) : 0; } catch (e) { return 0; } })();
    const size = Number(((r.headers.get('Content-Range') || '').match(/\/(\d+)\s*$/) || [])[1]) || (pik > 0 ? pik : Infinity);
    const read = M.rangeReader(url, { size, timeout: 15000, retries: 1, signal });
    const files = (base || []).filter((s) => s.from !== 'mkv');
    let head;
    try { head = await M.readHead(read); } catch (e) { if (M.unreadable(e)) return files; throw e; }
    const all = head ? [...M.textTracks(head), ...M.pgsTracks(head)] : [];
    if (!all.length) return files;
    let pts;
    try { pts = await M.readCues(read, head, all.map((t) => t.num)); } catch (e) { if (M.unreadable(e)) return files; throw e; }
    const indexed = new Set(pts.map((p) => p.track));
    const bytes = Number.isFinite(size) ? size : undefined;
    const found = all.filter((t) => indexed.has(t.num)).map((t) => ({ ...M.describe(t), ...L.labelOf(t) }))
      .sort((a, b) => ((a.format === 'pgs') - (b.format === 'pgs')) || a.rank - b.rank || a.num - b.num)
      .map((t) => {
        const s = { lang: t.lang, label: t.label, from: 'mkv', format: t.format, track: t.num, bytes, pull: true, local: true };
        if (t.format === 'ass') s.prep = true;
        return s;
      });
    return L.relabel([...files.map((s) => ({ ...s })), ...found]);
  }

  /* 一個 .ass 拆成「前面（樣式）」與「每一句」，好把分次讀到的句子合在一起 */
  function split(ass) {
    const at = ass.search(/^Dialogue:/m);
    return at < 0 ? [ass, []] : [ass.slice(0, at), ass.slice(at).split('\n').filter((l) => l.startsWith('Dialogue:'))];
  }
  const startOf = (line) => { const m = line.match(/^Dialogue:\s*[^,]*,(\d+):(\d\d):(\d\d)\.(\d\d)/); return m ? ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 100 + +m[4] : 0; };

  /*
   * 這台瀏覽器自己從影片檔讀一條內建的文字字幕（pull）。s：那一個字幕；at()：現在播到第幾秒。
   * 先讀現在時間附近（前 15 秒、後 90 秒）的句子交給 onPart，再讀完整的一份交給 onFull；字型讀好交給 onFonts（Uint8Array）。
   * 拖到很遠、完整的還沒讀完：在新位置附近再讀一次。stop() 之後不再讀（換字幕、離開頁面）
   */
  function pull(media, s, at, video, { onPart, onFull, onFonts, onFail }) {
    let stopped = false, done = false;
    const lines = new Set();
    let header = '';
    const job = (async () => {
      const M = await loadMkv();
      const url = await directUrl(media);
      const base = M.rangeReader(url, { size: s.bytes || Infinity, timeout: 15000, retries: 2 });
      const read = (a, b) => { if (stopped) throw new Error('stop'); return base(a, b); };
      const head = await M.readHead(read);
      const track = head && M.textTracks(head).find((t) => t.num === s.track);
      if (!track) throw new Error('影片裡找不到這條字幕');
      const pts = await M.readCues(read, head, [track.num]);
      const ms = head.scale / 1e6;   // 一個時間單位是幾毫秒
      const near = (sec) => { const t = (sec * 1000) / ms; return (p) => p.time >= t - 15000 / ms && p.time <= t + 90000 / ms; };
      const absorb = (ass) => { const [h, ls] = split(ass); header = h; ls.forEach((l) => lines.add(l)); };
      const merged = () => header + [...lines].sort((a, b) => startOf(a) - startOf(b)).join('\n') + '\n';
      const startAt = at();
      absorb((await M.extractText(read, head, [track.num], { pts, keep: near(startAt), size: s.bytes || Infinity })).get(track.num));
      if (stopped) return;
      onPart(merged());
      // 開始讀之後影片才跳到很遠的地方（例如「繼續播放 12:34」在這時才跳過去）：新位置附近也馬上先讀
      if (Math.abs((video.currentTime || 0) - startAt) > 60) {
        absorb((await M.extractText(read, head, [track.num], { pts, keep: near(video.currentTime), size: s.bytes || Infinity })).get(track.num));
        if (stopped) return;
        onPart(merged());
      }
      // 拖到還沒讀到的地方：先補那附近的
      const onSeek = async () => {
        if (done || stopped) return;
        try { absorb((await M.extractText(read, head, [track.num], { pts, keep: near(video.currentTime), size: s.bytes || Infinity })).get(track.num)); if (!done && !stopped) onPart(merged()); } catch (e) { /* 完整的那一份會補上 */ }
      };
      video.addEventListener('seeked', onSeek);
      try {
        const full = (await M.extractText(read, head, [track.num], { pts, size: s.bytes || Infinity })).get(track.num);
        done = true;
        if (!stopped) onFull(full);
      } finally { video.removeEventListener('seeked', onSeek); }
      // 字型最後讀（可能有十幾 MB）：字幕先用替代字型顯示，字型到了再換成字幕組的
      const fonts = await M.readFonts(read, head).catch(() => []);
      if (!stopped && fonts.length) onFonts(fonts.map((f) => f.data));
    })();
    job.catch((e) => { if (!stopped) onFail(e); });
    return { stop() { stopped = true; } };
  }

  /*
   * 把字幕接到一支 <video> 上。subs：片庫清單的 subs；opts：{ src 影片的網址（瀏覽器自己讀字幕時用）, hls 是不是一段一段播的影片 }
   * 回傳 { destroy() }：播放器被換掉（播不了、換人登入）時要呼叫，把背景的繪製程式關掉
   */
  function attach(video, subs, opts = {}) {
    if (!video || !subs || !subs.length || !able()) return { destroy() {} };
    const media = opts.src && !opts.hls ? opts.src : null;   // 一段一段播的影片（隱形水印）沒有原檔可以讀
    const list = subs.filter((s) => s.format !== 'pgs' || (s.pull && media));
    if (!list.length) return { destroy() {} };
    const tracks = list.map((s, i) => {
      const t = document.createElement('track');
      t.kind = 'subtitles';
      t.label = s.label || '字幕';
      if (s.lang) t.srclang = s.lang;
      t.src = EMPTY;
      t.dataset.ooSub = String(i);
      video.append(t);
      return t;
    });
    // 一開始打開哪一個：上一次選的（外掛的同語言字幕優先，見最上面）；上一次關掉就不開；第一次來的人開第一個
    const first = (() => {
      const want = pref.get();
      if (want === 'off') return -1;
      if (!want) return 0;
      const lang = want.lang || langOfLabel(want.label);
      const idx = list.map((_, i) => i);
      for (const group of [idx.filter((i) => list[i].from !== 'mkv'), idx.filter((i) => list[i].from === 'mkv')]) {
        const byLabel = group.find((i) => list[i].label === want.label);
        if (byLabel !== undefined) return byLabel;
        const byLang = lang ? group.find((i) => list[i].lang === lang) : undefined;
        if (byLang !== undefined) return byLang;
      }
      return 0;
    })();
    // default 也一起標上：瀏覽器自己「自動選字幕」時，選的就會是同一條
    tracks.forEach((t, i) => { t.default = i === first; t.track.mode = i === first ? 'showing' : 'disabled'; });

    const canvas = document.createElement('canvas');
    canvas.className = 'subs is-off';
    canvas.setAttribute('aria-hidden', 'true');
    video.after(canvas);
    let pgsCanvas = null;   // 圖片字幕用的另一層畫布（用到才放）

    // 要等的時候的小提示：放在播放區（不放在播放器裡，「再試一次」才按得到）
    const stage = video.closest('.stage') || video.parentElement;
    const note = document.createElement('div');
    note.className = 'subs-note';
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    note.hidden = true;
    stage.append(note);
    let noteTimer = 0, slowTimer = 0;
    function say(kind) {
      clearTimeout(noteTimer); clearTimeout(slowTimer);
      if (kind === 'wait') {
        // 半秒內就好的不提示（不要閃一下）；等超過 8 秒多說一句原因
        noteTimer = setTimeout(() => {
          show('<span class="subs-note__spin" aria-hidden="true"></span><span>字幕準備中…</span>');
          slowTimer = setTimeout(() => show('<span class="subs-note__spin" aria-hidden="true"></span><span>第一次播放這一集，字幕需要多一點時間</span>'), 7500);
        }, 500);
      } else if (kind === 'fail') {
        show('<span>字幕暫時無法顯示</span><button type="button" class="subs-note__retry">再試一次</button>');
      } else hide();
    }
    function show(html) {
      if (dead) return;
      const swap = () => { note.innerHTML = html; };
      if (note.hidden) { swap(); note.hidden = false; requestAnimationFrame(() => note.classList.add('is-on')); return; }
      if (note.innerHTML === html) return;
      // 換字：先淡出再換、再淡入（不要直接跳）
      note.classList.remove('is-on');
      setTimeout(() => { if (!dead) { swap(); note.classList.add('is-on'); } }, 160);
    }
    function hide() {
      if (note.hidden) return;
      note.classList.remove('is-on');
      const end = () => { if (!note.classList.contains('is-on')) note.hidden = true; };
      note.addEventListener('transitionend', end, { once: true });
      setTimeout(end, 400);
    }
    note.addEventListener('click', (e) => { if (e.target.closest('.subs-note__retry')) { current = -1; failed.clear(); sync(); } });

    let inst = null, making = null, madeText = null, paintSeq = 0, current = -1, played = false, dead = false, setting = 0;
    let job = null, pgsInst = null;   // 這台瀏覽器自己讀的那一條（pull）、圖片字幕
    const loaded = new Set();         // 已經交給 JASSUB 的字型網址（換字幕時只補還沒給過的）
    const failed = new Set();
    const showing = () => tracks.findIndex((t) => t.track.mode === 'showing');
    /* 一次只開一條。播放器自己的選單會先關掉其他的；但瀏覽器在字幕軌剛加上時會再「自動選字幕」一次，
       可能把另一條也打開（實測 Chrome 會）。同時有兩條以上開著時：保留原本就開著的，關掉後來被打開的 */
    let before = tracks.map((t) => t.track.mode);
    function single() {
      const on = tracks.map((t, i) => (t.track.mode === 'showing' ? i : -1)).filter((i) => i >= 0);
      if (on.length > 1) {
        const keep = on.find((i) => before[i] === 'showing') ?? on[0];
        tracks.forEach((t, i) => { if (i !== keep && t.track.mode === 'showing') t.track.mode = 'disabled'; });
      }
      before = tracks.map((t) => t.track.mode);
    }
    // 建立字幕元件（只建一次）。建不起來（例如字幕元件的檔案讀不到）就讓下一次再建
    const make = (text, fonts) => load().then((JASSUB) => {
      if (dead) return null;
      fonts.forEach((u) => { if (typeof u === 'string') loaded.add(u); });
      inst = new JASSUB({
        video, canvas, subContent: text,
        workerUrl: BASE + 'worker.js',
        wasmUrl: BASE + 'jassub-worker.wasm', wasmWorkerUrl: BASE + 'jassub-worker.js',
        modernWasmUrl: BASE + 'jassub-worker-modern.wasm', modernWasmWorkerUrl: BASE + 'jassub-worker-modern.js',
        fonts,               // 字幕組包在影片裡的字型（一開始就載入，免得先用替代字型畫、再換掉時閃一下）
        // 需要時才下載的字型。名字大小寫不拘；.ass 指定的字型這裡沒有時，用 defaultFont
        availableFonts: { 'noto sans cjk tc': BASE + 'cjk.woff2', 'liberation sans': BASE + 'default.woff2', arial: BASE + 'default.woff2' },
        defaultFont: 'noto sans cjk tc',
        queryFonts: false,   // 不讀這台電腦的字型、也不上網找字型（不會跳出權限詢問，也不連到別的網站）
      });
      keepDrawing(inst);
      return inst.ready.then(() => inst);
    }).catch((e) => { making = null; inst = null; madeText = null; throw e; });
    /*
     * 備援：字幕元件平常是「影片每出一格畫面，瀏覽器通知一次」才畫（requestVideoFrameCallback）。
     * 手機 Chrome 全螢幕播放時回桌面、縮成小視窗，這個通知可能就停了，字幕停在原地或不見（使用者 2026-11-24 回報，FR-062）。
     * 所以另外每 0.25 秒看一次：影片在播、但超過 0.4 秒沒畫過，就照影片現在的時間補畫一次。
     * 平常通知正常時，這裡什麼都不做。字幕元件畫在背景的畫布上（OffscreenCanvas），不靠網頁本身的畫面更新。
     */
    let drewAt = 0, nudge = 0;
    function keepDrawing(x) {
      const own = x.manualRender.bind(x);
      x.manualRender = (m, f) => { drewAt = performance.now(); return own(m, f); };
      clearInterval(nudge);
      nudge = setInterval(() => {
        if (dead || inst !== x || video.paused || !video.videoWidth || canvas.classList.contains('is-off')) return;
        if (performance.now() - drewAt < 400) return;
        drewAt = performance.now();
        own({ mediaTime: video.currentTime, width: video.videoWidth, height: video.videoHeight }).catch(() => {});
      }, 250);
    }
    /*
     * 把一份 .ass 畫出來（字幕元件還沒建就先建，一律等它準備好才用）。
     * 好幾份接連到（例如瀏覽器先讀的附近幾句、接著完整的一份、或換了另一條字幕）：只套用最後到的那一份，先到的不會蓋回去。
     * from：這一份從哪裡來（server 後台、near 瀏覽器先讀的附近幾句、full 瀏覽器讀完的完整一份），畫上去之後記在畫布上（檢查與查問題用）
     */
    async function paint(i, job0, text, fonts = [], from = 'server') {
      const seq = ++paintSeq;
      // 空字元（\0）：畫字幕的程式讀到就當成文字結束，後面的對白全部不見（FR-059）。後台以前抽好存著的檔案可能還有，這裡一律拿掉
      text = text.replace(/\0/g, '');
      if (!making) { madeText = text; making = make(text, fonts); }
      const x = await making;
      if (!x || dead || job0 !== setting || seq !== paintSeq) return;
      const add = fonts.filter((u) => typeof u !== 'string' || !loaded.has(u));
      if (add.length) { add.forEach((u) => { if (typeof u === 'string') loaded.add(u); }); await x.renderer.addFonts(add); }
      if (madeText !== text) { madeText = text; await x.renderer.setTrack(text); }
      if (seq !== paintSeq) return;
      pipSync();
      canvas.dataset.from = from;
      canvas.dataset.lines = String((text.match(/^Dialogue:/gm) || []).length);
    }

    function stopJobs() {
      if (job) { job.stop(); job = null; }
      if (pgsInst) { pgsInst.destroy(); pgsInst = null; }
    }
    async function sync() {
      const i = showing();
      if (i >= 0) pref.set({ label: list[i].label, lang: list[i].lang || '' }); else if (played) pref.set('off');
      const pgs = i >= 0 && list[i].format === 'pgs';
      canvas.classList.toggle('is-off', i < 0 || pgs);
      if (pgsCanvas) pgsCanvas.classList.toggle('is-off', !pgs);
      if (i < 0) { stopJobs(); current = -1; say(''); return; }
      // 還沒按播放：先不下載字幕元件與字型（只看封面的人用不到）
      if (!played || i === current) return;
      const job0 = ++setting;
      current = i;
      stopJobs();
      const s = list[i];
      if (pgs) return startPgs(i, job0);
      say('wait');
      const own = !s.ready && s.prep && s.pull && media;   // 還沒抽好、瀏覽器讀得到影片檔：自己也讀
      let full = false;
      const finish = () => { if (job0 === setting) { full = true; failed.delete(i); say(''); } };
      const lose = (e) => {
        if (dead || job0 !== setting || full) return;
        failed.add(i);
        if (!own || failed.has('server-' + i)) { console.warn('[字幕] 這個字幕無法顯示：', e && e.message ? e.message : e); say('fail'); current = -1; }
      };
      // 向後台要（外掛的、抽好的直接給；還沒抽好的後台會先抽）
      const ctl = new AbortController();
      // 這台瀏覽器自己查到的內建字幕（FR-058）沒有後台的網址：只由瀏覽器自己讀
      if (!s.src) failed.add('server-' + i);
      else fetchText(s.src, ctl.signal).then(async ({ text, fonts }) => {
        if (dead || job0 !== setting || full) return;
        if (job) { job.stop(); job = null; }   // 後台的完整版先到：瀏覽器自己讀的那一份不用了
        await paint(i, job0, text, fonts);
        finish();
      }).catch((e) => { failed.add('server-' + i); if (!own || failed.has(i)) lose(e); });
      if (!own) return;
      // 這台瀏覽器自己讀：附近的先畫，完整的到了再換
      job = pull(media, s, () => video.currentTime || 0, video, {
        onPart: (text) => { if (!full && job0 === setting) paint(i, job0, text, [], 'near').then(() => { if (job0 === setting && !full) say(''); }).catch(() => {}); },
        onFull: (text) => { if (full || job0 !== setting) return; ctl.abort(); paint(i, job0, text, [], 'full').then(finish).catch(lose); },
        onFonts: (fonts) => { if (making && job0 === setting) making.then((x) => x && job0 === setting && x.renderer.addFonts(fonts)).catch(() => {}); },
        onFail: (e) => { if (failed.has('server-' + i)) lose(e); else failed.add(i); },
      });
    }

    // 圖片字幕（PGS）：js/pgs.js 從影片檔讀現在時間附近的那幾句，畫在另一層畫布上
    async function startPgs(i, job0) {
      say('wait');
      if (!pgsCanvas) {
        pgsCanvas = document.createElement('canvas');
        pgsCanvas.className = 'subs subs--pgs';
        pgsCanvas.setAttribute('aria-hidden', 'true');
        canvas.after(pgsCanvas);
        if (canvas.classList.contains('is-lifted')) lift();
      }
      try {
        const P = await import(PGS);
        if (dead || job0 !== setting) return;
        pgsInst = P.startPgs({ video, canvas: pgsCanvas, media, bytes: list[i].bytes, track: list[i].track,
          onReady: () => { if (job0 === setting) say(''); },
          onFail: (e) => { if (job0 === setting) { console.warn('[字幕] 圖片字幕無法顯示：', e && e.message ? e.message : e); say('fail'); current = -1; } } });
      } catch (e) { if (job0 === setting) { say('fail'); current = -1; } }
    }
    /*
     * 畫中畫（FR-063）：手機 Chrome 的畫中畫小視窗只播影片本身，我們畫在影片上面那一層字幕跟不進去，留在網頁上（使用者 2026-11-24 截圖）。
     * 所以進入畫中畫時，把現在這份 .ass 的對白轉成瀏覽器內建的字幕（純文字，沒有特效與字型），放進開著的那一條字幕軌；
     * 離開畫中畫就拿掉，網頁上仍是原本畫的字幕。圖片字幕（PGS）轉不了文字，不做。
     */
    let pip = false, pipTrack = null, pipText = null, pipCues = [];
    function assTime(s) {
      const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s || '');
      return m ? +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]) : NaN;
    }
    function assCues(ass) {
      const out = [], seen = new Set();
      let inEvents = false, at = { start: 1, end: 2, text: 9 }, n = 10;
      for (const line of ass.split(/\r?\n/)) {
        if (/^\s*\[/.test(line)) { inEvents = /^\s*\[events\]/i.test(line); continue; }
        if (!inEvents) continue;
        if (/^Format:/i.test(line)) {
          const f = line.slice(7).split(',').map((x) => x.trim().toLowerCase());
          at = { start: f.indexOf('start'), end: f.indexOf('end'), text: f.indexOf('text') };
          n = f.length;
          continue;
        }
        if (!/^Dialogue:/i.test(line)) continue;
        const parts = line.slice(9).split(',');
        if (parts.length < n) continue;
        const raw = parts.slice(n - 1).join(',');   // 對白本身可能有逗號：最後一欄之後全部都是
        const fields = parts.slice(0, n - 1).concat(raw);
        const start = assTime(fields[at.start]), end = assTime(fields[at.end]);
        let text = fields[at.text] || '';
        if (!(end > start) || /\{[^}]*\\p[1-9]/.test(text)) continue;   // 時間不對、或是畫圖形的（不是對白）
        text = text.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ')
          .split('\n').map((x) => x.trim()).filter(Boolean).join('\n');
        if (!text) continue;
        const key = start + '|' + end + '|' + text;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(new VTTCue(start, end, text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')));
      }
      return out;
    }
    function pipDrop() {
      if (pipTrack) pipCues.forEach((c) => { try { pipTrack.removeCue(c); } catch (e) { /* 已經不在了 */ } });
      pipTrack = null; pipText = null; pipCues = [];
      canvas.classList.remove('is-pip');
    }
    function pipSync() {
      if (dead || typeof VTTCue !== 'function') return;
      const i = showing();
      const want = pip && i >= 0 && list[i].format !== 'pgs' && madeText ? madeText : null;
      const t = i >= 0 ? tracks[i].track : null;
      if (pipCues.length && (want !== pipText || pipTrack !== t)) pipDrop();
      if (!want || want === pipText) return;
      try {
        pipCues = assCues(want);
        pipCues.forEach((c) => t.addCue(c));
        pipTrack = t; pipText = want;
        canvas.classList.add('is-pip');   // 網頁上的那一層先收起來（內建字幕在網頁上也會出現，不要兩份疊在一起）
        canvas.dataset.pipCues = String(pipCues.length);
      } catch (e) { console.warn('[字幕] 畫中畫字幕放不上去：', e && e.message ? e.message : e); pipDrop(); }
    }
    const onPip = (e) => { pip = e.type === 'enterpictureinpicture'; if (!pip) delete canvas.dataset.pipCues; pipSync(); };
    video.addEventListener('enterpictureinpicture', onPip);
    video.addEventListener('leavepictureinpicture', onPip);
    if (document.pictureInPictureElement === video) pip = true;

    const onChange = () => { single(); sync(); pipSync(); };

    // 控制列出現時讓位（播放器把「控制列看得到」標在它自己內部的 media-container 上，所以用監聽的）
    const skin = video.closest('video-skin');
    let watcher = null;
    function lift() {
      const box = skin && skin.shadowRoot && skin.shadowRoot.querySelector('.media-container');
      if (!box) return;
      const bar = skin.shadowRoot.querySelector('.video-controls-content');
      const on = box.hasAttribute('data-controls-visible') && !!bar;
      for (const c of [canvas, pgsCanvas]) {
        if (!c) continue;
        if (on) {
          const h = c.offsetHeight;   // 不受縮放影響的原本高度；以上緣為準縮放，所以上緣的位置也不變
          const room = c.getBoundingClientRect().top + h - bar.getBoundingClientRect().top + 6;
          if (h > 0 && room > 0) c.style.setProperty('--lift', Math.max(0.75, (h - room) / h).toFixed(4));
        }
        c.classList.toggle('is-lifted', on);
      }
    }
    customElements.whenDefined('video-skin').then(() => {
      const box = !dead && skin && skin.shadowRoot && skin.shadowRoot.querySelector('.media-container');
      if (!box) return;
      watcher = new MutationObserver(lift);
      watcher.observe(box, { attributes: true, attributeFilter: ['data-controls-visible'] });
      lift();
    });
    const onPlay = () => { if (played) return; played = true; sync(); };
    video.textTracks.addEventListener('change', onChange);
    video.addEventListener('play', onPlay);
    // 還沒抽好的內建文字字幕：先叫後台抽好，不等按播放。只叫一開始要開的那一條（同一支影片的字幕是一起抽的）
    if (first >= 0 && list[first].prep && !list[first].ready && list[first].src) fetch(list[first].src, { method: 'HEAD', credentials: 'same-origin' }).catch(() => {});
    // 接上時影片已經在播（FR-058：內建字幕查好時觀眾已經按了播放，而且原本沒有任何字幕）：不等下一次按播放，直接開始
    if (!video.paused) onPlay();

    return {
      // 影片換了位置或大小（搬進、搬出畫中畫小視窗，小視窗改大小，FR-065）：字幕畫布照影片現在的大小重算
      refit() {
        if (dead) return;
        if (inst) Promise.resolve().then(() => inst && inst.resize()).catch(() => {});
        if (pgsInst && pgsInst.refit) pgsInst.refit();
      },
      destroy() {
        if (dead) return;
        dead = true;
        stopJobs();
        clearTimeout(noteTimer); clearTimeout(slowTimer);
        clearInterval(nudge);
        video.textTracks.removeEventListener('change', onChange);
        video.removeEventListener('play', onPlay);
        video.removeEventListener('enterpictureinpicture', onPip);
        video.removeEventListener('leavepictureinpicture', onPip);
        pipDrop();
        if (watcher) watcher.disconnect();
        const end = (x) => { if (x) x.destroy().catch(() => {}); };
        if (making) making.then(end, () => {});
        canvas.remove();
        if (pgsCanvas) pgsCanvas.remove();
        note.remove();
        tracks.forEach((t) => t.remove());
      },
    };
  }

  window.OO_SUBS = { attach, decode, probe };
})();
