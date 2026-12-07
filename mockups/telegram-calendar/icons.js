/*
 * 行事曆圖示組（v1）
 * 畫法統一：48×48 畫板、深藍圓頭線條 3.2、底下一塊往右下錯開的色塊（日系常見的「錯位上色」）。
 * 顏色不寫死：色塊吃外層的 --c（分類色），線條吃 --ink（墨色）。
 *
 * 每個圖示四層：
 *   mass   錯位色塊（只填色、不描邊）
 *   line   線條（只描邊）
 *   accent 小面積重點色（填分類色＋描邊）
 *   ink    實心墨色（例如播放三角形、眼睛）
 */
(function () {
  const ICONS = {
    /* 場記板：新片上架 */
    clapper: {
      mass:
        '<rect x="6" y="20" width="34" height="21" rx="4.5"/>' +
        '<rect x="6" y="8.5" width="34" height="8.5" rx="2.5" transform="rotate(-10 7 17)"/>',
      line:
        '<rect x="6" y="20" width="34" height="21" rx="4.5"/>' +
        '<g transform="rotate(-10 7 17)"><rect x="6" y="8.5" width="34" height="8.5" rx="2.5"/>' +
        '<path d="M16.5 8.5l-4 8.5M25.5 8.5l-4 8.5M34.5 8.5l-4 8.5"/></g>',
      ink: '<path d="M19.5 25.5v10l9-5z"/>',
    },
    /* 小電視＋訊號：直播 */
    live: {
      mass: '<rect x="5.5" y="15" width="35" height="25" rx="6.5"/>',
      line:
        '<rect x="5.5" y="15" width="35" height="25" rx="6.5"/>' +
        '<path d="M23 15l-7-8.5M23 15l8-8.5"/>' +
        '<path d="M16.2 22a7.6 7.6 0 0 0 0 11M29.8 22a7.6 7.6 0 0 1 0 11"/>',
      ink: '<circle cx="23" cy="27.5" r="3"/>',
    },
    /* 疊起來的兩張片：更新 */
    stack: {
      mass:
        '<rect x="5.5" y="15" width="29" height="25" rx="5.5"/>' +
        '<rect x="12.5" y="8" width="29" height="25" rx="5.5"/>',
      line:
        '<rect x="5.5" y="15" width="29" height="25" rx="5.5"/>' +
        '<path d="M12.5 15v-1.5a5.5 5.5 0 0 1 5.5-5.5h18a5.5 5.5 0 0 1 5.5 5.5v14a5.5 5.5 0 0 1-5.5 5.5h-1.5"/>',
      ink: '<path d="M16 22.5v10l9-5z"/>',
    },
    /* 拉炮：活動 */
    party: {
      mass: '<path d="M6.5 41.5l8.5-24 15.5 15.5z"/>',
      line:
        '<path d="M6.5 41.5l8.5-24 15.5 15.5z"/>' +
        '<path d="M11.2 28.3l8.5 8.5"/>' +
        '<path d="M24 15V8.5M29.5 21l6-6M34 27h6.5"/>',
      accent: '<circle cx="37.5" cy="8.5" r="2.8"/>',
      ink: '<circle cx="17" cy="9" r="1.5"/><circle cx="41.5" cy="19.5" r="1.5"/>',
    },
    /* 大聲公：公告 */
    megaphone: {
      mass: '<path d="M8.5 19.5H15l14-8.5v27l-14-8.5H8.5A2.5 2.5 0 0 1 6 27v-5a2.5 2.5 0 0 1 2.5-2.5z"/>',
      line:
        '<path d="M8.5 19.5H15l14-8.5v27l-14-8.5H8.5A2.5 2.5 0 0 1 6 27v-5a2.5 2.5 0 0 1 2.5-2.5z"/>' +
        '<path d="M15 19.5v10"/>' +
        '<path d="M10.5 29.5l1.8 8.5h5.2l-1.8-8.5"/>' +
        '<path d="M34 19.5a6.5 6.5 0 0 1 0 10M38 14.5a13 13 0 0 1 0 20"/>',
    },
    /* 扳手：維護 */
    wrench: {
      mass: '<path transform="rotate(45 24 24)" d="M20.5 21.8V39a3.5 3.5 0 0 0 7 0V21.8A9.5 9.5 0 0 0 27 4v7a3 3 0 0 1-6 0V4a9.5 9.5 0 0 0-.5 17.8z"/>',
      line: '<path transform="rotate(45 24 24)" d="M20.5 21.8V39a3.5 3.5 0 0 0 7 0V21.8A9.5 9.5 0 0 0 27 4v7a3 3 0 0 1-6 0V4a9.5 9.5 0 0 0-.5 17.8z"/>',
    },
    /* 沙漏：截止 */
    hourglass: {
      mass: '<path d="M15 8v5.5c0 5.5 9 6.5 9 10.5 0-4 9-5 9-10.5V8zM15 40v-5.5c0-5.5 9-6.5 9-10.5 0 4 9 5 9 10.5V40z"/>',
      line:
        '<path d="M15 8v5.5c0 5.5 9 6.5 9 10.5 0-4 9-5 9-10.5V8M15 40v-5.5c0-5.5 9-6.5 9-10.5 0 4 9 5 9 10.5V40"/>' +
        '<path d="M11.5 8h25M11.5 40h25"/>',
      ink: '<path d="M19.8 36.6c1.4-2.8 2.8-4.2 4.2-4.8 1.4.6 2.8 2 4.2 4.8z"/>',
    },
    /* 禮物盒：贈禮 */
    gift: {
      mass:
        '<rect x="8" y="22" width="32" height="19" rx="3.5"/>' +
        '<rect x="5.5" y="14" width="37" height="8.5" rx="3"/>',
      line:
        '<path d="M8 22.5v15a3.5 3.5 0 0 0 3.5 3.5h25a3.5 3.5 0 0 0 3.5-3.5v-15"/>' +
        '<rect x="5.5" y="14" width="37" height="8.5" rx="3"/>' +
        '<path d="M24 14v27"/>' +
        '<path d="M24 14c-2.5-6.5-10.5-7.5-10.5-3 0 3 5.5 3.5 10.5 3zM24 14c2.5-6.5 10.5-7.5 10.5-3 0 3-5.5 3.5-10.5 3z"/>',
    },
    /* 票券：票券／會員 */
    ticket: {
      mass: '<path transform="rotate(-10 24 24)" d="M6 15.5a3 3 0 0 1 3-3h30a3 3 0 0 1 3 3V20a4 4 0 0 0 0 8v4.5a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V28a4 4 0 0 0 0-8z"/>',
      line:
        '<g transform="rotate(-10 24 24)"><path d="M6 15.5a3 3 0 0 1 3-3h30a3 3 0 0 1 3 3V20a4 4 0 0 0 0 8v4.5a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V28a4 4 0 0 0 0-8z"/>' +
        '<path d="M31 17v2.5M31 22.8v2.5M31 28.5V31"/></g>',
      ink: '<path transform="rotate(-10 24 24)" d="M15 19.8v8.4l7.4-4.2z"/>',
    },
    /* 蛋糕：紀念日／生日 */
    cake: {
      mass: '<rect x="7.5" y="23" width="33" height="18" rx="4"/>',
      line:
        '<rect x="7.5" y="23" width="33" height="18" rx="4"/>' +
        '<path d="M7.5 31c2.75 3.5 5.5 3.5 8.25 0s5.5-3.5 8.25 0 5.5 3.5 8.25 0 5.5-3.5 8.25 0"/>' +
        '<path d="M24 23v-6.5"/>',
      accent: '<path d="M24 5.5c3 3.2 3 7.5 0 7.5s-3-4.3 0-7.5z"/>',
    },
    /* 星星：重點 */
    star: {
      mass: '<path d="M24 6.5l5 11 12 1.3-9 8.1 2.6 11.8L24 32.6l-10.6 6.1L16 26.9l-9-8.1 12-1.3z"/>',
      line: '<path d="M24 6.5l5 11 12 1.3-9 8.1 2.6 11.8L24 32.6l-10.6 6.1L16 26.9l-9-8.1 12-1.3z"/>',
    },
    /* 鈴鐺：提醒 */
    bell: {
      mass: '<path d="M24 7.5c-7 0-11.5 5-11.5 12V27l-4 7.5h31l-4-7.5v-7.5c0-7-4.500-12-11.5-12z"/>',
      line:
        '<path d="M24 7.5c-7 0-11.5 5-11.5 12V27l-4 7.5h31l-4-7.5v-7.5c0-7-4.500-12-11.5-12z"/>' +
        '<path d="M20 38.500a4 4 0 0 0 8 0M24 7.500V4.500"/>' +
        '<path d="M40.500 11.500c1.500 2 2.300 4.200 2.400 6.500M7.500 11.500C6 13.500 5.200 15.700 5.100 18"/>',
    },
    /* 地圖釘：地點 */
    pin: {
      mass: '<path d="M24 42.500c-8.500-9.500-13.500-15.500-13.500-22.500a13.500 13.500 0 0 1 27 0c0 7-5 13-13.500 22.500z"/>',
      line: '<path d="M24 42.500c-8.500-9.500-13.500-15.500-13.500-22.500a13.500 13.500 0 0 1 27 0c0 7-5 13-13.500 22.500z"/>',
      ink: '<circle cx="24" cy="20" r="4.200"/>',
    },
    /* 鬧鐘：時間 */
    clock: {
      mass: '<circle cx="24" cy="26" r="15.500"/>',
      line:
        '<circle cx="24" cy="26" r="15.500"/>' +
        '<path d="M24 17.500V26l5.500 3.500"/>' +
        '<path d="M9.500 9l-4.500 4.500M38.500 9l4.500 4.500"/>',
    },
    /* 月亮：休息 */
    moon: {
      mass: '<path d="M27 7.500a17 17 0 1 0 13.500 24.500 15 15 0 0 1-13.500-24.500z"/>',
      line:
        '<path d="M27 7.500a17 17 0 1 0 13.500 24.500 15 15 0 0 1-13.500-24.500z"/>' +
        '<path d="M34 8.500h6l-6 7h6"/>',
    },
    /* 兔子徽章：品牌（對應看板娘帽子上的別針） */
    bunny: {
      mass:
        '<ellipse cx="24" cy="31" rx="14" ry="10.500"/>' +
        '<path d="M15 23C11 16 11.500 6.500 15.500 5.500S22 12 21.500 20.600zM33 23c4-7 3.500-16.500-.500-17.500S26 12 26.500 20.600z"/>',
      line:
        '<ellipse cx="24" cy="31" rx="14" ry="10.500"/>' +
        '<path d="M15 23C11 16 11.500 6.500 15.500 5.500S22 12 21.500 20.600M33 23c4-7 3.500-16.500-.500-17.500S26 12 26.500 20.600"/>',
      ink:
        '<circle cx="16.800" cy="30.500" r="1.700"/><circle cx="31.200" cy="30.500" r="1.700"/>' +
        '<path d="M21.600 28.800v6l5.600-3z"/>',
    },
  };

  /*
   * 字章：日本電視節目表的習慣，用一個字標出這一集的性質（新＝首播、終＝完結…）。
   * 畫法跟其他圖示同一套：圓角方框＋錯位色塊，中間一個字。
   */
  const STAMPS = { 'st-new': '新', 'st-ep': '#', 'st-end': '終', 'st-movie': '劇', 'st-sp': '特', 'st-off': '休', 'st-re': '再', 'st-delay': '延' };
  Object.keys(STAMPS).forEach((k) => { ICONS[k] = { stamp: STAMPS[k] }; });

  /*
   * 行程分類：動畫行事曆上會出現的幾種「推出」
   *   label 短名（圖例用）、long 完整說法（重點清單用）、stamp 格子裡的小字章、order 同一天的排列順序
   */
  const CATEGORIES = {
    premiere: { label: '首播',   long: '新番首播', icon: 'st-new',   color: 'pink',   stamp: '新', order: 1 },
    movie:    { label: '劇場版', long: '劇場版',   icon: 'st-movie', color: 'yellow', stamp: '劇', order: 2 },
    finale:   { label: '完結',   long: '最終話',   icon: 'st-end',   color: 'lav',    stamp: '終', order: 3 },
    special:  { label: '特別篇', long: '特別篇',   icon: 'st-sp',    color: 'mint',   stamp: '特', order: 4 },
    rerun:    { label: '重播',   long: '重播',     icon: 'st-re',    color: 'orange', stamp: '再', order: 5 },
    delay:    { label: '延期',   long: '延期',     icon: 'st-delay', color: 'orange', stamp: '延', order: 6 },
    break:    { label: '停播',   long: '停播一週', icon: 'st-off',   color: 'slate',  stamp: '休', order: 7 },
    // 每週固定更新：日曆上不列（使用者 2026-12-02 決定只列特別的日子），留著只是讓資料裡出現時認得
    update:   { label: '更新',   long: '每週更新', icon: 'st-ep',    color: 'aqua',   stamp: '#',  order: 8 },
  };

  /* 圖示總表用：全部圖示的中文名稱與預設顏色 */
  const ICON_LIST = [
    ['st-new', '首播', 'pink'], ['st-ep', '更新', 'aqua'], ['st-end', '完結', 'lav'], ['st-movie', '劇場版', 'yellow'],
    ['st-sp', '特別篇', 'mint'], ['st-off', '停播', 'slate'], ['st-re', '重播', 'orange'], ['st-delay', '延期', 'orange'],
    ['clapper', '本站上架', 'aqua'], ['stack', '多話連播', 'mint'], ['live', '同步直播', 'pink'], ['party', '活動', 'yellow'],
    ['megaphone', '公告', 'orange'], ['bell', '提醒', 'orange'], ['clock', '播出時間', 'aqua'], ['moon', '深夜檔', 'lav'],
    ['star', '注目', 'yellow'], ['cake', '角色生日', 'yellow'], ['ticket', '預售票', 'lav'], ['gift', '特典', 'pink'],
    ['hourglass', '倒數', 'lav'], ['pin', '地點', 'pink'], ['wrench', '維護', 'slate'], ['bunny', '品牌徽章', 'aqua'],
  ];

  /* 產生一個圖示的 SVG 字串 */
  function calIcon(name) {
    const ic = ICONS[name];
    if (!ic) return '';
    const ink = 'var(--ink,#2A3558)';
    const c = 'var(--c,#45C7F3)';
    let mass = ic.mass || '', line = ic.line || '', extra = '';
    if (ic.stamp) {
      mass = line = '<rect x="6.5" y="6.5" width="34" height="34" rx="10"/>';
      const latin = /[#A-Za-z0-9]/.test(ic.stamp);
      extra = '<text x="23.5" y="' + (latin ? 24.5 : 24) + '" text-anchor="middle" dominant-baseline="central" fill="' + ink + '" ' +
        'font-family="' + (latin ? 'Avenir Next, Futura' : 'Yuanti TC, PingFang TC') + ', sans-serif" font-weight="700" font-size="' + (latin ? 25 : 22) + '">' + ic.stamp + '</text>';
    }
    return (
      '<svg class="ico" viewBox="0 0 48 48" aria-hidden="true">' +
      '<g transform="translate(2.6 2.6)" fill="' + c + '">' + mass + '</g>' +
      '<g fill="none" stroke="' + ink + '" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">' + line + '</g>' +
      '<g fill="' + c + '" stroke="' + ink + '" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">' + (ic.accent || '') + '</g>' +
      '<g fill="' + ink + '" stroke="' + ink + '" stroke-width="2" stroke-linejoin="round">' + (ic.ink || '') + '</g>' +
      extra +
      '</svg>'
    );
  }

  window.CAL_ICON_LIST = ICON_LIST;
  window.CAL_ICONS = ICONS;
  window.CAL_CATEGORIES = CATEGORIES;
  window.calIcon = calIcon;
})();
