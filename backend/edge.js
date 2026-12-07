/*
 * 邊緣快取：R2 影片在 Cloudflare 機房裡的近端副本（FR-069）
 * ------------------------------------------------------------
 * 目的：很多人同時看同一支 R2 影片時，不要每個人的每一段都去 R2 讀。
 *
 * 用的是 Cloudflare 的 Cache API（caches.default）。官方文件寫的幾條規則（2026-11-26 讀），這裡都照著做：
 *   1. 只存在「處理這個請求的那個機房」，不會複製到別的機房。所以效果是「每個機房、每一份檔案讀 R2 一次」。
 *   2. 不能存 206（部分內容），所以一律存一整份（水印的一段、或沒水印影片的一個固定塊），送的時候再切出要的那一段。
 *   3. 存進去的那份不能標 no-store；送給瀏覽器的那份另外做，照舊 private, no-store（由呼叫的人決定標頭）。
 *   4. 用自訂鑰匙存的東西沒辦法全球清除，所以鑰匙裡一定帶著版本（水印的批號、R2 檔案的大小與修改時間）：換了檔案就換鑰匙。
 *
 * 安全：快取只是 R2 的副本。誰能看、播放防盜，呼叫的人（backend/app.js）一律先檢查過，過了才來這裡拿。
 * 鑰匙是 /__edge/ 底下的網址，只當鑰匙用：這個網址不歸後台管（cloudflare.config.ts 的 runWorkerFirst 沒有它），
 * 外面直接打只會拿到網站檔案的「找不到」，快取裡的東西不會被送出去。
 *
 * 這台電腦（Node）沒有 Cache API：cache 是 null，每次都直接讀 R2（行為和 FR-069 之前一樣）。
 * 檢查與量測可以傳模擬版（tools/perf/fake-edge.mjs）。
 */

// 沒有水印的 R2 影片切成這麼大的固定塊（從檔頭算起對齊）。大家拿同一塊，快取才能共用
export const EDGE_BLOCK = 4 * 1024 * 1024;
// 存進快取的那份最多留多久（秒）。鑰匙帶著版本，內容不會變，留久一點沒關係；機房空間不夠時 Cloudflare 會自己先丟冷門的
const KEEP_SECS = 30 * 86400;

/*
 * cache：Cache API（caches.default），或 null（不用快取）
 * 回傳 get(origin, key, load, later)：
 *   origin  這個網站的網址開頭（https://video.example.com），鑰匙放在它的 /__edge/ 底下
 *   key     這份檔案的鑰匙（要帶版本）
 *   load    快取裡沒有時，從 R2 讀一整份：回傳 Uint8Array，沒有這個檔案回傳 null
 *   later   回應之後才做的事（Cloudflare 上是 waitUntil）：存進快取不讓觀眾等。沒有就當場存
 *   → { bytes 一整份, hit 是不是從快取拿的 }，沒有這個檔案回傳 null
 */
export function makeEdge(cache) {
  const flying = new Map();   // 同一台後台、同一份檔案正在從 R2 讀：後到的等同一次，不重複讀

  async function get(origin, key, load, later = null) {
    const id = `${origin}/__edge/${key}`;
    if (cache) {
      try {
        const hit = await cache.match(new Request(id));
        if (hit && hit.status === 200) return { bytes: new Uint8Array(await hit.arrayBuffer()), hit: true };
        if (hit) await hit.body?.cancel().catch(() => {});
      } catch { /* 快取出錯就當作沒有，照常讀 R2 */ }
    }
    let job = flying.get(id);
    if (!job) {
      job = load().finally(() => flying.delete(id));
      flying.set(id, job);
    }
    const bytes = await job;
    if (!bytes) return null;
    if (cache) {
      const copy = new Response(bytes.slice(), {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength), 'Cache-Control': `public, max-age=${KEEP_SECS}` },
      });
      const put = cache.put(new Request(id), copy).catch(() => {});   // 存不進去（例如太大）就算了，下次再從 R2 讀
      if (later) later(put); else await put;
    }
    return { bytes, hit: false };
  }

  return { get, on: !!cache };
}

// 一整份 bytes 裡切出 { start, end }（含頭含尾，相對於這一份）
export const slice = (bytes, start, end) => bytes.subarray(start, end + 1);
