// 予実（予定＝山積み、実績＝ポータル手配表）の比較。画面に依存しない計算だけ。
// 手配表は名簿データ（data/meibo/meibo.json）の dispatch：{ 'YYYY-MM-DD': { sites: [{ name, dept, sub, ids: [作業員id…], leader }] } }
// sub は「鳶工」「土工」。人数＝n（ポータル手配表から読み取った昼＋夜）、無ければ ids の数（自社＋協力業者）。
// ポータル手配表の写し（data/dispatch/portal.json：{ days: { 日付: { sites: [{ dept, name, code, sub, n }] } } }）は名簿の dispatch と同じ形で扱う。
import * as L from './logic.js';

export const IGNORE = '-'; // 紐付けで「比べない（山積みに無い現場）」
export function normName(s) {
  return String(s ?? '').normalize('NFKC').replace(/[（(]仮称[)）]/g, '').replace(/[\s　・･\-－―_\/／、,.。「」『』（）()【】\[\]]/g, '').toLowerCase();
}
export function tradeOfSub(sub) { const s = String(sub || ''); return /鳶|とび|トビ/.test(s) ? 'tobi' : /土/.test(s) ? 'doko' : null; }
export const keyOf = (name, trade) => `${trade}|${name}`;
export const countOf = st => (Number.isFinite(Number(st.n)) && st.n !== '' && st.n != null ? Number(st.n) : (st.ids || []).length);
// 手配の元を1つにまとめる：ポータルの写しがある日はそれ、無い日は名簿の dispatch
export function mergeDispatch(portalDays, meiboDispatch) {
  const o = { ...(meiboDispatch || {}) };
  for (const [d, v] of Object.entries(portalDays || {})) if (v && Array.isArray(v.sites)) o[d] = v;
  return o;
}

// 手配の日付（YYYY-MM-DD、sites のあるものだけ）
export function dispatchDates(dispatch) {
  return Object.keys(dispatch || {}).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && dispatch[d] && Array.isArray(dispatch[d].sites)).sort();
}
// 手配に出てくる現場（名前×職種）ごとの延べ人数・日数
export function dispatchSites(dispatch) {
  const o = {};
  for (const d of dispatchDates(dispatch)) for (const st of dispatch[d].sites) {
    const trade = tradeOfSub(st.sub); if (!trade) continue;
    const k = keyOf(st.name, trade), n = countOf(st);
    const x = o[k] || (o[k] = { key: k, name: String(st.name || ''), trade, dept: st.dept || '', code: st.code || '', days: 0, people: 0, first: d, last: d });
    x.days++; x.people += n; x.last = d;
  }
  return Object.values(o).sort((a, b) => b.people - a.people || a.name.localeCompare(b.name, 'ja'));
}
// 自動の紐付け：同じ職種で、名前（空白・記号・（仮称）を除く）が同じ → それ。無ければ片方がもう片方を含む現場が1つだけなら それ
export function autoMatch(ds, sites) {
  const cand = sites.filter(s => s.trade === ds.trade), n = normName(ds.name);
  if (!n) return null;
  const eq = cand.filter(s => normName(s.name) === n);
  if (eq.length) return eq.find(s => !L.isDone(s)) || eq[0];
  const inc = cand.filter(s => { const m = normName(s.name); return m.length >= 2 && (m.includes(n) || n.includes(m)); });
  return inc.length === 1 ? inc[0] : null;
}
// 手配の現場キー → { siteId | IGNORE | null, how: 'manual'|'auto'|'none' }
// suggest＝ポータルの写しに付けた紐付けの案（手で選んだものが優先）
export function resolveMap(doc, dispatch, suggest = {}) {
  const manual = { ...(suggest || {}), ...((doc.settings && doc.settings.dispatchMap) || {}) }, out = {};
  for (const ds of dispatchSites(dispatch)) {
    const m = manual[ds.key];
    const how = suggest && suggest[ds.key] === m && !((doc.settings && doc.settings.dispatchMap) || {})[ds.key] ? 'suggest' : 'manual';
    if (m === IGNORE) out[ds.key] = { id: IGNORE, how };
    else if (m && doc.sites.some(s => s.id === m)) out[ds.key] = { id: m, how };
    else { const a = autoMatch(ds, doc.sites); out[ds.key] = a ? { id: a.id, how: 'auto' } : ds.code === '外' ? { id: IGNORE, how: 'auto' } : { id: null, how: 'none' }; }
  }
  return out;
}

// 予定（その日の人数）。日別の期間は日別（まだ割り振っていない月は表示用に割り振り）、それより前・先は月の値×稼働日
export function planOn(doc, site, date) {
  const ym = date.slice(0, 7), i = Number(date.slice(8)) - 1;
  if (L.inWindow(doc, ym)) return Number(L.dailyOf(doc, site, ym)[i]) || 0;
  const v = (site.monthly && site.monthly[ym]) || 0;
  return v && L.siteDay(doc, site, date).work ? v : 0;
}

