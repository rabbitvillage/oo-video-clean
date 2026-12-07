// 檢查「邊緣快取與播放防盜 Durable Objects 的檢查」本身（FR-069）：把規則一條一條故意改壞，確認 tests/edge-cache-worker.mjs 真的會抓到。
// 用法：node meta-tests/risk/edge-cache-rules.mjs（約一分鐘）
// 為什麼要有：快取出錯時網站照樣能播，看不出來。例如鑰匙少了版本（換了檔案還送舊的）、大家拿到同一個人的水印組合（追查不到是誰）、
// 送給瀏覽器的回應被留在別處的快取、播放防盜又寫回資料庫（幾千人同時看就擠爆）。
// 做法和 meta-tests/risk/guard-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；from → to：把哪一行改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '送給瀏覽器的水印分段不准留快取（照網址快取會拿到別人的組合）', file: 'backend/wm.js',
    from: `const headers = { 'Content-Type': 'video/mp2t', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', Vary: 'Cookie' };`,
    to: `const headers = { 'Content-Type': 'video/mp2t', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=600' };`, expect: '送給瀏覽器的照舊不准留快取' },
  { rule: '水印分段的鑰匙要分 A、B（不然大家拿到同一份，追查不到是誰）', file: 'backend/wm.js',
    from: `const got = await edge.get(new URL(request.url).origin, k, async`, to: `const got = await edge.get(new URL(request.url).origin, wmKey(id, ready.rev, 'a', n), async`, expect: 'A/B 組合不一樣' },
  { rule: '沒水印影片的鑰匙要帶檔案的版本（換了檔案不能送舊的）', file: 'backend/r2.js',
    from: "const key = `r2/${encodeURIComponent(k)}/${item.bytes}-${item.modified}/${b}`;", to: "const key = `r2/${encodeURIComponent(k)}/${b}`;", expect: '同一個檔名換了內容' },
  { rule: '從 R2 讀到的要存進快取（不然每個人都去 R2 讀）', file: 'backend/edge.js',
    from: `const put = cache.put(new Request(id), copy).catch(() => {});`, to: `const put = Promise.resolve();`, expect: '只有第一次拿到的 A、B 讀了 R2' },
  { rule: '正式站的播放防盜放在 Durable Objects（不寫資料庫）', file: 'backend/guard.js',
    from: `const r = await (rooms ? inRoom : inDb)(member, op, args);`, to: `const r = await inDb(member, op, args);`, expect: '一列都沒寫' },
  { rule: '上架這一版時正在看的人：資料庫裡的舊狀態要接過去', file: 'backend/guard-room.js',
    from: `if (!st && this.env.DB) {`, to: `if (false) {`, expect: '上架這一版時正在看的人' },
  { rule: '管理端改了東西，記 30 秒的影片、會員資料馬上忘掉', file: 'backend/app.js',
    from: `if (writes) memo.clear();`, to: ``,   // FR-078 起寫成 const writes = …; if (writes) memo.clear();
    expect: '影片下架之後' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-edge-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  mkdirSync(join(dir, 'tests')); mkdirSync(join(dir, 'site/js'), { recursive: true });
  cpSync(join(root, 'site/js'), join(dir, 'site/js'), { recursive: true });   // 後台借用網站的 mkv.js、sublabel.js
  for (const f of ['edge-cache-worker.mjs', 'chat-worker.mjs']) cpSync(join(root, 'tests', f), join(dir, 'tests', f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/edge-cache-worker.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
for (const r of RULES) {
  const got = await trial(r);   // 一次一個：miniflare 同時開好幾個很吃記憶體
  if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); continue; }
  const hit = got.failed.some((name) => name.includes(r.expect));
  ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
