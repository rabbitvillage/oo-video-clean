// 管理端編輯面板「匯入 .nfo」的畫面檢查（FR-080）
// 用法：node tests/nfo-import-ui.mjs [--shots]     （--shots 把畫面存成圖，會印出位置）
// 不連 Cloudflare、不連真的 PikPak：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），再開一台開發伺服器（暫時的資料庫），
// 用無畫面的瀏覽器（一律靜音）操作管理端：真的用滑鼠按「匯入 .nfo」，再像使用者在選檔視窗選好一樣放進檔案。約半分鐘。
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { parseNfo } from '../backend/pikpak.js';

const SHOTS = process.argv.includes('--shots');
const CAST = process.argv.includes('--cast');   // 把「單集的 .nfo 匯入到單支影片」那一段每一格畫面存成圖（看形態滑過去、欄位亮起再退掉）
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const tmp = mkdtempSync(join(tmpdir(), 'oo-nfo-import-'));

/* ---------- 要匯入的 .nfo（放在這台電腦的暫時資料夾） ---------- */
const NFO_B = '<?xml version="1.0" encoding="UTF-8"?>\n<movie>\n  <title>電影乙的片名</title>\n  <outline>用 outline 寫的介紹</outline>\n  <premiered>2019-01-02</premiered>\n  <uniqueid type="oo">OO-0202</uniqueid>\n</movie>\n';
const NFO = {
  movie: '﻿<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<movie>\n  <title>測試電影 &amp; 朋友</title>\n  <plot>一段介紹。</plot>\n  <year>2024</year>\n  <genre>動作</genre>\n  <tag>熱血</tag>\n  <uniqueid type="imdb">tt0000001</uniqueid>\n  <uniqueid type="oo" default="true">OO-0101</uniqueid>\n</movie>\n',
  titleOnly: '<movie><title>只有片名</title></movie>',
  ep: '<episodedetails><title>第一話 出發</title><showtitle>別的作品名</showtitle><season>2</season><episode>7</episode><plot>這一集的介紹</plot><aired>2023-04-05</aired></episodedetails>',
  tvshow: '<tvshow><title>整部作品</title><plot>整部的介紹</plot></tvshow>',
  bad: '<html><body>不是 nfo</body></html>',
  b: NFO_B,
};
const file = (name, text) => { const p = join(tmp, name); writeFileSync(p, text); return p; };
const F = {
  movie: file('測試電影.nfo', NFO.movie), titleOnly: file('只有片名.nfo', NFO.titleOnly), ep: file('第一話.nfo', NFO.ep),
  tvshow: file('tvshow.nfo', NFO.tvshow), bad: file('壞掉的.nfo', NFO.bad), txt: file('筆記.txt', NFO.movie), b: file('電影乙.nfo', NFO.b),
};

/* ---------- 假的 PikPak（WebDAV）：列資料夾，也給檔案內容（網站讀 .nfo 用） ---------- */
const enc = new TextEncoder();
const FILES = {
  '/': null, '/Video/': null,
  '/Video/電影甲/': null, '/Video/電影甲/電影甲.mp4': enc.encode('a1'),
  '/Video/電影乙/': null, '/Video/電影乙/電影乙.mp4': enc.encode('b1'), '/Video/電影乙/電影乙.nfo': enc.encode(NFO_B),
};
const gets = {};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const dav = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 30 Nov 2026 10:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const f = FILES[path];
  if (!f) { res.writeHead(404).end(); return; }
  gets[path] = (gets[path] || 0) + 1;
  res.writeHead(200, { 'content-length': f.length }).end(f);
});
await new Promise((r) => dav.listen(0, '127.0.0.1', r));

/* ---------- 開發伺服器 ---------- */
const PORT = await freePort(), SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), ADMIN_PASSWORD: PASSWORD, DAV_URL: `http://127.0.0.1:${dav.address().port}`, DAV_AUTH: 'Basic eDp4', PIKPAK_ROOT: '/Video', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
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
  const text = await r.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
};

