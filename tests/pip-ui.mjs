// 畫中畫小視窗連同字幕（FR-065）：在「有文件畫中畫」的瀏覽器裡，真的按播放器的畫中畫按鈕，看影片和字幕有沒有一起進小視窗、回來後播放器還能用。
// 用法：CHROME=完整版 Chrome 的包裝檔 node tests/pip-ui.mjs [--shots]
//   精簡版無畫面瀏覽器（tools/browser.mjs 預設的 chrome-headless-shell）沒有文件畫中畫，要用完整版 Chrome 加 --headless=new，
//   寫法見 Docs/custom-queries/README.md「檢查畫中畫小視窗的字幕」。全部靜音。不連網，自己開一個只給這次檢查用的小伺服器。約半分鐘。
//   1. 按畫中畫按鈕：開出小視窗，影片與字幕畫布都搬進去，影片繼續播，字幕畫布照小視窗裡的影片大小對齊
//   2. 播放區留一張「在小視窗播放中」，播放器淡出
//   3. 按「回到這裡播放」：小視窗關掉，影片與字幕搬回播放器原位，繼續播，播放器的暫停鍵照樣有用
//   4. 使用者直接關掉小視窗：同樣搬回來
//   5. 沒有文件畫中畫的瀏覽器：不接手，照舊用影片本身的畫中畫
import http from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const SHOTS = process.argv.includes('--shots');
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = mkdtempSync(join(tmpdir(), 'oo-pip-ui-'));
execFileSync('node', [fileURLToPath(new URL('./fixtures/make-mkv-subs.mjs', import.meta.url)), join(tmp, 'fx')], { stdio: 'ignore' });
const fx = (f) => readFileSync(join(tmp, 'fx', f));
const SITE = resolve(fileURLToPath(new URL('../site', import.meta.url)));
const FONT = readFileSync(join(SITE, 'vendor/jassub/default.woff2'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.json': 'application/json' };

const WITH = fx('with-subs.mkv');
const ID = 'aaaaaaaaaa01';
const VIDEO = { id: ID, title: '畫中畫測試', ext: 'mkv', size: '1 MB', date: '2026-11-24', src: '/media/' + ID,
  subs: [{ src: '/sub/aaaaaaaaaa11?v=1-1', lang: 'zh-Hant', label: '繁體中文（測試字幕組）', from: 'mkv', format: 'ass', track: 2, bytes: WITH.length, ready: true }] };
const ASS = fx('cht.ass');

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/api/catalog.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end('window.OO_CATALOG = ' + JSON.stringify({ source: 'test', videos: [VIDEO] }) + ';\n'); return; }
  if (p.startsWith('/api/')) { res.writeHead(404).end(); return; }
  if (p === '/media/' + ID) {
    const m = (req.headers.range || '').match(/^bytes=(\d+)-(\d*)$/);
    if (!m) { res.writeHead(200, { 'content-type': 'video/x-matroska', 'content-length': WITH.length, 'accept-ranges': 'bytes' }).end(WITH); return; }
    const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : WITH.length - 1, WITH.length - 1);
    res.writeHead(206, { 'content-type': 'video/x-matroska', 'content-length': to - from + 1, 'content-range': `bytes ${from}-${to}/${WITH.length}`, 'accept-ranges': 'bytes' }).end(WITH.subarray(from, to + 1));
    return;
  }
  if (p === '/sub/aaaaaaaaaa11') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'x-oo-fonts': '/sub/aaaaaaaaaa11/f0?v=1-1' }).end(req.method === 'HEAD' ? undefined : ASS); return; }
  if (p === '/sub/aaaaaaaaaa11/f0') { res.writeHead(200, { 'content-type': 'font/woff2' }).end(FONT); return; }
  const file = normalize(join(SITE, p.endsWith('/') ? p + 'index.html' : p));
  if (!file.startsWith(SITE + sep)) { res.writeHead(403).end(); return; }
  try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'content-length': body.length }).end(body); }
  catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
// localhost（不是 127.0.0.1 的寫法也一樣）算「安全的網址」，文件畫中畫才會開放
const ORIGIN = `http://localhost:${server.address().port}/`;
const MEMBER = `try { localStorage.setItem('oo.member', JSON.stringify({ name: '測試' })); } catch (e) {}\n`;

const H = `
const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000, step = 50) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await wait(step); } return null; };
const vid = () => $('.stage__player video') || (window.documentPictureInPicture && documentPictureInPicture.window && documentPictureInPicture.window.document.querySelector('video'));
const skin = () => $('video-skin');
const pw = () => window.documentPictureInPicture && documentPictureInPicture.window;
const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; };
`;

