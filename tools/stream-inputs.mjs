#!/usr/bin/env node
/*
 * 直播的即時輸入：在 Cloudflare 一次建好一批，再把「Cloudflare 上有哪些」整份交給網站的管理端
 * ------------------------------------------------------------
 * 用法：
 *   node tools/stream-inputs.mjs list                列出 Cloudflare 上現有的即時輸入（只讀）
 *   node tools/stream-inputs.mjs create 5 --dry-run  預演：只印出會送什麼，不會真的建立，也不會交給網站
 *   node tools/stream-inputs.mjs create 5            在 Cloudflare 建立 5 個，再把清單交給網站
 *   node tools/stream-inputs.mjs sync                只把 Cloudflare 上現有的清單交給網站（加 --dry-run 是預演）
 *   node tools/stream-inputs.mjs low-latency on --dry-run   預演：列出每一個即時輸入現在的低延遲設定，與會送出的修改（只讀）
 *   node tools/stream-inputs.mjs low-latency on      把 Cloudflare 上全部的即時輸入開成低延遲（FR-071；off 是關掉）
 *   後面加 --site http://localhost:4175 可以改交給這台電腦的開發伺服器（預設是正式網站）
 *
 * 為什麼在這台電腦做，不放在網站的管理端：Cloudflare 的金鑰權限只有「Stream 全部可改」這一級，
 * 能建立即時輸入的金鑰也能刪光所有直播與影片。所以金鑰只放在這台電腦的鑰匙圈，網站上完全沒有。
 *
 * - Cloudflare 的金鑰：從鑰匙圈讀（先執行過 sh tools/stream-login.sh）。不會印出來，不會寫進任何檔案。
 * - 交給網站時要用管理員身分：管理端的密碼也從鑰匙圈讀（sh tools/admin-login.sh），不會印出來。
 * - Cloudflare 建立即時輸入時，回應裡帶著「開播金鑰」。這支工具只取識別碼與名字，開播金鑰不印出、不保存；
 *   主播要用時，到 Cloudflare 後台「圖片 & Stream → 即時輸入」點進同名的那一個看。
 * - 新建的即時輸入名字是 oo-video-live-01、02…，接在現有的最大號碼後面。
 *   設定：播放與錄影開（recording.mode = automatic；設成 off 會連播放都沒有）、
 *   低延遲開（preferLowLatency，2026-11-27 起，FR-071；之前是關）、播放不需要簽章網址、錄影不自動刪除。
 * - 低延遲（low-latency on／off）：Cloudflare 的設定叫 preferLowLatency（還是測試版），規定錄影模式要是 automatic，不是的就跳過不改。
 *   Cloudflare 的文件沒寫清楚「修改時沒帶的欄位會不會被清掉」，所以先讀出每一個現在的設定，
 *   修改時把名字、錄影設定、啟用與否原樣帶回去，只換掉 preferLowLatency；錄影保留天數不帶（文件寫明不帶就是不變）。
 *   改完再讀一次，確認低延遲是開的、錄影設定沒變。開播中的那一場要等主播下次開播才生效（我的理解，Cloudflare 沒有寫）。
 * - 這支工具只會「建立」「列出」與「開關低延遲」，不會刪除 Cloudflare 上的任何東西，也不改其他設定。
 * - 測試用的設定（一般不用，tests/stream-inputs.mjs 在用）：OO_STREAM_API 換成這台電腦上的假 Cloudflare，
 *   這時金鑰改讀 OO_STREAM_TOKEN；交給這台電腦的網站時，管理端密碼可以用 OO_ADMIN_PASSWORD 指定。
 */
import { execFileSync } from 'node:child_process';

const PREFIX = 'oo-video-live-';
const SITE = (process.env.OO_SITE || 'https://video.example.com').replace(/\/+$/, '');   // 正式網站網址：用環境變數 OO_SITE 設定
const isLocal = (u) => { try { const x = new URL(u); return x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname); } catch { return false; } };
const stop = (msg) => { console.error(msg); process.exit(1); };

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const option = (name) => { const i = args.indexOf(name); if (i < 0) return ''; const v = args[i + 1] || ''; args.splice(i, 2); return v; };
const dry = flag('--dry-run');
const site = (option('--site') || SITE).replace(/\/+$/, '');
const [cmd, countArg] = args;

