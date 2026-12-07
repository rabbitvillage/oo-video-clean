// 模擬的邊緣快取（FR-069）：只給這台電腦的檢查與量測用，照 Cloudflare Cache API 官方文件寫的幾條規則：
//   1. put 不收 206（部分內容）、不收標著 no-store 的回應，也不收非 GET 的請求。
//   2. match 找不到回傳 undefined；請求帶著 Range、存的那份有 Content-Length，就切出那一段回 206。
// 真正的行為以 tests/edge-cache-worker.mjs（Cloudflare 官方的本機執行環境 miniflare）為準。
export function fakeEdge() {
  const box = new Map();   // 網址 → { body, headers }
  const keyOf = (req) => (typeof req === 'string' ? req : req.url);
  return {
    box,
    async put(req, res) {
      if (typeof req !== 'string' && req.method && req.method !== 'GET') throw new TypeError('只收 GET');
      if (res.status === 206) throw new TypeError('不收 206');
      if (/no-store/i.test(res.headers.get('cache-control') || '')) throw new Error('413：標著不准快取');
      box.set(keyOf(req), { body: new Uint8Array(await res.arrayBuffer()), headers: new Headers(res.headers) });
    },
    async match(req) {
      const got = box.get(keyOf(req));
      if (!got) return undefined;
      const range = typeof req === 'string' ? null : req.headers.get('range');
      const size = got.body.length;
      const m = String(range || '').match(/^bytes=(\d*)-(\d*)$/);
      if (!m || (!m[1] && !m[2])) return new Response(got.body, { status: 200, headers: got.headers });
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      const headers = new Headers(got.headers);
      headers.set('Content-Length', String(end - start + 1));
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
      return new Response(got.body.slice(start, end + 1), { status: 206, headers });
    },
  };
}
