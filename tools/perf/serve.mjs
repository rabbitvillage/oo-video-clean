// 量測用的本機網站：照原樣送某一版的 site/ 資料夾，另外
//   /api/catalog.js  換成指定的片庫清單（沒給就用原本的檔案）
//   /media/<沒有副檔名>  一律送靜音的測試影片（支援分段讀取）
// 用法：node tools/perf/serve.mjs <site 資料夾> <連接埠> [片庫清單檔]（測試影片要先用 tools/perf/prep.mjs 做好，FR-067）
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const [rootArg, portArg, catArg] = process.argv.slice(2);
const root = resolve(rootArg), port = +portArg;
const VIDEO = fileURLToPath(new URL('../../.local/perf/test.webm', import.meta.url));
const types = { '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4' };
const catalog = catArg ? await readFile(catArg) : null;

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (catalog && path === '/api/catalog.js') { res.writeHead(200, { 'Content-Type': types['.js'], 'Cache-Control': 'no-store' }).end(catalog); return; }
    if (/^\/media\/[^./]+$/.test(path)) {
      const size = statSync(VIDEO).size, m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      if (m) {
        const a = +m[1], b = m[2] ? Math.min(+m[2], size - 1) : size - 1;
        res.writeHead(206, { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 });
        createReadStream(VIDEO, { start: a, end: b }).pipe(res);
      } else { res.writeHead(200, { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Content-Length': size }); createReadStream(VIDEO).pipe(res); }
      return;
    }
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(await readFile(file));
  } catch (e) { res.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log('ok', port, root));
