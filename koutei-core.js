// 工程山積み（マスター工程表 → 鳶・土工の月別 山積み・請求予定、実施との比較）。画面に依存しない計算だけ。
// 工程表PDFの読み取り結果（koutei-pdf.js）→ 工程の棒 → 当てはめ（職種・区分・班人数・人がいる割合）→ 月別の日数・人工・金額。

export const TRADES = { tobi: '鳶', doko: '土工' };
export const KUBUN = {
  tobi: ['躯体工事', '躯体仮設', '鉄骨仮設', '供用仮設'],
  doko: ['躯体工事', '金属工事（Wメッシュ）', '仮設工事'],
};
// 単価（円/人工）の初期値。見本の「請求山積計画・実施対照表」の単価。現場ごとに直せる
export const DEFAULT_PRICES = {
  'tobi|躯体工事': 43500, 'tobi|躯体仮設': 43500, 'tobi|鉄骨仮設': 43500, 'tobi|供用仮設': 40000,
  'doko|躯体工事': 35000, 'doko|金属工事（Wメッシュ）': 35000, 'doko|仮設工事': 31000,
};
export const DEFAULT_RATE = 0.62; // 稼働率（大成の工程表の工程条件：休日・天候不良を除く）

// ---------- 日付 ----------
const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parseD = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d || 1)); };
export const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m は 1〜12
export const ymOf = s => String(s).slice(0, 7);
export function monthsBetween(a, b) { // 'YYYY-MM' の並び（両端含む）
  const out = []; let [y, m] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number);
  while (y < y2 || (y === y2 && m <= m2)) { out.push(`${y}-${pad(m)}`); if (++m > 12) { y++; m = 1; } }
  return out;
}
const DAY = 86400e3;
export function overlapDays(start, end, ym) { // 工程 start〜end（含む）が その月にかかる暦日
  const [y, m] = ym.split('-').map(Number), ms = Date.UTC(y, m - 1, 1), me = Date.UTC(y, m - 1, dim(y, m));
  const s = Math.max(parseD(start).getTime(), ms), e = Math.min(parseD(end).getTime(), me);
  return e < s ? 0 : Math.round((e - s) / DAY) + 1;
}
const nf = s => String(s ?? '').normalize('NFKC');

