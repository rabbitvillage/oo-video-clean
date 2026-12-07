// 量網站本身（不是影片）的瀏覽器負擔與流暢度。
// 用法：node tools/perf/perf.mjs <版本名> <網址根> <資料名> <裝置 desktop|mobile> <次數> <播放頁影片代號|auto> > 結果.json（FR-067）
// 手機（mobile）是把處理器放慢 4 倍，模擬一般手機。量的是網站本身，不是影片。
import { open } from '../browser.mjs';

const [label, base, data, device, repsArg = '3', watchId = 'auto'] = process.argv.slice(2);
const reps = +repsArg;
const MOBILE = device === 'mobile';
const SIZE = MOBILE ? { width: 390, height: 844, dpr: 2 } : { width: 1442, height: 820, dpr: 1 };
const INIT = `
try { localStorage.setItem('oo.member', JSON.stringify({ name: '測試' })); } catch (e) {}
window.__lt = []; window.__ev = []; window.__lcp = 0; window.__cls = 0;
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) __lt.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) __lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) __cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) __ev.push([e.name, e.duration]); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); } catch (e) {}
window.__fr = null;
window.__frGen = 0;
window.__frStart = () => { const g = ++__frGen, a = []; __fr = a; const f = (t) => { if (__fr !== a) return; a.push(t); requestAnimationFrame(f); }; requestAnimationFrame(f); };
window.__frStop = () => { const a = __fr || []; __fr = null; return a; };
`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (a) => { const s = a.filter((x) => x != null && !Number.isNaN(x)).sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

async function metrics(b) {
  const m = {}; for (const { name, value } of (await b.send('Performance.getMetrics')).metrics) m[name] = value; return m;
}
function frameStats(ts) {
  const d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]);
  if (!d.length) return { frames: 0 };
  const s = [...d].sort((a, b) => a - b), total = ts[ts.length - 1] - ts[0];
  return { frames: d.length, fps: r1(d.length / total * 1000), p95: r1(s[Math.floor(s.length * 0.95)]), max: r1(s[s.length - 1]), jank: d.filter((x) => x > 34).length, jankPct: r1(d.filter((x) => x > 34).length / d.length * 100) };
}
const ltSince = (b, t0) => b.run(`return __lt.filter(([s]) => s >= ${t0}).map(([, d]) => d);`);
const now = (b) => b.run('return performance.now();');

async function session(path) {
  const b = await open({ url: 'about:blank', width: SIZE.width, height: SIZE.height, dpr: SIZE.dpr, wait: 100, init: INIT });
  await b.send('Performance.enable', { timeDomain: 'threadTicks' });
  await b.send('Emulation.setDeviceMetricsOverride', { width: SIZE.width, height: SIZE.height, deviceScaleFactor: SIZE.dpr, mobile: MOBILE });
  if (MOBILE) { await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); await b.send('Emulation.setCPUThrottlingRate', { rate: 4 }); }
  await b.send('Page.navigate', { url: base + path });
  return b;
}

async function scroll(b, dist) {
  const x = Math.round(SIZE.width / 2), y = Math.round(SIZE.height / 2);
  await b.run('__frStart(); return 1;');
  const t0 = await now(b), m0 = await metrics(b);
  const speed = MOBILE ? 1800 : 2400;
  try { await b.send('Input.synthesizeScrollGesture', { x, y, yDistance: -dist, speed, gestureSourceType: MOBILE ? 'touch' : 'mouse', repeatCount: 0 }); }
  catch (e) { for (let i = 0; i < dist / 100; i++) { await b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 100 }); await sleep(16); } }
  await sleep(400);
  const ts = await b.run('return __frStop();'), m1 = await metrics(b), lt = await ltSince(b, t0);
  const sy = await b.run('return Math.round(scrollY);');
  return { ...frameStats(ts), scrolled: sy, mainMs: r1((m1.TaskDuration - m0.TaskDuration) * 1000), styleMs: r1((m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000), layoutMs: r1((m1.LayoutDuration - m0.LayoutDuration) * 1000), scriptMs: r1((m1.ScriptDuration - m0.ScriptDuration) * 1000), longTasks: lt.length, longMs: r1(lt.reduce((a, c) => a + c, 0)) };
}

