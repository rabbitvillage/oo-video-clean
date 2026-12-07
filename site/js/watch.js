/*
 * 播放頁
 * ------------------------------------------------------------
 * 網址：watch.html?v=影片編號
 *   - 訪客：播放區顯示「會員專屬」，並跳出註冊視窗。會員：看到播放器。
 *   - 影片的來源是資料裡的 src。沒有 src（示範資料）時，播放區顯示該影片的圖和「尚未提供影片」。
 *   - 播放器的介面是 Video.js 10（開源，放在 vendor/videojs/）；真正播影片的是瀏覽器內建的 <video>。
 *   - 影片有兩種形態：有系列與集數的是「系列中的一集」，其餘都是「單支影片」。由資料決定，不是預設。
 *   - 片名：有 logo 就放 logo，沒有才寫字（SITE.nameOf：.nfo 的片名，沒有時是「未命名影片」）。絕不拿檔名當片名。
 *   - 資料裡沒有的項目（片長、畫質、標籤、說明文案…）就不顯示，不會用假的數字頂替。
 *
 * 觀看進度是示範：只記在這台瀏覽器裡（localStorage 的 oo.watch），
 * 之後接上後台時，把 Progress 這個物件換成呼叫後台即可。
 */
(async function () {
  const { SITE, ICON, Shell } = window;
  const { esc, Member } = Shell;
  const root = document.documentElement;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => [...(el || document).querySelectorAll(sel)];
  const app = $('#app');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const ms = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0; // 讀 glass.css 的動畫時間
  let v = SITE.byId(new URLSearchParams(location.search).get('v') || '');   // 自動播下一集時會換成下一集（FR-062），所以不是常數

  /* ---------- 找不到這支影片 ---------- */
  if (!v) {
    document.title = '找不到影片｜' + SITE.name;
    app.innerHTML = `
      <section class="lost">
        <h1>找不到這支影片</h1>
        <p>${SITE.liveError ? '目前讀不到影片清單，請稍後再試。' : '它可能已經下架，或是網址不完整。'}</p>
        <a class="btn btn--primary" href="index.html">回首頁</a>
      </section>`;
    return;
  }

  /* ---------- 這支影片的細節（FR-078）：介紹、字幕清單、檔案資訊 ----------
     後台送出播放頁時已經讓片庫清單順便帶來了（catalog.js?v=），這時馬上就好；沒帶到的才去後台拿（多等一下） */
  await SITE.need([v.id]);

  /* ---------- 觀看進度（示範：只存在這台瀏覽器） ----------
     每支影片記三件事：at 看到第幾秒、secs 片長、done 是否已看過。最多留 300 支，舊的先丟。 */
  const KEY = 'oo.watch';
  // 真正的會員（SITE.auth）：進度跟著帳號走，存在後台，換一台裝置也接得上；這一頁先記在 SITE.progress，再送給後台
  // 示範會員：只存在這台瀏覽器
  const Progress = SITE.auth ? {
    get(id) { return Object.assign({ at: 0, secs: 0, done: false }, SITE.progress[id]); },
    set(id, patch) {
      const p = SITE.progress[id] = Object.assign({ at: 0, secs: 0, done: false }, SITE.progress[id], patch, { t: Date.now() });
      // keepalive：就算正要離開這一頁，這個請求也會送完
      if (Member.get()) Shell.api('PUT', '/api/me/progress/' + encodeURIComponent(id), { at: p.at, secs: p.secs, done: p.done }, true).catch(() => {});
      return p;
    }
  } : {
    all() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } },
    get(id) { return Object.assign({ at: 0, secs: 0, done: false }, this.all()[id]); },
    set(id, patch) {
      const all = this.all();
      all[id] = Object.assign({ at: 0, secs: 0, done: false }, all[id], patch, { t: Date.now() });
      const ids = Object.keys(all);
      if (ids.length > 300) ids.sort((a, b) => all[a].t - all[b].t).slice(0, ids.length - 300).forEach((k) => delete all[k]);
      try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* 無法寫入時，這次有效、下次不記得 */ }
      return all[id];
    }
  };
  let prog = Progress.get(v.id);

  /* ---------- 這支影片的資料 ---------- */
  const series = v.series ? SITE.seriesById(v.series) : null;
  const inSeries = !!series && v.ep != null;                       // 形態：系列中的一集
  const byEp = (a, b) => (a.season || 0) - (b.season || 0) || a.ep - b.ep;
  const eps = inSeries ? SITE.videos.filter((x) => x.series === v.series && x.ep != null).sort(byEp) : [];
  const dims = { w: 0, h: 0 };                                     // 影片實際的寬高，讀到影片後才知道

  // 片名：有 logo 就放 logo，沒有才寫字（.nfo 的片名，沒有時是「未命名影片」）。任何地方都不拿檔名當片名
  const nameOf = () => SITE.nameOf(v);
  /* 介紹來自 AniList 時，介紹下面的說明（使用者 2026-11-16 指定的內容）：
     ai    AI 從 AniList 的英文介紹翻成日文：可能有錯誤，一切以官方公告為準
     wiki  翻譯沒成功、改用日文維基百科的開頭：標示出處與授權（CC BY-SA 4.0 的要求） */
  const plotNote = (x) => {
    const ref = x.plotRef || {};
    const link = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>` : text);
    if (x.plotFrom === 'ai') return `<p class="about__note">這段介紹由 AI 從 ${link(ref.anilist, 'AniList')} 的英文介紹翻成日文，可能有錯誤，一切以官方公告為準。</p>`;
    if (x.plotFrom === 'wiki') return `<p class="about__note">這段介紹取自${link(ref.wiki, '日文維基百科')}，依 ${link('https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hant', 'CC BY-SA 4.0')} 授權使用。</p>`;
    return '';
  };
  // 第幾季第幾集與集名：真實影片寫在片名下面（和首頁主打區相同的排法）；
  // 示範資料的片名是每一集自己的名字，所以沿用「系列名 · 第 N 集」寫在片名上面
  const epLineOf = () => (v.live ? [SITE.epLabel(v), v.epTitle].filter(Boolean).join('　') : '');
  const kickerOf = () => (!v.live && inSeries ? `${series.name} · 第 ${v.ep} 集` : '');

  // 一行事實：片長 · 拍攝日期 · 畫質 · 直式或橫式。不知道的就不寫。
  // 真實影片的直式或橫式，要等讀到影片才知道；在那之前不顯示（資料裡的預設值不算數）
  const factsOf = () => [
    v.secs ? SITE.clock(v.secs) : '',
    v.date ? SITE.day(v.date) : '',
    v.res || '',
    !v.src || dims.w ? (v.orient === 'v' ? '直式' : '橫式') : ''
  ].filter(Boolean).join(' · ');

  // 檔案資訊：解析度 · 每秒格數 · 檔案格式 · 檔案大小
  const PX = { '4K': [3840, 2160], '1440p': [2560, 1440], '1080p': [1920, 1080], '720p': [1280, 720] };
  const fileOf = () => {
    const px = dims.w ? [dims.w, dims.h] : (PX[v.res] ? (v.orient === 'v' ? PX[v.res].slice().reverse() : PX[v.res]) : null);
    return [
      px ? px[0] + '×' + px[1] : '',
      v.fps ? `每秒 ${v.fps} 格` : '',
      v.ext ? String(v.ext).toUpperCase() : '',
      v.size || ''
    ].filter(Boolean).join(' · ');
  };

  /* ---------- 推薦影片（FR-044）：放在這一頁最下面，下半部才不會空著 ----------
     先放播放熱度最高的幾部（SITE.hot：看過的會員最多的在前），剩下的位置從其他影片裡隨機挑，每次打開都不太一樣。
     同一部作品只推一張：推它看到一半的那一集，沒有就推下一集還沒看完的，都看完了推第一集。
     這支影片所在的作品不推（上面已經有「同系列各集」）。 */
  const REC_MAX = 12, REC_HOT = 4;   // 最多幾張（一排 2、3、4、6 張都剛好排滿）；其中最多幾張照熱度
  const recs = (() => {
    // 一部作品算一個：有後台時是作品（SITE.workOf），示範資料是系列；不屬於任何作品的影片自己算一個
    const unitOf = (x) => SITE.workOf(x) || (x.series && x.ep != null ? 's:' + x.series : 'v:' + x.id);
    const here = unitOf(v);
    const units = new Map();
    for (const x of SITE.videos) {
      const k = unitOf(x);
      if (x.id === v.id || k === here) continue;
      if (!units.has(k)) units.set(k, []);
      units.get(k).push(x);
    }
    const inOrder = (a, b) => (a.season || 0) - (b.season || 0) || (a.ep == null ? 1e9 : a.ep) - (b.ep == null ? 1e9 : b.ep);
    const pickEp = (list) => {
      const all = list.slice().sort(inOrder);
      return all.find((x) => { const p = Progress.get(x.id); return !p.done && p.at >= 5; }) || all.find((x) => !Progress.get(x.id).done) || all[0];
    };
    const rank = new Map((SITE.hot || []).map((id, i) => [id, i]));
    const heat = (list) => Math.min(...list.map((x) => (rank.has(x.id) ? rank.get(x.id) : Infinity)));
    const all = [...units.values()].map((list) => ({ x: pickEp(list), h: heat(list) }));
    const hot = all.filter((u) => u.h < Infinity).sort((a, b) => a.h - b.h).slice(0, REC_HOT);
    const rest = all.filter((u) => !hot.includes(u));
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    return [...hot, ...rest].slice(0, REC_MAX).map((u) => u.x);
  })();

  /* ---------- 畫面 ---------- */
  const RING = '<svg class="ic ic--ring" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/></svg>';
  // 同系列各集的卡片：真實影片每一集的片名都一樣，所以寫集名（沒有集名就寫第幾集）；示範資料寫各集自己的片名
  const epName = (x) => (x.live ? x.epTitle : SITE.nameOf(x)) || '';
  const epMeta = (x) => [epName(x) ? SITE.epLabel(x) : '', x.secs ? SITE.clock(x.secs) : ''].filter(Boolean).join(' · ');
  const epCard = (x) => `<a class="card" ${x.id === v.id ? 'aria-current="true"' : `href="watch.html?v=${encodeURIComponent(x.id)}"`} data-ep="${esc(x.id)}" style="view-transition-name:e-${x.id}">
      <div class="thumb">${Shell.pic(x)}</div>
      <h3 class="card__title">${esc(epName(x) || SITE.epLabel(x))}</h3>
      <p class="card__meta" data-ep-meta="${esc(x.id)}">${esc(epMeta(x))}</p>
    </a>`;
  // 封面（打開影片、還沒按播放時看到的畫面），依序找：
  // 1. 這一集自己的縮圖（v.img：影片旁邊的「影片檔名-thumb.jpg」）：完整顯示，和播放中的排法相同
  // 2. 作品的橫幅：鋪滿播放區
  // 3. 兩種圖都沒有：影片本身的一格畫面（完整顯示，整頁只有這裡會這樣做）；示範資料沒有圖檔的，用程式畫的示意圖（鋪滿）
  const coverOf = () => (v.banner && !v.img
    ? `<img class="stage__cover is-fill" src="${esc(v.banner)}" alt="">`
    : Shell.pic(v, 'stage__cover' + (!v.img && !v.src ? ' is-fill' : ''), false, true));

  // 播放區下面的介紹。自動播下一集時（FR-062）整塊換成下一集的，只有「播放／已看過」兩顆按鈕原地留著
  const aboutHtml = () => {
    const name = nameOf(), epLine = epLineOf(), kicker = kickerOf();
    return `<div class="about${epLine ? ' has-ep' : ''}" id="about">
        ${kicker ? `<p class="about__kicker">${esc(kicker)}</p>` : ''}
        ${v.logo ? `<h1 class="about__title about__title--logo"><img class="about__logo" src="${esc(v.logo)}" alt="${esc(name)}"></h1>` : `<h1 class="about__title">${esc(name)}</h1>`}
        ${epLine ? `<p class="about__ep">${esc(epLine)}</p>` : ''}
        <p class="about__facts" id="facts">${esc(factsOf())}</p>
        ${v.src ? `<div class="about__actions" data-member>
          <button class="btn btn--primary resume" id="main-play" type="button" data-state="play">
            <span class="resume__l" data-for="play">${ICON('play')}<span id="main-play-text">播放</span></span>
            <span class="resume__l" data-for="pause" aria-hidden="true">${ICON('pause')}暫停</span>
          </button>
          <button class="btn btn--quiet seen" id="seen" type="button" aria-pressed="${prog.done ? 'true' : 'false'}"><span class="seen__ic">${RING}${ICON('check', 'ic--check')}</span>已看過</button>
          <button class="btn btn--quiet share" id="share" type="button" aria-label="分享這一集的連結"><span class="share__ic">${ICON('share', 'ic--share')}${ICON('check', 'ic--check')}</span><span class="share__t">分享</span></button>
        </div>` : ''}
        ${v.plot ? `<div class="about__desc is-clamped" id="desc"><p${v.plotFrom ? ' lang="ja"' : ''}>${esc(v.plot)}</p><button class="more" type="button" aria-expanded="false">更多</button></div>` : ''}
        ${v.plot ? plotNote(v) : ''}
        ${v.tags && v.tags.length ? `<div class="about__label">標籤</div>
        <div class="taglist">${v.tags.map((t) => `<a class="tag" href="index.html?tag=${encodeURIComponent(t)}#videos">${esc(t)}</a>`).join('')}</div>` : ''}
      </div>`;
  };

  document.title = nameOf() + '｜' + SITE.name;
  app.innerHTML = `
    <section class="watch">
      <div class="stage" id="stage">${coverOf()}</div>
      ${aboutHtml()}
    </section>
    ${eps.length > 1 ? `<section class="sec eps" id="eps">
      <div class="sec__head"><h2>同系列各集</h2></div>
      <div class="shelf">${eps.map(epCard).join('')}</div>
    </section>` : ''}
    <section class="fileinfo" id="file"${fileOf() || v.code ? '' : ' hidden'}>
      <div class="fileinfo__in"><div class="fileinfo__label">檔案資訊</div>${v.code ? `<div class="fileinfo__list" id="file-code">編號　${esc(v.code)}</div>` : ''}<div class="fileinfo__list" id="file-list">${esc(fileOf())}</div></div>
    </section>
    ${recs.length ? `<section class="sec recs" id="recs">
      <div class="sec__head"><h2>推薦影片</h2></div>
      <div class="grid">${recs.map((x) => Shell.card(x, { vt: 'rec' })).join('')}</div>
    </section>` : ''}`;

  const stage = $('#stage');

  // 推薦影片：會員點下去時，那張圖會放大成下一頁的播放區（Shell 把「播放區」的形變名字借給那張圖）。
  // 這一頁的播放區本來也叫這個名字，同一個名字不能同時在兩個地方（瀏覽器會整個放棄過渡），所以先把播放區的名字拿掉；
  // 按「上一頁」回到這裡時還原。訪客點下去是跳出註冊視窗，不換頁，不用拿掉
  const recsEl = $('#recs');
  if (recsEl) {
    recsEl.addEventListener('click', (e) => {
      if (!e.target.closest('[data-watch]') || !Member.get() || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      stage.style.viewTransitionName = 'none';
    });
    // 換到別的頁面時（點推薦、點上面的各集、按上一頁都一樣），推薦卡片先拿掉形變名字：
    // 新的一頁常常也推薦同一支影片，名字一樣的話，瀏覽器會讓那張卡片從這裡飛到新一頁的位置，換頁時會看到幾塊卡片亂飛。
    // 被點的那一張不受影響：要放大成播放區的是它裡面的圖（借到「播放區」的名字），不是卡片本身
    addEventListener('pageswap', () => { $$('.card', recsEl).forEach((c) => { c.style.viewTransitionName = 'none'; }); });
    addEventListener('pageshow', () => {
      stage.style.viewTransitionName = '';
      $$('.card', recsEl).forEach((c) => { c.style.viewTransitionName = 'rec-' + c.dataset.watch; });
    });
  }
  const resumeBtn = $('#main-play'), resumeText = $('#main-play-text'), seenBtn = $('#seen');

  // 封面：讀到了才淡入。已經在手邊的圖（例如剛從首頁過來、瀏覽器還留著）直接顯示
  (function () {
    const el = $('.stage__cover', stage);
    const show = () => el.classList.add('is-ready');
    if (el.tagName === 'VIDEO') { if (el.readyState >= 2) show(); else el.addEventListener('loadeddata', show, { once: true }); }
    else if (el.complete) show();
    else { el.addEventListener('load', show, { once: true }); el.addEventListener('error', show, { once: true }); }
    // 封面是圖片（橫幅或縮圖）時，瀏覽器不會順便讀到影片的片長與畫質。
    // 所以另外放一個看不見的 <video> 只讀「基本資訊」，讀到就停止，不會把影片抓下來；讀不到也不影響畫面
    // 片長與畫質管理端已經存過的（片庫清單帶著），就不必再開一條連線去讀
    if (el.tagName !== 'VIDEO' && v.src && !v.hls && !v.guard && !(v.secs && v.res)) {   // 有播放防盜的（v.guard，FR-064）沒有畫面代號拿不到，不讀
      const probe = document.createElement('video');
      probe.hidden = true; probe.muted = true; probe.preload = 'metadata';
      probe.dataset.frame = v.id; probe.dataset.probe = '1';
      probe.addEventListener('loadedmetadata', () => setTimeout(() => { probe.removeAttribute('src'); probe.load(); }, 0), { once: true });
      probe.src = v.src;
      stage.append(probe);
    }
  })();

  // 讀到影片之後補上的資訊：有變才更新，更新時淡入
  function refresh(el, text) {
    if (!el || el.textContent === text) return;
    el.textContent = text;
    el.classList.remove('is-fresh');
    void el.offsetWidth;
    el.classList.add('is-fresh');
  }

  /* ---------- 播放器的外觀：調成本站的樣子 ----------
     做法與原因寫在 js/skin.js（直播頁 live.js 也用同一份）。 */
  const dress = window.OO_SKIN.dress;

  /* ---------- 播放區：依「是不是會員、有沒有影片」放上對應的那一層 ----------
     封面一直在最底下不重畫；上面那一層才會換。
     這個函式也會在註冊、登入、登出的過渡途中被呼叫，所以「會員專屬 ↔ 播放器」是淡過去的。 */
  let video = null;        // 目前的 <video>（沒有播放器時是 null）
  let started = false;     // 這次進頁面之後，影片是否已經真的開始播
  let firstPlay = true;    // 還沒按過播放
  let target = -1;         // 從上次看到的地方開始播時，要跳到的秒數；-1 代表沒有
  let lastSave = 0;
  let subs = null;         // 這支影片的 .ass 字幕（js/subs.js）；播放器被換掉時要關掉
  const dropSubs = () => { if (subs) { subs.destroy(); subs = null; } };

  /* ---------- 畫中畫小視窗：影片連同字幕一起放進去（FR-065） ----------
     電腦版 Chrome、Edge 的畫中畫（影片本身的畫中畫）只播影片：網頁上畫的字幕跟不進去，瀏覽器內建字幕也不顯示
     （使用者 2026-11-24 截圖，Windows 電腦版 Chrome；FR-063 的內建字幕在這裡沒有用）。
     這兩個瀏覽器另外有「文件畫中畫」（documentPictureInPicture）：開一個置頂的小視窗，裡面放的是網頁的一部分。
     所以有這個功能時，播放器要開畫中畫（按鈕、快捷鍵都一樣，最後都會呼叫 <video> 的 requestPictureInPicture），
     改成開這種小視窗，把 <video> 和緊接在它後面的字幕畫布（.subs）一起搬進去，字幕的特效與字型照舊；小視窗關掉時搬回原位。
     播放區上留一張「在小視窗播放中」，按「回到這裡播放」也會關小視窗。
     沒有這個功能的瀏覽器（手機 Chrome、Safari、Firefox）照舊用影片本身的畫中畫（Safari 會顯示 FR-063 的內建字幕）。 */
  const Pip = (() => {
    const can = 'documentPictureInPicture' in window && window.isSecureContext;
    let win = null, el = null, home = null, note = null, asking = false;
    // 小視窗裡沒有本站的樣式表，只放用得到的這幾行：黑底、影片填滿（等比例）、字幕畫布照字幕元件算好的位置疊在影片上
    const CSS = `
      html, body { margin: 0; height: 100%; background: #000; overflow: hidden; color-scheme: dark; }
      .pip { position: relative; width: 100%; height: 100%; }
      .pip video { display: block; width: 100%; height: 100%; object-fit: contain; background: #000; }
      .subs { position: absolute; pointer-events: none; transition: opacity .25s ease; }
      .subs.is-off, .subs.is-pip { opacity: 0; }
      .subs-note { position: absolute; left: 50%; bottom: 56px; translate: -50% 0; display: flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 8px;
        background: rgba(24, 24, 26, .72); color: #fff; font: 13px/1.4 system-ui, sans-serif; opacity: 0; transition: opacity .25s ease; pointer-events: none; }
      .subs-note.is-on { opacity: 1; }
      .subs-note[hidden], .subs-note__retry, .subs-note__spin { display: none; }`;
    // 字幕畫布的位置是照影片的大小算的：搬過去、搬回來、小視窗改大小之後都重算一次
    const refit = () => { if (subs && subs.refit) subs.refit(); };
    function put(v) {
      if (!can) return;
      v.requestPictureInPicture = () => (win ? close() : open(v)).then(() => undefined);
    }
    async function open(v) {
      if (win || asking) return;
      const w = v.videoWidth || 16, h = v.videoHeight || 9;
      const width = Math.round(Math.min(560, Math.max(320, (screen.availWidth || 1280) * 0.3)));
      asking = true;
      let pw;
      try { pw = await window.documentPictureInPicture.requestWindow({ width, height: Math.round((width * h) / w) }); }
      finally { asking = false; }
      if (v !== video || !v.isConnected) { pw.close(); return; }   // 等的時候換了播放器
      const playing = !v.paused;
      win = pw; el = v;
      const moved = [v];
      for (let n = v.nextElementSibling; n && n.classList.contains('subs'); n = n.nextElementSibling) moved.push(n);
      home = { parent: v.parentNode, before: moved[moved.length - 1].nextSibling };
      const d = pw.document;
      d.title = document.title;
      const st = d.createElement('style');
      st.textContent = CSS;
      d.head.append(st);
      const box = d.createElement('div');
      box.className = 'pip';
      d.body.append(box);
      box.append(...moved);
      // 小視窗裡沒有本站的播放器，用瀏覽器內建的控制列（播放、暫停、進度、音量）；不給下載、投放、再開一次畫中畫
      v.controls = true;
      v.setAttribute('controlslist', 'nodownload noremoteplayback');
      v.disablePictureInPicture = true;
      d.addEventListener('contextmenu', (e) => e.preventDefault());   // 右鍵選單有「另存影片」
      pw.addEventListener('pagehide', back, { once: true });          // 使用者關掉小視窗、或按「回到分頁」
      pw.addEventListener('resize', refit);
      stage.classList.add('is-pip');
      stage.insertAdjacentHTML('beforeend', `<div class="stage__pip" role="status"><strong>在小視窗播放中</strong><button class="btn btn--quiet" type="button">回到這裡播放</button></div>`);
      note = stage.lastElementChild;
      note.querySelector('button').addEventListener('click', () => { close(); });
      requestAnimationFrame(() => { if (note) note.classList.add('is-on'); });
      if (playing && v.paused) v.play().catch(() => {});   // 搬動時瀏覽器可能暫停：原本在播就接著播
      refit();
    }
    // 把影片與字幕搬回播放區（小視窗被關掉時由 pagehide 呼叫；我們自己關的時候直接呼叫）
    function back() {
      const v = el, pw = win;
      if (!v) return;
      win = null; el = null;
      const playing = !v.paused;
      v.controls = false;
      v.removeAttribute('controlslist');
      v.disablePictureInPicture = false;
      // 搬回來的是「現在」小視窗裡的字幕畫布：小視窗期間換了字幕（例如自動播下一集），舊的已經拿掉、新的接在影片後面
      const d = v.ownerDocument;
      const layers = [...d.querySelectorAll('.pip > .subs')];
      const subsNote = d.querySelector('.pip > .subs-note');   // 小視窗期間才接上的字幕，「字幕準備中」的提示也放在小視窗裡
      if (home && home.parent.isConnected && v === video) {
        const before = home.before && home.before.parentNode === home.parent ? home.before : null;
        [v, ...layers].forEach((n) => home.parent.insertBefore(n, before));
        if (subsNote) stage.append(subsNote);
        if (playing && v.paused) v.play().catch(() => {});
      } else v.pause();   // 播放器已經換掉了（不會發生：換掉之前都會先 close）
      home = null;
      if (pw) pw.removeEventListener('resize', refit);
      stage.classList.remove('is-pip');
      if (note) {
        const n = note; note = null;
        n.classList.remove('is-on');
        const end = () => n.remove();
        n.addEventListener('transitionend', end, { once: true });
        setTimeout(end, 400);
      }
      refit();
    }
    function close() {
      const pw = win;
      back();
      if (pw) try { pw.close(); } catch (e) { /* 已經關了 */ }
      return Promise.resolve();
    }
    return { put, close, get open() { return !!win; } };
  })();

  /* ---------- R2 影片的播放防盜（v.guard，FR-064） ----------
     按下播放時先向後台要一個「畫面代號」，影片的網址都帶著它（?p=代號）；同一個帳號在別的地方按播放，這裡的代號就失效。
     播放頁開著時每 45 秒回報一次「還開著」（切回這一頁時也馬上回報一次），網址才不會因為停用太久而失效。
     管理員不用代號（後台回 free）。後台怎麼限制寫在 backend/guard.js */
  const Guard = (() => {
    let sid = null, free = false, timer = 0, pending = null, onOther = () => {};
    const post = (path, body) => fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    async function open() {
      const r = await post('/api/play', sid ? { sid } : {});
      if (!r.ok) throw Object.assign(new Error('拿不到畫面代號'), { status: r.status });
      const d = await r.json();
      if (d.free) { free = true; sid = null; return; }
      sid = d.sid;
      beat();
    }
    const ensure = () => (pending ||= open().finally(() => { pending = null; }));
    // 這個畫面現在的狀態：ok 可以播、other 別的畫面在播、expired 停用太久、none 還沒有代號、error 問不到
    async function status() {
      if (free) return 'ok';
      if (!sid) return 'none';
      try {
        const r = await post('/api/play/alive', { sid });
        return r.ok ? 'ok' : r.status === 409 ? 'other' : r.status === 410 ? 'expired' : 'error';
      } catch (err) { return 'error'; }
    }
    async function check() {
      const st = await status();
      if (st === 'other') { stop(); onOther(); }
      else if (st === 'expired') ensure().catch(() => { /* 下一次再試 */ });   // 還是最新的畫面：拿回同一個代號，網址不用換
    }
    function beat() { if (!timer) timer = setInterval(check, 45000); }
    function stop() { clearInterval(timer); timer = 0; }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && sid && timer) check(); });
    return {
      // 影片的網址加上畫面代號（還沒有就先要一個）。管理員照原本的網址
      async src(u) { if (!sid && !free) await ensure(); return this.wrap(u); },
      wrap: (u) => (free || !sid ? u : u + (u.includes('?') ? '&' : '?') + 'p=' + sid),
      ready: () => free || !!sid,
      status, renew: ensure, stop,
      reset() { stop(); sid = null; free = false; },
      set onOther(fn) { onOther = fn; },
    };
  })();
  // 把有播放防盜的影片交給 <video>：先拿到帶代號的網址再接上（換集時也用）。等的時候換了片或離開了就不接，回傳 false
  async function feed(el, item) {
    let src;
    try { src = await Guard.src(item.src); } catch (err) { if (video === el && v === item) fail(); return false; }
    if (video !== el || v !== item) return false;
    dropHls();
    if (item.hls && !nativeHls()) { el.removeAttribute('src'); el.load(); attachHls(el, src); }
    else el.src = src;
    return true;
  }
  // 有播放防盜的影片播到一半讀不到了：先問後台原因。別的畫面在播就說明；停用太久或暫時讀不到，拿回代號從原本的地方接著播。
  // 一分鐘內最多自己修三次，再不行就顯示「目前無法播放」
  let mends = 0, mendAt = 0;
  async function mend(el) {
    const item = v;
    if (Date.now() - mendAt > 60000) mends = 0;
    if (mends++ >= 3 || el !== video) { fail(); return; }
    mendAt = Date.now();
    const st = await Guard.status();
    if (el !== video || item !== v) return;
    if (st === 'other') { elsewhere(); return; }
    const at = el.currentTime || 0, go = !el.paused || started;
    try { await Guard.renew(); } catch (err) { fail(); return; }
    if (!(await feed(el, item))) return;
    el.addEventListener('loadedmetadata', () => { if (at > 0) { try { el.currentTime = at; } catch (err) { /* 這一刻還不能跳 */ } } }, { once: true });
    if (go) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
  }
  // 同一個帳號在別的畫面按了播放：這裡停下來，說明原因，可以改在這裡播（另一個畫面就會停）
  function elsewhere() {
    if (!video) return;
    save(true);
    Guard.stop();
    Shell.morph(() => {
      dropSubs();
      dropHls();
      applyTheater(false);
      video = null; started = false;
      stage.classList.remove('is-started');
      $$(':scope > :not(.stage__cover):not([data-probe])', stage).forEach((el) => el.remove());
      stage.insertAdjacentHTML('beforeend', `<div class="stage__msg" data-elsewhere><strong>這個帳號正在別的畫面播放</strong><span>同一個帳號同時只能在一個畫面播放。要在這裡看，按下面的按鈕，另一個畫面就會停下來。</span><button class="btn btn--primary" type="button" id="takeover">改在這裡播放</button></div>`);
      syncMain();
    }, { flat: true });
  }
  Guard.onOther = elsewhere;

  /* ---------- 一段一段播的影片（HLS；開了隱形水印的影片，v.hls，FR-043） ----------
     這種影片的網址是播放清單，每一段由後台決定給這位會員哪一版。
     Safari 內建就能播；Chrome、Firefox 用開源的 hls.js（和直播頁同一份，vendor/hlsjs/，用到才載入）。
     先只讀播放清單，按了播放才開始抓影片（和一般影片的 preload="none" 同樣的用意）。 */
  let hls = null;
  const nativeHls = () => !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
  let hlsLoading = null;
  const loadHls = () => (hlsLoading ||= new Promise((ok, bad) => {
    if (window.Hls) { ok(window.Hls); return; }
    const sc = document.createElement('script');
    sc.src = 'vendor/hlsjs/hls.min.js';
    sc.onload = () => (window.Hls ? ok(window.Hls) : bad(new Error('hls.js 沒有載入成功')));
    sc.onerror = () => bad(new Error('hls.js 沒有載入成功'));
    document.head.append(sc);
  }).catch((err) => { hlsLoading = null; throw err; }));
  const dropHls = () => { if (hls) { try { hls.destroy(); } catch (err) { /* 已經收掉了 */ } hls = null; } };
  async function attachHls(el, src) {
    let Hls;
    try { Hls = await loadHls(); } catch (err) { if (video === el) fail(); return; }
    if (video !== el) return;                       // 等它載入的時候已經換片或離開了
    if (!Hls.isSupported()) { fail(); return; }
    const h = hls = new Hls({ autoStartLoad: false });
    let begun = false, fixes = 0;
    const begin = () => { if (!begun && hls === h) { begun = true; h.startLoad(-1); } };
    h.on(Hls.Events.ERROR, (name, data) => {
      if (!data.fatal || hls !== h) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && fixes++ < 2) { h.recoverMediaError(); return; }   // 解碼出錯先讓它自己修兩次
      if (v.guard && data.type === Hls.ErrorTypes.NETWORK_ERROR) { mend(el); return; }   // 播放防盜（FR-064）：可能是代號失效，先問原因
      fail();
    });
    h.loadSource(src);
    h.attachMedia(el);
    el.addEventListener('play', begin);
    if (!el.paused) begin();                        // 還沒接好就已經按了播放
  }

  /* ---------- 劇院模式：影片真的開始播之後 ----------
     1. 左側選單自動收起來（寬螢幕；只是這次播放收著，不改「平常要不要收合」的記憶）。
        播放中自己把選單打開的話就讓它開著，不會再收。
     2. 播放區改成影片本身的比例（16:9、4:3、21:9、直式都一樣），並放大到「整個畫面剛好放得下」：
        沒有黑邊，也不用捲動就看得到整個畫面。
     暫停時維持不動（每次暫停版面都跳一下反而干擾）；播完、播不了、換人登入時才回到原本的版面。 */
  let theater = false, sideWas = false;
  // 直接套用（不帶過渡）：給「已經在另一個過渡裡」的情況用
  function applyTheater(on) {
    if (on === theater) return;
    theater = on;
    root.classList.toggle('is-theater', on);
    if (on) {
      const w = (video && video.videoWidth) || dims.w, h = (video && video.videoHeight) || dims.h;
      stage.style.setProperty('--ar', w && h ? (w / h).toFixed(4) : (v.orient === 'v' ? '0.5625' : '1.7778'));
      sideWas = !root.classList.contains('side-off');
      if (sideWas) Shell.setSide(false, false);
    } else {
      if (sideWas && root.classList.contains('side-off')) Shell.setSide(true, false);
      sideWas = false;
    }
  }
  // 帶過渡：選單收起、播放區放大，每一塊各自「移過去」
  function setTheater(on) {
    if (on !== theater) Shell.morph(() => applyTheater(on), { flat: true, flag: 'vt-shift' });
  }

  /* ---------- 手機全螢幕：畫面方向跟著影片（FR-062） ----------
     手機（觸控螢幕）按全螢幕時，把畫面方向鎖成影片的方向：橫的影片鎖橫向（左右兩種橫拿都可以），直的影片鎖直向。
     起因：手機 Chrome 橫拿全螢幕時把手機轉回直的，畫面會整個變黑（使用者 2026-11-24 回報）。鎖住之後轉手機不會再換方向；
     手機直拿時按全螢幕，畫面也會直接轉成橫的，不用自己轉。離開全螢幕就解鎖，回到跟著手機轉。
     瀏覽器不支援（iPhone Safari 等）就什麼都不做。
     FR-066：使用者手機鎖直向時（Android Chrome），按全螢幕沒有轉成橫的。改成：
       1. 鎖「landscape（兩種橫拿都可以）」被拒絕，換「landscape-primary（固定一種橫拿）」再試；
       2. 全螢幕剛進去時瀏覽器可能還在切換畫面，0.6 秒後畫面還是直的，就再請一次；
       3. 都不行時，在全螢幕畫面上說一行原因（瀏覽器回的錯誤名稱），讓使用者回報，好決定下一步。 */
  const coarse = matchMedia('(pointer: coarse)');
  let lockTry = 0;   // 每次進全螢幕加一；離開或再進一次，前一次還沒做完的重試就作廢
  function lockForFullscreen() {
    const o = screen.orientation;
    if (!o || typeof o.lock !== 'function' || !coarse.matches) return;
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    const n = ++lockTry;
    if (fs && video && stage.contains(fs)) {
      const w = video.videoWidth || dims.w, h = video.videoHeight || dims.h;
      const tall = !!(w && h && h > w);
      const want = tall ? ['portrait', 'portrait-primary'] : ['landscape', 'landscape-primary'];
      const ok = () => (o.type || '').startsWith(tall ? 'portrait' : 'landscape');
      const lockOnce = async () => {
        let last = null;
        for (const kind of want) {
          try { await o.lock(kind); return null; } catch (err) { last = err; }
          if (n !== lockTry) return null;
        }
        return last;
      };
      (async () => {
        let err = await lockOnce();
        if (n !== lockTry) return;
        await new Promise((r) => setTimeout(r, 600));
        if (n !== lockTry || ok()) return;
        err = (await lockOnce()) || err;
        if (n !== lockTry || ok()) return;
        await new Promise((r) => setTimeout(r, 600));   // 有些手機轉向要一點時間：再看一次才說轉不了
        if (n !== lockTry || ok()) return;
        turnNote(err);
      })();
    } else if (!fs) {
      try { o.unlock(); } catch (err) { /* 本來就沒鎖 */ }
    }
  }
  // 轉不了的時候：在全螢幕畫面上方說一行原因，4 秒後淡出（它是 <video-skin> 的子元素，全螢幕時看得到）
  function turnNote(err) {
    const skin = video && video.closest('video-skin');
    if (!skin) return;
    skin.querySelector('.turn-note')?.remove();
    const why = err ? `${err.name || '錯誤'}${err.message ? '：' + err.message : ''}` : '瀏覽器答應了，畫面卻沒有轉';
    skin.insertAdjacentHTML('beforeend', `<div class="turn-note" role="status"><strong>這支手機沒讓網頁轉成橫屏</strong><span>${esc(why)}</span></div>`);
    const el = skin.lastElementChild;
    requestAnimationFrame(() => el.classList.add('is-on'));
    setTimeout(() => { el.classList.remove('is-on'); setTimeout(() => el.remove(), 400); }, 4000);
  }
  document.addEventListener('fullscreenchange', lockForFullscreen);
  document.addEventListener('webkitfullscreenchange', lockForFullscreen);

  function renderStage() {
    Pip.close();   // 小視窗開著時先把影片搬回來、關掉小視窗（FR-065）
    save(true);
    if (upNextEl) dropUpNext(false);
    dropSubs();
    dropHls();
    applyTheater(false);
    video = null; started = false; firstPlay = true; target = -1;
    stage.classList.remove('is-started');
    $$(':scope > :not(.stage__cover):not([data-probe])', stage).forEach((el) => el.remove());
    if (!Member.get()) {
      stage.insertAdjacentHTML('beforeend', `<div class="stage__msg"><strong>會員專屬</strong><span>註冊之後就能觀看這支影片。</span><button class="btn btn--primary" type="button" id="gate">註冊後觀看</button></div>`);
    } else if (!v.src) {
      stage.insertAdjacentHTML('beforeend', `<div class="stage__msg"><strong>尚未提供影片</strong><span>影片準備好之後，就能在這裡觀看。</span></div>`);
    } else {
      // preload="none"：按下播放才開始讀影片，不會平白用掉片源的流量
      // 一段一段播的影片（v.hls）：瀏覽器內建能播（Safari）就直接給網址；不能播（Chrome、Firefox）就先不給，交給 hls.js
      // 有播放防盜的影片（v.guard，FR-064）：也先不給網址。按了播放才向後台要畫面代號，拿到才接上（feed）
      const viaHls = !!v.hls && !nativeHls(), later = !!v.guard;
      stage.insertAdjacentHTML('beforeend', `<div class="stage__player"><media-i18n lang="zh-TW"><video-player><video-skin><video ${viaHls || later ? '' : `src="${esc(v.src)}" `}data-frame="${esc(v.id)}" playsinline preload="none"></video></video-skin></video-player></media-i18n></div>`);
      video = $('.stage__player video', stage); // 注意：封面也可能是一個 <video>，這裡要的是播放器裡的那一支
      if (window.OO_VOLUME) window.OO_VOLUME.keep(video);   // 音量：和直播頁共用一份記憶，每個會員各自一份（FR-071）
      if (later) {
        const el = video, item = v;
        el.addEventListener('play', () => feed(el, item).then((done) => {
          if (!done) return;
          attachSubs();
          if (!el.paused || el.readyState === 0) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
        }), { once: true });
      } else if (viaHls) attachHls(video, v.src);
      dress($('video-skin', stage));
      Pip.put(video);   // 畫中畫連同字幕一起放進小視窗（FR-065）
      ['play', 'playing', 'pause', 'timeupdate', 'seeked', 'ended', 'durationchange'].forEach((t) => video.addEventListener(t, onMedia));
      video.addEventListener('error', () => (v.guard ? mend(video) : fail()));   // 播放防盜的影片先問原因（FR-064）
      if (window.OO_STATS) window.OO_STATS.media(video, () => v.id);   // 交函式：自動播下一集時換成下一集的代號（FR-062）   // 流量統計（母版-FR-006）：開始播放、看了多久
      if (!later) attachSubs();   // 有播放防盜的：拿到代號、接上影片之後才接（瀏覽器自己讀字幕時網址要帶代號）
      // 播放器的程式如果沒有載入成功（很舊的瀏覽器），改用瀏覽器內建的控制列，至少還能播
      const el = video;
      setTimeout(() => { if (!customElements.get('video-skin') && el.isConnected) el.controls = true; }, 4000);
    }
    syncMain();
  }

  /* ---------- 字幕：接到目前的 <video> 上（換集時也用這個，FR-062） ----------
     有字幕（影片旁邊的 .ass，或 MKV 內建的）：播放器出現字幕按鈕，字幕畫在影片上面（FR-040、母版-FR-008）。
     影片的網址也交過去：還沒抽好的內建字幕、圖片字幕，由這台瀏覽器直接從影片檔讀 */
  function attachSubs() {
    if (!video) return;
    const cur = v;   // 這一集。查字幕要等一下，等到的時候可能已經換到下一集了，所以記住是哪一集
    if (window.OO_SUBS) {
      const own = video;
      // 已經換到別集（或換了播放器）就不接：晚到的字幕不能接到下一集上
      // 有播放防盜的影片（FR-064）：瀏覽器自己讀影片檔時，網址要帶畫面代號；還沒有代號就當成讀不到原檔
      const media = () => (cur.guard ? (Guard.ready() ? Guard.wrap(cur.src) : null) : cur.src);
      const put = (list) => { if (cur !== v || video !== own) return; if (subs) { subs.destroy(); subs = null; } if (list && list.length && own.isConnected) subs = window.OO_SUBS.attach(own, list, { src: media(), hls: !!cur.hls || !media() }); };
      if (!cur.probe) put(cur.subs);
      else {
        /* MKV 還沒查過裡面有哪幾條字幕（FR-057）：現在才請後台查（只讀檔頭與索引，通常一兩秒）。
           等最多 4 秒：先到就直接用完整的清單；沒到就先用手上的（外掛的 .ass），查好時還沒開始播就換成完整的。
           已經在播了就不換（不打斷），下一次打開這一集就是完整的 */
        /* FR-058：正式站的後台向 PikPak 讀常常逾時（查不到），所以後台 1.5 秒內沒查好、或回答「這次讀不到」，
           這台瀏覽器就自己讀檔頭與索引（js/subs.js 的 probe）。先查好的那一份為準，另一份不用了。
           原本沒有任何字幕、查好時已經在播：照樣接上（只是多了字幕，不會打斷） */
        let done = false, settled = false, local = null, asked = 0;
        const ctl = new AbortController();
        const late = setTimeout(() => { if (!done) { done = true; put(cur.subs); } }, 4000);
        const take = (list) => {
          if (settled) return;
          settled = true; clearTimeout(late); clearTimeout(asked); ctl.abort();
          const before = cur.subs || [];
          const more = list.length !== before.length;
          cur.subs = list; cur.probe = undefined;   // 同一頁再換回這支影片時不用再問
          if (!done) { done = true; put(list); return; }
          if (more && own.isConnected && video === own && ((own.paused && !own.currentTime) || !before.length)) put(list);
        };
        const giveUp = () => { if (!done && local === false) { done = true; clearTimeout(late); put(cur.subs); } };
        const selfProbe = () => {
          if (local !== null || settled || !window.OO_SUBS.probe || cur.hls || !media()) { if (local === null) local = false; return; }
          local = window.OO_SUBS.probe(media(), cur.subs, ctl.signal).then(take).catch(() => { local = false; giveUp(); });
        };
        asked = setTimeout(selfProbe, 1500);
        fetch(`/api/subs/${encodeURIComponent(cur.id)}`, { credentials: 'same-origin' })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (!d || !Array.isArray(d.subs)) throw new Error('no list');
            if (d.checked) take(d.subs); else { clearTimeout(asked); selfProbe(); }
          })
          .catch(() => { clearTimeout(asked); selfProbe(); giveUp(); });
      }
    }
  }

  // 影片播不了（來源讀不到、格式不支援）：播放區換成一段看得懂的說明，可以再試一次。
  // 不用播放器內建的錯誤視窗：它顯示的是瀏覽器給的英文技術訊息，而且會多出一顆白色按鈕
  function fail() {
    if (!video) return;
    Pip.close();
    Shell.morph(() => {
      dropSubs();
      dropHls();
      applyTheater(false);
      video = null; started = false;
      stage.classList.remove('is-started');
      $$(':scope > :not(.stage__cover):not([data-probe])', stage).forEach((el) => el.remove());
      stage.insertAdjacentHTML('beforeend', `<div class="stage__msg"><strong>這支影片目前無法播放</strong><span>可能是影片來源暫時讀不到，或是這個瀏覽器不支援它的格式。</span><button class="btn btn--quiet" type="button" id="retry">再試一次</button></div>`);
      syncMain();
    }, { flat: true });
  }

  function onMedia(e) {
    if (e.target !== video) return;
    if (e.type === 'play' && firstPlay) {
      firstPlay = false;
      // 上次看到一半：從那裡接著播。影片還沒讀進來時先交代「從這裡開始」，讀進來後再確認一次
      if (prog.at >= 5 && !prog.done) {
        target = prog.at;
        const go = () => { try { video.currentTime = target; } catch (err) { /* 還不能跳，等讀到影片再跳 */ } };
        go();
        if (video.readyState < 1) video.addEventListener('loadedmetadata', () => { if (target >= 0 && Math.abs(video.currentTime - target) > 1) go(); }, { once: true });
      }
    }
    // 真的有畫面在動了，才把封面收掉（要接著播的話，等跳到那個位置之後）
    if ((e.type === 'playing' || e.type === 'timeupdate' || e.type === 'seeked') && !started && !video.paused) {
      if (target < 0 || video.currentTime >= target - 1) { started = true; target = -1; stage.classList.add('is-started'); setTheater(true); }
    }
    if (e.type === 'ended') {
      prog = Progress.set(v.id, { at: 0, secs: video.duration || prog.secs, done: true }); setSeen(true);
      const next = nextEp();
      if (next) upNext(next); else setTheater(false);   // 有下一集：倒數之後接著播（FR-062），版面先不動
    }
    else if (e.type === 'play' && upNextEl) dropUpNext(false);   // 倒數中又按了播放（重看這一集）：取消倒數，版面不動
    if (e.type === 'pause') save(true);
    else if (e.type === 'timeupdate') save(false);
    syncMain();
  }

  /* ---------- 自動播下一集（FR-062） ----------
     系列中的一集播完、同系列還有下一集（照季、集的順序，跨季也接得上）：
     播放器右下角浮出「下一集」卡片，倒數 5 秒後在同一個播放器裡接著播。
     不換頁：換頁會離開全螢幕，手機上也不一定能自己開始播。所以是同一個 <video> 換成下一集的影片，
     網址、片名、介紹、各集的「目前這一集」、檔案資訊一起換成下一集的；全螢幕、劇院模式都維持原樣。
     卡片上可以「立即播放」或「取消」；倒數中按了播放（重看這一集）也算取消。 */
  const UPNEXT_SECS = 5;
  let upNextEl = null, upNextTimer = 0;
  function nextEp() {
    if (!inSeries || !Member.get()) return null;
    const i = eps.findIndex((x) => x.id === v.id);
    return i < 0 ? null : eps.slice(i + 1).find((x) => x.src) || null;
  }
  function dropUpNext(back) {
    clearInterval(upNextTimer); upNextTimer = 0;
    const el = upNextEl;
    upNextEl = null;
    if (back) setTheater(false);   // 按了「取消」：和最後一集播完一樣，回到原本的版面
    if (!el) return;
    el.classList.remove('is-on');  // 淡出、往下沉，結束後才拿掉
    const gone = () => el.remove();
    if (calm.matches) gone(); else setTimeout(gone, ms('--dur-2') || 240);
  }
  function upNext(next) {
    dropUpNext(false);
    SITE.need([next.id]);   // 倒數的這幾秒先把下一集的細節（介紹、字幕清單）拿好（FR-078）
    const skin = $('video-skin', stage);
    if (!skin) return;
    const label = SITE.epLabel(next), title = epName(next);
    const what = [label, title && title !== label ? title : ''].filter(Boolean).join('　');
    skin.insertAdjacentHTML('beforeend', `<div class="upnext" role="group" aria-label="下一集">
      <p class="upnext__label">下一集</p>
      <p class="upnext__title">${esc(what)}</p>
      <div class="upnext__btns">
        <button class="upnext__go" type="button"><span class="upnext__fill" aria-hidden="true"></span><span class="upnext__txt">${UPNEXT_SECS} 秒後播放</span></button>
        <button class="upnext__no" type="button">取消</button>
      </div>
    </div>`);
    const el = upNextEl = skin.lastElementChild;
    el.style.setProperty('--upnext-dur', UPNEXT_SECS + 's');
    // 點卡片不能穿過去變成「點畫面＝播放／暫停」
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('.upnext__go')) goNext(next);
      else if (e.target.closest('.upnext__no')) dropUpNext(true);
    });
    ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend'].forEach((t) => el.addEventListener(t, (e) => e.stopPropagation()));
    requestAnimationFrame(() => requestAnimationFrame(() => { if (upNextEl === el) el.classList.add('is-on'); }));
    let left = UPNEXT_SECS;
    const txt = $('.upnext__txt', el);
    upNextTimer = setInterval(() => {
      left -= 1;
      if (left > 0) { txt.textContent = left + ' 秒後播放'; return; }
      goNext(next);
    }, 1000);
  }
  let waitingFor = null;   // 正在等這一集的細節（FR-078）
  function goNext(next) {
    if (!video || !next) return;
    // 下一集的細節還沒拿到（FR-078）：拿到（或拿不到）再換，免得換過去沒有字幕。
    // 倒數先收起來（倒數每秒都會再叫一次 goNext），等的時候又叫一次也只換一次
    if (next.live && !next.full) {
      dropUpNext(false);
      if (waitingFor === next) return;
      waitingFor = next;
      SITE.need([next.id]).then(() => { if (waitingFor === next) { waitingFor = null; switchTo(next); } });
      return;
    }
    switchTo(next);
  }
  function switchTo(next) {
    if (!video || !next) return;
    dropUpNext(false);
    if (typeof video.__ooStats === 'function') video.__ooStats();   // 流量統計：上一集看了多久先送出去
    dropSubs();
    v = next;
    prog = Progress.get(v.id);
    dims.w = 0; dims.h = 0;
    try { history.replaceState(history.state, '', 'watch.html?v=' + encodeURIComponent(v.id)); } catch (err) { /* 換不了網址也照樣播 */ }
    document.title = nameOf() + '｜' + SITE.name;
    // 影片：同一個播放器換成下一集。上次看到一半的話從那裡接著播（onMedia 的 firstPlay）
    firstPlay = true; target = -1; lastSave = 0;
    video.dataset.frame = v.id;
    dropHls();
    const el = video, item = v;
    el.addEventListener('loadedmetadata', () => {
      if (el === video && theater && el.videoWidth && el.videoHeight) stage.style.setProperty('--ar', (el.videoWidth / el.videoHeight).toFixed(4));
    }, { once: true });
    const go = () => {
      attachSubs();
      const p = el.play();
      if (p && p.catch) p.catch(() => { /* 瀏覽器不讓它自己開始播：停在這一集的開頭，按播放就好 */ });
    };
    // 有播放防盜的（FR-064）：先拿帶代號的網址（同一個畫面已經有代號，馬上就好）
    if (item.guard) { el.removeAttribute('src'); el.load(); feed(el, item).then((done) => { if (done) go(); }); }
    else {
      if (item.hls && !nativeHls()) { el.removeAttribute('src'); el.load(); attachHls(el, item.src); }
      else el.src = item.src;
      go();
    }
    // 頁面上寫著這一集的地方。全螢幕時看不到頁面，直接換；平常是淡過去的
    const paint = () => {
      const old = $('.stage__cover', stage);
      if (old) { old.insertAdjacentHTML('afterend', coverOf()); old.remove(); const c = $('.stage__cover', stage); if (c) c.classList.add('is-ready'); }
      const about = $('#about'), actions = about && $('.about__actions', about);
      if (about) {
        about.insertAdjacentHTML('afterend', aboutHtml());
        about.remove();
        const ph = $('#about .about__actions');
        if (ph && actions) ph.replaceWith(actions);
        initDesc();
      }
      $$('#eps [data-ep]').forEach((c) => {
        const here = c.dataset.ep === v.id;
        if (here) { c.setAttribute('aria-current', 'true'); c.removeAttribute('href'); }
        else { c.removeAttribute('aria-current'); c.setAttribute('href', 'watch.html?v=' + encodeURIComponent(c.dataset.ep)); }
      });
      const shelf = $('#eps .shelf'), cur = shelf && $('[aria-current]', shelf);
      if (cur && (cur.offsetLeft < shelf.scrollLeft || cur.offsetLeft + cur.offsetWidth > shelf.scrollLeft + shelf.clientWidth)) shelf.scrollLeft = cur.offsetLeft - 24;
      const file = $('#file');
      if (file) {
        $('.fileinfo__in', file).innerHTML = `<div class="fileinfo__label">檔案資訊</div>${v.code ? `<div class="fileinfo__list" id="file-code">編號　${esc(v.code)}</div>` : ''}<div class="fileinfo__list" id="file-list">${esc(fileOf())}</div>`;
        file.hidden = !(fileOf() || v.code);
      }
      setSeen(prog.done);
      markNav();
      syncMain();
    };
    if (document.fullscreenElement || document.webkitFullscreenElement) paint();
    else Shell.morph(paint, { flat: true });
  }

  // 記下看到哪裡：播放中每 5 秒記一次，暫停或離開頁面時再記一次。剩不到 5 秒就當作看完
  function save(force) {
    if (!video || !started || !isFinite(video.duration) || video.ended) return;
    const now = Date.now();
    if (!force && now - lastSave < 5000) return;
    lastSave = now;
    const at = video.currentTime, secs = video.duration;
    prog = secs - at < 5 ? Progress.set(v.id, { at: 0, secs, done: true }) : Progress.set(v.id, { at, secs });
    if (prog.done) setSeen(true);
  }
  addEventListener('pagehide', () => save(true));

  /* ---------- 主按鈕：播放／繼續播放 12:34／暫停，底色就是進度 ---------- */
  let kind = '';
  function syncMain() {
    if (!resumeBtn) return;
    const playing = !!video && !video.paused && !video.ended;
    const at = video && started ? (video.ended ? 0 : video.currentTime) : (prog.done ? 0 : prog.at);
    const secs = (video && isFinite(video.duration) && video.duration) || v.secs || prog.secs || 0;
    const now = at >= 5 ? 'resume' : 'play';
    const text = now === 'resume' ? '繼續播放 ' + SITE.clock(at) : '播放';
    // 「播放」和「繼續播放」互換、而且這組字正顯示在按鈕上時，淡出再淡入；只是時間在跳的時候直接換
    if (kind && kind !== now && !playing) swap(resumeText, text); else if (!resumeText.dataset.busy) resumeText.textContent = text;
    kind = now;
    resumeBtn.dataset.state = playing ? 'pause' : 'play';
    resumeBtn.setAttribute('aria-label', playing ? '暫停' : text);
    const ratio = secs > 0 && at > 0 ? Math.min(1, at / secs) : 0;
    resumeBtn.style.setProperty('--at', (ratio * 100).toFixed(2) + '%');
    resumeBtn.classList.toggle('has-progress', ratio > 0);
  }
  function swap(el, text) {
    el.dataset.want = text;
    if (el.dataset.busy) return;
    if (calm.matches || !el.animate || !Shell.shown(el)) { el.textContent = text; return; }
    el.dataset.busy = '1';
    const d = ms('--dur-1') || 120;
    const done = () => { el.textContent = el.dataset.want; delete el.dataset.busy; el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: 'ease' }); };
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d, easing: 'ease' }).finished.then(done, done);
  }
  /* ---------- 分享（FR-070） ----------
     手機：打開系統的分享選單（LINE、Telegram、訊息…）。電腦：把連結複製起來，按鈕上的圖示換成打勾、下面跳出「已複製連結」。
     連結是這一頁的網址加上現在這一集（自動播到下一集時，分享的是下一集）。貼出去的預覽卡（縮圖、系列名稱）由後台寫在網頁開頭（backend/preview.js） */
  const shareTitle = () => (series && v.ep != null ? [series.name, SITE.epLabel(v)].filter(Boolean).join(' ') : nameOf());
  let shareTimer = 0;
  async function shareNow() {
    const btn = $('#share');
    const url = location.origin + location.pathname + '?v=' + encodeURIComponent(v.id);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: shareTitle() + '｜' + SITE.name, url }); } catch (e) { /* 使用者關掉分享選單：不用做什麼 */ }
      return;
    }
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch (e) {
      // 沒有剪貼簿權限的瀏覽器：用舊的做法複製
      const t = document.createElement('textarea');
      t.value = url; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.append(t); t.select();
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      t.remove();
    }
    Shell.toast(ok ? '已複製連結' : '無法複製，請直接複製網址列的網址');
    if (!ok || !btn) return;
    btn.classList.add('is-done');
    clearTimeout(shareTimer);
    shareTimer = setTimeout(() => btn.classList.remove('is-done'), 2000);
  }

  function setSeen(on) { if (seenBtn) seenBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); }

  /* ---------- 說明文案：放得下三行就全部顯示；放不下才收成「更多」，展開和收起時高度是變過去的 ---------- */
  function initDesc() {
    const box = $('#desc');
    if (!box) return;
    const p = $('p', box), more = $('.more', box);
    if (p.scrollHeight <= p.clientHeight + 1) { box.classList.remove('is-clamped'); more.remove(); return; }
    let anim = null;
    more.addEventListener('click', () => {
      const open = box.classList.contains('is-clamped'); // 這一下是要展開
      const from = box.offsetHeight;
      if (anim) anim.cancel();
      const settle = () => { box.classList.toggle('is-clamped', !open); more.textContent = open ? '收起' : '更多'; more.setAttribute('aria-expanded', open ? 'true' : 'false'); };
      // 展開：先換成完整的內容，外框再長高。收起：先量出三行的高度，外框縮到那裡之後才換回三行
      settle();
      const to = box.offsetHeight;
      if (calm.matches || !box.animate) return;
      if (!open) { box.classList.remove('is-clamped'); more.textContent = '收起'; }
      const frames = [{ height: from + 'px' }, { height: to + 'px' }], dur = ms('--dur-3') || 400;
      // 節奏用 glass.css 的 --ease（先快後慢、不回彈）；瀏覽器不認得那種寫法時退回一般的減速
      try { anim = box.animate(frames, { duration: dur, easing: getComputedStyle(root).getPropertyValue('--ease').trim() || 'ease-out' }); }
      catch (err) { anim = box.animate(frames, { duration: dur, easing: 'ease-out' }); }
      anim.finished.then(() => { anim = null; if (!open) settle(); }, () => {});
    });
  }

  /* ---------- 同系列各集：目前這一集如果在畫面外，先捲到看得到的位置 ---------- */
  function initEps() {
    const shelf = $('#eps .shelf');
    if (!shelf) return;
    const cur = $('[aria-current]', shelf);
    if (cur && cur.offsetLeft + cur.offsetWidth > shelf.scrollLeft + shelf.clientWidth) shelf.scrollLeft = cur.offsetLeft - 24;
    const mark = () => shelf.classList.toggle('is-scrolled', shelf.scrollLeft > 4); // 被捲動過的那一排，形變時卡片不各自移動
    shelf.addEventListener('scroll', mark, { passive: true });
    mark();
  }

  /* ---------- 側欄：系列中的一集，標出它所屬的系列；單支影片不標任何一項 ---------- */
  function markNav() {
    // 側欄標出這支影片所在的分組：有後台時是它的分類；示範資料是它的系列
    // 這支影片屬於某一部作品、而且側欄的分支裡有它：展開那個分類，亮的是那部作品
    const shelf = SITE.shelfOf(v), work = SITE.workOf(v);
    const twig = work ? $$('#side [data-work]').find((a) => a.dataset.work === work && a.dataset.in === shelf) : null;
    $$('[data-series]').forEach((a) => a.classList.toggle('is-on', !twig && (SITE.grouped || inSeries) && a.dataset.series === shelf));
    $$('#side [data-work]').forEach((a) => a.classList.toggle('is-on', a === twig));
    Shell.setBranch(twig ? shelf : null);
  }

  /* ---------- 鍵盤：空白鍵播放／暫停，→ 前進 15 秒，← 後退 15 秒 ----------
     整頁都有效，不用先點播放器。掛在最外層、最早的階段，並且攔下來，播放器內建的快捷鍵（左右鍵是 10 秒）就不會再重複作用一次。
     不搶的情況：正在打字；註冊／登入視窗開著；焦點在按鈕或連結上按空白鍵（那是「按下它」）；
     焦點在音量滑桿或選單上按左右鍵（那是調音量、選項目）。 */
  const STEP = 15;
  let hintTimer = 0;
  function hint(text) {
    let el = $('.stage__hint', stage);
    if (!el) { el = document.createElement('div'); el.className = 'stage__hint'; el.setAttribute('aria-hidden', 'true'); stage.append(el); }
    el.textContent = text;
    el.classList.remove('is-on');
    void el.offsetWidth;            // 連按時每一下都重新淡入
    el.classList.add('is-on');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => el.classList.remove('is-on'), 700);
  }
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const k = e.key === ' ' || e.code === 'Space' ? 'space' : e.key === 'ArrowRight' ? 'right' : e.key === 'ArrowLeft' ? 'left' : '';
    if (!k || !video || !Member.get() || $('#auth-modal')) return;
    const path = e.composedPath().filter((x) => x.matches);
    if (path.some((x) => /^(INPUT|TEXTAREA|SELECT)$/.test(x.tagName) || x.isContentEditable)) return;
    if (k === 'space') {
      if (path.some((x) => x.matches('button, a[href], summary, [role="button"], [role="slider"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'))) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) resumeBtn.click();          // 和按主按鈕完全一樣：播放、暫停、捲回播放區
      return;
    }
    if (path.some((x) => x.matches('media-volume-slider, [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="listbox"], [role="option"]'))) return;
    if (!started || !isFinite(video.duration)) return;   // 還沒開始播：左右鍵不做事，也不攔
    e.preventDefault(); e.stopImmediatePropagation();
    const to = Math.max(0, Math.min(video.duration - 0.25, video.currentTime + (k === 'right' ? STEP : -STEP)));
    try { video.currentTime = to; } catch (err) { /* 這一刻還不能跳 */ }
    hint(k === 'right' ? `前進 ${STEP} 秒` : `後退 ${STEP} 秒`);
    syncMain();
  }, true);

  /* ---------- 事件 ---------- */
  document.addEventListener('click', (e) => {
    const gate = e.target.closest('#gate');
    if (gate) { Shell.openAuth('register', 'watch', gate); return; }
    // 播不了之後：「再試一次」把播放器裝回去；按主按鈕則是裝回去並直接播放
    if (e.target.closest('#retry')) { Shell.morph(() => renderStage(), { flat: true }); return; }
    // 別的畫面在播（FR-064）：改在這裡播。要一個新的畫面代號，另一個畫面的網址就失效、停下來
    if (e.target.closest('#takeover')) {
      Guard.reset();
      Shell.morph(() => renderStage(), { flat: true }).then(() => { const p = video && video.play(); if (p && p.catch) p.catch(() => {}); });
      return;
    }
    if (e.target.closest('#main-play') && !video && v.src && Member.get()) {
      Shell.morph(() => renderStage(), { flat: true }).then(() => { const p = video && video.play(); if (p && p.catch) p.catch(() => {}); });
      return;
    }
    if (e.target.closest('#main-play') && video) {
      if (video.paused || video.ended) {
        // 播放區不在畫面上時（往下捲過頭了），先捲回來
        if (stage.getBoundingClientRect().bottom < 120) scrollTo({ top: 0 });
        const p = video.play();
        if (p && p.catch) p.catch(() => { /* 播不了的原因，播放器會自己顯示 */ });
      } else video.pause();
      return;
    }
    if (e.target.closest('#share')) { shareNow(); return; }
    if (e.target.closest('#seen')) {
      const on = seenBtn.getAttribute('aria-pressed') !== 'true';
      prog = Progress.set(v.id, on ? { done: true, at: 0 } : { done: false });
      setSeen(on);
      syncMain();
    }
  });

  // 註冊、登入、登出：播放區換成對應的樣子（shell.js 會把這個變化包在形變過渡裡）
  document.addEventListener('member:change', () => {
    Guard.reset();   // 畫面代號是上一個人的（FR-064）
    renderStage();
    if (SITE.auth) { prog = Progress.get(v.id); setSeen(prog.done); syncMain(); }   // 換了一個人：進度換成他的
    markNav();
  });

  // 瀏覽器讀到影片後，shell.js 會把片長、畫質、直式或橫式補到資料上，再發出這個通知
  document.addEventListener('video:facts', (e) => {
    const other = eps.find((x) => x.id === e.detail.id); // 同系列的某一集讀到片長了：更新那張卡片的第二行
    if (other) refresh($(`[data-ep-meta="${other.id}"]`), epMeta(other));
    if (e.detail.id !== v.id) return;
    const el = $$('video[data-frame]', stage).find((x) => x.videoWidth);
    if (el) { dims.w = el.videoWidth; dims.h = el.videoHeight; }
    refresh($('#facts'), factsOf());
    const file = fileOf();
    if (file) { $('#file').hidden = false; refresh($('#file-list'), file); }
    syncMain();
  });

  renderStage();
  markNav();
  initDesc();
  initEps();

  // 訪客：畫面出來之後，註冊視窗從「註冊後觀看」那顆按鈕擴張出來
  if (!Member.get()) requestAnimationFrame(() => requestAnimationFrame(() => { if (!Member.get()) Shell.openAuth('register', 'watch', $('#gate')); }));
})();
