// データ源ルール（手配＝ポータル）：出来高の人工と手配表の突き合わせ、最終取り込みの表示
import test from 'node:test';
import assert from 'node:assert/strict';
import * as DD from '../dk-dispatch.js';
import { importStatus, importsOf, importLine } from '../imports.js';

const roumu = { settings: { dispatchMap: {} }, sites: [{ id: 's1', name: '架空ビル新築', trade: 'tobi', kubun: '現' }, { id: 's2', name: '架空ビル新築', trade: 'doko', kubun: '現' }] };
const disp = {
  '2026-11-20': { sites: [{ name: '架空ビル新築', sub: '鳶工', n: 5 }, { name: '架空ビル新築', sub: '土工', n: 2 }] },
  '2026-11-21': { sites: [{ name: '架空ビル新築', sub: '鳶工 / 重', n: 4 }, { name: '別の現場', sub: '鳶工', n: 9 }] },
  '2026-12-20': { sites: [{ name: '架空ビル新築', sub: '鳶工', ids: ['w1', 'w2', 'w3'] }] },
};
test('締め月（21日〜翌20日）ごとに 現場×業種 の延べ人数', () => {
  const ix = DD.buildIndex(disp, roumu, {}, 21);
  assert.deepEqual(DD.lookup(ix, ['s1', 's2'], '鳶', '2026-11'), { n: 5, workDays: 1, covered: 1, total: 31 });
  assert.equal(DD.lookup(ix, ['s1', 's2'], '鳶', '2026-12').n, 7); // 11/21(4) ＋ 12/20(名前3人)
  assert.equal(DD.lookup(ix, ['s1', 's2'], '土工', '2026-11').n, 2);
  assert.equal(DD.lookup(ix, [], '鳶', '2026-11'), null);
});
test('入力した人工との差・1割以上で警告（手配データがそろった月だけ）', () => {
  const ix = DD.buildIndex(disp, roumu, {}, 21);
  const doc = { keisho: [{ id: 'k1', no: 1, trade: '鳶', siteId: 'x' }, { id: 'k2', no: 2, trade: '土工', siteId: 'x' }], records: { 'k1|2026-12': { ninku: { v: 9 } } }, settings: { sites: [{ id: 'x', roumuIds: ['s1'] }] } };
  const rows = DD.compareRows(ix, doc, 'x', ['s1'], '鳶');
  assert.equal(rows[0].ym, '2026-12'); assert.equal(rows[0].entered, 9); assert.equal(rows[0].dispatch, 7); assert.equal(rows[0].diff, 2);
  assert.equal(rows[0].full, false); assert.equal(rows[0].warn, false);
});
test('最終取り込み：古いものは止まっているかも', () => {
  const now = Date.parse('2026-12-05T10:00:00+09:00');
  const st = importStatus({ dispatch: '2026-12-05T06:47+09:00', master: '2026-12-04T06:47+09:00', gf: '2026-12-04' }, ['dispatch', 'master', 'kintai', 'gf'], now);
  assert.deepEqual(st.map(s => s.stale), [false, true, true, false]);
  assert.match(importLine({ dispatch: '2026-12-05T06:47+09:00' }, ['dispatch'], now), /手配 12\/5/);
  assert.equal(importsOf({ workers: { a: { qd: '2026-12-01' }, b: { qd: '2026-12-04' } }, dispatch: { x: { fetchedAt: '2026-12-05T06:47+09:00' } } }).gf, '2026-12-04');
  assert.equal(importsOf({ dispatch: { x: { fetchedAt: '2026-12-05T06:47+09:00' } } }).dispatch, '2026-12-05T06:47+09:00');
});