// 1か月の予実。dates＝手配のある日（その月）。trade＝doko/tobi
export function compareMonth(planDoc, mapDoc, dispatch, ym, trade, opt = {}) {
  const map = resolveMap(mapDoc, dispatch, opt.suggest);
  const dates = dispatchDates(dispatch).filter(d => d.startsWith(ym)), has = new Set(dates);
  const all = L.datesOfMonth(ym);
  const act = {}, unmatched = {};
  for (const d of dates) for (const st of dispatch[d].sites) {
    const t = tradeOfSub(st.sub); if (t !== trade) continue;
    const k = keyOf(st.name, t), m = map[k], n = countOf(st);
    if (!m || m.id === IGNORE) continue;
    if (!m.id) { const u = unmatched[k] || (unmatched[k] = { key: k, name: st.name, n: 0, days: 0 }); u.n += n; u.days++; continue; }
    (act[m.id] || (act[m.id] = {}))[d] = ((act[m.id] || {})[d] || 0) + n;
  }
  const sites = planDoc.sites.filter(s => s.trade === trade);
  const rows = [];
  for (const s of sites) {
    const a = act[s.id] || {};
    const cells = all.map(d => {
      if (!has.has(d)) return { date: d, none: true, p: planOn(planDoc, s, d) };
      const p = planOn(planDoc, s, d), x = a[d] || 0; return { date: d, p, a: x, d: x - p };
    });
    const on = cells.filter(c => !c.none), plan = on.reduce((t, c) => t + c.p, 0), actual = on.reduce((t, c) => t + c.a, 0);
    if (!plan && !actual) continue;
    if (!opt.includeDone && L.isDone(s) && !actual) continue;
    const abs = on.reduce((t, c) => t + Math.abs(c.d), 0);
    rows.push({ id: s.id, name: s.name, category: s.category, done: L.isDone(s), cells, plan, actual, diff: actual - plan, abs, changed: abs > 0.005 });
  }
  const catIdx = c => (c === '改修' ? 1 : 0);
  rows.sort((x, y) => catIdx(x.category) - catIdx(y.category) || Math.abs(y.diff) - Math.abs(x.diff) || y.plan - x.plan);
  const totals = all.map((d, i) => {
    if (!has.has(d)) return { date: d, none: true };
    const p = rows.reduce((t, r) => t + r.cells[i].p, 0), a = rows.reduce((t, r) => t + r.cells[i].a, 0);
    return { date: d, p, a, d: a - p };
  });
  const plan = rows.reduce((t, r) => t + r.plan, 0), actual = rows.reduce((t, r) => t + r.actual, 0), abs = rows.reduce((t, r) => t + r.abs, 0);
  const um = Object.values(unmatched).sort((a, b) => b.n - a.n);
  return { ym, trade, dates, rows, totals, plan, actual, diff: actual - plan, abs, ratio: plan ? actual / plan : null, err: plan ? abs / plan : null, unmatched: um, unmatchedN: um.reduce((t, u) => t + u.n, 0) };
}
// 手配のある月
export const dispatchMonths = dispatch => [...new Set(dispatchDates(dispatch).map(d => d.slice(0, 7)))];
// 月ごとのまとめ（その職種、手配のある月だけ）
export function monthlySummary(planDocOf, mapDoc, dispatch, trade, opt) {
  return dispatchMonths(dispatch).map(ym => { const c = compareMonth(planDocOf(ym), mapDoc, dispatch, ym, trade, opt); return { ym, days: c.dates.length, plan: c.plan, actual: c.actual, diff: c.diff, ratio: c.ratio, err: c.err, unmatchedN: c.unmatchedN }; });
}
export const pct = v => (v == null ? '—' : Math.round(v * 100) + '%');

// 体験用：山積みの予定から、ばらつきを付けた架空の手配表を作る（決まった乱数・保存しない）
export function demoDispatch(doc, nowStr) {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out = {}, end = nowStr, startYm = L.addMonths(nowStr.slice(0, 7), -2);
  const dates = []; for (let ym = startYm; ym <= end.slice(0, 7); ym = L.addMonths(ym, 1)) for (const d of L.datesOfMonth(ym)) if (d < end) dates.push(d);
  let wid = 0;
  for (const d of dates) {
    const sites = [];
    for (const s of doc.sites) {
      if (L.isDone(s)) continue;
      const p = planOn(doc, s, d); if (!p && rnd() > 0.02) continue;
      const r = rnd(), n = Math.max(0, Math.round(p + (r < 0.15 ? -2 : r < 0.35 ? -1 : r < 0.8 ? 0 : r < 0.93 ? 1 : 2) + (p ? 0 : 1)));
      if (!n) continue;
      const nm = Number(String(s.id).replace(/\D/g, '')) % 3 ? s.name : `（仮称）${s.name}`; // 名前の書き方がちがう例
      sites.push({ name: nm, dept: L.divisionOf(s) === '2' ? '工事二部' : '工事一部', sub: s.trade === 'tobi' ? '鳶工' : '土工', ids: Array.from({ length: n }, () => 'w' + (++wid)) });
    }
    if (L.companyDay(doc, d).work || sites.length) sites.push({ name: '体験・応援現場X', dept: '工事一部', sub: '土工', ids: ['w' + (++wid)] });
    if (sites.length) out[d] = { sites };
  }
  return out;
}
