/*
 * 動畫行事曆圖片模板：把資料（CAL_DATA）排進版面
 * 只負責排版，不抓任何外部資料。
 */
(function () {
  const D = Object.assign({}, window.CAL_DATA);
  const CATS = window.CAL_CATEGORIES;
  const icon = window.calIcon;

  // 測試用：網址加 ?m=2026-12 可以換月份，只為了檢查五列／六列的版面
  const q = new URLSearchParams(location.search).get('m');
  if (q && /^\d{4}-\d{2}$/.test(q)) {
    D.year = Number(q.slice(0, 4));
    D.month = Number(q.slice(5, 7));
    D.dayNotes = []; // 節日小字是跟著日期的，換月份檢查時不帶過去
  }

  const MAX_LINES = 3; // 一格最多放幾部，超過的收成「+N 部」
  const MONTH_EN = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  const SEASON = ['冬番', '春番', '夏番', '秋番']; // 1–3 月冬、4–6 月春、7–9 月夏、10–12 月秋
  const WD_TC = ['日', '一', '二', '三', '四', '五', '六'];
  const WD_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const wdClass = (dow) => (dow === 0 ? 'is-sun' : dow === 6 ? 'is-sat' : '');
  const catOf = (key) => CATS[key] || CATS.special;
  const ico = (key) => '<i class="c-' + catOf(key).color + '">' + icon(catOf(key).icon) + '</i>';

  /* 標題區 */
  $('monthNum').innerHTML = '<span>' + D.month + '</span>';
  $('monthNum').dataset.t = D.month;
  $('caption').textContent = D.caption || 'ANIME RELEASE CALENDAR';
  $('title').textContent = D.title;
  $('year').textContent = D.year;
  $('monthEn').textContent = MONTH_EN[D.month - 1];
  if (MONTH_EN[D.month - 1].length > 7) $('sub').classList.add('is-long');
  $('season').textContent = SEASON[Math.floor((D.month - 1) / 3)];
  $('bgWord').textContent = MONTH_EN[D.month - 1];
  $('handle').textContent = D.handle;
  $('note').textContent = D.note;
  $('footIcon').innerHTML = icon('bunny');
  // 看板娘的一句話：用 / 分行（直書，一行建議 4 個字、最多兩行）
  $('bubble').innerHTML = (D.mascotLine || '').split('/').map(esc).join('<br>');

  /* 圖例 */
  $('legend').innerHTML = (D.legend || []).slice(0, 6).map((key) =>
    '<div class="legend__item">' + ico(key) + esc(catOf(key).label) + '</div>'
  ).join('');

  /* 星期列 */
  const ws = D.weekStart === 1 ? 1 : 0;
  let weekHtml = '';
  for (let i = 0; i < 7; i++) {
    const dow = (ws + i) % 7;
    weekHtml += '<span class="' + wdClass(dow) + '">' + WD_TC[dow] + '<small>' + WD_EN[dow] + '</small></span>';
  }
  $('week').innerHTML = weekHtml;

  /* 日期格 */
  const firstDow = new Date(D.year, D.month - 1, 1).getDay();
  const daysInMonth = new Date(D.year, D.month, 0).getDate();
  const daysInPrev = new Date(D.year, D.month - 1, 0).getDate();
  const lead = (firstDow - ws + 7) % 7;
  const rows = Math.ceil((lead + daysInMonth) / 7);

  // 日曆上只列特別的日子（首播、劇場版、完結、特別篇、重播、延期、停播）。
  // 每週固定更新的那幾話（cat: 'update'）不列，資料裡就算有也會略過。
  const byDay = {};
  (D.events || []).filter((e) => e.cat !== 'update').forEach((e, i) => {
    (byDay[e.day] = byDay[e.day] || []).push(Object.assign({ _i: i }, e));
  });
  const notes = {};
  (D.dayNotes || []).forEach((n) => { notes[n.day] = n; });

  // 一行：字章＋作品名。wrap 為 true 時，名稱太長可以折成兩行
  function lineHtml(e, wrap) {
    const cat = catOf(e.cat);
    const name = String(e.short || e.title || '');
    return '<span class="line c-' + cat.color + (e.cat === 'break' ? ' is-break' : '') + (wrap ? ' can-wrap' : '') +
      (/\s/.test(name) ? ' has-space' : '') + '">' +
      '<b class="stamp">' + esc(cat.stamp) + '</b><span class="line__t"><span>' + esc(name) + '</span></span></span>';
  }

  let html = '';
  for (let i = 0; i < rows * 7; i++) {
    const d = i - lead + 1;
    const dow = (ws + i) % 7;
    if (d < 1 || d > daysInMonth) {
      const out = d < 1 ? daysInPrev + d : d - daysInMonth;
      html += '<div class="day is-out"><div class="day__in"><div class="day__top"><span class="day__num">' + out + '</span></div></div></div>';
      continue;
    }
    // 同一天的排序：重點在前，再照分類順序（首播、劇場版、完結、特別篇、重播、延期、停播）
    const evs = (byDay[d] || []).sort((a, b) =>
      (b.key ? 1 : 0) - (a.key ? 1 : 0) || catOf(a.cat).order - catOf(b.cat).order || a._i - b._i);
    const note = notes[d];
    const cls = ['day', wdClass(dow)];
    if (note && note.off) cls.push('is-off');
    let inner = '<div class="day__top"><span class="day__num">' + d + '</span>' +
      (note ? '<span class="day__note">' + esc(note.text) + '</span>' : '') + '</div>';
    const keyEv = evs.find((e) => e.key);
    if (keyEv) cls.push('is-key', 'c-' + catOf(keyEv.cat).color);
    if (evs.length > MAX_LINES) {
      inner += evs.slice(0, MAX_LINES - 1).map((e) => lineHtml(e, false)).join('') +
        '<span class="line line--more">+' + (evs.length - (MAX_LINES - 1)) + ' 部</span>';
    } else {
      // 一格的高度夠放三行字：只有一部或兩部時，排最前面的那一部可以折成兩行
      inner += evs.map((e, n) => lineHtml(e, n === 0 && evs.length <= 2)).join('');
    }
    if (keyEv) inner += '<i class="day__star">' + icon('star') + '</i>';
    html += '<div class="' + cls.join(' ').trim() + '"><div class="day__in">' + inner + '</div></div>';
  }
  $('days').innerHTML = html;
  $('board').classList.add('rows-' + rows);

  /* 本月注目 */
  const picks = (D.picks || []).slice(0, 4);
  if (picks.length <= 3) $('picks').classList.add('picks--3');
  $('pickList').innerHTML = picks.map((p) => {
    const cat = catOf(p.cat);
    const dow = new Date(D.year, D.month - 1, p.day).getDay();
    return (
      '<article class="ticket c-' + cat.color + '">' +
        '<div class="ticket__date"><span class="ticket__day">' + p.day + '</span>' +
        '<span class="ticket__wd ' + wdClass(dow) + '">週' + WD_TC[dow] + '</span></div>' +
        '<div class="ticket__body"><span class="ticket__ico">' + icon(cat.icon) + '</span>' +
        '<div class="ticket__txt"><div class="ticket__title"><span>' + esc(p.title) + '</span></div>' +
        '<div class="ticket__meta">' + (p.time ? '<span class="ticket__time">' + esc(p.time) + '</span>' : '') +
        '<span class="ticket__more">' + esc(cat.long || cat.label) + (p.meta ? '・' + esc(p.meta) : '') + '</span></div></div></div>' +
      '</article>'
    );
  }).join('');

  /*
   * 字太長時的處理
   *  - 一般：先縮字，縮到下限還放不下才用「…」截掉
   *  - 可以折行的那一行（can-wrap）：稍微縮一點放得下就縮；放不下就恢復原本大小、折成兩行
   * 量的是裡面那層文字的實際寬度（含小數）；用 scrollWidth 會被四捨五入而漏掉差一點點的情況
   */
  const over = (el) => el.firstElementChild.getBoundingClientRect().width > el.getBoundingClientRect().width;
  function fit(sel, min) {
    document.querySelectorAll(sel).forEach((el) => {
      if (!el.firstElementChild) return;
      const base = parseFloat(getComputedStyle(el).fontSize);
      const line = el.closest('.line');
      const canWrap = !!(line && line.classList.contains('can-wrap'));
      const floor = canWrap ? base - 1.5 : min;
      let fs = base;
      while (over(el) && fs > floor) {
        fs -= 0.5;
        el.style.fontSize = fs + 'px';
      }
      if (canWrap && over(el)) {
        el.style.fontSize = '';
        line.classList.add('is-wrap');
      }
    });
  }
  fit('.line__t', 14);
  fit('.ticket__title', 20);

  // 主標題太長會撞到右邊的圖例：縮到不撞為止
  (function () {
    const h1 = document.querySelector('.head__h1');
    const limit = $('legendBox').getBoundingClientRect().left - 18;
    let fs = parseFloat(getComputedStyle(h1).fontSize);
    while (h1.getBoundingClientRect().left + h1.scrollWidth > limit && fs > 36) {
      fs -= 1;
      h1.style.fontSize = fs + 'px';
    }
  })();
})();