async function idle(b, ms) {
  const m0 = await metrics(b); await sleep(ms); const m1 = await metrics(b);
  const anims = await b.run('return document.getAnimations().filter((a) => a.playState === "running").length;');
  return { busyPct: r1((m1.TaskDuration - m0.TaskDuration) * 1000 / ms * 100), styleMs: r1((m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000), layoutMs: r1((m1.LayoutDuration - m0.LayoutDuration) * 1000), scriptMs: r1((m1.ScriptDuration - m0.ScriptDuration) * 1000), runningAnims: anims };
}

async function loadStats(b) {
  const m = await metrics(b);
  const p = await b.run(`
    const fcp = (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime;
    const nav = performance.getEntriesByType('navigation')[0] || {};
    return { fcp, lcp: __lcp, cls: __cls, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, lt: __lt.map(([, d]) => d), nodes: document.getElementsByTagName('*').length, imgs: document.images.length, cards: document.querySelectorAll('.card').length };`);
  return { fcp: r1(p.fcp), lcp: r1(p.lcp), cls: r1(p.cls * 1000) / 1000, dcl: r1(p.dcl), elements: p.nodes, imgs: p.imgs, cards: p.cards, longTasks: p.lt.length, longMs: r1(p.lt.reduce((a, c) => a + c, 0)), longMax: r1(Math.max(0, ...p.lt)), mainMs: r1(m.TaskDuration * 1000), scriptMs: r1(m.ScriptDuration * 1000), styleMs: r1(m.RecalcStyleDuration * 1000), layoutMs: r1(m.LayoutDuration * 1000), heapMB: r1(m.JSHeapUsedSize / 1048576), domNodes: m.Nodes };
}

async function home() {
  const b = await session('index.html');
  try {
    await sleep(5000);
    const load = await loadStats(b);
    const still = await idle(b, 5000);
    const sc = await scroll(b, 6000);
    // 找片欄打字：每打一個字量一次「按下到畫面更新」
    const ty = await b.run(`
      const input = document.querySelector('#find-input'); if (!input) return null;
      window.scrollTo(0, 0); await new Promise((r) => setTimeout(r, 600));
      __ev.length = 0; const t0 = performance.now(); input.focus(); return t0;`);
    let typing = null;
    if (ty != null) {
      for (const ch of 'summer') { await b.send('Input.insertText', { text: ch }); await sleep(250); }
      await sleep(600);
      const r = await b.run(`return { ev: __ev.map(([n, d]) => d), lt: __lt.filter(([s]) => s >= ${ty}).map(([, d]) => d) };`);
      typing = { maxEventMs: r1(Math.max(0, ...r.ev)), longTasks: r.lt.length, longMs: r1(r.lt.reduce((a, c) => a + c, 0)) };
    }
    const id = watchId !== 'auto' ? watchId : await b.run(`return (document.querySelector('[data-watch]') || {}).dataset?.watch || null;`);
    return { load, idle: still, scroll: sc, typing, id, errors: b.errors.slice(0, 3) };
  } finally { b.close(); }
}

async function watch(id) {
  const b = await session('watch.html?v=' + id);
  try {
    await sleep(5000);
    const load = await loadStats(b);
    const idlePaused = await idle(b, 4000);
    const played = await b.run(`const btn = document.querySelector('#main-play'); if (btn) btn.click(); await new Promise((r) => setTimeout(r, 2500)); const v = document.querySelector('.stage__player video'); if (!v) return 'no video'; v.muted = true; try { await v.play(); } catch (e) { return 'play failed: ' + e.message; } await new Promise((r) => setTimeout(r, 1500)); return v.currentTime > 0.3 ? 'playing' : 'stuck ' + v.currentTime + ' rs' + v.readyState;`);
    await b.run('__frStart(); return 1;');
    const playing = await idle(b, 5000);
    const fr = frameStats(await b.run('return __frStop();'));
    await b.run('const v = document.querySelector("video"); if (v) v.pause(); return 1;');
    const sc = await scroll(b, 3000);
    return { load, idlePaused, played, playing: { ...playing, ...fr }, scroll: sc, errors: b.errors.slice(0, 3) };
  } finally { b.close(); }
}

const runs = [];
for (let i = 0; i < reps; i++) {
  const h = await home();
  const w = await watch(watchId !== 'auto' ? watchId : h.id);
  runs.push({ home: h, watch: w });
}
// 每一個數字取幾次的中間值
function merge(objs) {
  const out = {};
  for (const k of Object.keys(objs[0] || {})) {
    const vals = objs.map((o) => o && o[k]);
    if (vals.every((v) => typeof v === 'number' || v == null)) out[k] = med(vals);
    else if (vals[0] && typeof vals[0] === 'object' && !Array.isArray(vals[0])) out[k] = merge(vals.filter(Boolean));
    else out[k] = vals[0];
  }
  return out;
}
console.log(JSON.stringify({ label, data, device, reps, home: merge(runs.map((r) => r.home)), watch: merge(runs.map((r) => r.watch)) }, null, 1));
