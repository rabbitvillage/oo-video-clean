// 檢查「舊池與新池的檢查」本身（FR-079）：把舊池、新池的規則一條一條故意改壞，確認 tests/pool.mjs 真的會抓到。
// 用法：node meta-tests/risk/pool-rules.mjs
// 為什麼要有：這些規則壞了，網站在第 1 步完全看不出來（網站還照用 FR-078 的片庫清單），到第 2 步網站改用舊池時才會顯示舊的、少的資料。
// 做法和 meta-tests/risk/wm-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。約半分鐘。
// 注意：不要用太短的時間上限跑它（每一份副本都會開假的 WebDAV；被中斷時要確定子程式也結束）。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；from → to：把哪一段改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '導入完新池要清空（新池平常是空的）', file: 'backend/pool.js',
    from: `      q('DELETE FROM pool_inbox'),\n`, to: ``, expect: '新池清空' },
  { rule: '和舊池最後一筆一樣的不加（不然每次都把沒變的再加一次）', file: 'backend/pool.js',
    from: `           AND NOT (i.gone = 0 AND p.seq IS NOT NULL AND p.gone = 0 AND p.fmt = ? AND p.body = i.body)\n`, to: `           AND ? IS NOT NULL\n`, expect: '一支一樣（丟掉）' },
  { rule: '舊池裡本來就沒有的，不用加「下架了」', file: 'backend/pool.js',
    from: `         WHERE NOT (i.gone = 1 AND (p.seq IS NULL OR p.gone = 1))\n`, to: `         WHERE 1 = 1\n`, expect: '下架一支舊池裡本來就沒有的' },
  { rule: '舊池只加入：導入時不可以改掉、刪掉前面的紀錄', file: 'backend/pool.js',
    from: `      q('DELETE FROM pool_inbox'),\n`, to: `      q('DELETE FROM pool_inbox'),\n      q('DELETE FROM pool WHERE seq NOT IN (SELECT MAX(seq) FROM pool GROUP BY vid)'),   // 改壞：只留每支的最後一筆\n`, expect: '前面的紀錄原封不動' },
  { rule: '管理端存了東西：有關的那幾支要走新池（不然要等一小時對帳才補上）', file: 'backend/app.js',
    from: `          const job = poolUpdate(sc, sc.why);`, to: `          const job = Promise.resolve();`, expect: '改片名：舊池那一支的最後一筆是新片名' },
  { rule: 'PikPak 的檔案有變（例如刪了一集）：有變的那幾支要走新池', file: 'backend/app.js',
    from: `    if (pool) await poolUpdate(old ? { ids: scanDiff(old, data.videos) } : { all: true }, 'PikPak 或 R2 的檔案有變');`, to: ``, expect: 'PikPak 裡刪了一集' },
  { rule: '改一集的分類（存在作品上）：整部作品每一集都要重算', file: 'backend/app.js',
    from: `    for (const v of lib.videos) if (dirs.has(dirOf(v.path))) out.add(v.id);\n    return [...out];`, to: `    return [...new Set(ids)];`, expect: '改一集的分類（整部作品共用）' },
  { rule: '改標籤的名字：範圍不好說，要交給對帳', file: 'backend/pool.js',
    from: `  if (/^\\/tags\\/[\\w-]+$/.test(path)) return { all: true, why: '改了標籤' };`, to: `  if (/^\\/tags\\/[\\w-]+$/.test(path)) return null;`, expect: '改標籤名字：寫一行「交給對帳」' },
  { rule: '對帳要把「該下架的」補上（舊池裡上架、現在沒有的）', file: 'backend/pool.js',
    from: `    for (const [vid, x] of last) if (!x.gone && !now.has(vid)) { counts.gone++; diff.push({ vid, gone: true }); }\n`, to: ``, expect: '對帳：新的 1、內容不同 1、該下架 2' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-pool-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  cpSync(join(root, 'site/js'), join(dir, 'site/js'), { recursive: true });   // 後台借用網站的 mkv.js、sublabel.js
  mkdirSync(join(dir, 'tests/fixtures'), { recursive: true });
  cpSync(join(root, 'tests/pool.mjs'), join(dir, 'tests/pool.mjs'));
  cpSync(join(root, 'tests/fixtures/full-catalog.mjs'), join(dir, 'tests/fixtures/full-catalog.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一段，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/pool.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
