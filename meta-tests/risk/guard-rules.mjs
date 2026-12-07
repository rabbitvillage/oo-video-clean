// 檢查「播放防盜的檢查」本身（FR-064）：把後台的把關規則一條一條故意改壞，確認 tests/guard-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/guard-rules.mjs（約一到兩分鐘）
// 為什麼要有：這是防盜功能，某一條規則壞了（例如不帶代號也拿得到、額度不會用完、兩個畫面可以同時播），網站照樣能播，看不出來。
// 做法和 meta-tests/risk/wm-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；from → to：把哪一行改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '會員拿沒有水印的 R2 影片，一定要帶這個帳號現在的畫面代號', file: 'backend/guard.js',
    from: `if (!SID.test(String(sid || ''))) return { status: 403, error: 'bad' };`, to: `if (!SID.test(String(sid || ''))) return null;`, expect: '會員沒帶代號' },
  { rule: '代號綁著會員：拿別人的代號不行', file: 'backend/guard.js',
    from: `if (!st) return { status: 403, error: 'bad' };`, to: `if (!st) return null;`, expect: '會員乙拿著會員甲的代號' },
  { rule: '一個帳號同時一個畫面：別的畫面按了播放，舊代號就失效', file: 'backend/guard.js',
    from: `if (st.sid !== sid) return { status: 409, error: 'other' };`, to: ``, expect: '舊畫面的網址立刻失效' },
  { rule: '短效：停用太久的代號失效', file: 'backend/guard.js',
    from: `if (now - st.last > g.IDLE) return { status: 410, error: 'expired' };`, to: ``, expect: '停用超過時限' },
  { rule: '額度會用完：欠太多就拒絕', file: 'backend/guard.js',
    from: `if (left < -(g.RATE * g.MAX_WAIT)) {`, to: `if (false) {`, expect: '欠太多了' },
  { rule: '額度不夠時要等一下再送（放慢下載）', file: 'backend/guard.js',
    from: `    if (r.wait > 0) await sleep(r.wait);`, to: ``, expect: '只欠一點點：先等一下' },
  { rule: '額度跟著會員走：開新的畫面不會補滿', file: 'backend/guard.js',
    from: `const next = st ? { ...st, sid: args.fresh, last: now, starts, cur: null }`,
    to: `const next = st ? { ...st, sid: args.fresh, last: now, starts, cur: null, tokens: g.CAP, at: now }`, expect: '額度用完之後開一個新的畫面' },
  { rule: '沒有水印的影片一次只送一小塊（不給整個檔案）', file: 'backend/app.js',
    from: `const part = plannedRange(request.headers.get('range'), item.bytes, chunkOf(bps, guard.GUARD));`, to: `const part = plannedRange(request.headers.get('range'), item.bytes, item.bytes);`, expect: '只給 2 秒份' },
  { rule: '水印影片的每一段也要扣額度', file: 'backend/app.js',
    from: `: await guard.take(me.id, sid, seg[1], Number(info.ready.durs[n]) || 0);`, to: `: await guard.check(me.id, sid);`, expect: '每一段扣 4 秒' },
  { rule: '水印影片的播放清單要帶代號，不然播放器拿不到分段', file: 'backend/wm.js',
    from: `const tail = sid ? '?p=' + encodeURIComponent(sid) : '';`, to: `const tail = '';`, expect: '每一段的網址都帶著它' },
  { rule: '被拒絕好幾次要通知管理員', file: 'backend/guard.js',
    from: `if (next.denies.length >= ALERTS.deny.limit) alerts.push(`, to: `if (false) alerts.push(`, expect: '被拒絕 3 次就通知管理員' },
  { rule: '一直被放慢要通知管理員（一個一個抓的下載工具）', file: 'backend/guard.js',
    from: `if (next.waits.length > ALERTS.waits.limit) alerts.push(`, to: `if (false) alerts.push(`, expect: '被放慢超過 30 次就通知管理員' },
  { rule: '同一種異常一小時只記一筆（不洗版）', file: 'backend/guard.js',
    from: `if (await one('SELECT 1 AS x FROM play_alerts WHERE member = ? AND kind = ? AND at > ?', member, kind, now - 3600000)) return;`, to: ``, expect: '一小時內只記一筆' },
  { rule: '管理員不受限制（管理端預覽、截第一幀、水印工具抓原檔）', file: 'backend/app.js',
    from: `          if (!(await isAdmin(request, me))) {\n            if (row && wmActive(wmInfo(row.wm)))`, to: `          if (true) {\n            if (row && wmActive(wmInfo(row.wm)))`, expect: '管理員：不用代號、整個檔案照舊' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-guard-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests')); mkdirSync(join(dir, 'site/js'), { recursive: true });
  cpSync(join(root, 'site/js'), join(dir, 'site/js'), { recursive: true });   // 後台借用網站的 mkv.js、sublabel.js
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  cpSync(join(root, 'tests/guard-api.mjs'), join(dir, 'tests/guard-api.mjs'));
  // FR-078：讀片庫清單的檢查用 tests/fixtures/full-catalog.mjs 把索引與細節合回去看
  mkdirSync(join(dir, 'tests/fixtures'), { recursive: true }); cpSync(join(root, 'tests/fixtures/full-catalog.mjs'), join(dir, 'tests/fixtures/full-catalog.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/guard-api.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 150000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的檢查全部通過（確認這個做法本身沒問題）', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map(trial));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
