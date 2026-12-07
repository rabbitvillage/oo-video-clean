/*
 * 正式網站後台的核心（跑在 Cloudflare 上）
 * ------------------------------------------------------------
 * 處理三種網址，其餘的（網頁、樣式、圖片）由 Cloudflare 直接送出網站的檔案，不會經過這裡：
 *   /api/catalog.js   片庫清單
 *   /media/影片代號    影片
 *   /art/圖片代號      影片的 logo、橫幅、縮圖
 *   /api/chat/直播代號  直播的聊天室（WebSocket 連線，見下面的 openChat）
 *   /watch             播放頁：網頁還是網站的檔案，送出前寫上分享連結的預覽（FR-070，見下面的 watchPage）
 *
 * 帳密（auth）是 'Basic …' 形式的 PikPak WebDAV 帳密；adminHash 是管理員密碼的雜湊值。兩個都由 worker.js 傳進來。
 * 沒有帳密時當作「沒有後台」：網站顯示示範資料。後台不負責的網址（例如示範影片的圖片）一律交給網站檔案。
 *
 * 影片的送法：預設「直連」——這裡向 PikPak 要臨時網址，瀏覽器直接向 PikPak 串流。
 * 網址後面加 ?mode=relay 可以改成由這裡轉送（2026-11-13 實測經 Cloudflare 轉送會卡住，保留做比較）。
 */
import { createApp } from './app.js';
import STREAM_HOST from './stream-config.js';
import { withPreview } from './preview.js';

/*
 * 聊天室的入口：/api/chat/直播代號（WebSocket 連線）
 * 聊天室本身是 backend/chat-room.js（一場直播一間）。這裡只做三件事：
 *   1. 只收自己網站的頁面發起的 WebSocket 連線。
 *   2. 用登入狀態查出這個人是誰、能不能發言（app.chat）。沒有在播的直播沒有聊天室（404）。
 *   3. 把查到的結果放進標頭，連線交給那一場的聊天室。瀏覽器自己帶來的同名標頭與登入狀態都不往下傳。
 */
async function openChat(request, env, app, liveId, url) {
  if (request.method !== 'GET' || (request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('要用 WebSocket 連線', { status: 426 });
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return new Response('forbidden', { status: 403 });
  if (!env.CHAT) return new Response('聊天室還沒有開通', { status: 503 });
  const pass = await app.chat(request, liveId);
  if (pass.status !== 200) return new Response('not found', { status: pass.status });
  const headers = new Headers(request.headers);
  headers.delete('cookie');
  headers.set('x-oo-who', encodeURIComponent(JSON.stringify(pass.who)));   // 標頭只能放英數符號，暱稱可能是中文，所以編碼過
  headers.set('x-oo-session', pass.session);
  return env.CHAT.getByName(liveId).fetch(new Request(request.url, { method: 'GET', headers }));
}

/*
 * 播放頁 /watch?v=影片代號（FR-070，見 backend/preview.js）
 * 網站的檔案照原樣拿出來，只改網頁開頭（<title>、description、og: 標記）。查不到影片、或不是網頁（例如轉址）就原樣送出
 */
export async function watchPage(request, env, app, ctx) {
  const res = await env.ASSETS.fetch(request);
  if (res.status !== 200 || !(res.headers.get('content-type') || '').includes('text/html')) return res;
  const p = await app.preview(request, ctx ? (job) => ctx.waitUntil(job) : null);
  if (!p) return res;
  const headers = new Headers(res.headers);
  for (const k of ['content-length', 'etag', 'content-encoding']) headers.delete(k);   // 內容改了：舊的長度與版本記號不能再用
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  const html = request.method === 'HEAD' ? null : withPreview(await res.text(), p);
  return new Response(html, { status: 200, headers });
}

export function makeWorker(auth, adminHash = '') {
  let app = null;   // 同一個執行環境內重複使用，片庫清單才記得住
  return {
    async fetch(request, env, ctx) {
      if (auth) {
        if (!app) {
          app = createApp({
            origin: 'https://dav.pikpak.ai',
            auth,
            root: env.PIKPAK_ROOT || '/Video',   // 只讀這個資料夾裡的影片
            mode: 'redirect',
            allowModeOverride: true,
            db: env.DB || null,          // Cloudflare D1：管理端的設定（上下架、文案、版位）
            adminHash,                   // 管理員密碼的雜湊值（見 backend/auth.js）
            ai: env.AI || null,          // Workers AI：管理端從 AniList 帶入介紹時，把英文介紹翻成日文
            streamHost: STREAM_HOST,     // Cloudflare Stream 的客戶子網域：問直播有沒有在播（backend/streams.js）
            media: env.MEDIA || null,    // R2 儲存桶：R2 影片的上片管線與送片（backend/r2.js，FR-041）
            guardRooms: env.GUARD || null,   // 播放防盜：每位會員一個的小型狀態程式（backend/guard-room.js，FR-069）
          });
        }
        const url = new URL(request.url);
        // 播放頁（FR-070）：網頁本身照樣是網站的檔案，送出之前在開頭寫上這支影片的標題與縮圖，貼到通訊軟體時才有預覽卡
        if (url.pathname === '/watch' && ['GET', 'HEAD'].includes(request.method)) return watchPage(request, env, app, ctx);
        const room = url.pathname.match(/^\/api\/chat\/(l[0-9a-f]{10})$/);
        if (room) return openChat(request, env, app, room[1], url);
        // 第二個參數：讓後台可以在回應送出之後繼續做事（在背景重新掃描 PikPak，FR-039）。不交給 Cloudflare 的話，回應一送出工作就被中斷
        const res = await app(request, ctx ? (job) => ctx.waitUntil(job) : null);
        if (res) return res;
      }
      // 沒有帳密，或不是後台負責的網址（例如示範影片的圖片 /media/v01.webp）：交給網站檔案
      return env.ASSETS.fetch(request);
    },
  };
}
