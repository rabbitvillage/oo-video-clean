/*
 * 字幕選單上的名字與語言（FR-040、FR-054、FR-058）
 * ------------------------------------------------------------
 * 後台與瀏覽器共用同一份（不是兩份）：
 *   後台     backend/pikpak.js（外掛字幕的檔名）、backend/mkvsubs.js（MKV 內建字幕的軌道）從這裡拿
 *   瀏覽器   播放頁（js/subs.js）在後台查不到 MKV 內建字幕時自己讀檔頭（FR-058），用同一套規則取名字，選單上的名字和後台查到的一樣
 * 只用各種執行環境都有的標準功能，不碰 Node 或瀏覽器專有的東西。
 */

/*
 * 字幕檔名裡影片檔名後面那一段 → 字幕選單上的名字與語言（FR-040）。
 * 例如 第一集.tc.ass 的「.tc」→ 繁體中文。認得的寫法見 LANGS；同一個檔案寫了兩種語言（第一集.tc.ja.ass、第一集_繁日.ass）就是雙語。
 * 認不出語言時名字是「字幕」，絕不拿檔名當名字。
 */
const LANGS = [
  { lang: 'zh-Hant', label: '繁體中文', codes: ['tc', 'cht', 'big5', 'zh-hant', 'zh-tw', 'zh-hk', 'hant', 'zht', 'trad', '繁', '繁體', '繁体', '繁中', '正體'], chars: '繁' },
  { lang: 'zh-Hans', label: '簡體中文', codes: ['sc', 'chs', 'gb', 'zh-hans', 'zh-cn', 'hans', 'zhs', 'simp', '简', '簡', '简体', '簡體', '简中', '簡中'], chars: '简簡' },
  { lang: 'ja', label: '日文', codes: ['ja', 'jp', 'jpn', 'jap', '日', '日文', '日語', '日语', '日本語'], chars: '日' },
  { lang: 'en', label: '英文', codes: ['en', 'eng', 'english', '英', '英文'], chars: '英' },
  { lang: 'zh', label: '中文', codes: ['zh', 'chi', 'chn', 'zho', '中', '中文'], chars: '' },
];
export function subLabel(rest) {
  const hit = new Set();
  // zh-hant、zh-tw 這種中間有減號的先整個認，再把剩下的拆開
  let text = String(rest).toLowerCase();
  for (const L of LANGS) for (const c of L.codes) if (c.includes('-') && text.includes(c)) { hit.add(L); text = text.split(c).join(' '); }
  for (const tok of text.split(/[\s._&+\-\[\]()（）【】、,]+/).filter(Boolean)) {
    const L = LANGS.find((x) => x.codes.includes(tok));
    if (L) { hit.add(L); continue; }
    // 繁日、简日双语 這種中文寫在一起的：一個字一個字認
    if (/[\u3400-\u9fff]/.test(tok)) for (const x of LANGS) if (x.chars && [...x.chars].some((ch) => tok.includes(ch))) hit.add(x);
    // tcjp、jptc、scjp 這種英文寫在一起的
    if (/^[a-z]{4,6}$/.test(tok)) {
      for (const a of LANGS) for (const b of LANGS) {
        if (a !== b && a.codes.some((x) => tok.startsWith(x) && b.codes.includes(tok.slice(x.length)))) { hit.add(a); hit.add(b); }
      }
    }
  }
  // 「中文」只在沒有更明確的繁／簡時才算
  const list = LANGS.filter((x) => hit.has(x) && !(x.lang === 'zh' && (hit.has(LANGS[0]) || hit.has(LANGS[1]))));
  if (!list.length) return { lang: '', label: '字幕', rank: 9 };
  return { lang: list[0].lang, label: list.map((x) => x.label).join('＋'), rank: LANGS.indexOf(list[0]) + (list.length > 1 ? 0.5 : 0) };
}

// 軌道名稱與語言 → 選單上的名字。例如「cht&jpn[MoezakuraSub]」→「繁體中文＋日文（MoezakuraSub）」
export function labelOf(track) {
  const name = String(track.name || '');
  const group = (name.match(/\[([^\]]{1,40})\]/) || [])[1] || '';
  let lab = subLabel('.' + name.replace(/\[[^\]]*\]/g, ' '));
  if (lab.label === '字幕' || lab.lang === 'zh') {
    // 名稱看不出來（或只看得出「中文」）：改看軌道標的語言（zh-Hant、chi、jpn…）
    const byLang = subLabel('.' + String(track.lang || '').replace(/^chi$|^zho$/, 'zh'));
    if (byLang.label !== '字幕' && (lab.label === '字幕' || byLang.rank < lab.rank)) lab = byLang;
  }
  return { lang: lab.lang, rank: lab.rank, label: group ? `${lab.label}（${group}）` : lab.label };
}

// 名字撞在一起的：內建的加「（內建）」（外掛的保持原名，那是管理員自己放的），還撞就加編號
export function relabel(subs) {
  const files = new Set(subs.filter((s) => s.from !== 'mkv').map((s) => s.label));
  for (const s of subs) if (s.from === 'mkv' && files.has(s.label)) s.label += '（內建）';
  const count = new Map();
  for (const s of subs) {
    const n = (count.get(s.label) || 0) + 1;
    count.set(s.label, n);
    if (n > 1) s.label = `${s.label} ${n}`;
  }
  return subs;
}

