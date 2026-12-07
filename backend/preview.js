/*
 * 分享連結的預覽（FR-070）
 * ------------------------------------------------------------
 * 把播放頁的網址貼到 LINE、Telegram、Facebook、Discord、iMessage 等地方時，對方的程式會來抓這一頁，
 * 讀網頁開頭的 og: 標記，做出「縮圖＋標題＋一段說明」的預覽卡。這些程式不會執行網頁裡的程式，
 * 所以片名與縮圖要在後台送出網頁的時候就寫好（播放頁本來是固定的檔案，片名是瀏覽器讀完片庫清單才寫上去的）。
 *
 * 規則和網站畫面上的一樣：
 *   - 標題：系列中的一集寫「系列名稱 第幾季 · 第幾集」；單支影片寫片名；沒有片名寫「未命名影片」。絕不用檔名。
 *   - 縮圖：這支影片在網站卡片上用的那一張（片庫清單的 thumb），沒有就用作品的橫幅，再沒有就用總封面。都沒有就不放。
 *   - 說明：影片的介紹（太長就截斷）；沒有介紹時用網站本來的那一句。
 * 只看得到已上架的影片（片庫清單本來就只有已上架的）；找不到這支影片時，網頁原樣送出。
 *
 * 另外（FR-078）：網頁裡讀片庫清單的那一行改成 api/catalog.js?v=影片代號，後台會順便帶上這支影片的細節（介紹、字幕清單、檔案資訊），
 * 播放頁不用再多問一次。找不到這支影片時不改，播放頁自己會去 /api/details 拿。
 */

export const SITE_NAME = 'OO影視站';   // 和 site/js/catalog.js 的 SITE.name 一樣
const SITE_DESC = '只放自己拍的影片。註冊會員後即可觀看全部內容。';   // 和 site/watch.html 原本的說明一樣

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// 第幾季第幾集，寫法和 site/js/catalog.js 的 epLabel 相同
const epLabel = (v) => (v.episode != null ? (v.season != null ? `第 ${v.season} 季 · ` : '') + `第 ${v.episode} 集` : '');

/*
 * 從片庫清單（backend/library.js 的 publicCatalog 的結果）找出這支影片的預覽內容。
 * 回傳 { id 影片代號, title 預覽卡的標題, series 系列名稱（單支影片是空的）, image 縮圖的完整網址或 null, desc 說明, url 這一頁的完整網址 }；找不到是 null
 */
export function previewOf(catalog, id, origin) {
  const v = catalog && Array.isArray(catalog.videos) ? catalog.videos.find((x) => x.id === id) : null;
  if (!v) return null;
  // 系列名稱：管理端建的系列用它的名字；.nfo 寫明是某部作品的一集、但沒有指定系列的，用作品名稱（和網站側欄的做法一樣）
  const s = v.series && (catalog.series || []).find((x) => x.id === v.series);
  const series = (s && s.name) || (v.kind === 'episode' || v.episode != null ? v.title || '' : '');
  const name = v.title || '未命名影片';
  const ep = epLabel(v);
  const title = series ? [series, ep].filter(Boolean).join(' ') : name;
  const pic = v.thumb || v.banner || v.poster || null;
  const image = pic ? new URL(pic, origin).href : null;
  const desc = clip(v.plot, 120) || SITE_DESC;
  return { id: v.id, title, series, image, desc, url: `${origin}/watch?v=${encodeURIComponent(v.id)}` };
}

// 把預覽內容寫進播放頁的網頁開頭：換掉 <title> 與 description，再加上 og:、twitter: 標記
export function withPreview(html, p) {
  if (!p) return html;
  const meta = (attr, key, val) => `<meta ${attr}="${key}" content="${escAttr(val)}">`;
  const tags = [
    meta('property', 'og:type', 'video.other'),
    meta('property', 'og:site_name', SITE_NAME),
    meta('property', 'og:title', p.title),
    meta('property', 'og:description', p.desc),
    meta('property', 'og:url', p.url),
    p.image ? meta('property', 'og:image', p.image) : '',
    p.image ? meta('property', 'og:image:alt', p.title) : '',
    meta('name', 'twitter:card', p.image ? 'summary_large_image' : 'summary'),
    meta('name', 'twitter:title', p.title),
    meta('name', 'twitter:description', p.desc),
    p.image ? meta('name', 'twitter:image', p.image) : '',
    `<link rel="canonical" href="${escAttr(p.url)}">`,
  ].filter(Boolean).join('\n  ');
  let out = html;
  // 讀片庫清單的那一行帶上影片代號（FR-078）：代號只有 0-9a-f，不用另外編碼
  if (/^[0-9a-f]{12}$/.test(p.id || '')) out = out.replace('<script src="api/catalog.js"></script>', `<script src="api/catalog.js?v=${p.id}"></script>`);
  return out
    .replace(/<title>[^<]*<\/title>/, `<title>${escAttr(p.title + '｜' + SITE_NAME)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `${meta('name', 'description', p.desc)}\n  ${tags}`);
}