// 金鑰與密碼只會送到這兩種地方：Cloudflare 的正式介面與正式網站，或這台電腦自己（開發、檢查）
const API = (process.env.OO_STREAM_API || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
if (process.env.OO_STREAM_API && !isLocal(API)) stop('OO_STREAM_API 只能指到這台電腦（http://127.0.0.1 或 http://localhost）。');
if (site !== SITE && !isLocal(site)) stop(`--site 只能是 ${SITE}，或這台電腦的開發伺服器（http://localhost:連接埠）。`);

const keychain = (service) => {
  try { return execFileSync('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, ''); }
  catch { return ''; }
};
const token = () => (isLocal(API) ? process.env.OO_STREAM_TOKEN || '' : keychain('oo-video-cf-stream'));

// 呼叫 Cloudflare。出錯時只說狀態與 Cloudflare 給的錯誤訊息，不印出回應的其他內容（裡面可能有開播金鑰）
async function cf(key, method, path, body) {
  let r;
  try { r = await fetch(API + path, { method, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); }
  catch { stop('連不上 Cloudflare，請檢查網路後再試一次。'); }
  let data = null;
  try { data = await r.json(); } catch { /* 不是 JSON */ }
  if (!r.ok || !data || data.success === false) {
    const why = (data?.errors || []).map((e) => `${e.code || ''} ${e.message || ''}`.trim()).filter(Boolean).join('；');
    const hint = r.status === 401 || r.status === 403 ? '\n金鑰可能過期、被刪掉，或權限不是「Stream 編輯」。重新建立一把之後執行：sh tools/stream-login.sh' : '';
    stop(`Cloudflare 沒有接受這個請求（${r.status}）${why ? '：' + why : ''}${hint}`);
  }
  return data.result;
}

// 放影視站的那一個 Cloudflare 帳戶的編號（dash.cloudflare.com/ 後面那一串）。由環境變數 CLOUDFLARE_ACCOUNT_ID 提供。
// 需要它是因為只有 Stream 權限的金鑰沒辦法自己問出帳戶
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID || '';

// 要對哪一個帳戶做事。平常就是上面那一個；可以用環境變數 CLOUDFLARE_ACCOUNT_ID 換。
// 對這台電腦上的假 Cloudflare（檢查用）才用金鑰去問
async function accountOf(key) {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!isLocal(API)) return ACCOUNT || stop('請用環境變數 CLOUDFLARE_ACCOUNT_ID 指定 Cloudflare 帳戶編號。');
  const list = await cf(key, 'GET', '/accounts');
  if (!Array.isArray(list) || list.length !== 1) stop(`這把金鑰看得到 ${Array.isArray(list) ? list.length : 0} 個帳戶，沒辦法判斷要用哪一個。請用環境變數 CLOUDFLARE_ACCOUNT_ID 指定。`);
  return list[0].id;
}

// 只留下識別碼、名字、建立時間；其他欄位一律丟掉
const pick = (x) => ({ id: String(x.uid || ''), name: String(x.meta?.name || ''), createdAt: String(x.created || '') });
const listInputs = async (key, account) => (await cf(key, 'GET', `/accounts/${account}/stream/live_inputs`)).map(pick).filter((x) => /^[0-9a-f]{32}$/.test(x.id));
const numberOf = (name) => { const m = name.match(/^oo-video-live-(\d+)$/); return m ? Number(m[1]) : 0; };
const nextNames = (inputs, n) => { const from = Math.max(0, ...inputs.map((x) => numberOf(x.name))) + 1; return Array.from({ length: n }, (_, i) => PREFIX + String(from + i).padStart(2, '0')); };
const bodyFor = (name) => ({ meta: { name }, recording: { mode: 'automatic' }, preferLowLatency: true });

// 低延遲：修改時要送的內容。把讀到的名字、錄影設定、啟用與否原樣帶回去，只換掉 preferLowLatency（原因見最上面的說明）
const RECORDING_KEYS = ['mode', 'timeoutSeconds', 'requireSignedURLs', 'allowedOrigins', 'hideLiveViewerCount'];
function lowBody(x, on) {
  const recording = {};
  for (const k of RECORDING_KEYS) if (x.recording && x.recording[k] != null) recording[k] = x.recording[k];   // 讀到 null 的（例如沒有限制網域）不帶
  return {
    ...(x.meta ? { meta: x.meta } : {}),
    recording,
    ...(typeof x.enabled === 'boolean' ? { enabled: x.enabled } : {}),
    ...(typeof x.defaultCreator === 'string' && x.defaultCreator ? { defaultCreator: x.defaultCreator } : {}),
    preferLowLatency: on,
  };
}
const lowText = (v) => (v === true ? '開' : v === false ? '關' : '沒設定（等於關）');   // 用工具建的舊即時輸入沒有這個欄位，Cloudflare 的預設是關
const short = (id) => id.slice(0, 8) + '…';
const table = (inputs) => inputs.map((x) => `  ${(x.name || '（沒有名字）').padEnd(22)} ${short(x.id)}  ${x.createdAt.slice(0, 10)}`).join('\n');

// 用管理員身分呼叫網站。這台電腦的開發伺服器沒設密碼時本來就進得去，不用登入
async function siteSession() {
  const me = await fetch(site + '/api/admin/me').then((r) => r.json()).catch(() => null);
  if (!me) stop(`連不上網站（${site}）。`);
  if (me.signedIn) return '';
  const password = (isLocal(site) && process.env.OO_ADMIN_PASSWORD) || keychain('oo-video-admin');
  if (!password) stop('鑰匙圈裡沒有管理端的密碼。請先執行：sh tools/admin-login.sh');
  const r = await fetch(site + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  if (!r.ok) stop(`網站的管理端沒有讓這台電腦登入（${r.status}）。鑰匙圈裡的管理端密碼可能和網站上的不一樣（改過密碼之後要重新上架才會生效）。`);
  return (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
}
async function pushToSite(inputs) {
  const cookie = await siteSession();
  const r = await fetch(site + '/api/admin/live-inputs', { method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ inputs }) });
  if (r.status === 404) stop(`網站（${site}）還沒有「待用清單」這個功能：要先把這一版上架。上架後執行：node tools/stream-inputs.mjs sync`);
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) stop(`網站沒有收下清單（${r.status}）${data?.error ? '：' + data.error : ''}`);
  const got = data.liveInputs || [];
  console.log(`已交給網站（${site}）：共 ${got.length} 個即時輸入，待用 ${got.filter((x) => !x.memberId).length} 個，已綁給帳號 ${got.filter((x) => x.memberId).length} 個。`);
}

// 金鑰只會是英數字與少數符號；有空白、換行或中文，代表存進去的不是金鑰，這時不送出去
const looksRight = (key) => /^[\x21-\x7e]{20,}$/.test(key) || (isLocal(API) && /^[\x21-\x7e]+$/.test(key));
const needToken = () => {
  const key = token();
  if (!key) stop('鑰匙圈裡還沒有 Cloudflare Stream 的金鑰。請先執行：sh tools/stream-login.sh');
  if (!looksRight(key)) stop('鑰匙圈裡存的金鑰看起來不對（太短，或裡面有空白、中文）。請重新複製一次，再執行：sh tools/stream-login.sh');
  return key;
};

if (cmd === 'list') {
  const key = needToken(), account = await accountOf(key);
  const inputs = await listInputs(key, account);
  console.log(inputs.length ? `Cloudflare 上現在有 ${inputs.length} 個即時輸入：\n${table(inputs)}` : 'Cloudflare 上現在沒有即時輸入。');
} else if (cmd === 'sync') {
  const key = needToken(), account = await accountOf(key);
  const inputs = await listInputs(key, account);
  if (dry) console.log(`【預演】沒有送出任何東西。正式執行時會把這 ${inputs.length} 個即時輸入整份交給網站（${site}）：\n${table(inputs)}`);
  else await pushToSite(inputs);
} else if (cmd === 'create') {
  const n = Number(countArg);
  if (!Number.isInteger(n) || n < 1 || n > 20) stop('要建立幾個？請給 1 到 20 的數字，例如：node tools/stream-inputs.mjs create 5 --dry-run');
  const key = dry && !token() ? '' : needToken();   // 預演可以沒有金鑰；正式建立一定要有
  if (dry) {
    // 預演：有金鑰就先讀現有的清單（只讀），算出真正會用的名字；沒有金鑰就從 01 開始示意
    const existing = key ? await listInputs(key, await accountOf(key)) : null;
    const names = nextNames(existing || [], n);
    console.log(`【預演】沒有建立任何東西。正式執行時會向 Cloudflare 送出 ${n} 個請求：`);
    for (const name of names) console.log(`  POST ${API}/accounts/<帳戶>/stream/live_inputs\n       ${JSON.stringify(bodyFor(name))}`);
    console.log(existing ? `Cloudflare 上現有 ${existing.length} 個，名字會接在後面。` : '鑰匙圈裡還沒有金鑰，所以名字先從 01 示意；正式執行時會接在 Cloudflare 上現有的最大號碼後面。');
    console.log(`建好之後，會把 Cloudflare 上全部的即時輸入整份交給網站（${site}）的管理端，當成待用清單。`);
    console.log('每個回應裡的開播金鑰都不會印出、不會保存。');
  } else {
    const account = await accountOf(key);
    const names = nextNames(await listInputs(key, account), n);
    const made = [];
    for (const name of names) {
      const one = pick(await cf(key, 'POST', `/accounts/${account}/stream/live_inputs`, bodyFor(name)));   // 回應裡的開播金鑰在這裡就丟掉了
      made.push(one);
      console.log(`已建立 ${one.name}（${short(one.id)}）`);
    }
    console.log(`在 Cloudflare 建立了 ${made.length} 個即時輸入。`);
    await pushToSite(await listInputs(key, account));
  }
} else if (cmd === 'low-latency') {
  const want = countArg === 'on' ? true : countArg === 'off' ? false : null;
  if (want === null) stop('要開還是關？例如：node tools/stream-inputs.mjs low-latency on --dry-run');
  const key = needToken(), account = await accountOf(key);
  const inputs = await listInputs(key, account);
  const plan = [];
  for (const one of inputs) {
    const x = await cf(key, 'GET', `/accounts/${account}/stream/live_inputs/${one.id}`);   // 回應裡的開播金鑰只留在這裡，不印、不存
    const mode = x.recording?.mode;
    const skip = x.preferLowLatency === want ? '已經是了，不用改'
      : want && mode !== 'automatic' ? `錄影模式是 ${mode || '（沒有）'}，Cloudflare 規定低延遲要搭配 automatic，這一個不改` : '';
    plan.push({ id: one.id, name: one.name, now: x.preferLowLatency, mode, skip, body: skip ? null : lowBody(x, want) });
  }
  const head = (p) => `  ${(p.name || '（沒有名字）').padEnd(22)} ${short(p.id)}  低延遲現在：${lowText(p.now)}　錄影模式：${p.mode || '（沒有）'}`;
  if (dry) {
    console.log(`【預演】沒有改任何東西（只讀了 ${plan.length} 個即時輸入現在的設定）。正式執行時會這樣做：`);
    for (const p of plan) console.log(head(p) + (p.skip ? `\n       → ${p.skip}` : `\n       → PUT ${API}/accounts/<帳戶>/stream/live_inputs/${short(p.id)}\n         ${JSON.stringify(p.body)}`));
    console.log(`共 ${plan.filter((p) => p.body).length} 個要改、${plan.filter((p) => !p.body).length} 個不用改。每個回應裡的開播金鑰都不會印出、不會保存。`);
  } else {
    let done = 0;
    for (const p of plan) {
      if (!p.body) { console.log(head(p) + `\n       → ${p.skip}`); continue; }
      await cf(key, 'PUT', `/accounts/${account}/stream/live_inputs/${p.id}`, p.body);
      const after = await cf(key, 'GET', `/accounts/${account}/stream/live_inputs/${p.id}`);   // 改完再讀一次確認
      const kept = Object.keys(p.body.recording).every((k) => JSON.stringify(after.recording?.[k]) === JSON.stringify(p.body.recording[k]));
      if (after.preferLowLatency !== want || !kept) stop(`${p.name}（${short(p.id)}）改完之後讀到的不對：低延遲是「${lowText(after.preferLowLatency)}」${kept ? '' : '，錄影設定和改之前不一樣'}。已停下來，後面的沒有改。`);
      done += 1;
      console.log(`已改好 ${p.name}（${short(p.id)}）：低延遲${lowText(want)}，錄影設定沒變。`);
    }
    console.log(`改了 ${done} 個即時輸入。正在播的那一場，要等主播下次開播才會用上。`);
  }
} else {
  stop('用法：node tools/stream-inputs.mjs list ｜ create 數量 [--dry-run] ｜ sync [--dry-run] ｜ low-latency on|off [--dry-run]　（說明在這個檔案開頭）');
}