let b = null;
try {
  await admin('POST', '/login', { password: PASSWORD });
  let st = (await admin('GET', '/state')).data;   // 第一次：開站的影片自動上架
  // 作品丙的兩集：重新讀取 PikPak、匯入（同一個資料夾歸同一個系列）
  FILES['/Video/作品丙/'] = null;
  FILES['/Video/作品丙/作品丙_S01_E01.mp4'] = enc.encode('c1');
  FILES['/Video/作品丙/作品丙_S01_E02.mp4'] = enc.encode('c2');
  st = (await admin('GET', '/state?rescan')).data;
  const fresh = st.videos.filter((v) => v.status === 'new');
  const imp = await admin('POST', '/import', { ids: fresh.map((v) => v.id), status: 'published' });
  st = imp.data;
  const byName = (n) => st.videos.find((v) => decodeURIComponent(v.path).endsWith(n));
  const A = byName('電影甲.mp4'), B = byName('電影乙.mp4'), C1 = byName('作品丙_S01_E01.mp4');
  ok('準備：電影甲（沒有 .nfo）、電影乙（旁邊有 .nfo）是單支影片；作品丙第 1 集歸進系列', A && B && C1 && A.form === 'single' && B.form === 'single' && C1.form === 'episode' && !!C1.series, [A, B, C1].map((v) => v && [v.form, v.series]));
  ok('準備：網站自己讀到了電影乙旁邊的 .nfo', B && B.nfo && B.nfo.title === '電影乙的片名' && B.nfo.code === 'OO-0202', B && B.nfo);

  const SPY = `window.__reqs = []; const f0 = window.fetch; window.fetch = function (u, o) { try { window.__reqs.push(((o && o.method) || 'GET') + ' ' + String(u instanceof Request ? u.url : u).replace(location.origin, '')); } catch (e) {} return f0.apply(this, arguments); };
    window.__picks = 0; const c0 = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.id === 'nfo-file') { window.__picks++; return; } return c0.call(this); };`;   // 按鈕叫出選檔視窗時記一下，不真的打開（無畫面的瀏覽器沒有選檔視窗）
  b = await open({ url: `${SITE}/admin.html`, width: 1440, height: 900, wait: 1500, init: SPY });
  await b.run(`const el = document.querySelector('#pw'); el.focus(); el.value = ${JSON.stringify(PASSWORD)}; el.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#login button').click(); return true;`);
  await sleep(1500);

  const center = (sel) => b.run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + Math.min(r.width / 2, 20), r.top + r.height / 2];`);
  const press = async (sel) => { const at = await center(sel); if (!at) throw new Error('找不到：' + sel); await sleep(120); const at2 = await center(sel); await b.click(at2[0], at2[1]); };
  const openRow = async (id) => {
    await b.run(`location.hash = '#/videos'; return true;`);
    await sleep(500);
    if (!(await b.run(`return !!document.querySelector('.row[data-id="${id}"]');`))) { await b.run(`const f = document.querySelector('#fold-all'); if (f) f.click(); return true;`); await sleep(600); }
    await press(`.row[data-id="${id}"]`);
    await sleep(900);
    return b.run(`return !!document.querySelector('#edit [data-act="nfo-in"]');`);
  };
  const fields = () => b.run(`const g = (id) => { const el = document.querySelector('#' + id); return el ? el.value : null; };
    const on = document.querySelector('#edit .seg[data-name="form"] .seg__item.is-on');
    return { code: g('f-code'), title: g('f-title'), ep: g('f-ep'), season: g('f-season'), episode: g('f-episode'), plot: g('f-plot'), year: g('f-year'),
      form: on && on.dataset.value, epOpen: !document.querySelector('#ep-fold').classList.contains('is-closed'), titleOpen: !document.querySelector('#title-fold').classList.contains('is-closed'),
      titleLabel: document.querySelector('#title-label').textContent, save: !document.querySelector('#edit .edit__foot [data-act="save"]').disabled,
      filled: [...document.querySelectorAll('#edit .is-filled')].map((e) => e.id || 'seg') };`);
  const toastNow = () => b.run(`const t = document.querySelector('.toast'); return t ? t.textContent : null;`);
  const pick = async (path) => {   // 真的用滑鼠按「匯入 .nfo」，再放進檔案（等於在選檔視窗選好按確定）
    const before = await b.run('return window.__picks;');
    await press('#edit [data-act="nfo-in"]');
    const asked = (await b.run('return window.__picks;')) === before + 1;
    await b.files('#nfo-file', [path]);
    await sleep(250);
    return asked;
  };
  const stateOf = async (id) => (await admin('GET', '/state?keep')).data.videos.find((v) => v.id === id);

  /* ---------- 單支影片：匯入一個電影的 .nfo ---------- */
  ok('電影甲：編輯面板有「匯入 .nfo」，和「匯出 .nfo」放在一起', await openRow(A.id) && await b.run(`const r = document.querySelector('#edit [data-act="nfo-in"]').closest('.edit__nfo'); return !!r && !!r.previousElementSibling && !!r.previousElementSibling.querySelector('[data-nfo]');`), null);
  const davBefore = JSON.stringify(gets);
  await b.run('window.__reqs.length = 0; return true;');
  ok('按「匯入 .nfo」叫出選檔視窗', await pick(F.movie), null);
  let f = await fields();
  ok('電影的 .nfo：片名、說明文案、年份、影片編號填進欄位（&amp; 讀成 &；影片編號只認 type="oo"）', f.title === '測試電影 & 朋友' && f.plot === '一段介紹。' && f.year === '2024' && f.code === 'OO-0101', f);
  ok('形態還是「單支影片」，季、集那一段收著', f.form === 'single' && !f.epOpen, f);
  ok('「儲存」可以按了（和手動打字一樣算有修改）', f.save, f);
  ok('剛填的四格在亮（is-filled）', ['f-code', 'f-title', 'f-plot', 'f-year'].every((id) => f.filled.includes(id)) && f.filled.length === 4, f.filled);
  const glow = await b.run(`return getComputedStyle(document.querySelector('#f-year')).boxShadow;`);
  ok('亮的樣子：外框是藍色（剛開始）', /10, 132, 255/.test(glow), glow);
  let t = await toastNow();
  ok('提示寫出填了哪幾格，並說按「儲存」才會存', t && t.includes('影片編號、片名、說明文案、年份') && t.includes('按「儲存」才會存'), t);
  if (SHOTS) { await b.run(`document.querySelector('#f-code').scrollIntoView({ block: 'start' }); return true;`); await sleep(150); await b.shot(join(tmp, 'nfo-1-電影填入.png')); }
  await sleep(2000);
  f = await fields();
  const after = await b.run(`return getComputedStyle(document.querySelector('#f-year')).boxShadow;`);
  ok('約兩秒後退回原樣（亮的樣式拿掉）', f.filled.length === 0 && !/10, 132, 255/.test(after), { filled: f.filled, after });
  const reqs = await b.run('return window.__reqs.slice();');
  ok('匯入時沒有存任何東西（沒有送出 PATCH），網站也沒有去 PikPak 讀檔', !reqs.some((r) => /^(PATCH|POST|PUT|DELETE) /.test(r)) && JSON.stringify(gets) === davBefore, { reqs, gets });
  let s = await stateOf(A.id);
  ok('還沒按儲存：後台的資料沒變', s && !s.edit.title && !s.edit.code, s && s.edit);
  await press('#edit .edit__foot [data-act="save"]');
  for (let i = 0; i < 20 && !((await toastNow()) || '').startsWith('已儲存'); i++) await sleep(150);
  s = await stateOf(A.id);
  ok('按「儲存」：片名、介紹、年份、影片編號存進去了', s && s.edit.title === '測試電影 & 朋友' && s.edit.plot === '一段介紹。' && s.edit.year === '2024' && s.edit.code === 'OO-0101' && s.form === 'single', s && [s.form, s.edit]);
  const exp = await admin('GET', `/videos/${A.id}/nfo`);
  const back = parseNfo(exp.data);
  ok('匯出再讀回來是同樣的內容（匯入、匯出成對）', back && back.title === '測試電影 & 朋友' && back.plot === '一段介紹。' && back.year === '2024' && back.code === 'OO-0101', back);

  /* ---------- 再匯入：一樣的、只有片名的、放棄修改 ---------- */
  await pick(F.movie);
  t = await toastNow(); f = await fields();
  ok('再匯入同一個：提示「一樣，沒有要改的」，「儲存」還是不能按', t && t.includes('和欄位上現在的一樣') && !f.save, { t, save: f.save });
  await pick(F.titleOnly);
  f = await fields();
  ok('只寫了片名的 .nfo：只換片名，.nfo 沒寫的介紹、年份、影片編號不動', f.title === '只有片名' && f.plot === '一段介紹。' && f.year === '2024' && f.code === 'OO-0101' && f.save, f);
  await b.key('Escape');
  await sleep(300);
  await press('#edit .edit__dirty [data-act="discard"]');
  await sleep(700);
  s = await stateOf(A.id);
  ok('按「放棄修改」：存的還是原本的片名', s && s.edit.title === '測試電影 & 朋友', s && s.edit);

  /* ---------- 單集的 .nfo 匯入到單支影片：形態跟著換 ---------- */
  await openRow(A.id);
  if (CAST) { await b.run(`document.querySelector('#f-code').scrollIntoView({ block: 'center' }); return true;`); await b.castStart(); }
  await pick(F.ep);
  if (CAST) { await sleep(1900); const frames = await b.castStop(); frames.forEach((x, i) => writeFileSync(join(tmp, `cast-${String(i).padStart(3, '0')}.png`), Buffer.from(x.data, 'base64'))); console.log(`錄了 ${frames.length} 格（毫秒）：${frames.map((x) => Math.round((x.t - frames[0].t) * 1000)).join(' ')}`); }
  f = await fields();
  ok('單集的 .nfo：形態換成「系列中的一集」，「系列 · 季 · 集」展開', f.form === 'episode' && f.epOpen, f);
  ok('季、集、這一集的名字填好；沒選系列，作品名稱用 <showtitle>；年份從 <aired> 來', f.season === '2' && f.episode === '7' && f.ep === '第一話 出發' && f.title === '別的作品名' && f.titleOpen && f.titleLabel === '作品名稱' && f.year === '2023' && f.plot === '這一集的介紹', f);
  t = await toastNow();
  ok('提示寫出形態也換了', t && t.startsWith('已填入：形態、'), t);
  if (SHOTS) { await b.run(`document.querySelector('#f-code').scrollIntoView({ block: 'start' }); return true;`); await sleep(150); await b.shot(join(tmp, 'nfo-2-單集換形態.png')); }
  await b.key('Escape');
  await sleep(300);
  await press('#edit .edit__dirty [data-act="discard"]');
  await sleep(700);
  s = await stateOf(A.id);
  ok('放棄修改之後：還是單支影片', s && s.form === 'single' && s.edit.title === '測試電影 & 朋友', s && [s.form, s.edit]);

  /* ---------- 已經在系列裡的一集：作品名稱不填 ---------- */
  await openRow(C1.id);
  await pick(F.ep);
  f = await fields();
  t = await toastNow();
  ok('系列裡的一集：季、集、這一集的名字、介紹填好；作品名稱用系列的名字，欄位收著沒有填', f.form === 'episode' && f.season === '2' && f.episode === '7' && f.ep === '第一話 出發' && f.plot === '這一集的介紹' && !f.titleOpen && f.title === '', f);
  ok('提示說明作品名稱沒有填', t && t.includes('作品名稱用系列的名字，沒有填'), t);
  await press('#edit .edit__foot [data-act="save"]');
  for (let i = 0; i < 20 && !((await toastNow()) || '').startsWith('已儲存'); i++) await sleep(150);
  s = await stateOf(C1.id);
  ok('儲存：這一集存了季 2、集 7 與名字，還在原本的系列', s && s.edit.season === 2 && s.edit.episode === 7 && s.edit.epTitle === '第一話 出發' && s.series === C1.series, s && [s.series, s.edit]);

  /* ---------- 不收的檔案 ---------- */
  const same = JSON.stringify(await fields());
  await pick(F.tvshow);
  t = await toastNow();
  ok('tvshow.nfo 不收：提示放在作品資料夾裡，欄位都沒動', t && t.includes('tvshow.nfo') && JSON.stringify(await fields()) === same, t);
  await pick(F.bad);
  t = await toastNow();
  ok('看不懂的檔案：提示不是 Kodi 格式的 .nfo，欄位都沒動', t && t.includes('看不懂這個檔案') && JSON.stringify(await fields()) === same, t);
  await pick(F.txt);
  t = await toastNow();
  ok('不是 .nfo 的檔案：提示只收 .nfo', t === '只收 .nfo 檔' && JSON.stringify(await fields()) === same, t);

  /* ---------- 和網站自己讀到的一模一樣 ---------- */
  await openRow(B.id);
  await pick(F.b);
  f = await fields();
  const nb = (await stateOf(B.id)).nfo;
  ok('電影乙：匯入它旁邊那個 .nfo，填進欄位的和網站自己讀到的一模一樣（同一份程式）', f.title === nb.title && f.plot === nb.plot && f.year === nb.year && f.code === nb.code && f.plot === '用 outline 寫的介紹' && f.year === '2019', { f, nb });
} catch (e) {
  bad_++; console.log('✗ 出錯：', e.message);
} finally {
  clearTimeout(watchdog);
  if (b) await b.close();
  server.kill('SIGTERM');
  dav.close();
  if (SHOTS || CAST) console.log('畫面存在：' + tmp);
  console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
  process.exit(bad_ ? 1 : 0);
}
