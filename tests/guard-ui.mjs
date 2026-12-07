// R2 影片播放防盜的網頁畫面檢查（FR-064）：照使用者的方式走一遍——
//   會員按播放（拿畫面代號、網址帶著它、後台一小塊一小塊送）→ 拖進度 → 同一個帳號在另一台裝置按播放，這台停下來、說明原因
//   →「改在這裡播放」→ 一直猛抓的帳號出現在管理端「狀態」頁的「播放防盜」→ 全部清除
// 用法：node tests/guard-ui.mjs（約 1 到 2 分鐘；加 --shots 會把畫面存到 Docs/preview/）
// 需要 ffmpeg（現做一支 60 秒、沒有聲音的 VP9 影片）。不連 Cloudflare、不連 PikPak、不碰正式網站：
// 自己開一台開發伺服器（連接埠跟作業系統要沒人用的；暫時的資料庫、模擬的 R2 儲存桶、PikPak 故意連不上）。
// 有隱形水印的影片（一段一段播）在 tests/wm-ui.mjs 檢查（要 .local/wm-lab）。
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
if (spawnSync('ffmpeg', ['-version']).status !== 0) { console.log('略過：這台電腦沒有 ffmpeg。'); process.exit(0); }
const PORT = await new Promise((ok) => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const shots = process.argv.includes('--shots');
const preview = join(root, 'Docs/preview');
const tmp = mkdtempSync(join(tmpdir(), 'oo-guard-ui-'));
let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };

// 測試影片：60 秒、640×360、約 2 Mbps（一次最多送 8 秒份 ≈ 2 MB，所以整支要分好幾塊送），聲音是靜音的
const dir = join(tmp, '作品辰');
mkdirSync(dir);
const FILE = join(dir, '作品辰_S01_E01.webm');
const ff = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=60', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
  '-shortest', '-c:v', 'libvpx-vp9', '-b:v', '2M', '-deadline', 'realtime', '-cpu-used', '8', '-g', '48', '-c:a', 'libopus', '-b:a', '48k', FILE]);
if (ff.status !== 0) { console.log('✗ 做測試影片失敗：', String(ff.stderr)); process.exit(1); }
const BYTES = readFileSync(FILE).length;

