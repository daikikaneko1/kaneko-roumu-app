// node --test tests/  台帳（apps.json）の書き間違いを見つける＋メニューの出し分け
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import * as P from '../portal.js';

const root = new URL('../', import.meta.url);
const reg = JSON.parse(fs.readFileSync(new URL('apps.json', root), 'utf8'));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

test('apps.json：必須項目・ID重複・カテゴリ・日付・ファイルの有無', () => {
  const ids = new Set(), cats = new Set(reg.categories.map(c => c.id)), lvs = new Set(reg.levels.map(l => l.id));
  for (const a of reg.apps) {
    for (const k of ['id', 'name', 'icon', 'desc', 'url', 'category', 'level', 'added', 'updated']) assert.ok(a[k], `${a.id || '?'}：${k} がない`);
    assert.ok(!ids.has(a.id), `ID が重複：${a.id}`); ids.add(a.id);
    assert.ok(cats.has(a.category), `${a.id}：カテゴリ ${a.category} が categories にない`);
    assert.ok(lvs.has(a.level), `${a.id}：level ${a.level} が levels にない`);
    assert.match(a.added, DATE); assert.match(a.updated, DATE);
    assert.ok(a.updated >= a.added, `${a.id}：updated が added より前`);
    const path = a.url.split(/[?#]/)[0], file = path === './' || path === '' ? 'index.html' : path;
    if (!/^https?:/.test(a.url)) assert.ok(fs.existsSync(new URL(file, root)), `${a.id}：${file} が無い`);
    if (a.globe) for (const k of ['label', 'place', 'lat', 'lng']) assert.ok(a.globe[k] != null, `${a.id}：globe.${k} がない`);
  }
  for (const n of reg.news || []) { assert.match(n.date, DATE); assert.ok(ids.has(n.app), `お知らせの app ${n.app} が apps にない`); }
});

test('レベルごとの出し分け：一番下には社長だけのアプリを出さない', () => {
  const low = P.visibleApps(reg, P.minLevel(reg)), top = P.maxLevel(reg);
  assert.ok(low.length > 0);
  assert.ok(low.every(a => a.level === P.minLevel(reg)));
  assert.ok(!low.some(a => a.id === 'keihi'));
  assert.equal(P.visibleApps(reg, top).length, reg.apps.length);
  const now = Date.parse('2026-12-04T09:00:00+09:00');
  const html = P.treeHTML(reg, low, now) + P.newsHTML(reg, low, [], now);
  assert.ok(!html.includes('keihi.html') && !html.includes('patrol.html'));
  const r2 = { ...reg, apps: [{ id: 'a', level: 1 }, { id: 'b', level: 2 }, { id: 'c', level: 3 }, { id: 'd', level: 4 }] };
  assert.deepEqual(P.visibleApps(r2, 2).map(a => a.id), ['a', 'b']);
});

test('ログイン情報のグループからレベルを決める', () => {
  const g = id => reg.levels.find(l => l.id === id).group;
  assert.equal(P.levelOf(reg, null), null);
  assert.equal(P.levelOf(reg, { groups: ['他のグループ'] }), null);
  assert.equal(P.levelOf(reg, { groups: [g(2)] }), 2);
  assert.equal(P.levelOf(reg, { groups: [{ name: g(1) }, { name: g(3) }] }), 3);
});

test('NEW（14日）・更新（7日）のバッジ', () => {
  const now = Date.parse('2026-12-04T09:00:00+09:00');
  assert.equal(P.badgeOf({ added: '2026-11-20', updated: '2026-11-20' }, now), 'new');
  assert.equal(P.badgeOf({ added: '2026-11-10', updated: '2026-11-27' }, now), 'upd');
  assert.equal(P.badgeOf({ added: '2026-10-01', updated: '2026-11-26' }, now), null);
});

test('前回から増えたアプリ：初回は0件、次から差分だけ', () => {
  const mem = {}, s = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  const a = [{ id: 'x' }, { id: 'y' }];
  assert.equal(P.takeUnseen(a, s).length, 0);
  assert.deepEqual(P.takeUnseen([...a, { id: 'z' }], s).map(x => x.id), ['z']);
  assert.equal(P.takeUnseen([...a, { id: 'z' }], s).length, 0);
});

test('お知らせは見えるアプリの分だけ・新しい順', () => {
  const now = Date.parse('2026-12-04T09:00:00+09:00');
  const r = { news: [{ date: '2026-12-01', app: 'a', text: '1' }, { date: '2026-12-03', app: 'b', text: '2' }, { date: '2026-12-02', app: 'a', text: '3' }] };
  assert.deepEqual(P.recentNews(r, [{ id: 'a' }], now).map(n => n.text), ['3', '1']);
});
