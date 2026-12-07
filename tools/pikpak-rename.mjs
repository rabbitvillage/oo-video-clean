#!/usr/bin/env node
/*
 * PikPak 批量改名（FR-060）
 * ------------------------------------------------------------
 * 用 PikPak 官方的命令列工具 pikpak（brew install pikcloud/tap/pikpak-cli，先 pikpak auth login）列出檔案、改檔名。
 * 不走 WebDAV、不下載也不播放檔案：列清單和改名只動檔名，不吃 PikPak 的流量。
 *
 * 三個步驟，每一步都要人自己下指令：
 *   1. 預覽：算出「舊檔名 → 新檔名」，印出來，存成一份計畫檔。這一步不改任何檔案。
 *        node tools/pikpak-rename.mjs 預覽 "My Pack/ぎんたま" --只選 '^Gintama' --範本 'ぎんたま_S01_E{n:3}{ext}'
 *   2. 執行：照計畫檔一支一支改。改之前再讀一次資料夾，檔名跟計畫不一樣的那支不改。每一支的結果寫進記錄檔。
 *        node tools/pikpak-rename.mjs 執行 .local/pikpak-rename/計畫-….json
 *      加 --只改 3 是只改前 3 支（先試一小批）。
 *   3. 復原：照記錄檔把改成功的改回原來的名字。
 *        node tools/pikpak-rename.mjs 復原 .local/pikpak-rename/記錄-….jsonl
 *
 * 規則（照順序套用，詳細在 tools/pikpak-rename-rules.mjs）：
 *   --只選 正規式      只處理檔名符合的檔案（--pick）
 *   --取代 '舊=>新'    文字取代，可以給好幾個（--replace）
 *   --正規 '式子=>取代' 正規式取代，取代裡可以用 $1（--regex）
 *   --範本 '…'         用 {name} {ext} {n} {i} 組出新檔名，{n:3} 是補零到 3 位（--template）
 *   --數字 正規式      {n} 從哪裡抓數字，取第 1 組；預設是檔名裡第一個數字（--num）
 *   --起始 1           {i} 從幾開始（--start）
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync, readFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan, splitPair } from './pikpak-rename-rules.mjs';

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.local', 'pikpak-rename');
const BIN = process.env.PIKPAK_BIN || 'pikpak';
const GAP_MS = 300;          // 每改一支之間停一下，不要一口氣打太快
const STOP_AFTER = 3;        // 連續失敗幾支就停

const say = (s = '') => process.stdout.write(s + '\n');
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cli(args) {
  try {
    const { stdout } = await run(BIN, [...args, '-F', 'json'], { maxBuffer: 64 * 1024 * 1024 });
    return stdout.trim() ? JSON.parse(stdout) : {};
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('找不到 pikpak。先安裝：brew install pikcloud/tap/pikpak-cli');
    const msg = String(e.stderr || e.stdout || e.message).trim().split('\n').slice(-3).join(' ');
    throw new Error(msg || '執行 pikpak 失敗');
  }
}

// 列出一個資料夾裡全部的東西（自動翻頁）
async function listAll(folderId) {
  const out = [];
  let token = '';
  for (let page = 0; page < 1000; page++) {
    const d = await cli(['ls', folderId, '-l', '100', ...(token ? ['-t', token] : [])]);
    out.push(...(d.files || []));
    token = d.next_page_token || '';
    if (!token) return out;
  }
  throw new Error('這個資料夾翻了 1000 頁還沒完，停下來');
}

// 資料夾：給代號（VP 開頭那串）就直接用；給「My Pack/ぎんたま」這種路徑就從最上層一層一層找
async function resolveFolder(arg) {
  if (!arg) throw new Error('要給資料夾：代號，或像 "My Pack/ぎんたま" 這樣的路徑');
  if (!arg.includes('/') && /^[A-Za-z0-9_-]{20,}$/.test(arg)) return { id: arg, path: arg };
  let id = '';
  for (const part of arg.split('/').filter(Boolean)) {
    const hit = (await listAll(id)).filter((f) => f.kind === 'folder' && f.name === part);
    if (hit.length !== 1) throw new Error(hit.length ? `「${part}」有 ${hit.length} 個同名資料夾，請改用代號` : `找不到資料夾「${part}」`);
    id = hit[0].id;
  }
  return { id, path: arg };
}

function parseRules(args) {
  const rules = { pick: [], replace: [], regex: [], template: '', numFrom: '', start: 1 };
  for (let k = 0; k < args.length; k++) {
    const flag = args[k];
    const val = args[k + 1];
    const need = () => { if (val === undefined) throw new Error(`${flag} 後面要接內容`); k++; return val; };
    if (flag === '--只選' || flag === '--pick') rules.pick.push(need());
    else if (flag === '--取代' || flag === '--replace') rules.replace.push(splitPair(need(), '取代'));
    else if (flag === '--正規' || flag === '--regex') rules.regex.push(splitPair(need(), '正規式取代'));
    else if (flag === '--範本' || flag === '--template') rules.template = need();
    else if (flag === '--數字' || flag === '--num') rules.numFrom = need();
    else if (flag === '--起始' || flag === '--start') rules.start = Number(need());
    else throw new Error(`看不懂的參數：${flag}`);
  }
  // 正規式先試著建一次，寫錯就在這裡停
  for (const p of [...rules.pick, ...rules.regex.map((x) => x[0]), ...(rules.numFrom ? [rules.numFrom] : [])]) new RegExp(p, 'u');
  return rules;
}

async function preview(args) {
  const folder = await resolveFolder(args[0]);
  const rules = parseRules(args.slice(1));
  const files = (await listAll(folder.id)).filter((f) => f.kind === 'file');
  const { items, skipped } = plan(files, rules);
  const bad = items.filter((x) => x.problem);
  say(`資料夾：${folder.path}（${folder.id}），檔案 ${files.length} 支`);
  say(`要改名 ${items.length} 支；符合條件但檔名不會變 ${skipped} 支；有問題 ${bad.length} 支`);
  say('');
  for (const x of items) say(`${x.problem ? '✗' : '・'} ${x.from}\n    → ${x.to}${x.problem ? `\n    問題：${x.problem}` : ''}`);
  if (!items.length) { say('\n沒有要改的檔案，不存計畫檔。'); return; }
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, `計畫-${stamp()}.json`);
  writeFileSync(file, JSON.stringify({ folder, rules, createdAt: new Date().toISOString(), items }, null, 2));
  say('');
  say(`計畫檔：${file}`);
  say(bad.length ? '有問題的檔案要先處理（改規則再預覽一次），這份計畫不能執行。' : `確認沒問題後執行：node tools/pikpak-rename.mjs 執行 "${file}"`);
}

async function apply(args) {
  const file = args[0];
  if (!file || !existsSync(file)) throw new Error('要給預覽時存下來的計畫檔');
  const k = args.indexOf('--只改');
  const limit = k >= 0 ? Number(args[k + 1]) : Infinity;
  if (k >= 0 && !(limit > 0)) throw new Error('--只改 後面要接正整數');
  const p = JSON.parse(readFileSync(file, 'utf8'));
  if (p.items.some((x) => x.problem)) throw new Error('計畫裡有標了問題的檔案，不能執行。改規則重新預覽。');
  // 改之前再讀一次：檔名已經跟計畫不一樣的不改（可能有人在網頁上動過）
  const now = new Map((await listAll(p.folder.id)).map((f) => [f.id, f.name]));
  const log = join(OUT, `記錄-${stamp()}.jsonl`);
  mkdirSync(OUT, { recursive: true });
  let ok = 0, skip = 0, fail = 0, streak = 0, done = 0;
  for (const x of p.items) {
    if (done >= limit) break;
    if (now.get(x.id) === x.to) { skip++; continue; }                      // 已經是新名字（上次改過）
    if (now.get(x.id) !== x.from) { skip++; say(`跳過（檔名跟計畫不一樣）：${x.from}`); continue; }
    done++;
    const rec = { id: x.id, from: x.from, to: x.to, at: new Date().toISOString() };
    try {
      await cli(['rename', x.id, x.to]);
      rec.ok = true; ok++; streak = 0;
      say(`✓ ${x.from} → ${x.to}`);
    } catch (e) {
      rec.ok = false; rec.error = e.message; fail++; streak++;
      say(`✗ ${x.from}：${e.message}`);
    }
    appendFileSync(log, JSON.stringify(rec) + '\n');
    if (streak >= STOP_AFTER) { say(`連續失敗 ${STOP_AFTER} 支，先停下來。`); break; }
    await sleep(GAP_MS);
  }
  say('');
  say(`成功 ${ok} 支、失敗 ${fail} 支、跳過 ${skip} 支。`);
  if (ok + fail) say(`記錄檔：${log}\n要改回來：node tools/pikpak-rename.mjs 復原 "${log}"`);
}

async function undo(args) {
  const file = args[0];
  if (!file || !existsSync(file)) throw new Error('要給執行時存下來的記錄檔');
  const recs = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.ok);
  let ok = 0, fail = 0;
  for (const r of recs.reverse()) {
    try { await cli(['rename', r.id, r.from]); ok++; say(`↩ ${r.to} → ${r.from}`); }
    catch (e) { fail++; say(`✗ ${r.to}：${e.message}`); }
    await sleep(GAP_MS);
  }
  say(`\n改回 ${ok} 支、失敗 ${fail} 支。`);
}

const [cmd, ...rest] = process.argv.slice(2);
const table = { 預覽: preview, preview, 執行: apply, apply, 復原: undo, undo };
if (!table[cmd]) {
  say('用法：');
  say('  node tools/pikpak-rename.mjs 預覽 <資料夾> [規則…]');
  say('  node tools/pikpak-rename.mjs 執行 <計畫檔> [--只改 數量]');
  say('  node tools/pikpak-rename.mjs 復原 <記錄檔>');
  say('規則與範例寫在這個檔案的開頭。');
  process.exit(cmd ? 1 : 0);
}
table[cmd](rest).catch((e) => { say(`停止：${e.message}`); process.exit(1); });
