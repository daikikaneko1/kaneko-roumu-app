// node --test tests/  （架空のデータだけ）
import test from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../koutei-core.js';
import { planXlsx } from '../koutei-xlsx.js';

// 架空の工程表ページ：5月〜8月（2026年）、1か月＝30pt、日の目盛り「1」あり
const W = (str, x0, top, size = 7.7, w = 12) => ({ str, x0, x1: x0 + w, top, bottom: top + size, size });
function page(bars) {
  const words = [W('2026年（令和8年）', 100, 50), ...[5, 6, 7, 8].map((m, i) => W(`${m}月`, 100 + i * 30 + 9, 62)), ...[0, 1, 2, 3].map(i => W('1', 100 + i * 30, 72, 3.5, 2)), W('■新築工事', 10, 100, 9)];
  const rects = [];
  bars.forEach(([name, x0, x1, color], i) => { const top = 120 + i * 13; rects.push({ x0, x1, top, bottom: top + 4, color }); words.push(W(name, x0, top - 6, 4.9, 30)); });
  rects.push({ x0: 100, x1: 220, top: 300, bottom: 304, color: '#000000' }); // 黒い線は棒にしない
  return { w: 400, h: 400, rects, words };
}

test('月の見出しと日の目盛りから日付を読む', () => {
  const ax = K.buildAxis(page([]).words);
  assert.deepEqual(ax.months, ['2026-05', '2026-06', '2026-07', '2026-08']);
  assert.equal(K.xToDate(ax, 100), '2026-05-01');
  assert.equal(K.xToDate(ax, 130), '2026-06-01');
  assert.equal(K.xToDate(ax, 145), '2026-06-16');
  assert.equal(K.xToDate(ax, 160, true), '2026-06-30');
});

test('棒と名前を読み取り、鳶・土工に当てはめる', () => {
  const r = K.parseSchedule([page([['外部足場組立', 130, 160, '#ffc000'], ['基礎躯体工事①', 160, 190, '#0070c0'], ['120t クローラークレーン', 100, 220, '#0070c0'], ['内装工事', 160, 220, '#00b050']])]);
  assert.equal(r.bars.length, 4);
  const by = Object.fromEntries(r.bars.map(b => [b.name, b]));
  assert.equal(by['外部足場組立'].start, '2026-06-01'); assert.equal(by['外部足場組立'].end, '2026-06-30');
  assert.equal(by['外部足場組立'].section, '新築工事');
  assert.deepEqual(K.suggestAlloc(by['外部足場組立']).map(a => a.trade + a.kubun), ['tobi躯体仮設']);
  assert.deepEqual(K.suggestAlloc(by['基礎躯体工事1']).map(a => a.trade + a.kubun), ['tobi躯体工事', 'doko躯体工事']);
  assert.deepEqual(K.suggestAlloc(by['120t クローラークレーン']), []);
  assert.deepEqual(K.suggestAlloc(by['内装工事']), []);
  assert.deepEqual(K.suggestAlloc({ name: '1F床躯体工事', section: '新築工事' }).map(a => a.kubun), ['躯体工事', '躯体工事', '金属工事（Wメッシュ）']);
  assert.deepEqual(K.suggestAlloc({ name: '基礎躯体解体', section: '解体工事' }), []);
});

test('日数＝暦日×稼働率×割合、人工＝日数×班人数、金額＝人工×単価', () => {
  const plan = { rate: 0.5, prices: { 'tobi|躯体仮設': 40000 }, bars: [
    { id: 'a', name: 'A', start: '2026-06-01', end: '2026-06-30', alloc: [{ trade: 'tobi', kubun: '躯体仮設', crew: 4, rate: 1 }] },
    { id: 'b', name: 'B', start: '2026-06-16', end: '2026-07-15', alloc: [{ trade: 'tobi', kubun: '躯体仮設', crew: 2, rate: 1 }, { trade: 'doko', kubun: '躯体工事', crew: 6, rate: 0.2 }] },
  ], actual: { tobi: { '2026-06': { man: 70, amt: 2500000 } } } };
  const c = K.compute(plan);
  assert.deepEqual(c.months, ['2026-06', '2026-07']);
  const R = c.rows['tobi|躯体仮設'];
  assert.equal(R.man['2026-06'], 15 * 4 + 7.5 * 2); // 75
  assert.equal(R.days['2026-06'], 15); // 15＋7.5＝22.5 → その月の稼働日 15 まで
  assert.equal(R.crew['2026-06'], 5);
  assert.equal(R.amt['2026-06'], 75 * 40000);
  assert.equal(R.man['2026-07'], 7.5 * 2);
  assert.equal(c.rows['doko|躯体工事'].man['2026-06'], 1.5 * 6);
  assert.equal(c.total.tobi.cum['2026-07'], 90 * 40000);
  assert.equal(c.total.tobi.act['2026-06'], 70);
  assert.equal(c.total.tobi.actCum['2026-07'], 2500000);
});

test('手配表から実施人工（紐付けた現場だけ、職種別）', () => {
  const disp = { '2026-06-01': { sites: [{ name: 'X現場', sub: '鳶工', n: 5 }, { name: 'X現場', sub: '土工', n: 3 }, { name: 'Y現場', sub: '鳶工', n: 9 }] }, '2026-07-02': { sites: [{ name: 'X現場', sub: '鳶工', ids: ['a', 'b'] }] } };
  const a = K.dispatchActual(disp, ['tobi|X現場', 'doko|X現場']);
  assert.deepEqual(a.tobi, { '2026-06': 5, '2026-07': 2 }); assert.deepEqual(a.doko, { '2026-06': 3 });
  assert.equal(K.dispatchNames(disp)[0].key, 'tobi|X現場');
});

test('保存データの変更と Excel', async () => {
  const d = K.applyOps({}, [{ t: 'site', id: 's1', d: { name: 'A' }, at: 't' }, { t: 'site', id: 's2', d: { name: 'B' } }, { t: 'del', id: 's2' }]);
  assert.deepEqual(Object.keys(d.sites), ['s1']); assert.equal(d.schema, 'kaneko-koutei/1');
  const plan = K.planFromSchedule(K.parseSchedule([page([['外部足場組立', 130, 160, '#ffc000']])]), { name: '架空現場' });
  assert.equal(plan.bars.filter(b => b.section === '常駐').length, 2);
  const u8 = await planXlsx(plan);
  assert.equal(u8[0], 0x50); assert.equal(u8[1], 0x4b); // zip
});
