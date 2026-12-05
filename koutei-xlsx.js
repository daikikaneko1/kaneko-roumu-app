// 工程山積みの Excel（.xlsx）を作る。上に工程の棒（塗りつぶしのマス）、下に鳶・土工の 日数・班人数・人工・請求額・実施・差。
// 外部ライブラリなし（keihi-xlsx.js の zip を使う）。数字は Excel の式でつながる（単価・人工を直すと請求額・累計・差が変わる）。
import { zip, colName } from './keihi-xlsx.js';
import { TRADES, KUBUN, compute, overlapDays } from './koutei-core.js';

const x = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
// スタイル番号（cellXfs の並び）
export const S = { none: 0, title: 1, head: 2, num1: 3, yen: 4, txt: 5, tobi: 6, doko: 7, both: 8, other: 9, sec: 10, totY: 11, totN: 12, act: 13, actY: 14, note: 15, kb: 16, bold: 17 };
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="0.0;-0.0;&quot;&quot;"/><numFmt numFmtId="165" formatCode="#,##0;-#,##0;&quot;&quot;"/></numFmts>
<fonts count="5"><font><sz val="10"/><name val="游ゴシック"/></font><font><b/><sz val="14"/><name val="游ゴシック"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="游ゴシック"/></font><font><b/><sz val="10"/><name val="游ゴシック"/></font><font><sz val="9"/><color rgb="FF666666"/><name val="游ゴシック"/></font></fonts>
<fills count="12"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0072B2"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD55E00"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF7E57C2"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFBFBFBF"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDDEBF7"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD9D9D9"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFCE4D6"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="18">
<xf/>
<xf fontId="1" applyFont="1"/>
<xf fontId="2" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" borderId="1" applyNumberFormat="1" applyBorder="1"/>
<xf numFmtId="165" borderId="1" applyNumberFormat="1" applyBorder="1"/>
<xf borderId="1" applyBorder="1"/>
<xf fillId="3" borderId="1" applyFill="1" applyBorder="1"/>
<xf fillId="4" borderId="1" applyFill="1" applyBorder="1"/>
<xf fillId="5" borderId="1" applyFill="1" applyBorder="1"/>
<xf fillId="6" borderId="1" applyFill="1" applyBorder="1"/>
<xf fontId="3" fillId="7" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf fontId="3" numFmtId="165" fillId="8" borderId="1" applyFont="1" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf fontId="3" numFmtId="164" fillId="8" borderId="1" applyFont="1" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fillId="9" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" fillId="9" borderId="1" applyNumberFormat="1" applyFill="1" applyBorder="1"/>
<xf fontId="4" applyFont="1"/>
<xf fontId="3" fillId="10" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf fontId="3" borderId="1" applyFont="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
function cellXml(c, ref) {
  if (c == null || c === '') return '';
  const o = typeof c === 'object' ? c : { v: c }, s = o.s ? ` s="${o.s}"` : '';
  if (o.f) return `<c r="${ref}"${s}><f>${x(o.f)}</f>${typeof o.v === 'number' ? `<v>${o.v}</v>` : ''}</c>`;
  if (o.v == null || o.v === '') return s ? `<c r="${ref}"${s}/>` : '';
  if (typeof o.v === 'number' && isFinite(o.v)) return `<c r="${ref}"${s}><v>${o.v}</v></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${x(o.v)}</t></is></c>`;
}
function sheetXml(sh) {
  const cols = (sh.cols || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const rows = sh.rows.map((r, ri) => { const cs = (r || []).map((c, ci) => cellXml(c, colName(ci) + (ri + 1))).join(''); return cs ? `<row r="${ri + 1}">${cs}</row>` : ''; }).join('');
  const merges = (sh.merges || []).length ? `<mergeCells count="${sh.merges.length}">${sh.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
  const pane = sh.freeze ? `<sheetViews><sheetView workbookViewId="0" zoomScale="85"><pane xSplit="${sh.freeze[0]}" ySplit="${sh.freeze[1]}" topLeftCell="${colName(sh.freeze[0])}${sh.freeze[1] + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${pane}${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${rows}</sheetData>${merges}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}
async function book(sheets, title) {
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dc:creator>金子建設工業</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return zip(files);
}

const barStyle = b => { const t = new Set((b.alloc || []).map(a => a.trade)); return t.size > 1 ? S.both : t.has('tobi') ? S.tobi : t.has('doko') ? S.doko : S.other; };

// plan：現場の山積み、opts.actualMan：{ tobi: {ym: 人工}, doko } 手配表からの実施（無ければ plan.actual の手入力）
export async function planXlsx(plan, { actualMan = null, showAll = false } = {}) {
  const c = compute(plan), M = c.months, MC = 3, last = MC + M.length; // A 工程/職種, B 区分/開始, C 項目/終了/単価, D〜 月, 最後に合計
  const col = i => colName(MC + i), tot = colName(last);
  const rows = [], merges = [];
  rows.push([{ v: `請求山積計画・実施対照表　${plan.name || ''}`, s: S.title }]);
  rows.push([{ v: `元：${(plan.source && plan.source.title) || '手入力'}　稼働率 ${Math.round(c.rate * 100)}%　作成 ${new Date().toLocaleDateString('ja-JP')}　（金子建設工業 工程山積み）`, s: S.note }]);
  rows.push([]);
  // 年・月の見出し
  const yr = [{ v: '', s: S.head }, { v: '', s: S.head }, { v: '年', s: S.head }], mo = [{ v: '工程', s: S.head }, { v: '開始', s: S.head }, { v: '終了', s: S.head }];
  M.forEach((ym, i) => { const [y, m] = ym.split('-'); yr.push({ v: i === 0 || m === '01' ? `${y}年` : '', s: S.head }); mo.push({ v: `${+m}月`, s: S.head }); });
  yr.push({ v: '', s: S.head }); mo.push({ v: '合計', s: S.head });
  rows.push(yr, mo);
  // 工程の棒
  const bars = (plan.bars || []).filter(b => showAll || (b.alloc || []).length).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  rows.push([{ v: '■ 工程（マスター工程表から）', s: S.sec }]);
  for (const b of bars) {
    const st = barStyle(b), who = [...new Set((b.alloc || []).map(a => TRADES[a.trade]))].join('・');
    const r = [{ v: b.name + (who ? `（${who}）` : ''), s: S.txt }, { v: b.start.replace(/-/g, '/'), s: S.txt }, { v: b.end.replace(/-/g, '/'), s: S.txt }];
    M.forEach(ym => r.push(overlapDays(b.start, b.end, ym) > 0 ? { v: '', s: st } : { v: '', s: S.txt }));
    rows.push(r);
  }
  rows.push([{ v: '色：青＝鳶　オレンジ＝土工　紫＝鳶と土工　灰＝当てはめなし', s: S.note }]);
  rows.push([]);
  // 職種ごと
  const actualOf = (t, ym) => { const a = actualMan && actualMan[t] && actualMan[t][ym]; return a != null ? a : c.total[t].act[ym]; };
  for (const t of Object.keys(KUBUN)) {
    const hdr = [{ v: `■ ${TRADES[t]}`, s: S.kb }, { v: '区分', s: S.head }, { v: '項目 / 単価', s: S.head }];
    M.forEach(ym => hdr.push({ v: `${+ym.slice(5)}月`, s: S.head })); hdr.push({ v: '合計', s: S.head }); rows.push(hdr);
    const manRows = [], amtRows = [];
    for (const k of KUBUN[t]) {
      const R = c.rows[`${t}|${k}`]; if (!M.some(ym => R.man[ym])) continue;
      const r0 = rows.length + 1; // この区分の最初の行（1始まり）
      const rDays = r0, rCrew = r0 + 1, rMan = r0 + 2, rAmt = r0 + 3, rCum = r0 + 4;
      const line = (label, cell, sum, s) => { const r = [{ v: TRADES[t], s: S.txt }, { v: k, s: S.txt }, label]; M.forEach((ym, i) => r.push(cell(ym, i))); r.push(sum ? { f: `SUM(${col(0)}${rows.length + 1}:${col(M.length - 1)}${rows.length + 1})`, s } : { v: '', s: S.txt }); rows.push(r); };
      line({ v: '日数', s: S.txt }, ym => ({ v: R.days[ym] || 0, s: S.num1 }), true, S.num1);
      line({ v: '班人数', s: S.txt }, (ym, i) => ({ f: `IF(${col(i)}${rDays}=0,"",ROUND(${col(i)}${rMan}/${col(i)}${rDays},1))`, s: S.num1 }), false);
      line({ v: '予想人工', s: S.bold }, ym => ({ v: R.man[ym] || 0, s: S.num1 }), true, S.num1);
      line({ v: R.price, s: S.yen }, (ym, i) => ({ f: `${col(i)}${rMan}*$C${rAmt}`, s: S.yen }), true, S.yen);
      rows[rows.length - 1][2] = { v: R.price, s: S.yen }; rows[rows.length - 1][1] = { v: `${k} 請求額(予)（C列＝単価）`, s: S.txt };
      line({ v: '請求額累計(予)', s: S.txt }, (ym, i) => ({ f: i === 0 ? `${col(i)}${rAmt}` : `${col(i - 1)}${rCum}+${col(i)}${rAmt}`, s: S.yen }), false);
      manRows.push(rMan); amtRows.push(rAmt);
    }
    // 職種合計と実施
    const r = rows.length + 1, rMan = r, rAct = r + 1, rDm = r + 2, rAmt = r + 3, rActA = r + 4, rDa = r + 5, rCum = r + 6, rCumA = r + 7;
    const tline = (label, cell, s, sum = true) => { const x = [{ v: TRADES[t], s: S.txt }, { v: '合計', s: S.txt }, { v: label, s: S.bold }]; M.forEach((ym, i) => x.push(cell(ym, i))); x.push(sum ? { f: `SUM(${col(0)}${rows.length + 1}:${col(M.length - 1)}${rows.length + 1})`, s } : { v: '', s: S.txt }); rows.push(x); };
    const sumOf = (rs, i) => rs.length ? rs.map(q => `${col(i)}${q}`).join('+') : '0';
    tline('予想人工 計', (ym, i) => ({ f: sumOf(manRows, i), s: S.totN }), S.totN);
    tline('実施人工（手配表）', ym => { const a = actualOf(t, ym); return a == null ? { v: '', s: S.act } : { v: a, s: S.act }; }, S.act);
    tline('差 人工（実施−予定）', (ym, i) => ({ f: `IF(${col(i)}${rAct}="","",${col(i)}${rAct}-${col(i)}${rMan})`, s: S.num1 }), S.num1, false);
    tline('請求額(予) 計', (ym, i) => ({ f: sumOf(amtRows, i), s: S.totY }), S.totY);
    tline('実施請求額', ym => { const a = c.total[t].actAmt[ym]; return a == null ? { v: '', s: S.actY } : { v: a, s: S.actY }; }, S.actY);
    tline('差 金額（実施−予定）', (ym, i) => ({ f: `IF(${col(i)}${rActA}="","",${col(i)}${rActA}-${col(i)}${rAmt})`, s: S.yen }), S.yen, false);
    tline('請求累計(予)', (ym, i) => ({ f: i === 0 ? `${col(i)}${rAmt}` : `${col(i - 1)}${rCum}+${col(i)}${rAmt}`, s: S.yen }), S.yen, false);
    tline('請求累計(実施)', (ym, i) => ({ f: i === 0 ? `N(${col(i)}${rActA})` : `${col(i - 1)}${rCumA}+N(${col(i)}${rActA})`, s: S.yen }), S.yen, false);
    void rDm; void rDa;
    rows.push([]);
  }
  rows.push([{ v: '日数＝工程の暦日×稼働率×人がいる割合（同じ区分が重なっても その月の稼働日まで）。予想人工＝日数×班人数。請求額＝人工×単価（C列を直すと変わる）。実施人工はポータル手配表、実施請求額は出来高管理（今は手入力）。', s: S.note }]);
  const sheet1 = { name: '山積み', rows, merges, cols: [34, 22, 14, ...M.map(() => 9.5), 12], freeze: [3, 5] };
  // 工程と当てはめ
  const r2 = [[{ v: '工程と当てはめ（アプリで直せます）', s: S.title }], [], ['工程', '開始', '終了', '区分(表)', '職種', '区分', '班人数', '人がいる割合'].map(v => ({ v, s: S.head }))];
  for (const b of (plan.bars || []).slice().sort((a, b) => a.start.localeCompare(b.start))) {
    const al = (b.alloc || []).length ? b.alloc : [null];
    for (const a of al) r2.push([b.name, b.start.replace(/-/g, '/'), b.end.replace(/-/g, '/'), b.section || '', a ? TRADES[a.trade] : '入れない', a ? a.kubun : '', a ? a.crew : '', a ? { v: `${Math.round(a.rate * 100)}%` } : ''].map(v => typeof v === 'object' ? { ...v, s: S.txt } : { v, s: S.txt }));
  }
  const sheet2 = { name: '工程と当てはめ', rows: r2, cols: [44, 11, 11, 12, 6, 20, 8, 12] };
  return book([sheet1, sheet2], `${plan.name || ''} 山積み`);
}
