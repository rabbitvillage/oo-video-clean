// FR-066 檢查：手機全螢幕鎖方向被拒絕 → 換一種再試 → 都不行就在全螢幕畫面上說原因。要先開 node tools/serve.mjs（4173）。
// 用法：node tests/turn-ui.mjs（要截圖：SHOTS=資料夾 node tests/turn-ui.mjs）。全部靜音，不讀真實影片。
import { open } from '../tools/browser.mjs';
const S = process.env.SHOTS || '';
const EP1 = { id: 'cccccccccccc', kind: 'episode', title: '示範作品', epTitle: '開場', season: 1, episode: 1, logo: 'media/favicon.svg', banner: 'media/v04.webp', ext: 'mp4', size: '100 MB', date: '2026-11-12', src: '/media/cccccccccccc' };
// mode: refuse（全部拒絕）、primary（只接受 landscape-primary，接受後把方向改成橫的）、ok（landscape 就接受）
const init = (mode) => `try { localStorage.setItem('oo.member', JSON.stringify({ name: '測試' })); } catch (e) {}
Object.defineProperty(window, 'OO_CATALOG', { configurable: true, get: () => (${JSON.stringify({ source: 'test', videos: [EP1] })}), set() {} });
window.__locks = []; window.__type = 'portrait-primary';
if (screen.orientation) {
  Object.defineProperty(screen.orientation, 'type', { configurable: true, get: () => window.__type });
  screen.orientation.lock = (o) => { window.__locks.push(o);
    if ('${mode}' === 'ok' || ('${mode}' === 'primary' && o === 'landscape-primary')) { window.__type = 'landscape-primary'; return Promise.resolve(); }
    return Promise.reject(new DOMException('screen.orientation.lock() is not available on this device.', 'NotSupportedError')); };
  screen.orientation.unlock = () => { window.__locks.push('unlock'); window.__type = 'portrait-primary'; };
}`;
let fail = 0;
const check = (name, cond, extra = '') => { console.log((cond ? '通過 ' : '沒過 ') + name + (extra ? '　' + extra : '')); if (!cond) fail++; };
for (const mode of ['refuse', 'primary', 'ok']) {
  const b = await open({ url: 'http://localhost:4173/watch.html?v=' + EP1.id, width: 393, height: 851, init: init(mode), wait: 1500 });
  await b.send('Emulation.setDeviceMetricsOverride', { width: 393, height: 851, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'portraitPrimary', angle: 0 } });
  await b.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await b.sleep(500);
  const r = JSON.parse(await b.run(`
    const skin = document.querySelector('video-skin');
    skin.shadowRoot.querySelector('media-fullscreen-button').click();
    await new Promise((r) => setTimeout(r, 1700));
    const note = skin.querySelector('.turn-note');
    const box = note && note.getBoundingClientRect();
    return JSON.stringify({ fs: !!document.fullscreenElement, locks: window.__locks, note: note ? note.textContent : null, on: !!(note && note.classList.contains('is-on')), box: box && [Math.round(box.left), Math.round(box.top), Math.round(box.width)] });
  `));
  if (mode === 'refuse' && S) await b.shot(S + '/fr066-refuse.png');
  const after = JSON.parse(await b.run(`await new Promise((r) => setTimeout(r, 4600)); document.exitFullscreen && await document.exitFullscreen().catch(() => {}); await new Promise((r) => setTimeout(r, 300)); return JSON.stringify({ note: !!document.querySelector('.turn-note'), locks: window.__locks });`));
  console.log(mode, JSON.stringify(r), JSON.stringify(after));
  check(`${mode}：進了全螢幕`, r.fs);
  if (mode === 'refuse') {
    check('refuse：兩種各試兩輪', JSON.stringify(r.locks) === JSON.stringify(['landscape', 'landscape-primary', 'landscape', 'landscape-primary']));
    check('refuse：畫面上說了原因', r.on && /沒讓網頁轉成橫屏/.test(r.note) && /NotSupportedError/.test(r.note));
    check('refuse：說明在畫面內', r.box && r.box[0] >= 0 && r.box[0] + r.box[2] <= 393 && r.box[1] >= 0);
    check('refuse：4 秒後自己消失', !after.note);
  }
  if (mode === 'primary') {
    check('primary：landscape 被拒後改請 landscape-primary，之後不再請', JSON.stringify(r.locks) === JSON.stringify(['landscape', 'landscape-primary']));
    check('primary：沒有跳說明', r.note === null);
  }
  if (mode === 'ok') {
    check('ok：只請一次 landscape', JSON.stringify(r.locks) === JSON.stringify(['landscape']));
    check('ok：沒有跳說明', r.note === null);
  }
  check(`${mode}：離開全螢幕就解鎖`, after.locks[after.locks.length - 1] === 'unlock');
  check(`${mode}：頁面沒有程式錯誤`, b.errors.length === 0, b.errors.join(' | '));
  b.close();
}
console.log(fail ? `沒過 ${fail} 項` : '全部通過');
process.exit(fail ? 1 : 0);
