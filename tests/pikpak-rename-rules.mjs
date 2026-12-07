/*
 * 檢查 PikPak 批量改名的規則（FR-060）：node tests/pikpak-rename-rules.mjs
 * 只檢查 tools/pikpak-rename-rules.mjs 算出來的新檔名，不連 PikPak、不改任何檔案。
 */
import assert from 'node:assert/strict';
import { plan, splitName, splitPair, badName } from '../tools/pikpak-rename-rules.mjs';

let pass = 0;
const fails = [];
function check(name, fn) {
  try { fn(); pass++; console.log(`✓ ${name}`); }
  catch (e) { fails.push(name); console.log(`✗ ${name}\n  ${e.message.split('\n')[0]}`); }
}
const F = (...names) => names.map((name, k) => ({ id: 'id' + k, name }));
const to = (r) => r.items.map((x) => x.to);

check('拆副檔名：只認最後一個點，隱藏檔沒有副檔名', () => {
  assert.deepEqual(splitName('a.b.mkv'), { stem: 'a.b', ext: '.mkv' });
  assert.deepEqual(splitName('.nfo'), { stem: '.nfo', ext: '' });
  assert.deepEqual(splitName('沒有副檔名'), { stem: '沒有副檔名', ext: '' });
});

check('「舊=>新」：右邊可以是空的；沒有 => 要報錯', () => {
  assert.deepEqual(splitPair(' (BD)=>', '取代'), [' (BD)', '']);
  assert.throws(() => splitPair('abc', '取代'), /舊=>新/);
});

check('銀魂的範本：{n:3} 補零、保留副檔名、忽略解析度裡的數字', () => {
  const r = plan(F('Gintama - 7 (BD 1920x1080 x264 AAC).mkv', 'Gintama - 115 (BD 1920x1080 x264 FLAC).mkv'),
    { template: 'ぎんたま_S01_E{n:3}{ext}' });
  assert.deepEqual(to(r), ['ぎんたま_S01_E007.mkv', 'ぎんたま_S01_E115.mkv']);
});

check('文字取代與正規式取代照順序套用，不動副檔名', () => {
  const r = plan(F('Show - 01 (BD).mkv'), { replace: [[' (BD)', '']], regex: [['^Show - (\\d+)$', 'Show_E$1']] });
  assert.deepEqual(to(r), ['Show_E01.mkv']);
});

check('--只選：不符合的檔案不在計畫裡', () => {
  const r = plan(F('Gintama - 1.mkv', 'readme.txt'), { pick: ['\\.mkv$'], template: 'E{n}{ext}' });
  assert.deepEqual(to(r), ['E1.mkv']);
});

check('{i} 序號照檔名的數字大小排（2 在 10 前面），可以指定起始', () => {
  const r = plan(F('ep10.mp4', 'ep2.mp4', 'ep1.mp4'), { template: '第{i:2}支{ext}', start: 5 });
  assert.deepEqual(r.items.map((x) => [x.from, x.to]), [['ep1.mp4', '第05支.mp4'], ['ep2.mp4', '第06支.mp4'], ['ep10.mp4', '第07支.mp4']]);
});

check('--數字：指定從哪裡抓 {n}', () => {
  const r = plan(F('[1080p] Show 第12話.mkv'), { numFrom: '第(\\d+)話', template: 'Show_E{n:2}{ext}' });
  assert.deepEqual(to(r), ['Show_E12.mkv']);
});

check('撞名：兩支改成同一個名字，兩支都標問題', () => {
  const r = plan(F('Gintama - 105 (AAC).mkv', 'Gintama - 105 (FLAC).mkv'), { template: 'E{n}{ext}' });
  assert.equal(r.items.filter((x) => x.problem).length, 2);
});

check('撞名：改成資料夾裡另一支不改的檔案的名字', () => {
  const r = plan(F('a.mkv', 'b.mkv'), { pick: ['^a'], replace: [['a', 'b']] });
  assert.match(r.items[0].problem, /已經有這個名字/);
});

check('兩支互換名字也擋下（一支一支改時中途會同名）', () => {
  const r = plan(F('E1.mkv', 'E2.mkv'), { regex: [['^E1$', 'X'], ['^E2$', 'E1'], ['^X$', 'E2']] });
  assert.equal(r.items.filter((x) => /已經有這個名字/.test(x.problem)).length, 2);
});

check('檔名不會變的不列進計畫，算在 skipped', () => {
  const r = plan(F('E1.mkv', 'Gintama - 2.mkv'), { regex: [['^Gintama - ', 'E']] });
  assert.deepEqual([to(r), r.skipped], [['E2.mkv'], 1]);
});

check('找不到數字時 {n} 標問題，不會改成奇怪的名字', () => {
  const r = plan(F('沒有數字.mkv'), { template: 'E{n}{ext}' });
  assert.match(r.items[0].problem, /找不到數字/);
});

check('不合規定的新檔名：空的、有斜線、太長', () => {
  assert.match(badName(''), /空的/);
  assert.match(badName('a/b.mkv'), /斜線/);
  assert.match(badName('字'.repeat(90)), /太長/);
  assert.equal(badName('ぎんたま_S01_E001.mkv'), '');
});

check('新檔名能被網站認出季與集（和 backend/pikpak.js 的寫法一樣）', () => {
  const re = /(?:^|[^A-Za-z0-9])S(\d{1,3})[\s._-]?E(\d{1,4})(?![A-Za-z0-9])/i;
  const [name] = to(plan(F('Gintama - 315 (BD 1920x1080 x264 AAC).mkv'), { template: 'ぎんたま_S01_E{n:3}{ext}' }));
  const m = name.replace(/\.[^.]+$/, '').match(re);
  assert.deepEqual([m[1], m[2]], ['01', '315']);
});

console.log(fails.length ? `\n${fails.length} 項沒過：${fails.join('、')}` : `\n全部通過（${pass} 項）`);
process.exit(fails.length ? 1 : 0);
