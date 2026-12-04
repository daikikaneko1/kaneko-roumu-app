// node --test tests/logic.test.mjs （架空のデータだけ）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import * as L from '../logic.js';

L.setHolidays(JSON.parse(fs.readFileSync(new URL('../holidays.json', import.meta.url))));
const doc = () => ({ settings: { firstFY: 2026, years: 5, dailyFY: 2026, saturday: 'none' }, calendar: {}, sites: [{ id: 'a', name: 'A', trade: 'doko', category: '新築', monthly: { '2026-12': 3, '2029-06': 4 }, daily: {}, editedMonths: {}, dayOverrides: {} }] });

test('5カ年で月の人数を0にすると、日別の期間でも0になる', () => {
  L.setToday('2026-12-04');
  let d = L.applyOps(doc(), [{ t: 'month', id: 'a', ym: '2026-12', v: 3 }]);
  assert.equal(L.monthInfo(d, d.sites[0], '2026-12').value, 3);
  d = L.applyOps(d, [{ t: 'month', id: 'a', ym: '2026-12', v: 0 }]);
  assert.equal(L.monthInfo(d, d.sites[0], '2026-12').value, 0);
  assert.equal(d.sites[0].monthly['2026-12'], undefined);
});

test('5カ年で月の人数を減らすと反映される（日別の期間・その先）', () => {
  L.setToday('2026-12-04');
  let d = L.applyOps(doc(), [{ t: 'month', id: 'a', ym: '2026-12', v: 2 }, { t: 'month', id: 'a', ym: '2029-06', v: 1 }]);
  assert.equal(L.monthInfo(d, d.sites[0], '2026-12').value, 2);
  assert.equal(L.monthInfo(d, d.sites[0], '2029-06').value, 1);
  d = L.applyOps(d, [{ t: 'month', id: 'a', ym: '2029-06', v: 0 }]);
  assert.equal(L.monthInfo(d, d.sites[0], '2029-06').value, 0);
});
