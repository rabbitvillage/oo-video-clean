/*
 * 把「這個月的動畫清單」展開成「哪一天、幾點、哪一部、第幾話」
 * 瀏覽器（版面）和 Node（產圖腳本）共用同一份，確保圖片和發佈安排表算出來一樣。
 *
 * 推算規則：
 *  1. 每週連載：從該星期在這個月的第一天開始，一週一話往下排，排到 to 那一話為止。
 *     （清單只給話數範圍，沒有給每一話的日期；中間如果有停播一週，清單看不出來。）
 *  2. 有寫 startDay 的作品，第一話直接排在那一天。
 *     有寫 skip 的日子不排（那天停播或改播特別節目），話數順延；times 是個別日子不同的播出時間。
 *  3. 分類：第 1 話＝首播；清單有寫全幾話、而且這一話剛好是最後一話＝完結；其餘＝每週更新。
 *     清單沒寫全幾話的作品，就算這個月提早播完也不標完結（不確定）。
 */
(function (g) {
  function expandSchedule(M) {
    const dim = new Date(M.year, M.month, 0).getDate();
    const out = [];
    (M.weekly || []).forEach((s, idx) => {
      let d0 = s.startDay;
      if (!d0) {
        d0 = 1;
        while (new Date(M.year, M.month - 1, d0).getDay() !== s.wd) d0++;
      }
      for (let ep = s.from, d = d0; ep <= s.to && d <= dim; d += 7) {
        if ((s.skip || []).indexOf(d) !== -1) continue; // 這一天沒有播正篇，話數順延到下一週
        let cat = 'update';
        if (ep === 1) cat = 'premiere';
        else if (s.total && ep === s.total) cat = 'finale';
        const time = (s.times && s.times[d]) || s.time || ''; // 個別日子時間不同
        out.push({ day: d, time: time, title: s.title, ep: ep, total: s.total || null, cat: cat, tag: s.tag || '', _i: idx });
        ep++;
      }
    });
    (M.oneoff || []).forEach((o, idx) => {
      out.push({ day: o.day, time: o.time || '', title: o.title, ep: null, total: null, cat: o.cat, tag: o.tag || '', _i: 1000 + idx });
    });
    // 同一天照時間排；沒有時間的（劇場版、平台配信）排最前面
    out.sort((a, b) => a.day - b.day || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0) || a._i - b._i);
    return out;
  }

  // 這個月的每一週（週一開始），只留落在這個月裡的日子
  function weeksOfMonth(M) {
    const dim = new Date(M.year, M.month, 0).getDate();
    const weeks = [];
    let cur = null;
    for (let d = 1; d <= dim; d++) {
      const dow = new Date(M.year, M.month - 1, d).getDay();
      if (!cur || dow === 1) { cur = { days: [] }; weeks.push(cur); }
      cur.days.push(d);
    }
    return weeks;
  }

  g.expandSchedule = expandSchedule;
  g.weeksOfMonth = weeksOfMonth;
})(typeof window !== 'undefined' ? window : globalThis);
