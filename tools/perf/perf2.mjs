// 互動時的流暢度：點下去之後那一段過渡動畫，每一格畫面的間隔、長任務。
// 用法：node tools/perf/perf2.mjs <版本名> <網址根> <desktop|mobile> <次數> > 結果.json（FR-067）
// 環境變數 EXTRA_CSS：額外塞一段樣式再量（做對照實驗用，例如暫時關掉某一層毛玻璃）
import { open } from '../browser.mjs';

const [label, base, device, repsArg = '3'] = process.argv.slice(2);
const MOBILE = device === 'mobile';
const SIZE = MOBILE ? { width: 390, height: 844, dpr: 2 } : { width: 1442, height: 820, dpr: 1 };
const EXTRA = process.env.EXTRA_CSS || '';
const INIT = `
if (${JSON.stringify(EXTRA)}) document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = ${JSON.stringify(EXTRA)}; document.head.append(st); });
try { localStorage.setItem('oo.member', JSON.stringify({ name: '測試' })); } catch (e) {}
window.__lt = [];
try { new PerformanceObserver((l) => { for (const e of l.getEntries()) __lt.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const med = (a) => { const s = a.filter((x) => typeof x === 'number').sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

async function metrics(b) { const m = {}; for (const { name, value } of (await b.send('Performance.getMetrics')).metrics) m[name] = value; return m; }

// 在頁面裡做一個動作，錄下之後 ms 毫秒內每一格畫面的時間
async function measure(b, js, ms = 1200) {
  const m0 = await metrics(b);
  const r = await b.run(`
    const ts = [], t0 = performance.now(); let on = true;
    const f = (t) => { if (!on) return; ts.push(t); requestAnimationFrame(f); }; requestAnimationFrame(f);
    await new Promise((r) => setTimeout(r, 120));
    const tAct = performance.now();
    const ok = await (async () => { ${js} })();
    await new Promise((r) => setTimeout(r, ${ms}));
    on = false;
    return { ok, ts: ts.filter((t) => t >= tAct - 20), lt: __lt.filter(([s]) => s >= tAct).map(([, d]) => d) };`);
  const m1 = await metrics(b);
  const d = []; for (let i = 1; i < r.ts.length; i++) d.push(r.ts[i] - r.ts[i - 1]);
  const s = [...d].sort((a, c) => a - c);
  return { ok: r.ok, frames: d.length, max: r1(s[s.length - 1]), p95: r1(s[Math.floor(s.length * 0.95)]), jank: d.filter((x) => x > 34).length, longMs: r1(r.lt.reduce((a, c) => a + c, 0)), mainMs: r1((m1.TaskDuration - m0.TaskDuration) * 1000), styleMs: r1((m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000), layoutMs: r1((m1.LayoutDuration - m0.LayoutDuration) * 1000) };
}

async function session(path) {
  const b = await open({ url: 'about:blank', width: SIZE.width, height: SIZE.height, dpr: SIZE.dpr, wait: 100, init: INIT });
  try {
    await b.send('Performance.enable', { timeDomain: 'threadTicks' });
    await b.send('Emulation.setDeviceMetricsOverride', { width: SIZE.width, height: SIZE.height, deviceScaleFactor: SIZE.dpr, mobile: MOBILE });
    if (MOBILE) { await b.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); await b.send('Emulation.setCPUThrottlingRate', { rate: 4 }); }
    await b.send('Page.navigate', { url: base + path });
    await sleep(4500);
    return b;
  } catch (e) { b.close(); throw e; }
}

const Q = `const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];`;
async function once() {
  const b = await session('index.html');
  const out = {};
  try {
    // 側欄（手機是左上角的按鈕）打開、收起
    out.sideToggle = await measure(b, `${Q} const t = $('#side-toggle'); if (!t || !t.getClientRects().length) return false; t.click(); return true;`, 900);
    out.sideToggleBack = await measure(b, `${Q} const t = $('#side-toggle'); if (!t || !t.getClientRects().length) return false; t.click(); return true;`, 900);
    // 主打換下一支
    out.heroNext = await measure(b, `${Q} const d = $$('#hero-dots .hero__dot'); if (d.length < 2) return false; d[1].click(); return true;`, 900);
    // 側欄點分類（片庫清單重新排出卡片，卡片形變過去）
    out.category = await measure(b, `${Q} const a = $$('#side [data-series]')[1] || $$('#side [data-series]')[0]; if (!a) return false; a.click(); return true;`, 1400);
    // 點開一部作品（作品收成的海報卡）
    out.openWork = await measure(b, `${Q} const c = $('#grid [data-work], #works [data-work], .card--work[data-work]'); if (!c) return false; c.click(); return true;`, 1400);
    // 回到全部
    out.backAll = await measure(b, `${Q} const a = $('#side [data-nav="top"]') || $('[data-nav="top"]'); if (!a) return false; a.click(); return true;`, 1400);
    out.errors = b.errors.slice(0, 3);
  } finally { b.close(); }
  return out;
}

const runs = [];
for (let i = 0; i < +repsArg; i++) runs.push(await once());
const res = {};
for (const k of Object.keys(runs[0])) {
  if (k === 'errors') { res.errors = runs.flatMap((r) => r.errors); continue; }
  res[k] = {}; for (const f of Object.keys(runs[0][k])) res[k][f] = f === 'ok' ? runs.map((r) => r[k][f]) : med(runs.map((r) => r[k][f]));
}
console.log(JSON.stringify({ label, device, reps: +repsArg, ...res }, null, 1));
