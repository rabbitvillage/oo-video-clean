/*
 * 片庫清單拆成「找片用的索引」與「點開才要的細節」（FR-078，分頁計畫第 2 步）
 * ------------------------------------------------------------
 * 以前網站每打開一頁，都拿到全部影片的全部資料（2026-12-03 正式站：2,222 支、解開後 3.3 MB，一半是介紹）。
 * 首頁找片、排序、分頁、畫卡片用不到介紹、字幕、檔案資訊；這些只有播放頁要，而且只要「正在看的那一支」。
 *
 *   索引（/api/catalog.js 給的）：每支影片的代號、片名、作品、分類、季集、日期、片長、直式或橫式、標籤、圖片網址、播放網址。
 *     同一部作品各集都一樣的欄位（片名、分類、總封面、橫幅、logo、標籤…）只在 works 裡寫一次，網站自己補回每一集。
 *   細節（播放頁打開時才拿）：DETAIL_KEYS 這幾項（介紹與出處、年份、編號、檔案格式與大小、字幕清單）。
 *   合回去和拆之前一模一樣（空的 null 也照寫：省下的很少，壓縮後不到 1 KB，不值得讓兩邊的寫法不一樣）。
 *
 * 這裡只有拆與合，沒有讀寫任何東西；後台（backend/app.js）把拆好的結果記住，網站（site/js/catalog.js）照同樣的規則合回去。
 */

// 只有播放頁用得到的欄位：不放進索引
export const DETAIL_KEYS = ['plot', 'plotFrom', 'plotRef', 'year', 'code', 'ext', 'size', 'subs', 'probe'];
// 同一部作品各集常常一樣的欄位：都一樣時收到作品上（works），每一集不再各帶一份
export const SHARED_KEYS = ['title', 'kind', 'category', 'poster', 'banner', 'logo', 'tags'];

const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);

/*
 * cat：backend/library.js 的 publicCatalog 的結果。回傳：
 *   head     影片以外的部分（分類、系列、標籤分組、主打、置頂、熱度…），原樣
 *   works    { 系列代號: { 各集都一樣的欄位 } }
 *   videos   每支影片的索引（不含 DETAIL_KEYS，也不含已經收到 works 的欄位）
 *   details  Map 影片代號 → { DETAIL_KEYS 裡這支影片有的 }
 */
export function splitCatalog(cat) {
  const { videos = [], ...head } = cat || {};
  const details = new Map(), lite = [], bySeries = new Map();
  for (const v of videos) {
    const d = {}, l = {};
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined) continue;
      (DETAIL_KEYS.includes(k) ? d : l)[k] = x;
    }
    details.set(v.id, d);
    lite.push(l);
    if (l.series) { if (!bySeries.has(l.series)) bySeries.set(l.series, []); bySeries.get(l.series).push(l); }
  }
  const works = {};
  for (const [sid, list] of bySeries) {
    const w = {};
    for (const k of SHARED_KEYS) {
      if (!(k in list[0])) continue;
      if (list.every((x) => k in x && same(x[k], list[0][k]))) {
        w[k] = list[0][k];
        for (const x of list) delete x[k];
      }
    }
    if (Object.keys(w).length) works[sid] = w;
  }
  return { head, works, videos: lite, details };
}

// 合回一支影片的完整資料（和拆之前一樣）：作品共用的欄位 → 這一支自己的 → 細節
export const joinVideo = (works, lite, detail) => ({ ...((lite && lite.series && works && works[lite.series]) || {}), ...lite, ...(detail || {}) });
