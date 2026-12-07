/*
 * 今日上新（橫式）：把某一天的清單排成 1920 × 1080 的圖
 *   ?date=2026-12-06
 * 排法：
 *   - 9 部以上：今天的清單分成左右兩欄
 *   - 8 部以下：左欄放今天、右欄放「接下來」幾天的預告；後面沒有資料時今天佔滿整個版面
 * 只負責排版，不抓任何外部資料。
 */
(function () {
  const M = window.ANIME_MONTH;
  const CATS = window.CAL_CATEGORIES;
  const icon = window.calIcon;
  const all = window.expandSchedule(M);
  const P = new URLSearchParams(location.search);

  const SEASON = ['冬番', '春番', '夏番', '秋番'];
  const WD_TC = ['日', '一', '二', '三', '四', '五', '六'];
  const WD_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const SP_LABEL = { finale: '最終話', premiere: '首播', movie: '劇場版', special: '特別篇' };
  const AREA = 862; // 清單板裡可以排清單的高度

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dowOf = (d) => new Date(M.year, M.month - 1, d).getDay();
  const wdClass = (dow) => (dow === 0 ? 'is-sun' : dow === 6 ? 'is-sat' : '');
  const isSp = (e) => !!SP_LABEL[e.cat];
  const stamp = (e) => (isSp(e) ? '<b class="stamp">' + CATS[e.cat].stamp + '</b>' : '');

  const dim = new Date(M.year, M.month, 0).getDate();
  const d = Math.max(1, Math.min(dim, Number(String(P.get('date') || '').slice(8, 10)) || 1));
  const dow = dowOf(d);
  const items = all.filter((e) => e.day === d);
  const upcoming = all.filter((e) => e.day > d);
  const n = items.length;

  /* 左邊 */
  $('wd').className = 'whead__wd ' + wdClass(dow);
  $('wd').innerHTML = '週' + WD_TC[dow] + '<small>' + WD_EN[dow] + '</small>';
  const t = M.month + '/' + d;
  $('num').innerHTML = '<span>' + t + '</span>';
  $('num').dataset.t = t;
  if (t.length >= 5) $('num').classList.add('is-long');
  $('year').textContent = M.year;
  $('season').textContent = SEASON[Math.floor((M.month - 1) / 3)];
  $('handle').textContent = M.handle;
  $('note').textContent = M.note;
  $('footIcon').innerHTML = icon('bunny');
  let st = '<span class="stat stat--all">共 <b>' + n + '</b> 部</span>';
  ['finale', 'premiere', 'movie', 'special'].forEach((c) => {
    const k = items.filter((e) => e.cat === c).length;
    if (k) st += '<span class="stat c-' + CATS[c].color + '"><b class="stamp">' + CATS[c].stamp + '</b>' + CATS[c].label + ' <b>' + k + '</b></span>';
  });
  $('stats').innerHTML = st;

  /* 右邊 */
  function rowHtml(e) {
    const sp = isSp(e);
    const cat = CATS[e.cat];
    const time = e.time
      ? '<div class="wrow__time">' + esc(e.time) + '</div>'
      : '<div class="wrow__time is-word">' + (e.cat === 'movie' ? '上映' : '配信') + '</div>';
    let ep = '';
    if (e.ep != null) ep += '<span>第<b>' + e.ep + '</b>話</span>';
    if (sp) ep += '<em>' + SP_LABEL[e.cat] + '</em>';
    const tag = e.tag && e.tag !== SP_LABEL[e.cat] ? '<div class="wrow__sub"><i>' + esc(e.tag) + '</i></div>' : '';
    return '<div class="wrow' + (sp ? ' is-sp c-' + cat.color : '') + '">' + time +
      '<div class="wrow__mark">' + (sp ? icon(cat.icon) : '<i class="dot"></i>') + '</div>' +
      '<div class="wrow__title"><div class="wrow__main">' + esc(e.title) + '</div>' + tag + '</div>' +
      '<div class="wrow__ep">' + ep + '</div></div>';
  }
  const colHtml = (list, rh, fs) => '<div class="wcol" style="--rh:' + rh + 'px;--fs:' + fs + 'px">' + list.map(rowHtml).join('') + '</div>';
  const tz = '<span class="wbar__tz">時間：' + esc(M.tz) + '</span>';
  const todayLabel = '<span class="wbar__t">今天<small>TODAY</small></span>';

  if (!n) {
    $('bar').innerHTML = todayLabel + tz;
    $('cols').className = 'wcols solo';
    $('cols').innerHTML = '<div class="wempty">今天清單裡沒有作品更新</div>';
  } else if (n > 8) {
    // 今天的清單分兩欄：左欄排滿再排右欄
    const half = Math.ceil(n / 2);
    const rh = Math.min(108, Math.floor(AREA / half));
    const fs = rh >= 100 ? 29 : rh >= 84 ? 26 : 23;
    $('bar').innerHTML = todayLabel + tz;
    $('cols').innerHTML = colHtml(items.slice(0, half), rh, fs) + colHtml(items.slice(half), rh, fs);
  } else if (upcoming.length) {
    // 左欄今天、右欄接下來
    const rh = Math.min(132, Math.floor(AREA / n));
    const fs = rh >= 120 ? 33 : 29;
    const nh = 50;
    let last = 0;
    $('bar').innerHTML = todayLabel + '<span class="wbar__t"><span>接下來 <small>COMING UP</small></span>' + tz + '</span>';
    $('cols').innerHTML = colHtml(items, rh, fs) + '<div class="wcol" style="--nh:' + nh + 'px">' +
      upcoming.slice(0, Math.floor(AREA / nh)).map((e) => {
        const chip = e.day !== last ? '<span class="' + wdClass(dowOf(e.day)) + '">' + M.month + '/' + e.day + ' 週' + WD_TC[dowOf(e.day)] + '</span>' : '';
        last = e.day;
        return '<div class="wnx c-' + CATS[e.cat].color + '"><div class="wnx__d">' + chip + '</div><div class="wnx__time">' + (esc(e.time) || '—') + '</div>' +
          '<div class="wnx__t">' + esc(e.title) + '</div><div class="wnx__ep">' + stamp(e) + (e.ep != null ? '#' + e.ep : '') + '</div></div>';
      }).join('') + '</div>';
  } else {
    // 後面沒有資料了：今天佔滿整個版面
    const rh = Math.min(150, Math.floor(AREA / n));
    $('bar').innerHTML = todayLabel + tz;
    $('cols').className = 'wcols solo';
    $('cols').innerHTML = colHtml(items, rh, 40);
  }

  /*
   * 作品名太長：先讓它折成兩行；兩行放不下就縮字；縮到下限還放不下，而且列高夠，就給三行。
   * 再放不下才截斷（加「…」）。
   */
  document.querySelectorAll('.wrow__main').forEach((el) => {
    const row = el.closest('.wrow');
    const rh = row.getBoundingClientRect().height;
    const base = parseFloat(getComputedStyle(el).fontSize);
    const hasSub = !!row.querySelector('.wrow__sub');
    el.style.display = 'block'; // 量行數時先不要截斷
    const lines = () => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    let fs = base, max = 2;
    // 稍微縮一點就能放進一行的，就放一行（避免從字的中間斷開）
    while (lines() > 1 && fs > base - 6) { fs -= 1; el.style.fontSize = fs + 'px'; }
    if (lines() > 1) { fs = base; el.style.fontSize = ''; }
    // 名稱用空格分成幾段時（例如「彈珠汽水瓶裡的千歲同學 第2部分」），稍微縮字讓每一段都能完整放在一行，
    // 才不會把一段從中間斷開
    const segs = el.textContent.split(/\s+/);
    if (segs.length > 1) {
      const pen = document.createElement('canvas').getContext('2d');
      const family = getComputedStyle(el).fontFamily;
      const width = el.getBoundingClientRect().width;
      const allFit = (size) => { pen.font = '700 ' + size + 'px ' + family; return segs.every((t) => pen.measureText(t).width <= width); };
      let size = fs;
      while (!allFit(size) && size > base - 6) size -= 1;
      if (allFit(size) && size !== fs) { fs = size; el.style.fontSize = fs + 'px'; }
    }
    while (lines() > max && fs > base - 5) { fs -= 1; el.style.fontSize = fs + 'px'; }
    if (lines() > max && !hasSub && fs * 1.2 * 3 <= rh - 12) {
      max = 3;
      while (lines() > max && fs > base - 8) { fs -= 1; el.style.fontSize = fs + 'px'; }
    }
    el.style.display = '';
    el.style.setProperty('--lines', max);
  });
})();
