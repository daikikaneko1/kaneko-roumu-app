// 予実のグラフ（SVG だけ・外部ライブラリなし）。人数だけ（金額なし）
// 実績（手配の人数）＝職種の色の棒、予定（山積み）＝濃い灰色の線。軸は1本（人）。土工と鳶工は足さない
import { TRADE_COLOR } from './site-chart.js';
const PLAN = '#3d4451', NONE = '#eef0f3';
const f1 = v => { const r = Math.round(v * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); };
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; }
const sign = d => (Math.abs(d) < 0.05 ? '±0' : (d > 0 ? '+' : '−') + f1(Math.abs(d)));
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const dowOf = s => new Date(s + 'T00:00:00Z').getUTCDay();
// 上が丸い棒（下は基線にそろえて角）
const bar = (x, y, w, h, r, fill) => { if (h <= 0) return ''; r = Math.min(r, w / 2, h); return `<path d="M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z" style="fill:${fill};stroke:none"/>`; };
function axes(W, H, pl, pr, pt, pb, max, unit) {
  let g = ''; const Y = v => pt + (H - pt - pb) * (1 - v / max);
  for (let k = 0; k <= 4; k++) { const v = max * k / 4; g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e3e7ee"/><text x="${pl - 5}" y="${Y(v) + 4}" font-size="11" text-anchor="end" fill="#777">${f1(v)}</text>`; }
  return g + `<text x="${pl - 5}" y="${pt - 10}" font-size="11" text-anchor="end" fill="#777">${unit}</text>`;
}

// 日ごと：days＝[{ date, p, a, none }]（none＝手配表なしの日）。act＝タップ時の data-a の頭（例 'yjcell|__tot'）
export function yjDaySvg(days, { trade, avail = 360, act = '', today = '' } = {}) {
  const col = TRADE_COLOR[trade], n = days.length, pl = 36, pr = 8, pt = 22, pb = 30, H = avail >= 860 ? 250 : 210;
  const bw = Math.max((avail - pl - pr) / n, 12), W = Math.round(pl + pr + bw * n);
  const max = niceMax(Math.max(1, ...days.map(d => Math.max(d.p || 0, d.none ? 0 : d.a || 0))) * 1.1);
  const Y = v => pt + (H - pt - pb) * (1 - v / max), X = i => pl + bw * i;
  let g = `<svg class="chart yjc" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="日ごとの予定と実績" style="width:${W}px;max-width:none">`;
  days.forEach((d, i) => { if (d.none) g += `<rect x="${X(i)}" y="${pt}" width="${bw}" height="${H - pt - pb}" fill="${NONE}"/>`; });
  g += axes(W, H, pl, pr, pt, pb, max, '人');
  days.forEach((d, i) => { if (!d.none && d.a > 0) g += bar(X(i) + bw * 0.18, Y(d.a), bw * 0.64, Y(0) - Y(d.a), 3, col); });
  // 予定：階段の線（日の幅いっぱい）
  let path = ''; days.forEach((d, i) => { const y = Y(d.p || 0); path += `${i ? 'L' : 'M'}${X(i)},${y}H${X(i) + bw}`; });
  g += `<path d="${path}" style="fill:none;stroke:#fff;stroke-width:4"/><path d="${path}" style="fill:none;stroke:${PLAN};stroke-width:2"/>`;
  days.forEach((d, i) => {
    const day = Number(d.date.slice(8)), w = dowOf(d.date);
    if (bw >= 18 || day === 1 || day % 5 === 0) g += `<text x="${X(i) + bw / 2}" y="${H - pb + 13}" font-size="10" text-anchor="middle" fill="${w === 0 ? '#c62828' : w === 6 ? '#1565c0' : '#666'}">${day}</text>`;
    if (bw >= 18) g += `<text x="${X(i) + bw / 2}" y="${H - pb + 25}" font-size="9" text-anchor="middle" fill="#999">${WD[w]}</text>`;
    if (d.date === today) g += `<line x1="${X(i) + bw / 2}" x2="${X(i) + bw / 2}" y1="${pt}" y2="${H - pb}" stroke="#c62828" stroke-width="1" stroke-dasharray="3 2"/>`;
  });
  // タップ・ホバー用（日の幅いっぱい・透明）
  days.forEach((d, i) => {
    const tip = d.none ? `${d.date.slice(5).replace('-', '/')} 手配表なし（予定 ${f1(d.p || 0)}人）` : `${d.date.slice(5).replace('-', '/')} 予定 ${f1(d.p || 0)}人 → 実績 ${d.a}人（${sign(d.a - (d.p || 0))}）`;
    g += `<rect x="${X(i)}" y="0" width="${bw}" height="${H}" fill="#000" fill-opacity="0"${!d.none && act ? ` data-a="${act}|${d.date}" style="cursor:pointer"` : ''}><title>${tip}</title></rect>`;
  });
  return g + '</svg>';
}

// 月ごと：months＝[{ ym, plan, actual, ratio }]（人工）。実績＝棒、予定＝横線＋点、棒の上に予実比
export function yjMonthSvg(months, { trade, avail = 360 } = {}) {
  const col = TRADE_COLOR[trade], n = months.length, pl = 44, pr = 8, pt = 34, pb = 26, H = 220;
  const bw = Math.min(90, Math.max((avail - pl - pr) / Math.max(n, 1), 44)), W = Math.round(pl + pr + bw * n);
  const max = niceMax(Math.max(1, ...months.map(m => Math.max(m.plan, m.actual))) * 1.1);
  const Y = v => pt + (H - pt - pb) * (1 - v / max), X = i => pl + bw * i;
  let g = `<svg class="chart yjc" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="月ごとの予定と実績（人工）" style="width:${W}px;max-width:none">` + axes(W, H, pl, pr, pt, pb, max, '人工');
  months.forEach((m, i) => {
    const x = X(i) + bw * 0.22, w = bw * 0.56;
    g += bar(x, Y(m.actual), w, Y(0) - Y(m.actual), 4, col);
    g += `<line x1="${X(i) + bw * 0.12}" x2="${X(i) + bw * 0.88}" y1="${Y(m.plan)}" y2="${Y(m.plan)}" stroke="#fff" stroke-width="5"/><line x1="${X(i) + bw * 0.12}" x2="${X(i) + bw * 0.88}" y1="${Y(m.plan)}" y2="${Y(m.plan)}" stroke="${PLAN}" stroke-width="2.5"/>`;
    const top = Math.min(Y(m.actual), Y(m.plan));
    g += `<text x="${X(i) + bw / 2}" y="${top - 6}" font-size="12" font-weight="700" text-anchor="middle" fill="#222">${m.ratio == null ? '—' : Math.round(m.ratio * 100) + '%'}</text>`;
    g += `<text x="${X(i) + bw / 2}" y="${H - pb + 15}" font-size="11" text-anchor="middle" fill="#555">${Number(m.ym.slice(5))}月</text>`;
    g += `<rect x="${X(i)}" y="0" width="${bw}" height="${H}" fill="#000" fill-opacity="0"><title>${m.ym.replace('-', '年')}月 予定 ${Math.round(m.plan)}人工 → 実績 ${m.actual}人工</title></rect>`;
  });
  return g + '</svg>';
}
export const yjLegend = trade => `<div class="legend yjleg"><span><i style="background:${TRADE_COLOR[trade]}"></i>実績（手配の人数）</span><span><i class="ln"></i>予定（山積み）</span><span><i style="background:${NONE};border:1px solid #d5d9e0"></i>手配表なし</span></div>`;
