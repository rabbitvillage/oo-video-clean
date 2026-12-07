/*
 * PikPak 批量改名的規則（FR-060）
 * ------------------------------------------------------------
 * 只算「新檔名是什麼」，不連 PikPak、不改任何檔案。主程式是 tools/pikpak-rename.mjs。
 * 檢查：node tests/pikpak-rename-rules.mjs
 *
 * 規則照順序套用在每一支檔案上：
 *   pick      只處理檔名符合這個正規式的檔案（可以給好幾個，全部都要符合）
 *   replace   文字取代：把「舊」全部換成「新」（不是正規式）
 *   regex     正規式取代：「式子」換成「取代」，取代裡可以用 $1、$2
 *   template  最後用範本組出新檔名。範本裡可以用：
 *               {name}  前面規則處理過的檔名（不含副檔名）
 *               {ext}   副檔名（含點，例如 .mkv）
 *               {n}     從原始檔名抓到的數字（預設抓第一個數字；numFrom 可以指定正規式，取第 1 組）
 *               {i}     序號：照原始檔名排序後的第幾支（從 start 開始，預設 1）
 *             {n:3}、{i:3} 代表補零到 3 位數。
 */

export const PLACEHOLDER = /\{(name|ext|n|i)(?::(\d{1,2}))?\}/g;

// 檔名拆成主檔名與副檔名（只認最後一個點；開頭是點的隱藏檔沒有副檔名）
export function splitName(name) {
  const k = name.lastIndexOf('.');
  if (k <= 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, k), ext: name.slice(k) };
}

// 「左邊=>右邊」拆成兩半。沒有 => 就是寫錯
export function splitPair(text, what) {
  const k = String(text).indexOf('=>');
  if (k < 0) throw new Error(`${what}要寫成「舊=>新」：${text}`);
  return [text.slice(0, k), text.slice(k + 2)];
}

const pad = (v, w) => (w ? String(v).padStart(Number(w), '0') : String(v));
const natural = (a, b) => a.localeCompare(b, 'ja', { numeric: true });

/*
 * files：[{ id, name }]，資料夾裡全部的檔案（用來檢查新檔名有沒有撞到別的檔案）
 * rules：{ pick: [], replace: [['舊','新']], regex: [['式子','取代']], template: '', numFrom: '', start: 1 }
 * 回傳：{ items: [{ id, from, to, problem }], skipped: 數量 }
 *   problem 不是空的就不能改（例如撞名、新檔名是空的），整批都不准執行
 */
export function plan(files, rules = {}) {
  const pick = (rules.pick || []).map((p) => new RegExp(p, 'u'));
  const regex = (rules.regex || []).map(([a, b]) => [new RegExp(a, 'gu'), b]);
  const numFrom = rules.numFrom ? new RegExp(rules.numFrom, 'u') : /(\d+)/u;
  const start = Number.isInteger(Number(rules.start)) ? Number(rules.start) : 1;
  const chosen = files.filter((f) => pick.every((re) => re.test(f.name))).sort((a, b) => natural(a.name, b.name));

  const items = chosen.map((f, k) => {
    const { stem, ext } = splitName(f.name);
    let name = stem;
    for (const [a, b] of rules.replace || []) name = name.split(a).join(b);
    for (const [re, b] of regex) name = name.replace(re, b);
    let to = name + ext;
    let problem = '';
    if (rules.template) {
      const m = f.name.match(numFrom);
      const n = m ? (m[1] ?? m[0]) : null;
      to = rules.template.replace(PLACEHOLDER, (_, key, w) => {
        if (key === 'name') return name;
        if (key === 'ext') return ext;
        if (key === 'i') return pad(start + k, w);
        if (n === null) { problem = '原始檔名裡找不到數字，{n} 沒辦法填'; return ''; }
        return pad(Number(n), w);
      });
    }
    to = to.trim();
    if (!problem) problem = badName(to);
    return { id: f.id, from: f.name, to, problem };
  });

  // 撞名：兩支改成同一個名字，或改成資料夾裡現在任何一支檔案的名字。
  // 連「那一支也會被改走」（例如兩支互換名字）也擋下：一支一支改時中途會同名，PikPak 可能自動加 (1)
  const stay = new Set(files.map((f) => f.name));
  const count = new Map();
  for (const x of items) if (x.to !== x.from) count.set(x.to, (count.get(x.to) || 0) + 1);
  for (const x of items) {
    if (x.problem || x.to === x.from) continue;
    if (count.get(x.to) > 1) x.problem = `有 ${count.get(x.to)} 支會改成同一個名字`;
    else if (stay.has(x.to)) x.problem = '資料夾裡已經有這個名字的檔案';
  }
  const changed = items.filter((x) => x.to !== x.from);
  return { items: changed, skipped: items.length - changed.length };
}

// 新檔名不合規定的原因（空字串 = 沒問題）
export function badName(name) {
  if (!name) return '新檔名是空的';
  if (/[\\/\u0000-\u001f]/.test(name)) return '新檔名裡有斜線或看不見的控制字元';
  if (name === '.' || name === '..') return '新檔名不能只有點';
  if (new TextEncoder().encode(name).length > 255) return '新檔名太長（超過 255 位元組）';
  return '';
}
