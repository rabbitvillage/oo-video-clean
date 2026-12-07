/*
 * 每日上新／每週總表：把這個月的動畫清單（ANIME_MONTH）排成一張圖
 *   ?date=2026-12-06 → 今日上新（這一天有哪些作品出新的一話）
 *   ?week=2026-12-07 → 本週動畫表（這一天所在的那一週，週一到週日）
 * 只負責排版，不抓任何外部資料。
 */
(function () {
  const M = window.ANIME_MONTH;
  const CATS = window.CAL_CATEGORIES;
  const icon = window.calIcon;
  const all = window.expandSchedule(M);
  const P = new URLSearchParams(location.search);

  const MONTH_EN = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  const SEASON = ['冬番', '春番', '夏番', '秋番'];
  const WD_TC = ['日', '一', '二', '三', '四', '五', '六'];
  const WD_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const SP_LABEL = { finale: '最終話', premiere: '首播', movie: '劇場版', special: '特別篇' }; // 要特別標出來的三種
  const FOOT_TOP = 1366; // 內容最低可以排到哪裡（下面是頁尾）

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const dowOf = (d) => new Date(M.year, M.month - 1, d).getDay();
  const wdClass = (dow) => (dow === 0 ? 'is-sun' : dow === 6 ? 'is-sat' : '');
  const isSp = (e) => !!SP_LABEL[e.cat];
  const stamp = (e) => (isSp(e) ? '<b class="stamp">' + CATS[e.cat].stamp + '</b>' : '');
  const poster = $('poster');

  /* 共用的部分 */
  $('year').textContent = M.year;
  $('season').textContent = SEASON[Math.floor((M.month - 1) / 3)];
  $('bgWord').textContent = MONTH_EN[M.month - 1];
  $('handle').textContent = M.handle;
  $('note').textContent = M.note;
  $('footIcon').innerHTML = icon('bunny');

  function setHead(cap, title, wdHtml, wdCls, numText, isRange) {
    $('cap').textContent = cap;
    $('title').textContent = title;
    $('wd').className = 'lhead__wd ' + wdCls;
    $('wd').innerHTML = wdHtml;
    $('num').innerHTML = '<span>' + numText + '</span>';
    $('num').dataset.t = numText;
    $('bubble').innerHTML = (title === '今日上新' ? '今日上新/看這裡！' : '本週動畫/看這裡！').split('/').join('<br>');
    if (isRange) $('num').classList.add('is-range');
  }

  // 清單板最上面那一排數字：總數，加上完結／首播／劇場版各幾部
  function statsHtml(items, unit) {
    let h = '<span class="stat stat--all">共 <b>' + items.length + '</b> ' + unit + '</span>';
    ['finale', 'premiere', 'movie', 'special'].forEach((c) => {
      const k = items.filter((e) => e.cat === c).length;
      if (k) h += '<span class="stat c-' + CATS[c].color + '"><b class="stamp">' + CATS[c].stamp + '</b>' + CATS[c].label + ' <b>' + k + '</b></span>';
    });
    return h + '<span class="stats__tz">時間：' + esc(M.tz) + '</span>';
  }

  /* ───────── 今日上新 ───────── */
  function rowHtml(e) {
    const sp = isSp(e);
    const cat = CATS[e.cat];
    const time = e.time
      ? '<div class="row__time">' + esc(e.time) + '</div>'
      : '<div class="row__time is-word">' + (e.cat === 'movie' ? '上映' : '配信') + '</div>';
    let ep = '';
    if (e.ep != null) ep += '<span>第<b>' + e.ep + '</b>話</span>';
    if (sp) ep += '<em>' + SP_LABEL[e.cat] + '</em>';
    const tag = e.tag && e.tag !== SP_LABEL[e.cat] ? '<i>' + esc(e.tag) + '</i>' : '';
    return (
      '<div class="row' + (sp ? ' is-sp c-' + cat.color : '') + '">' + time +
      '<div class="row__mark">' + (sp ? icon(cat.icon) : '<i class="dot"></i>') + '</div>' +
      '<div class="row__title"><div class="row__main"><span>' + esc(e.title) + '</span></div>' +
      (tag ? '<div class="row__sub">' + tag + '</div>' : '') + '</div>' +
      '<div class="row__ep">' + ep + '</div></div>'
    );
  }

  /*
   * 作品名太長時：
   *  1. 先縮字（最多縮 4）
   *  2. 還放不下：在空格或逗號的地方拆成「主標＋副標」兩行，主標盡量留長
   *  3. 沒有地方可以拆：整個名稱折成兩行
   */
  function fitRows() {
    document.querySelectorAll('.row__main').forEach((el) => {
      const span = el.firstElementChild;
      const over = () => span.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.01;
      const base = parseFloat(getComputedStyle(el).fontSize);
      const shrink = () => {
        let fs = base;
        el.style.fontSize = '';
        while (over() && fs > base - 4) { fs -= 0.5; el.style.fontSize = fs + 'px'; }
        return !over();
      };
      if (shrink()) return;
      const full = span.textContent;
      const cuts = [];
      for (let i = 4; i < full.length - 1; i++) if (/[\s，]/.test(full[i])) cuts.push(i);
      for (let k = cuts.length - 1; k >= 0; k--) {
        span.textContent = full.slice(0, cuts[k]).trim();
        if (shrink()) {
          let sub = el.parentNode.querySelector('.row__sub');
          if (!sub) { sub = document.createElement('div'); sub.className = 'row__sub'; el.parentNode.appendChild(sub); }
          sub.appendChild(document.createTextNode(full.slice(cuts[k] + 1).trim()));
          return;
        }
      }
      span.textContent = full;
      el.style.fontSize = (base - 4) + 'px';
      el.classList.add('is-wrap');
    });
  }

  function renderDay(d) {
    const dow = dowOf(d);
    const items = all.filter((e) => e.day === d);
    const n = items.length;
    setHead("TODAY'S NEW EPISODES", '今日上新', '週' + WD_TC[dow] + '<small>' + WD_EN[dow] + '</small>', wdClass(dow), M.month + '/' + d, false);
    $('stats').innerHTML = statsHtml(items, '部');
    // 部數越多，每一列越矮、字越小
    const tier = n >= 15 ? 't1' : n >= 12 ? 't2' : n >= 9 ? 't3' : n >= 6 ? 't4' : n >= 3 ? 't5' : 't6';
    $('body').innerHTML = '<div class="rows ' + tier + '">' +
      (n ? items.map(rowHtml).join('') : '<div class="rows__empty">今天清單裡沒有作品更新</div>') + '</div>';
    fitRows();
    const bottom = settle();

    /* 接下來：清單板下面還有空間，就預告後面幾天，能放幾列放幾列 */
    const upcoming = all.filter((e) => e.day > d);
    const top = bottom + 22;
    const fitN = Math.min(12, Math.floor((FOOT_TOP - top - 16 - 46) / 44));
    if (!upcoming.length || fitN < 1) return;
    let last = 0;
    $('next').style.top = top + 'px';
    $('next').innerHTML = '<h2 class="next__h">接下來<small>COMING UP</small></h2>' + upcoming.slice(0, fitN).map((e) => {
      const chip = e.day !== last
        ? '<span class="' + wdClass(dowOf(e.day)) + '">' + M.month + '/' + e.day + ' 週' + WD_TC[dowOf(e.day)] + '</span>' : '';
      last = e.day;
      return '<div class="nx-row c-' + CATS[e.cat].color + '"><div class="nx-row__d">' + chip + '</div>' +
        '<div class="nx-row__time">' + (esc(e.time) || '—') + '</div><div class="nx-row__t">' + esc(e.title) + '</div>' +
        '<div class="nx-row__ep">' + stamp(e) + (e.ep != null ? '#' + e.ep : '') + '</div></div>';
    }).join('');
  }

  /* ───────── 本週動畫表 ───────── */
  function renderWeek(d) {
    const week = window.weeksOfMonth(M).find((w) => w.days.indexOf(d) !== -1);
    const days = week.days;
    const first = days[0], lastDay = days[days.length - 1];
    const items = all.filter((e) => days.indexOf(e.day) !== -1);
    setHead("THIS WEEK'S SCHEDULE", '本週動畫表',
      '週' + WD_TC[dowOf(first)] + ' ▸ 週' + WD_TC[dowOf(lastDay)], '', M.month + '/' + first + '–' + M.month + '/' + lastDay, true);
    $('stats').innerHTML = statsHtml(items, '話');

    const blocks = days.map((day) => ({ day: day, list: items.filter((e) => e.day === day) })).filter((b) => b.list.length);
    const units = (list) => list.reduce((s, b) => s + 2 + b.list.length, 0); // 一天的標題約佔 2 列的高度
    // 內容少就排一欄；多就分兩欄，挑兩欄高度最接近的分法
    let cols = [blocks];
    if (units(blocks) > 26) {
      let best = 1;
      for (let k = 1; k < blocks.length; k++) {
        const worst = (i) => Math.max(units(blocks.slice(0, i)), units(blocks.slice(i)));
        if (worst(k) < worst(best)) best = k;
      }
      cols = [blocks.slice(0, best), blocks.slice(best)];
    }
    const avail = FOOT_TOP - 240 - 6 - 25 - 54 - 18;
    const wh = Math.max(22, Math.min(40, Math.floor(avail / Math.max.apply(null, cols.map(units)) * 10) / 10));

    $('body').innerHTML = '<div class="cols' + (cols.length === 1 ? ' one' : '') + '" style="--wh:' + wh + 'px">' + cols.map((col) =>
      '<div class="wk-col">' + col.map((b) => {
        const dow = dowOf(b.day);
        return '<div class="wk-day"><div class="wk-day__h"><b>' + M.month + '/' + b.day + '</b><span class="' + wdClass(dow) + '">週' + WD_TC[dow] + '</span>' +
          '<em>' + b.list.length + ' 部</em></div>' + b.list.map((e) =>
            '<div class="wk-row' + (isSp(e) ? ' is-sp' : '') + ' c-' + CATS[e.cat].color + '"><span class="wk-row__time">' + (esc(e.time) || '—') + '</span>' +
            '<span class="wk-row__t">' + esc(e.title) + '</span><span class="wk-row__ep">' + stamp(e) + (e.ep != null ? '#' + e.ep : '') + '</span></div>'
          ).join('') + '</div>';
      }).join('') + '</div>'
    ).join('') + '</div>';
    settle();
  }

  // 排完之後量清單板的底在哪裡；下面空很多就改成「看板娘放大放右下」
  function settle() {
    const sheet = $('sheet');
    const bottom = sheet.offsetTop + sheet.offsetHeight + 9; // 9 是板子右下的錯位色塊
    if (bottom <= 905) poster.classList.add('is-roomy');
    return bottom;
  }

  const wk = P.get('week'), dt = P.get('date');
  const dayOf = (s) => Math.max(1, Math.min(new Date(M.year, M.month, 0).getDate(), Number(String(s).slice(8, 10)) || 1));
  if (wk) renderWeek(dayOf(wk)); else renderDay(dayOf(dt || ''));
})();
