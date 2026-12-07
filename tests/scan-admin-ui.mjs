// 管理端「重新讀取這部作品」的畫面檢查（FR-076）
// 用法：node tests/scan-admin-ui.mjs [--shots]     （--shots 把畫面存成圖，會印出位置）
// 不連 Cloudflare、不連真的 PikPak：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），再開一台開發伺服器（暫時的資料庫），
// 用無畫面的瀏覽器（一律靜音）操作管理端。約半分鐘。
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const SHOTS = process.argv.includes('--shots');
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const tmp = mkdtempSync(join(tmpdir(), 'oo-scan-admin-'));

/* ---------- 假的 PikPak（WebDAV）：資料夾的修改時間固定不變（和真的 PikPak 一樣，放了新檔案資料夾時間不一定會變） ---------- */
const enc = new TextEncoder();
const WORK = '/Video/作品甲/';
const FILES = { '/': null, '/Video/': null, '/Video/開站影片/': null, '/Video/開站影片/開站影片.mp4': enc.encode('v0'), '/Video/作品乙/': null, '/Video/作品乙/作品乙_S01_E01.mp4': enc.encode('b1') };
const propfinds = [];
let slow = null;   // 這個資料夾回應前多等一下（看按鈕讀取中的樣子）
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const dav = http.createServer(async (req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method !== 'PROPFIND') { res.writeHead(404).end(); return; }
  propfinds.push(path);
  if (slow === path) await sleep(900);
  if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
  const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
  const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 30 Nov 2026 10:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
  res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
});
await new Promise((r) => dav.listen(0, '127.0.0.1', r));

/* ---------- 開發伺服器 ---------- */
const PORT = await freePort(), SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), ADMIN_PASSWORD: PASSWORD, DAV_URL: `http://127.0.0.1:${dav.address().port}`, DAV_AUTH: 'Basic eDp4', PIKPAK_ROOT: '/Video', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const logs = [];
server.stdout.on('data', (d) => logs.push(String(d)));
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) resolve(); });
  server.on('exit', (c) => reject(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => reject(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過三分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 180000);

let cookie = '';
const admin = async (method, path, body) => {
  const r = await fetch(SITE + '/api/admin' + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, data: await r.json().catch(() => null) };
};

let b = null;
try {
  await admin('POST', '/login', { password: PASSWORD });
  await admin('GET', '/state');   // 第一次：開站的影片自動上架
  // 放進作品甲的三集，重新讀取 PikPak、匯入（同一個資料夾歸同一個系列）
  for (const n of [1, 2, 3]) FILES[`${WORK}作品甲_S01_E0${n}.mp4`] = enc.encode('a' + n);
  FILES[WORK] = null;
  let st = (await admin('GET', '/state?rescan')).data;
  const fresh = st.videos.filter((v) => v.status === 'new');
  const imp = await admin('POST', '/import', { ids: fresh.map((v) => v.id), status: 'published' });
  ok('準備：作品甲 3 集匯入成系列（作品乙開站時已自動上架，是單支影片）', imp.status === 200 && imp.data.series.some((s) => s.name === '作品甲'), imp.data && imp.data.series);

  b = await open({ url: `${SITE}/admin.html`, width: 1440, height: 900, wait: 1500 });
  await b.run(`const el = document.querySelector('#pw'); el.focus(); el.value = ${JSON.stringify(PASSWORD)}; el.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#login button').click(); return true;`);
  await sleep(1500);
  await b.run(`location.hash = '#/videos'; return true;`);
  await sleep(800);
  await b.run(`const f = document.querySelector('#fold-all'); if (f) f.click(); return true;`);
  await sleep(900);
  const work = `[...document.querySelectorAll('.node--work')].find((n) => (n.querySelector('.row__title') || {}).textContent === '作品甲')`;
  const tools = await b.run(`const n = ${work}; if (!n) return null; const t = n.querySelector(':scope > .node__kids .node__tools'); return t ? { text: t.textContent.trim(), first: n.querySelector(':scope > .node__kids > div').firstElementChild === t } : 'no-tools';`);
  ok('作品打開時，最上面一列有「重新讀取這部作品」', tools && typeof tools === 'object' && tools.text.startsWith('重新讀取這部作品') && tools.first, tools);
  if (SHOTS) { await b.run(`${work}.scrollIntoView({ block: 'center' }); return true;`); await sleep(400); await b.shot(join(tmp, 'scan-1-按鈕.png')); }

  // PikPak 裡多放第 4 集（資料夾時間不變，背景要輪到才會發現）→ 按「重新讀取這部作品」
  FILES[`${WORK}作品甲_S01_E04.mp4`] = enc.encode('a4');
  propfinds.length = 0;
  slow = WORK;
  const at = await b.run(`const btn = ${work}.querySelector('[data-act="rescan-work"]'); btn.scrollIntoView({ block: 'center' }); const r = btn.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  await b.click(at[0], at[1]);
  await sleep(300);
  const busy = await b.run(`const btn = ${work}.querySelector('[data-act="rescan-work"]'); return btn ? { busy: btn.classList.contains('is-busy'), disabled: btn.disabled } : null;`);
  ok('讀的時候：按鈕呼吸（is-busy）、不能再按', busy && busy.busy && busy.disabled, busy);
  if (SHOTS) await b.shot(join(tmp, 'scan-2-讀取中.png'));
  let toast = null;
  for (let i = 0; i < 30 && !toast; i++) { await sleep(200); toast = await b.run(`const t = document.querySelector('.toast'); return t ? t.textContent : null;`); }
  ok('讀完：提示多了 1 個新檔案、到「從 PikPak 匯入」匯入', toast && toast.includes('多了 1 個新檔案'), toast);
  ok('只讀了作品甲的資料夾（沒有重讀整個 PikPak）', propfinds.length === 1 && propfinds[0] === WORK, propfinds);
  const badge = await b.run(`const a = document.querySelector('.nav__item[data-view="import"] .badge'); return a ? a.textContent : null;`);
  ok('側欄「從 PikPak 匯入」多了 1', badge === '1', badge);
  const back = await b.run(`const btn = ${work}?.querySelector('[data-act="rescan-work"]'); return btn ? { busy: btn.classList.contains('is-busy'), disabled: btn.disabled } : null;`);
  ok('讀完：作品還是打開的，按鈕恢復', back && !back.busy && !back.disabled, back);
  if (SHOTS) await b.shot(join(tmp, 'scan-3-讀完.png'));
  ok('後台寫了一行「重讀作品」的記錄', logs.join('').includes('[scan] PikPak 重讀作品：讀 1 個資料夾'), logs.join('').split('\n').filter((l) => l.includes('[scan]')).slice(-2));
} catch (e) {
  bad_++; console.log('✗ 出錯：', e.message);
} finally {
  clearTimeout(watchdog);
  if (b) b.close();
  server.kill('SIGTERM');
  dav.close();
}
if (SHOTS) console.log('畫面存在：' + tmp);
console.log(`\n${bad_ ? '有沒過的' : '全部通過'}（${ok_} 項通過，${bad_} 項沒過）`);
process.exit(bad_ ? 1 : 0);
