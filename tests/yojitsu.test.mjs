// node --test tests/  （架空のデータだけ）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import * as L from '../logic.js';
import * as YJ from '../yojitsu.js';

L.setHolidays(JSON.parse(fs.readFileSync(new URL('../holidays.json', import.meta.url))));
const site = (id, name, trade, daily) => ({ id, name, trade, category: '新築', kubun: '現', monthly: {}, daily: { '2026-11': daily }, editedMonths: { '2026-11': true }, dayOverrides: {} });
const doc = () => ({ settings: { firstFY: 2026, years: 5, dailyFY: 2026, saturday: 'none' }, calendar: {}, sites: [
  site('a', '新宿（仮称）A計画', 'doko', [0, 3, 0, 3, 3, ...Array(25).fill(0)]),
  site('b', 'B現場', 'tobi', [0, 5, 0, 5, 5, ...Array(25).fill(0)]),
] });
const ids = n => Array.from({ length: n }, (_, i) => 'w' + i);
const dispatch = {
  '2026-11-02': { sites: [{ name: '新宿A計画', sub: '土工', ids: ids(4) }, { name: 'B現場', sub: '鳶工', ids: ids(5) }, { name: '応援C', sub: '土工', ids: ids(1) }] },
  '2026-11-04': { sites: [{ name: '新宿A計画', sub: '土工', ids: ids(2) }] },
};

test('名前の正規化と自動の紐付け', () => {
  assert.equal(YJ.normName('新宿（仮称）A計画'), YJ.normName('新宿 A計画'));
  const m = YJ.resolveMap(doc(), dispatch);
  assert.equal(m['doko|新宿A計画'].id, 'a');
  assert.equal(m['tobi|B現場'].id, 'b');
  assert.equal(m['doko|応援C'].id, null);
});

test('予実：手配のある日だけ比べる・未紐付けは別に数える', () => {
  L.setToday('2026-11-20');
  const c = YJ.compareMonth(doc(), doc(), dispatch, '2026-11', 'doko');
  assert.deepEqual(c.dates, ['2026-11-02', '2026-11-04']);
  const r = c.rows.find(x => x.id === 'a');
  assert.equal(r.plan, 6); assert.equal(r.actual, 6); assert.equal(r.diff, 0); assert.equal(r.abs, 2);
  assert.equal(c.unmatchedN, 1);
  assert.ok(r.cells[4].none); // 11/5 は手配表なし
});

test('手で紐付け・比べない', () => {
  const d = doc(); d.settings.dispatchMap = { 'doko|応援C': YJ.IGNORE };
  const c = YJ.compareMonth(d, d, dispatch, '2026-11', 'doko');
  assert.equal(c.unmatchedN, 0);
  d.settings.dispatchMap = { 'doko|応援C': 'a' };
  assert.equal(YJ.compareMonth(d, d, dispatch, '2026-11', 'doko').rows.find(x => x.id === 'a').actual, 7);
});

test('ポータルの写し（n）・「外」は自動で比べない・名簿より優先', () => {
  L.setToday('2026-11-20');
  const portal = { '2026-11-02': { sites: [{ name: '新宿A計画', code: '3', sub: '土工', n: 9 }, { name: '講習関係', code: '外', sub: '土工', n: 2 }] } };
  const dp = YJ.mergeDispatch(portal, dispatch);
  assert.equal(YJ.resolveMap(doc(), dp)['doko|講習関係'].id, YJ.IGNORE);
  const c = YJ.compareMonth(doc(), doc(), dp, '2026-11', 'doko');
  const r = c.rows.find(x => x.id === 'a');
  assert.equal(r.actual, 9 + 2); // 11/2＝ポータル 9、11/4＝名簿 2
  assert.equal(c.unmatchedN, 0);
});