const server = spawn(process.execPath, [join(root, 'tools/dev.mjs'), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過 5 分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 300000);

const PLAYER = `document.querySelector('.stage__player video')`;
const opened = [];
const browser = async (url) => { const b = await open({ url, width: 1280, height: 800, dpr: 1, wait: 1500 }); opened.push(b); return b; };
const helpers = (b) => ({
  center: (sel) => b.run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`),
  async click(sel, wait = 900) { const c = await this.center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; },
  async until(fn, ms, every = 400) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await b.sleep(every); } },
  state: () => b.run(`const v = ${PLAYER}; return v ? { t: v.currentTime, paused: v.paused, src: v.getAttribute('src'), err: v.error ? v.error.code + ' ' + v.error.message : null, w: v.videoWidth } : { gone: true, elsewhere: !!document.querySelector('[data-elsewhere]'), msg: document.querySelector('.stage__msg')?.textContent || '' };`),
});

try {
  console.log('\n準備：管理員把一支影片放進 R2、上架；註冊一位會員');
  const A = await browser(`${SITE}/admin.html`), a = helpers(A);
  const prep = await A.run(`
    const j = (m, p, b) => fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then((r) => r.json());
    await j('POST', '/api/admin/login', { password: ${JSON.stringify(PASSWORD)} });
    return true;`);
  // 檔案從 Node 這邊傳（瀏覽器裡沒有這個檔案）：用剛剛登入的管理員 cookie
  const cookie = (await A.send('Network.getAllCookies')).cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const up = await fetch(`${SITE}/api/admin/r2/file`, { method: 'PUT', headers: { cookie, 'content-type': 'application/octet-stream', 'x-oo-name': encodeURIComponent('作品辰/作品辰_S01_E01.webm') }, body: readFileSync(FILE) });
  const id = await A.run(`
    const j = (m, p, b) => fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then((r) => r.json());
    const s = await j('POST', '/api/admin/r2/sync');
    const id = s.videos.find((v) => v.source === 'r2').id;
    await j('PATCH', '/api/admin/videos/' + id, { status: 'published' });
    await j('POST', '/api/admin/videos/' + id + '/facts', { secs: 60, width: 640, height: 360 });
    await j('POST', '/api/admin/logout');
    const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'viewer@example.com', name: '觀眾', password: 'password123' }) });
    return r.status === 200 ? id : null;`);
  t('影片傳進 R2、上架，會員註冊好了', prep && up.ok && !!id, { up: up.status, id });

  console.log('\n會員按播放：拿畫面代號、一小塊一小塊送');
  await A.run(`location.href = '/watch.html?v=${id}'; return true;`).catch(() => {});
  await A.sleep(2500);
  let st = await a.state();
  t('播放頁：按播放之前，播放器還沒有影片的網址（還沒要畫面代號，不會佔掉別的裝置）', !st.gone && !st.src, st);
  const before = await A.run(`return performance.getEntriesByType('resource').filter((x) => /\\/api\\/play/.test(x.name)).length;`);
  await A.run(`${PLAYER}.muted = true; return true;`);
  await a.click('#main-play', 500);
  const playing = await a.until(async () => { const s = await a.state(); return s.t > 2 ? s : null; }, 15000);
  st = await a.state();
  t('按播放：真的在播（時間往前走、有畫面、沒有錯誤）', !!playing && st.w === 640 && !st.err, st);
  t('影片的網址帶著畫面代號（?p= 加 32 個字）', /^\/media\/[0-9a-f]{12}\?p=[0-9a-f]{32}$/.test(st.src || ''), st.src);
  const net = await A.run(`const e = performance.getEntriesByType('resource'); return { play: e.filter((x) => /\\/api\\/play$/.test(x.name)).length, media: e.filter((x) => new URL(x.name).pathname === '/media/${id}').length, hosts: [...new Set(e.map((x) => new URL(x.name).host))] };`);
  t('按播放之前沒有要代號；按了之後要了一次，影片從這個網站來', before === 0 && net.play === 1 && net.hosts.length === 1, { before, net });
  const probe = await A.run(`const sid = new URL(${PLAYER}.src).searchParams.get('p');
    const r = await fetch('/media/${id}?p=' + sid, { headers: { Range: 'bytes=0-' } });
    const len = (await r.arrayBuffer()).byteLength;
    const bare = (await fetch('/media/${id}', { headers: { Range: 'bytes=0-' } })).status;
    return { status: r.status, len, range: r.headers.get('content-range'), bare };`);
  t(`在頁面裡自己要「整支」：只拿到開頭的一小塊（206，約 2 MB，整支是 ${(BYTES / 1048576).toFixed(1)} MB）；沒帶代號被擋（403）`, probe.status === 206 && probe.len < BYTES / 3 && probe.len > 1e6 && /^bytes 0-\d+\/\d+$/.test(probe.range) && probe.bare === 403, probe);
  await A.run(`${PLAYER}.currentTime = 44; return true;`);
  const seeked = await a.until(async () => { const s = await a.state(); return s.t > 45.5 ? s : null; }, 15000);
  t('拖進度到第 44 秒：接著播（後台從那裡再送一小塊），沒有錯誤', !!seeked && !(await a.state()).err, await a.state());
  if (shots) await A.shot(join(preview, '播放頁-R2影片播放防盜-播放中.png'));

  console.log('\n同一個帳號在另一台裝置按播放');
  const B = await browser(`${SITE}/`), bh = helpers(B);
  const login = await B.run(`return (await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'viewer@example.com', password: 'password123' }) })).status;`);
  await B.run(`location.href = '/watch.html?v=${id}'; return true;`).catch(() => {});
  await B.sleep(2500);
  await B.run(`${PLAYER}.muted = true; return true;`);
  await bh.click('#main-play', 500);
  const bPlay = await bh.until(async () => { const s = await bh.state(); return s.t > 1 ? s : null; }, 15000);
  t('另一台裝置：照常播放', login === 200 && !!bPlay, { login, st: await bh.state() });
  // 這台：拖到還沒讀過的地方，要新的一塊時就會發現代號失效（平常最晚 45 秒內，回報「還開著」時也會發現）
  await A.run(`${PLAYER}.currentTime = 20; return true;`);
  const away = await a.until(async () => { const s = await a.state(); return s.gone && s.elsewhere ? s : null; }, 20000);
  t('原本這台：停下來，寫「這個帳號正在別的畫面播放」，有「改在這裡播放」', !!away && /這個帳號正在別的畫面播放/.test(away.msg) && !!(await A.run(`return !!document.querySelector('#takeover');`)), await a.state());
  if (shots) { await A.sleep(1500); await A.run('scrollTo(0, 0); return true;'); await A.sleep(300); await A.shot(join(preview, '播放頁-R2影片播放防盜-別的畫面在播.png')); }   // 等過渡做完再截
  await a.click('#takeover', 500);
  const back = await a.until(async () => { const s = await a.state(); return !s.gone && s.t > 1 && !s.paused ? s : null; }, 15000);
  t('按「改在這裡播放」：這台又開始播（拿到新的代號）', !!back, await a.state());
  // 另一台已經把整支讀完了，拖進度不會再向後台要資料。改用「切回這個分頁」：播放頁這時會馬上回報一次「還開著」，後台說別的畫面在播
  await B.run(`document.dispatchEvent(new Event('visibilitychange')); return true;`);
  const bAway = await bh.until(async () => { const s = await bh.state(); return s.gone && s.elsewhere ? s : null; }, 20000);
  t('另一台裝置：切回這個分頁時，反過來停下來、說明原因（平常是每 45 秒回報一次時發現）', !!bAway, await bh.state());
  // 回報「還開著」：別的畫面在播時，後台回 409
  const alive = await B.run(`return (await fetch('/api/play/alive', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sid: '0'.repeat(32) }) })).status;`);
  t('拿不是自己的代號回報：409', alive === 409, alive);

  console.log('\n一直猛抓：管理端「狀態」頁看得到');
  const burst = await A.run(`const sid = new URL(${PLAYER}.src).searchParams.get('p');
    const all = await Promise.all(Array.from({ length: 60 }, (_, i) => fetch('/media/${id}?p=' + sid + '&n=' + i, { headers: { Range: 'bytes=' + (i * 100000) + '-' } }).then((r) => r.status)));
    return { ok: all.filter((x) => x === 206).length, no: all.filter((x) => x === 429).length };`);
  // 網址各加一個沒有用的 n=：同一個網址瀏覽器會排隊一個一個送（那樣只會被放慢，不會被拒絕）
  t('同時要 60 塊（像開很多條連線的下載工具）：一部分被拒絕（429）', burst.no >= 3, burst);
  const C = await browser(`${SITE}/admin.html#/status`), c = helpers(C);
  await C.run(`const el = document.querySelector('#pw'); el.value = ${JSON.stringify(PASSWORD)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await c.click('#login button', 2500);
  if (!(await C.run(`return !!document.querySelector('#guard-box');`))) { await c.click('#side [data-view="status"]', 1500); }
  const box = await C.run(`const b = document.querySelector('#guard-box'); return b ? b.textContent.replace(/\\s+/g, ' ') : null;`);
  t('「狀態」頁有「播放防盜」一段，列出「觀眾 · 抓得太快，被拒絕」與他的信箱', !!box && /播放防盜/.test(box) && /觀眾 · 抓得太快，被拒絕/.test(box) && /viewer@example\.com/.test(box), box);
  if (shots) await C.shot(join(preview, '管理端-狀態-播放防盜.png'));
  await c.click('[data-act="guard-clear"]', 1500);
  const cleared = await C.run(`return document.querySelector('#guard-box')?.textContent.includes('目前沒有異常。') && !document.querySelector('[data-act="guard-clear"]');`);
  t('按「全部清除」：寫「目前沒有異常。」，按鈕不見了', cleared, await C.run(`return document.querySelector('#guard-box')?.textContent;`));

  const errs = opened.flatMap((b) => b.errors.map((e) => String(e).split('\n')[0]));
  t('三個瀏覽器都沒有程式錯誤', errs.length === 0, errs);
} catch (e) {
  fail++;
  console.log('✗ 檢查中途出錯：', e.stack || e);
} finally {
  clearTimeout(watchdog);
  opened.forEach((b) => b.close());
  server.kill('SIGTERM');
}
console.log(`\n播放防盜（畫面）：${pass} 項通過，${fail} 項沒過`);
process.exit(fail ? 1 : 0);