// ---------- 工程表PDF → 棒 ----------
const isGray = c => !c || /^#([0-9a-f]{2})\1\1$/i.test(c);
// 月の見出し（「5月」「１１月」）と年（「2026年」）から、横位置 → 日付 の物差しを作る
export function buildAxis(words) {
  const ms = words.map(w => ({ ...w, m: /^(\d{1,2})月$/.exec(nf(w.str)) })).filter(w => w.m && +w.m[1] >= 1 && +w.m[1] <= 12);
  if (ms.length < 4) return null;
  // いちばん月の見出しが多い行
  const rows = {}; for (const w of ms) { const k = Math.round(w.top / 3); (rows[k] = rows[k] || []).push(w); }
  const row = Object.values(rows).sort((a, b) => b.length - a.length)[0].sort((a, b) => a.x0 - b.x0);
  if (row.length < 4) return null;
  const years = words.map(w => ({ ...w, y: /(20\d\d)\s*年/.exec(nf(w.str)) })).filter(w => w.y && w.bottom <= row[0].top + 2).sort((a, b) => a.x0 - b.x0);
  let y = years.length ? +years[0].y[1] : new Date().getFullYear(), prev = 0;
  const cols = row.map(w => {
    const m = +w.m[1], yl = years.filter(t => t.x0 <= w.x0 + 2).pop();
    if (yl && (prev === 0 || m < prev)) y = +yl.y[1]; else if (prev && m < prev) y++;
    prev = m; return { ym: `${y}-${pad(m)}`, c: (w.x0 + w.x1) / 2 };
  });
  // 月の境目：見出しの下に日の目盛り（「1」「10」「20」…）があれば「1」の位置、無ければとなりの見出しの中点
  const step = (cols[cols.length - 1].c - cols[0].c) / Math.max(1, cols.length - 1);
  let edges = cols.map((c, i) => i === 0 ? c.c - (cols[1].c - c.c) / 2 : (cols[i - 1].c + c.c) / 2);
  edges.push(cols[cols.length - 1].c + step / 2);
  const ones = words.filter(w => nf(w.str) === '1' && w.top > row[0].top && w.top < row[0].bottom + 30);
  const tr = {}; for (const w of ones) { const k = Math.round(w.top); (tr[k] = tr[k] || []).push(w); }
  const tick = Object.values(tr).sort((a, b) => b.length - a.length)[0];
  if (tick && tick.length >= cols.length - 1) {
    const t = edges.slice(0, cols.length).map((e, i) => { const h = tick.find(w => w.x0 >= e - step * 0.3 && w.x0 < e + step * 0.5); return h ? h.x0 : null; });
    if (t.filter(v => v != null).length >= cols.length - 1) {
      edges = t.map((v, i) => v ?? edges[i]);
      edges.push(edges[edges.length - 1] + step);
    }
  }
  return { months: cols.map(c => c.ym), edges, headerBottom: Math.max(...row.map(w => w.bottom)) };
}
export function xToDate(axis, x, isEnd = false) {
  const { months, edges } = axis; let i = edges.findIndex((e, k) => k < months.length && (isEnd ? x > e && x <= edges[k + 1] : x >= e && x < edges[k + 1]));
  if (i < 0) i = x < edges[0] ? 0 : months.length - 1;
  const [y, m] = months[i].split('-').map(Number), n = dim(y, m);
  const f = Math.max(0, Math.min(1, (x - edges[i]) / (edges[i + 1] - edges[i])));
  let d = isEnd ? Math.ceil(f * n) : Math.floor(f * n) + 1; d = Math.max(1, Math.min(n, d));
  return `${y}-${pad(m)}-${pad(d)}`;
}
// 1ページ分 → { axis, bars:[{ id, name, start, end, section, color }] }
export function parseSchedulePage(page) {
  const axis = buildAxis(page.words); if (!axis) return null;
  const left = axis.edges[0];
  const bars = page.rects.filter(r => !isGray(r.color) && r.bottom - r.top > 2 && r.bottom - r.top < 8 && r.x1 - r.x0 > 4 && r.top > axis.headerBottom + 8 && r.x1 > left);
  const secs = page.words.filter(w => /^[■□◆●]/.test(nf(w.str)) && w.x1 < left + 5).sort((a, b) => a.top - b.top);
  const labels = page.words.filter(w => w.top > axis.headerBottom + 4 && !/^[▼▲■□]/.test(w.str) && !/^\d{1,2}\/(\d{1,2}|末|中|初|上|下)/.test(nf(w.str)) && w.size < 6.5);
  const out = [], seen = new Set();
  for (const b of bars.sort((a, c) => a.top - c.top || a.x0 - c.x0)) {
    const key = [Math.round(b.top), Math.round(b.x0), Math.round(b.x1)].join(); if (seen.has(key)) continue; seen.add(key);
    const cand = labels.filter(w => w.bottom > b.top - 10 && w.bottom < b.top + 1.5 && w.x0 > b.x0 - 45 && w.x0 < b.x1);
    cand.sort((p, q) => Math.abs(p.x0 - b.x0) - Math.abs(q.x0 - b.x0));
    let name = cand.length ? cand[0].str : '';
    // 同じ行で続きの文字（「120t」「ｸﾛｰﾗｰ…」のように分かれた）をつなぐ
    if (cand.length) {
      const row = labels.filter(w => Math.abs(w.top - cand[0].top) < 1.5 && w.x0 > cand[0].x0).sort((p, q) => p.x0 - q.x0);
      let last = cand[0];
      for (const w of row) { if (w.x0 - last.x1 > 6) break; name += (w.x0 - last.x1 > 1 ? ' ' : '') + w.str; last = w; }
    }
    const sec = secs.filter(w => w.top <= b.top + 2).pop();
    out.push({ id: 'b' + (out.length + 1), name: nf(name).trim() || '（名前なし）', start: xToDate(axis, b.x0), end: xToDate(axis, b.x1, true), section: sec ? nf(sec.str).replace(/^[■□◆●]\s*/, '') : '', color: b.color });
  }
  return { axis, bars: out };
}
// 全ページから、工程表らしいページ（月の見出しがあって棒がいちばん多い）を選ぶ
export function parseSchedule(pages) {
  let best = null;
  pages.forEach((p, i) => { if (!p) return; const r = parseSchedulePage(p); if (r && (!best || r.bars.length > best.bars.length)) best = { ...r, page: i + 1 }; });
  if (!best) return null;
  const title = (pages[best.page - 1].words.filter(w => w.size > 10).sort((a, b) => a.top - b.top || a.x0 - b.x0).map(w => w.str).join(' ').match(/[^【】]+/) || [''])[0].trim();
  return { ...best, title };
}

