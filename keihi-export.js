// 経理に渡す Excel を組む：元の「経費精算集計表」と同じ形（年間サマリー＋4月〜翌3月の月集計。3月決算）＋明細（根拠リンク）＋傾向コメント
import * as K from './keihi-core.js';
import { ST } from './keihi-xlsx.js';

export const DISCLAIMER = '※ 本表は経費精算の補助資料です（集計と確認のため）。領収書・請求書などの証憑の正式な保存（電子帳簿保存法）は、経理・会計システム側で行ってください。リンク先の PDF はメールから自動で作った写しです。';
const SRC = { gmail: 'Gmail自動', excel: 'Excel取込', manual: '手入力' };
const q = s => String(s).replace(/"/g, '""');
const link = (url, label) => url ? { f: `HYPERLINK("${q(url)}","${q(label)}")`, v: label, s: ST.link } : '';
const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const content = e => [e.vendor, e.memo].map(s => K.norm(s)).filter(Boolean).join(' ／ ');
const peopleText = e => [Number(e.people) > 0 ? `${e.people}名` : '', K.norm(e.party)].filter(Boolean).join('・');

function monthSheet(list, year, m, submitter) {
  const rows = [], subRef = {};
  rows.push([{ v: `経費精算集計表　${m}月`, s: ST.title }]);
  rows.push([{ v: '提出者', s: ST.bold }, `${submitter}　${K.fyCalYear(year, m)}年${m}月`, '', '月末締め・翌月精算']);
  rows.push(['No.', '勘定科目', '支払先・内容', '金額（円）', '日付', '人数・相手', '根拠（PDF）', '根拠（メール）', '入力元'].map(v => ({ v, s: ST.head })));
  const subRows = [];
  for (const c of K.CATS) {
    const es = K.entriesOf(list, year, m).filter(e => e.cat === c.name);
    const secIdx = rows.length; rows.push(null);
    const first = rows.length + 1;
    es.forEach((e, i) => rows.push([i + 1, c.name, { v: content(e), s: ST.wrap }, { v: Math.round(e.amount), s: ST.num }, { v: e.dateUnknown ? '日付不明' : md(e.date), s: ST.date }, peopleText(e),
      link(e.receipt && e.receipt.pdfUrl, 'PDF'), link(e.receipt && e.receipt.mailUrl, 'メール'), SRC[e.src] || '手入力']));
    for (let i = 0; i < 2; i++) rows.push([es.length + i + 1, c.name, '', { v: null, s: ST.num }]); // 経理が書き足せる空き行
    const last = rows.length, sub = last + 1, total = es.reduce((t, e) => t + Math.round(e.amount), 0);
    rows.push([{ v: `${c.name}　小計`, s: ST.sub }, { v: '', s: ST.sub }, { v: '', s: ST.sub }, { f: `SUM(D${first}:D${last})`, v: total, s: ST.sub }]);
    rows[secIdx] = [{ v: `◆ ${c.name}　${c.desc}`, s: ST.sec }, { v: '', s: ST.sec }, { v: '', s: ST.sec }, { f: `D${sub}`, v: total, s: ST.secNum }];
    rows.push([]); subRef[c.name] = { row: sub, v: total }; subRows.push(sub);
  }
  const all = Object.values(subRef).reduce((t, x) => t + x.v, 0);
  rows.push([{ v: '合　　計', s: ST.total }, { v: '', s: ST.total }, { v: '', s: ST.total }, { f: subRows.map(r => 'D' + r).join('+'), v: all, s: ST.total }]);
  rows.push([{ v: DISCLAIMER, s: ST.note }]);
  return { sheet: { name: `${m}月集計`, rows, cols: [6, 12, 44, 13, 9, 18, 10, 10, 10], merges: [`A${rows.length}:I${rows.length}`], freeze: 3 }, subRef };
}

export function buildWorkbook(list, year, { submitter = '金子大企', sales = 0, today = '' } = {}) {
  const months = K.FY_MONTHS.map(m => monthSheet(list, year, m, submitter));
  const s = K.yearSummary(list, year), comments = K.trendComments(list, year, { today, sales });
  // 年間サマリー（各月シートの小計を参照する式。経理が月シートを直せば自動で合う）
  const R = [];
  R.push([{ v: `年間経費サマリー＆分析　${submitter}`, s: ST.title }]);
  R.push([`${year}年度（${year}年4月〜${year + 1}年3月）　各月シートを直すと自動で再計算されます`]);
  R.push(['勘定科目', ...K.FY_MONTHS.map(m => `${m}月`), '年度計', '構成比'].map(v => ({ v, s: ST.head })));
  const top = 4, bottom = top + K.CATS.length - 1, totRow = bottom + 1;
  K.CATS.forEach((c, ci) => {
    const r = top + ci, row = s.rows[ci];
    R.push([{ v: c.name, s: ST.bold }, ...months.map((mo, i) => ({ f: `'${K.FY_MONTHS[i]}月集計'!D${mo.subRef[c.name].row}`, v: row.m[i], s: ST.num })),
      { f: `SUM(B${r}:M${r})`, v: row.total, s: ST.sub }, { f: `IF($N$${totRow}=0,0,N${r}/$N$${totRow})`, v: row.share, s: ST.pct }]);
  });
  const col = i => String.fromCharCode(66 + i);
  R.push([{ v: '合　　計', s: ST.total }, ...Array.from({ length: 12 }, (_, i) => ({ f: `SUM(${col(i)}${top}:${col(i)}${bottom})`, v: s.months[i], s: ST.total })),
    { f: `SUM(N${top}:N${bottom})`, v: s.total, s: ST.total }, { v: s.total ? 1 : 0, s: ST.pct }]);
  R.push([]);
  R.push(['KPI', '月平均', '支出最大月', '支出最小月', '明細の件数'].map(v => ({ v, s: ST.head })));
  R.push([{ v: '合計経費', s: ST.bold }, { v: s.avg, s: ST.num }, s.maxMonth ? `${s.maxMonth}月` : '', s.minMonth ? `${s.minMonth}月` : '', { v: list.filter(e => K.fyOf(e.date) === year).length, s: ST.num }]);
  if (sales > 0) R.push([{ v: '売上に対する経費率', s: ST.bold }, { f: `N${totRow}/${sales}`, v: s.total / sales, s: ST.pct }, `売上 ${sales.toLocaleString('ja-JP')}円`]);
  R.push([]);
  R.push([{ v: '▶ 傾向コメント（数字から自動で作成。判断は経理と相談）', s: ST.bold }]);
  const cStart = R.length + 1;
  for (const c of comments) R.push([{ v: (c.level === 'warn' ? '⚠ ' : c.level === 'good' ? '✓ ' : '・') + c.text, s: c.level === 'warn' ? ST.warn : ST.wrap }]);
  const merges = comments.map((_, i) => `A${cStart + i}:O${cStart + i}`);
  R.push([]); R.push([{ v: DISCLAIMER, s: ST.note }]); merges.push(`A${R.length}:O${R.length}`);
  const summary = { name: '年間サマリー', rows: R, cols: [16, ...Array(12).fill(11), 13, 9], merges, freeze: 3, landscape: true };

  // 明細（全件・根拠リンク付き）
  const D = [['No.', '日付', '月', '費目', '支払先', '内容', '金額（円）', '人数', '相手', '1人あたり', '入力元', '注文番号', '根拠（PDF）', '根拠（メール）', '写真'].map(v => ({ v, s: ST.head }))];
  K.entriesOf(list, year).forEach((e, i) => {
    const per = Number(e.people) > 0 ? Math.round(e.amount / e.people) : null;
    D.push([i + 1, e.dateUnknown ? `${K.monthOf(e.date)}月（日付不明）` : e.date, K.monthOf(e.date), e.cat, e.vendor || '', e.memo || '', { v: Math.round(e.amount), s: ST.num }, Number(e.people) > 0 ? Number(e.people) : '', e.party || '',
      per ? { v: per, s: ST.num } : '', SRC[e.src] || '手入力', (e.receipt && e.receipt.orderNo) || '', link(e.receipt && e.receipt.pdfUrl, 'PDF'), link(e.receipt && e.receipt.mailUrl, 'メール'), e.photo ? 'アプリに保存' : '']);
  });
  D.push([]); D.push([{ v: DISCLAIMER, s: ST.note }]);
  const detail = { name: '明細', rows: D, cols: [6, 12, 5, 12, 26, 30, 12, 6, 16, 10, 10, 14, 10, 10, 10], merges: [`A${D.length}:O${D.length}`], freeze: 1, landscape: true };

  const C = [[{ v: `${year}年度　傾向コメント`, s: ST.title }], ['区分', 'コメント'].map(v => ({ v, s: ST.head }))];
  for (const c of comments) C.push([{ warn: '注意', good: 'よい点', info: '傾向' }[c.level] || '傾向', { v: c.text, s: c.level === 'warn' ? ST.warn : ST.wrap }]);
  C.push([]); C.push([{ v: DISCLAIMER, s: ST.note }]);
  const cm = { name: '傾向コメント', rows: C, cols: [8, 100], merges: [`A${C.length}:B${C.length}`] };

  return [summary, ...months.map(m => m.sheet), detail, cm];
}
export const fileName = (year, today) => `経費精算集計表_${year}年度_${today.replace(/-/g, '')}.xlsx`;
