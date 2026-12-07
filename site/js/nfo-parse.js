/*
 * 讀 .nfo（介紹資料）：只讀需要的幾個欄位
 * ------------------------------------------------------------
 * 後台（backend/pikpak.js 讀 PikPak、R2 影片旁邊的 .nfo）與管理端（site/js/admin.js 編輯面板的「匯入 .nfo」，FR-080）共用同一份，
 * 所以匯入一個 .nfo 填進欄位的內容，和把它放在影片旁邊讓網站自己讀到的一模一樣。
 * FR-080 以前這段在 backend/pikpak.js，內容原封不動搬過來。只用標準的字串處理，瀏覽器與 Cloudflare 都能跑。
 */
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const clean = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITY[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : m;
  })
  .trim();

export function parseNfo(xml) {
  const text = String(xml).replace(/^﻿/, '');
  const kind = /<episodedetails[\s>]/i.test(text) ? 'episode'
    : /<tvshow[\s>]/i.test(text) ? 'tvshow'
      : /<(movie|musicvideo)[\s>]/i.test(text) ? 'movie' : null;
  if (!kind) return null;
  const one = (tag) => {
    const m = text.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
    return m ? clean(m[1]) : '';
  };
  const num = (tag) => {
    const n = parseInt(one(tag), 10);
    return Number.isFinite(n) ? n : null;
  };
  return {
    kind,
    title: one('title'),
    showtitle: one('showtitle'),
    season: kind === 'episode' ? num('season') : null,
    episode: kind === 'episode' ? num('episode') : null,
    plot: one('plot') || one('outline'),
    year: one('year') || (one('premiered') || one('aired')).slice(0, 4),
    // 影片編號（FR-049）：<uniqueid type="oo">。管理端「匯出 .nfo」寫的就是這一個
    code: (() => { const m = text.match(/<uniqueid\s[^>]*type\s*=\s*["']oo["'][^>]*>([\s\S]*?)<\/uniqueid>/i); return m ? clean(m[1]) : ''; })(),
  };
}