// ---------- 当てはめ（工程名 → 職種・区分・班人数・人がいる割合） ----------
// rate＝工程の期間のうち人がいる割合（打設は打設日だけ、など）。上から順に最初に合ったものを使う。
// 1本の工程に複数の当てはめ（鳶の躯体＋土工の打設など）を付けられる。
export const RULES = [
  { re: /節[（(]|^\d節/, a: [] }, // 鉄骨の節は建方と重なるので入れない
  { re: /クレーン|ｸﾚｰﾝ|発注|調査|検査/, a: [] }, // 重機本体・発注・調査・検査は鳶土工の人工にしない
  { re: /外部足場(組立|解体)/, a: [['tobi', '躯体仮設', 6, 1]] },
  { re: /内部足場(組立|解体)|足場(組立|解体)/, a: [['tobi', '躯体仮設', 4, 1]] },
  { re: /建方準備|鉄骨建方(?!合番)/, a: [['tobi', '鉄骨仮設', 4, 1]] },
  { re: /本締め|デッキ敷/, a: [['tobi', '鉄骨仮設', 2, 0.5]] },
  { re: /仮設事務所|仮囲い|場内整備/, a: [['tobi', '供用仮設', 4, 1]] },
  { re: /ｷｭｰﾋﾞｸﾙ|キュービクル/, a: [['tobi', '供用仮設', 2, 1]] },
  { re: /工事用(ELV|ＥＬＶ|EV|エレベータ)/i, a: [['tobi', '供用仮設', 2, 0.1]] },
  { re: /設備|防水|押え/, a: [] },
  { re: /基礎躯体|1F床躯体|１F床躯体|地下.*躯体/, a: [['tobi', '躯体工事', 5, 1], ['doko', '躯体工事', 8, 0.2]] },
  { re: /床躯体|腰壁躯体|立上り躯体|壁躯体|躯体工事/, a: [['tobi', '躯体工事', 5, 1], ['doko', '躯体工事', 7, 0.15]] },
  { re: /杭打設|杭工事|既製杭/, a: [['doko', '躯体工事', 3, 1]] },
  { re: /掘削|床付|レベルコン/, a: [['doko', '躯体工事', 6, 1]] },
  { re: /埋戻/, a: [['doko', '躯体工事', 4, 1]] },
  { re: /地中障害/, a: [['doko', '躯体工事', 3, 1]] },
  { re: /外構/, a: [['doko', '躯体工事', 4, 0.6]] },
];
const SKIP_SECTION = /解体|別途|委託|CAB/;
export function suggestAlloc(bar) {
  const n = nf(bar.name);
  if (SKIP_SECTION.test(nf(bar.section || ''))) return [];
  const r = RULES.find(r => r.re.test(n)); if (!r) return [];
  const al = r.a.map(([trade, kubun, crew, rate]) => ({ trade, kubun, crew, rate }));
  if (/1F床|１F床|土間/.test(n)) al.push({ trade: 'doko', kubun: '金属工事（Wメッシュ）', crew: 3, rate: 0.3 });
  return al;
}
// 工程表に出てこない常駐ぶん（工期いっぱい）
export function standingBars(start, end) {
  return [
    { id: 'st1', name: '場内清掃・片付け（常駐・工程表にない）', start, end, section: '常駐', color: '#c8c8c8', alloc: [{ trade: 'doko', kubun: '仮設工事', crew: 2, rate: 0.6 }] },
    { id: 'st2', name: '供用仮設の維持・盛替え（常駐・工程表にない）', start, end, section: '常駐', color: '#c8c8c8', alloc: [{ trade: 'tobi', kubun: '供用仮設', crew: 2, rate: 0.5 }] },
  ];
}
// 読み取り結果 → 現場の山積み（保存する形）
export function planFromSchedule(parsed, { name = '', rate = DEFAULT_RATE } = {}) {
  const bars = parsed.bars.map(b => ({ ...b, alloc: suggestAlloc(b) }));
  const used = bars.filter(b => b.alloc.length && b.end >= b.start);
  const start = used.length ? used.map(b => b.start).sort()[0] : parsed.axis.months[0] + '-01';
  const end = used.length ? used.map(b => b.end).sort().pop() : parsed.axis.months.at(-1) + '-28';
  return {
    name: name || String(parsed.title || '').replace(/\s*全体工程表?\s*$/, '').trim() || '新しい現場', source: { title: parsed.title || '', page: parsed.page, readAt: new Date().toISOString() },
    rate, prices: { ...DEFAULT_PRICES }, bars: [...bars, ...standingBars(start, end)], dispatchNames: [], actual: {},
  };
}

// ---------- 計算 ----------
const r1 = v => Math.round(v * 10) / 10;
export function planMonths(plan) {
  const used = (plan.bars || []).filter(b => (b.alloc || []).length && b.start && b.end);
  if (!used.length) return [];
  return monthsBetween(ymOf(used.map(b => b.start).sort()[0]), ymOf(used.map(b => b.end).sort().pop()));
}
export function workDays(ym, rate) { const [y, m] = ym.split('-').map(Number); return Math.round(dim(y, m) * rate); }
// 工程1本の当てはめ1つ → 月別 { 日数, 人工 }
export function allocMonth(bar, al, ym, rate) {
  const days = r1(overlapDays(bar.start, bar.end, ym) * rate * (Number(al.rate) || 0));
  return { days, man: r1(days * (Number(al.crew) || 0)) };
}
// → { months, rows: { 'tobi|躯体工事': { days:{ym}, man:{ym}, crew:{ym}, amt:{ym}, cum:{ym}, price } }, total: { tobi: { man, amt, cum }, doko } }
export function compute(plan) {
  const months = planMonths(plan), rate = Number(plan.rate) || DEFAULT_RATE, rows = {}, total = {};
  for (const t of Object.keys(KUBUN)) {
    total[t] = { man: {}, amt: {}, cum: {}, act: {}, actAmt: {}, actCum: {} };
    for (const k of KUBUN[t]) {
      const key = `${t}|${k}`, price = Number((plan.prices || {})[key] ?? DEFAULT_PRICES[key]) || 0;
      rows[key] = { trade: t, kubun: k, price, days: {}, man: {}, crew: {}, amt: {}, cum: {} };
    }
  }
  for (const ym of months) {
    for (const b of plan.bars || []) for (const al of b.alloc || []) {
      const row = rows[`${al.trade}|${al.kubun}`]; if (!row) continue;
      const v = allocMonth(b, al, ym, rate); if (!v.man && !v.days) continue;
      row.days[ym] = (row.days[ym] || 0) + v.days; row.man[ym] = (row.man[ym] || 0) + v.man;
    }
  }
  for (const row of Object.values(rows)) {
    let cum = 0;
    for (const ym of months) {
      const man = r1(row.man[ym] || 0); row.man[ym] = man;
      row.days[ym] = Math.min(r1(row.days[ym] || 0), workDays(ym, rate)); // 同じ区分が重なっても その月の稼働日まで
      row.crew[ym] = row.days[ym] ? r1(man / row.days[ym]) : 0;
      row.amt[ym] = Math.round(man * row.price); cum += row.amt[ym]; row.cum[ym] = cum;
      const T = total[row.trade]; T.man[ym] = r1((T.man[ym] || 0) + man); T.amt[ym] = (T.amt[ym] || 0) + row.amt[ym];
    }
  }
  for (const [t, T] of Object.entries(total)) {
    let c = 0, ca = 0;
    for (const ym of months) {
      c += T.amt[ym] || 0; T.cum[ym] = c;
      const a = ((plan.actual || {})[t] || {})[ym] || {};
      T.act[ym] = a.man == null || a.man === '' ? null : Number(a.man);
      T.actAmt[ym] = a.amt == null || a.amt === '' ? null : Number(a.amt);
      if (T.actAmt[ym] != null) ca += T.actAmt[ym]; T.actCum[ym] = ca;
    }
    T.sumMan = r1(months.reduce((s, ym) => s + (T.man[ym] || 0), 0)); T.sumAmt = months.reduce((s, ym) => s + (T.amt[ym] || 0), 0);
  }
  return { months, rows, total, rate };
}

// ---------- 実施人工（ポータル手配表の写し） ----------
// dispatch：{ 'YYYY-MM-DD': { sites: [{ name, sub, n }] } }、names：この現場に紐付けた手配表の現場名（職種ごと 'tobi|名前'）
export function dispatchActual(dispatch, keys) {
  const set = new Set(keys || []), out = { tobi: {}, doko: {} };
  for (const [d, v] of Object.entries(dispatch || {})) {
    if (!v || !Array.isArray(v.sites)) continue;
    for (const st of v.sites) {
      const s = String(st.sub || ''), t = /鳶|とび|トビ/.test(s) ? 'tobi' : /土/.test(s) ? 'doko' : null; if (!t) continue;
      if (!set.has(`${t}|${st.name}`)) continue;
      const n = Number.isFinite(Number(st.n)) && st.n !== '' && st.n != null ? Number(st.n) : (st.ids || []).length;
      const ym = d.slice(0, 7); out[t][ym] = (out[t][ym] || 0) + n;
    }
  }
  return out;
}
// 手配表の現場（職種×名前）の一覧
export function dispatchNames(dispatch) {
  const o = {};
  for (const v of Object.values(dispatch || {})) for (const st of (v && v.sites) || []) {
    const s = String(st.sub || ''), t = /鳶|とび|トビ/.test(s) ? 'tobi' : /土/.test(s) ? 'doko' : null; if (!t) continue;
    const k = `${t}|${st.name}`; o[k] = (o[k] || 0) + 1;
  }
  return Object.entries(o).map(([key, days]) => ({ key, trade: key.split('|')[0], name: key.slice(key.indexOf('|') + 1), days })).sort((a, b) => b.days - a.days);
}

// ---------- 保存データ（data/koutei/koutei.json）の変更 ----------
export function applyOps(base, ops) {
  const d = structuredClone(base || {}); d.schema = 'kaneko-koutei/1'; d.sites = d.sites || {};
  for (const o of ops) {
    if (o.t === 'site') d.sites[o.id] = { ...o.d, updatedAt: o.at };
    else if (o.t === 'del') delete d.sites[o.id];
  }
  return d;
}
