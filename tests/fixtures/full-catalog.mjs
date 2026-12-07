// FR-078 起 /api/catalog.js 只給找片用的索引（lite），影片的細節（介紹、字幕清單、檔案資訊）另外向 /api/details 拿。
// 檢查要看「完整的片庫清單」時用這個合回去：和 FR-078 之前的片庫清單一模一樣（backend/catalog-lite.js 的 joinVideo，網站 site/js/catalog.js 也是同一套規則）。
//   get(path) → 回應的文字（每支檢查自己的呼叫方式：直接呼叫後台、或打開發伺服器）
//   回傳 { raw 索引加上所有細節的原文（檢查「檔名不外洩」這種要看全部送出去的文字）, data 合好的片庫清單 }
import { joinVideo } from '../../backend/catalog-lite.js';

export const parseCatalog = (text) => JSON.parse(text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, ''));

export async function fullCatalog(get) {
  const text = await get('/api/catalog.js');
  const data = parseCatalog(text);
  if (!data.lite) return { raw: text, data };
  const raws = [text], more = {};
  const ids = (data.videos || []).map((v) => v.id);
  for (let i = 0; i < ids.length; i += 100) {
    const t = await get('/api/details?ids=' + ids.slice(i, i + 100).join(','));
    raws.push(t);
    Object.assign(more, JSON.parse(t).more);
  }
  const { works, lite, v, ...rest } = data;
  return { raw: raws.join('\n'), data: { ...rest, videos: data.videos.map((x) => joinVideo(works, x, more[x.id])) } };
}
