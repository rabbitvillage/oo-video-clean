// 檢查「匯入 .nfo 的畫面檢查」本身（FR-080）：把管理端匯入 .nfo 的規則一條一條故意改壞，確認 tests/nfo-import-ui.mjs 真的會抓到。
// 用法：node meta-tests/risk/nfo-import-rules.mjs
// 為什麼要有：這些規則壞了，畫面上多半還是「填進去了」，看不出來；要到存了之後才發現介紹被清空、單集被當成電影、系列的名字被蓋掉。
// 做法和 meta-tests/risk/frames-ui-rules.mjs 一樣：複製到暫時的資料夾、改壞一段、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak（檢查自己開假的 WebDAV 與開發伺服器，連接埠跟作業系統要沒人用的）。
// 一次跑兩份，約三分鐘。不要用太短的時間上限跑它（每一份副本都會開開發伺服器與無畫面的瀏覽器；被中斷時要確定子程式也結束）。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const A = 'site/js/admin.js';

// rule：這條規則在防什麼；from → to：把哪一段改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '只填欄位、不存（按「儲存」才存，存之前可以放棄）', file: A,
    from: `    touched();\n    const skip = `, to: `    touched();\n    save();\n    const skip = `, expect: '匯入時沒有存任何東西' },
  { rule: '.nfo 裡沒寫的欄位不動（不然只寫了片名的 .nfo 會把介紹清掉）', file: A,
    from: `      if (!s || !el || d[key] === s) return;\n`, to: `      if (!el || d[key] === s) return;\n`, expect: '只寫了片名的 .nfo' },
  { rule: '單集的 .nfo：形態跟著換成「系列中的一集」（不然季、集填在收著的欄位裡，存了也沒用）', file: A,
    from: `    if (ep && d.form !== 'episode') {\n`, to: `    if (false) {\n`, expect: '單集的 .nfo：形態換成' },
  { rule: '已經選了系列的一集：作品名稱不填（片名用系列的名字）', file: A,
    from: `    const named = !(d.form === 'episode' && d.seriesId);\n`, to: `    const named = true;\n`, expect: '系列裡的一集' },
  { rule: '整部作品的 tvshow.nfo 不收', file: A,
    from: `    if (info.kind === 'tvshow') {`, to: `    if (false) {`, expect: 'tvshow.nfo 不收' },
  { rule: '亮一下之後要退回原樣（不然那幾格一直是亮的）', file: A,
    from: `      el.addEventListener('animationend', () => el.classList.remove('is-filled'), { once: true });\n`, to: ``, expect: '約兩秒後退回原樣' },
  { rule: '按「匯入 .nfo」要叫出選檔視窗', file: A,
    from: `      else if (a === 'nfo-in') { const f = $('#nfo-file'); if (f) f.click(); }`, to: ``, expect: '按「匯入 .nfo」叫出選檔視窗' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-nfo-import-meta-'));
  for (const d of ['backend', 'site', 'tools']) cpSync(join(root, d), join(dir, d), { recursive: true });
  mkdirSync(join(dir, 'tests'));
  cpSync(join(root, 'tests/nfo-import-ui.mjs'), join(dir, 'tests/nfo-import-ui.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一段，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/nfo-import-ui.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 240000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.trim().startsWith('✗')).map((l) => l.trim().slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的檢查全部通過（確認這個做法本身沒問題）', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (let i = 0; i < RULES.length; i += 2) {
  const batch = RULES.slice(i, i + 2);
  const results = await Promise.all(batch.map(trial));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