let b = null;
const page = async (init = '') => {
  if (b) b.close();
  b = await open({ url: ORIGIN + 'watch.html?v=' + ID, width: 1280, height: 800, init: MEMBER + init, wait: 1200 });
  return b;
};
// 讓播放器的控制列出來，回傳畫中畫按鈕的位置（在播放器自己的 shadow root 裡）
async function pipButton() {
  const at = await b.run(H + `return rect($('.stage__player'));`);
  await b.move(at.x, at.y); await sleep(120); await b.move(at.x + 8, at.y + 4); await sleep(400);
  return b.run(H + `const btn = await until(() => skin().shadowRoot && skin().shadowRoot.querySelector('media-pip-button')); const r = btn.getBoundingClientRect(); return r.width ? rect(btn) : null;`);
}
try {
  // 1～3
  await page();
  let r = await b.run(H + `
    await until(() => customElements.get('video-skin') && vid());
    const v = vid(); v.muted = true; await v.play().catch(() => {});
    v.currentTime = 5.2; await until(() => !v.seeking, 4000);
    const c = await until(() => { const x = $('canvas.subs'); return x && Number(x.dataset.lines || 0) ? x : null; });
    return { has: 'documentPictureInPicture' in window, own: Object.prototype.hasOwnProperty.call(v, 'requestPictureInPicture'), lines: c ? Number(c.dataset.lines) : 0 };`);
  if (!r.has) { console.log('這個瀏覽器沒有文件畫中畫：要用完整版 Chrome 加 --headless=new（見檔案開頭）'); process.exitCode = 1; throw new Error('skip'); }
  ok('有文件畫中畫的瀏覽器：播放器的畫中畫交給本站（FR-065）', r.own, r);
  ok('字幕先在網頁上畫好（40 句）', r.lines === 40, r);

  const btn = await pipButton();
  ok('找得到播放器的畫中畫按鈕', !!btn, btn);
  await b.click(btn.x, btn.y);
  r = await b.run(H + `
    const w = await until(() => pw() && pw().document.querySelector('.pip video') ? pw() : null, 5000);
    if (!w) return { opened: false, err: String(window.__err || '') };
    const v = w.document.querySelector('.pip video');
    const t0 = v.currentTime; await wait(900);
    const c = w.document.querySelector('.pip > canvas.subs');
    const vr = v.getBoundingClientRect(), vw = v.videoWidth, vh = v.videoHeight;
    const s = Math.min(vr.width / vw, vr.height / vh), cw = c ? parseFloat(c.style.width) : 0, ch = c ? parseFloat(c.style.height) : 0;
    await wait(500);
    const note = $('.stage__pip');
    return { opened: true, inPip: v.ownerDocument === w.document, canvas: !!c, canvasOff: c ? c.classList.contains('is-off') : null,
      fit: { cw: Math.round(cw), ch: Math.round(ch), want: [Math.round(vw * s), Math.round(vh * s)] },
      playing: !v.paused && v.currentTime > t0, controls: v.controls, nodl: v.getAttribute('controlslist'),
      note: note ? note.textContent.trim() : '', noteOn: note ? note.classList.contains('is-on') : false,
      playerHidden: getComputedStyle($('.stage__player')).opacity, osPip: document.pictureInPictureElement === v,
      left: $('.stage__player video') ? 'still-here' : 'gone' };`);
  ok('按畫中畫：開出小視窗，影片搬進去', r.opened && r.inPip && r.left === 'gone', r);
  ok('字幕畫布一起搬進小視窗，開著', r.canvas && r.canvasOff === false, r);
  ok('字幕畫布照小視窗裡影片的畫面大小對齊', r.fit && Math.abs(r.fit.cw - r.fit.want[0]) <= 2 && Math.abs(r.fit.ch - r.fit.want[1]) <= 2, r.fit);
  ok('搬過去之後影片繼續播', r.playing, r);
  ok('小視窗用瀏覽器內建控制列，不給下載與投放', r.controls && /nodownload/.test(r.nodl) && /noremoteplayback/.test(r.nodl), r);
  ok('不是影片本身的畫中畫（那種沒有字幕）', !r.osPip, r);
  ok('播放區：「在小視窗播放中」淡入，播放器淡出', /在小視窗播放中/.test(r.note) && r.noteOn && r.playerHidden === '0', r);

  if (SHOTS) {
    // 小視窗的畫面：它是另一個視窗（網址是 about:blank），從除錯介面連上去截圖。網頁那邊也截一張
    await b.shot(join(tmp, 'pip-page.png'));
    const list = await (await fetch(`http://127.0.0.1:${b.port}/json`)).json();
    const t = list.find((x) => x.type === 'page' && x.url === 'about:blank');
    if (t) {
      const ws = new WebSocket(t.webSocketDebuggerUrl);
      await new Promise((ok2) => (ws.onopen = ok2));
      const shot = await new Promise((done) => { ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) done(d.result); }; ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } })); });
      ws.close();
      if (shot && shot.data) writeFileSync(join(tmp, 'pip-window.png'), Buffer.from(shot.data, 'base64'));
    }
  }

  // 3. 回到這裡播放
  const back = await b.run(H + `return rect($('.stage__pip button'));`);
  await b.click(back.x, back.y);
  r = await b.run(H + `
    await until(() => !pw(), 3000);
    await wait(500);
    const v = $('.stage__player video');
    if (!v) return { back: false };
    const t0 = v.currentTime; await wait(700);
    const sib = v.nextElementSibling;
    return { back: true, closed: !pw(), inSkin: v.parentElement === skin(), sib: sib ? sib.className : '', playing: !v.paused && v.currentTime > t0,
      controls: v.controls, dpip: v.disablePictureInPicture, note: !!$('.stage__pip'), isPip: $('.stage').classList.contains('is-pip'),
      opacity: getComputedStyle($('.stage__player')).opacity };`);
  ok('按「回到這裡播放」：小視窗關掉，影片回到播放器裡', r.back && r.closed && r.inSkin, r);
  ok('字幕畫布回到影片後面', /\bsubs\b/.test(r.sib), r);
  ok('回來之後繼續播，內建控制列收掉', r.playing && !r.controls && !r.dpip, r);
  ok('「在小視窗播放中」拿掉，播放器淡回來', !r.note && !r.isPip && r.opacity === '1', r);
  // 播放器的暫停鍵照樣有用（Video.js 還認得這支影片）
  await sleep(300);
  const pp = await b.run(H + `
    const at = rect($('.stage__player')); return at;`);
  await b.move(pp.x, pp.y); await sleep(150); await b.move(pp.x + 6, pp.y + 3); await sleep(400);
  const playBtn = await b.run(H + `const x = skin().shadowRoot.querySelector('media-play-button'); return x ? rect(x) : null;`);
  if (playBtn) await b.click(playBtn.x, playBtn.y);
  r = await b.run(H + `await wait(500); return { paused: vid().paused };`);
  ok('回來之後播放器的暫停鍵有用', playBtn && r.paused, { playBtn, ...r });

  // 4. 使用者直接關掉小視窗
  r = await b.run(H + `const v = vid(); await v.play().catch(() => {}); return !v.paused;`);
  const btn2 = await pipButton();
  await b.click(btn2.x, btn2.y);
  r = await b.run(H + `
    const w = await until(() => pw() && pw().document.querySelector('.pip video') ? pw() : null, 5000);
    if (!w) return { opened: false };
    w.close();
    await until(() => $('.stage__player video'), 3000);
    await wait(500);
    const v = $('.stage__player video');
    return { opened: true, back: !!v && v.parentElement === skin(), sib: v && v.nextElementSibling ? v.nextElementSibling.className : '', playing: v && !v.paused, note: !!$('.stage__pip') };`);
  ok('使用者直接關掉小視窗：影片與字幕搬回來、繼續播', r.opened && r.back && /\bsubs\b/.test(r.sib) && r.playing && !r.note, r);
  if (SHOTS) { await b.shot(join(tmp, 'pip-back.png')); }
  ok('整個過程沒有程式錯誤', !b.errors.length, b.errors);

  // 5. 沒有文件畫中畫的瀏覽器
  await page('delete window.documentPictureInPicture;\n');
  r = await b.run(H + `await until(() => customElements.get('video-skin') && vid()); return { own: Object.prototype.hasOwnProperty.call(vid(), 'requestPictureInPicture') };`);
  ok('沒有文件畫中畫的瀏覽器（手機 Chrome、Safari）：照舊用影片本身的畫中畫', !r.own, r);
} catch (e) {
  if (e.message !== 'skip') { bad_++; console.log('✗ 檢查中斷：', e.message); }
} finally {
  if (b) b.close();
  server.close();
}
if (SHOTS) console.log('圖：', tmp);
console.log(`\n通過 ${ok_} 項，沒過 ${bad_} 項`);
if (bad_) process.exitCode = 1;
