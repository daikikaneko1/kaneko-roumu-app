// 作業手順書メーカー。合言葉・鍵は労務稼働予定と同じ（config.js の encToken）。
// マスタは非公開リポジトリ kaneko-roumu-data の data/tejun/master.json（読むだけ）。
// 選んだ工程・表紙の入力はこの端末の localStorage にだけ残す。Excel は vendor/exceljs.min.js で作る（押したときだけ読み込む）。
import { decryptSecret } from './crypto.js';
import { GitHubStore } from './store.js';
import CONFIG from './config.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = { pass: 'roumu.pass', state: 'tejun.state' };
const PATH = 'data/tejun/master.json';
const PH = { 準備: 1, 本作業: 2, 後片付け: 3 };
const CATS = [['use', '使用設備・機械'], ['tool', '使用工具・機器'], ['ppe', '安全設備・保護具'], ['mat', '使用資材'], ['lic', '必要資格']];
const DEF_SEL = ['CM01', 'CM02', 'CM03', 'SD01', 'SD02', 'SD03', 'SD04', 'SD05', 'CM06'];
export const split = s => String(s || '').split(/[、,，]/).map(x => x.trim()).filter(Boolean);
export const evalOf = p => p >= 20 ? '●●●' : p >= 15 ? '●●' : p >= 10 ? '●' : p >= 5 ? '▲▲' : p >= 1 ? '▲' : '';
const todayStr = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

let M = { S: [], D: {} }, demo = false;
let st = { sel: [], kind: 'すべて', q: '', open: {}, extra: {}, removed: {}, f: {} };

// ---------- マスタ ----------
function load(doc) {
  const S = (doc.sections || []).filter(s => s && s.id).map((s, i) => ({ ...s, ph: s.ph || '本作業', cols: CATS.map(([k]) => s[k] || ''), idx: i }));
  const D = {};
  (doc.steps || []).forEach(r => { if (r && r.sec) (D[r.sec] = D[r.sec] || []).push({ o: r.o || '', h: r.h || '', s: +r.s || 0, k: +r.k || 0, m: r.m || '', w: r.w || '' }); });
  M = { S, D };
}
const byId = id => M.S.find(s => s.id === id);
const selSecs = () => st.sel.map(byId).filter(Boolean);
const save = () => { if (demo) return; try { localStorage.setItem(KEY.state, JSON.stringify({ sel: st.sel, kind: st.kind, extra: st.extra, removed: st.removed, f: st.f })); } catch { } };
function restore() {
  let s = null; try { s = JSON.parse(localStorage.getItem(KEY.state) || 'null'); } catch { }
  if (!demo && s && Array.isArray(s.sel)) Object.assign(st, s, { q: '', open: {} });
  else st.sel = DEF_SEL.filter(byId);
  if (!M.S.some(s => s.kind === st.kind)) st.kind = 'すべて';
  st.sel = st.sel.filter(byId);
}
function insertSorted(id) {
  const s = byId(id), key = x => (PH[x.ph] || 2) * 1000 + x.idx;
  let i = st.sel.findIndex(o => { const t = byId(o); return t && key(t) > key(s); }); if (i < 0) i = st.sel.length; st.sel.splice(i, 0, id);
}
function toggle(id) { const i = st.sel.indexOf(id); if (i >= 0) st.sel.splice(i, 1); else insertSorted(id); save(); render(); }

// ---------- 集計（表紙）と本文 ----------
function aggregate() {
  const secs = selSecs(), out = {};
  CATS.forEach(([k], i) => {
    const seen = [];
    secs.forEach(s => split(s.cols[i]).forEach(v => { if (!seen.includes(v)) seen.push(v); }));
    (st.extra[k] || []).forEach(v => { if (!seen.includes(v)) seen.push(v); });
    out[k] = seen.filter(v => !(st.removed[k] || []).includes(v));
  });
  return out;
}
function bodyRows() {
  const rows = [];
  selSecs().forEach(s => (M.D[s.id] || []).forEach((d, j) => { const p = d.s * d.k; rows.push({ sec: j === 0 ? `${s.work === '共通' ? '共通' : s.work}／${s.name}` : '', no: j + 1, ...d, p, e: evalOf(p) }); }));
  return rows;
}
const workName = () => [...new Set(selSecs().filter(s => s.kind !== '共通').map(s => s.work))].join('・');

// ---------- 画面 ----------
function renderFilters() { const kinds = ['すべて', ...new Set(M.S.map(s => s.kind))]; $('filters').innerHTML = kinds.map(k => `<button class="chip" type="button" data-k="${esc(k)}" aria-pressed="${k === st.kind}">${esc(k)}</button>`).join(''); }
function renderList() {
  const q = st.q.trim();
  const rows = M.S.filter(s => (st.kind === 'すべて' || s.kind === st.kind) && (!q || [s.work, s.name, ...s.cols].join(' ').includes(q)));
  const groups = {}; rows.forEach(s => { (groups[s.work] = groups[s.work] || []).push(s); });
  const keys = Object.keys(groups);
  if (!keys.length) { $('list').innerHTML = '<p class="empty">該当する工程がない。キーワードを変えてみて。</p>'; return; }
  $('list').innerHTML = keys.map(w => {
    const g = groups[w], all = g.every(s => st.sel.includes(s.id));
    return `<div class="grp"><span>${esc(w)} <small>${g.length}工程</small></span><button type="button" data-all="${esc(w)}">${all ? 'まとめて外す' : 'まとめて選ぶ'}</button></div>` + g.map(s => {
      const on = st.sel.includes(s.id), steps = M.D[s.id] || [], reds = steps.filter(d => d.s * d.k >= 20).length, op = st.open[s.id];
      const body = op ? `<div class="steps"><ol>${steps.map(d => { const p = d.s * d.k; return `<li>${esc(d.o)}<span class="ev ${p >= 20 ? 'r' : p >= 15 ? 'y' : ''}">${evalOf(p)}</span><div class="k">災害：${esc(d.h)}／対策：${esc(d.m)}</div></li>`; }).join('')}</ol>${s.cols.some(Boolean) ? `<p class="k">${CATS.map(([, l], i) => s.cols[i] ? esc(l) + '：' + esc(s.cols[i]) : '').filter(Boolean).join('<br>')}</p>` : ''}</div>` : '';
      return `<div class="card${on ? ' on' : ''}"><div class="ch" data-t="${esc(s.id)}"><input type="checkbox" ${on ? 'checked' : ''} aria-label="${esc(s.name)}" tabindex="-1"><div><b>${esc(s.name)}</b><div class="meta"><span class="ph p${PH[s.ph] || 2}">${esc(s.ph)}</span><span>${steps.length}手順</span>${reds ? `<span class="ev r">●●● ${reds}</span>` : ''}</div></div><button class="more" type="button" data-o="${esc(s.id)}">${op ? '閉じる' : '中身'}</button></div>${body}</div>`;
    }).join('');
  }).join('');
}
function renderDoc() {
  const a = aggregate();
  $('wname').textContent = workName() || (st.sel.length ? '共通工程のみ' : '工程を選んでください');
  $('agg').innerHTML = CATS.map(([k, l]) => `<div class="ag"><h3>${esc(l)}<small>${a[k].length}件</small></h3><div class="tags">${a[k].map(v => `<span class="tag">${esc(v)}<button type="button" aria-label="${esc(v)}を外す" data-rm="${k}" data-v="${esc(v)}">×</button></span>`).join('')}<span class="tag add"><input type="text" data-add="${k}" placeholder="＋追加" aria-label="${esc(l)}を追加"></span></div></div>`).join('');
  const rows = bodyRows(), reds = rows.filter(r => r.p >= 20).length, secs = selSecs();
  $('warn').innerHTML = reds ? `<div class="warn">重点管理（●●●）の手順 ${reds}件。TBM-KYで必ず読み合わせ。</div>` : '';
  $('order').innerHTML = secs.length ? secs.map((s, i) => `<div class="oi"><span class="n">${i + 1}</span><span><span class="ph p${PH[s.ph] || 2}">${esc(s.ph)}</span> ${esc(s.name)}</span><span class="bt"><button type="button" data-mv="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="上へ">↑</button><button type="button" data-mv="${i}" data-d="1" ${i < secs.length - 1 ? '' : 'disabled'} aria-label="下へ">↓</button></span></div>`).join('') : '<p class="empty">まだ工程が選ばれていない。</p>';
  $('nSec').textContent = secs.length; $('nStep').textContent = rows.length; $('nRed').textContent = reds ? `●●● ${reds}件` : '';
  $('toXl').disabled = !secs.length;
}
function render() { renderFilters(); renderList(); renderDoc(); }
function tab(which) {
  const pick = which === 'pick';
  $('tabPick').setAttribute('aria-selected', pick); $('tabDoc').setAttribute('aria-selected', !pick);
  $('pick').dataset.hide = !pick; $('doc').dataset.hide = pick; $('go').textContent = pick ? '表紙・出力へ' : '工程を選ぶへ'; window.scrollTo(0, 0);
}
function bind() {
  ['kouji', 'shokucho', 'basho', 'from', 'to', 'date', 'sekinin', 'biko'].forEach(k => {
    const el = $('f_' + k); if (st.f[k]) el.value = st.f[k];
    if (k === 'date' && !el.value) { el.value = todayStr(); st.f.date = el.value; }
    el.addEventListener('input', () => { st.f[k] = el.value; save(); });
  });
  $('filters').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (!b) return; st.kind = b.dataset.k; save(); render(); });
  $('q').addEventListener('input', e => { st.q = e.target.value; renderList(); });
  $('list').addEventListener('click', e => {
    const o = e.target.closest('[data-o]'); if (o) { st.open[o.dataset.o] = !st.open[o.dataset.o]; renderList(); return; }
    const a = e.target.closest('[data-all]');
    if (a) { const g = M.S.filter(s => s.work === a.dataset.all), all = g.every(s => st.sel.includes(s.id)); g.forEach(s => { const i = st.sel.indexOf(s.id); if (all && i >= 0) st.sel.splice(i, 1); if (!all && i < 0) insertSorted(s.id); }); save(); render(); return; }
    const t = e.target.closest('[data-t]'); if (t) toggle(t.dataset.t);
  });
  $('agg').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; const k = b.dataset.rm, v = b.dataset.v; st.extra[k] = (st.extra[k] || []).filter(x => x !== v); (st.removed[k] = st.removed[k] || []).push(v); save(); renderDoc(); });
  $('agg').addEventListener('keydown', e => {
    const i = e.target.closest('[data-add]'); if (!i || e.key !== 'Enter' || e.isComposing) return; e.preventDefault();
    const k = i.dataset.add; split(i.value).forEach(v => { (st.extra[k] = st.extra[k] || []).push(v); st.removed[k] = (st.removed[k] || []).filter(x => x !== v); });
    save(); renderDoc(); const n = document.querySelector(`[data-add="${k}"]`); if (n) n.focus();
  });
  $('order').addEventListener('click', e => { const b = e.target.closest('[data-mv]'); if (!b) return; const i = +b.dataset.mv, j = i + (+b.dataset.d); [st.sel[i], st.sel[j]] = [st.sel[j], st.sel[i]]; save(); renderDoc(); });
  $('clear').addEventListener('click', () => { st.sel = []; st.extra = {}; st.removed = {}; save(); render(); });
  $('tabPick').onclick = () => tab('pick'); $('tabDoc').onclick = () => tab('doc');
  $('go').onclick = () => { if (matchMedia('(max-width:860px)').matches) tab($('tabPick').getAttribute('aria-selected') === 'true' ? 'doc' : 'pick'); else $('doc').scrollIntoView({ behavior: 'smooth' }); };
  $('toXl').onclick = exportXlsx;
}

// ---------- Excel 出力 ----------
const jp = d => { if (!d) return '　　年　　月　　日'; const [y, m, dd] = d.split('-'); return `${y}年${+m}月${+dd}日`; };
let excelP = null;
function loadExcel() {
  if (window.ExcelJS) return Promise.resolve();
  return excelP = excelP || new Promise((ok, ng) => { const s = document.createElement('script'); s.src = 'vendor/exceljs.min.js'; s.onload = ok; s.onerror = () => { excelP = null; ng(new Error('出力の部品を読み込めない。電波の良い所でもう一度。')); }; document.head.appendChild(s); });
}
async function buildBook() {
  await loadExcel();
  const f = st.f, a = aggregate(), rows = bodyRows();
  const wb = new window.ExcelJS.Workbook(); wb.creator = '金子建設工業株式会社';
  const ws = wb.addWorksheet('作業手順書', { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: .4, right: .4, top: .5, bottom: .5, header: .2, footer: .2 } }, views: [{ showGridLines: false }] });
  [24, 5, 30, 30, 7, 7, 7, 7, 44, 13].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const NAVY = 'FF1F3864', GRAY = 'FFF2F2F2', thin = { style: 'thin', color: { argb: 'FF808080' } }, B = { top: thin, left: thin, bottom: thin, right: thin };
  const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const put = (addr, v, o = {}) => { const c = ws.getCell(addr); c.value = v; c.alignment = { vertical: 'middle', wrapText: true, ...(o.al || {}) }; if (o.b || o.sz || o.color) c.font = { bold: !!o.b, size: o.sz || 11, color: o.color ? { argb: o.color } : undefined }; if (o.fill) c.fill = fill(o.fill); return c; };
  const box = (r1, r2) => { for (let r = r1; r <= r2; r++) for (let c = 1; c <= 10; c++) ws.getCell(r, c).border = B; };
  ws.mergeCells('A1:J1'); put('A1', '作　業　手　順　書', { b: 1, sz: 18, al: { horizontal: 'center' } }); ws.getRow(1).height = 32;
  ws.mergeCells('A2:I2'); put('A2', '本書は作業開始前のTBM-KYで読み合わせ、不明点は職長に確認すること', { color: 'FF595959' }); put('J2', '元請確認欄', { al: { horizontal: 'center' } }); ws.getCell('J2').border = B;
  const kv = [['作業名', workName() || '共通作業', '施工会社名', '金子建設工業株式会社'], ['工事名', f.kouji || '', '担当職長名', f.shokucho || ''], ['作業場所', f.basho || '', '作業期間', `${jp(f.from)} ～ ${jp(f.to)}`], ['作成年月日', jp(f.date), '作成責任者', f.sekinin || '']];
  kv.forEach((r, i) => { const n = 3 + i; ws.mergeCells(`B${n}:F${n}`); ws.mergeCells(`H${n}:J${n}`); put('A' + n, r[0], { b: 1, fill: GRAY }); put('B' + n, r[1]); put('G' + n, r[2], { b: 1, fill: GRAY }); put('H' + n, r[3]); ws.getRow(n).height = 24; });
  box(3, 6);
  CATS.forEach(([k, l], i) => { const n = 8 + i, txt = a[k].join('、'); ws.mergeCells(`B${n}:J${n}`); put('A' + n, l + (k === 'lic' ? '（資格証は本証を携帯）' : ''), { b: 1, fill: GRAY }); put('B' + n, txt); ws.getRow(n).height = Math.max(30, Math.ceil(txt.length / 60) * 16 + 8); });
  const reds = rows.filter(r => r.p >= 20).length;
  ws.mergeCells('B13:F13'); ws.mergeCells('H13:J13'); put('A13', '重点管理（●●●）の手順数', { b: 1, fill: GRAY }); put('B13', `${reds} 件（TBM-KYで必ず読み合わせ）`, { b: 1, color: 'FFC00000' }); put('G13', '選択工程数', { b: 1, fill: GRAY }); put('H13', `${selSecs().length} 工程`);
  box(8, 13);
  ws.mergeCells('A14:A15'); ws.mergeCells('B14:J15'); put('A14', '施工会社・関係者周知記録（サイン）　　年　　月　　日', { b: 1, fill: GRAY }); ws.getRow(14).height = 24; ws.getRow(15).height = 24;
  ws.mergeCells('B16:J16'); put('A16', '備考（打合せ事項・確認事項等）', { b: 1, fill: GRAY }); put('B16', f.biko || ''); ws.getRow(16).height = 36;
  box(14, 16);
  ['作業工程', 'No', '作業の順序', '予想される災害', '重大性', '可能性', '評価点', '評価', '防止対策', '誰が'].forEach((h, i) => put(ws.getCell(18, i + 1).address, h, { b: 1, color: 'FFFFFFFF', fill: NAVY, al: { horizontal: 'center' } }));
  ws.getRow(18).height = 28;
  rows.forEach((r, i) => {
    const n = 19 + i;
    [r.sec, r.no, r.o, r.h, r.s, r.k, r.p, r.e, r.m, r.w].forEach((x, j) => { const c = put(ws.getCell(n, j + 1).address, x, { b: j === 0, al: { vertical: 'top', horizontal: [1, 4, 5, 6, 7].includes(j) ? 'center' : 'left' } }); if (j === 0 && x) c.fill = fill('FFDDEBF7'); });
    const e = ws.getCell(n, 8);
    if (r.p >= 20) { e.fill = fill('FFF4CCCC'); e.font = { bold: true, color: { argb: 'FFC00000' } }; } else if (r.p >= 15) e.fill = fill('FFFFF2CC');
  });
  box(18, 18 + rows.length);
  ws.pageSetup.printTitlesRow = '18:18';
  const ev = wb.addWorksheet('評価基準');
  [['評価点（以上）', '評価', '記号'], [1, '低', '▲'], [5, '中と低の間', '▲▲'], [10, '中', '●'], [15, '重と中の間', '●●'], [20, '重', '●●●']].forEach(r => ev.addRow(r));
  ev.columns.forEach(c => { c.width = 16; }); ev.getRow(1).font = { bold: true };
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const fname = () => `作業手順書_${(workName() || '共通').slice(0, 30)}${st.f.kouji ? '_' + st.f.kouji.slice(0, 20) : ''}_${(st.f.date || todayStr()).replace(/-/g, '')}`.replace(/[\\/:*?"<>|]/g, '') + '.xlsx';
const msg = (t, err) => { const m = $('msg'); m.className = 'msg' + (err ? ' err' : ''); m.textContent = t; };
let busy = false;
async function exportXlsx() {
  if (busy) return; busy = true; $('toXl').disabled = true;
  try {
    msg('作成中…');
    const u8 = await buildBook();
    const url = URL.createObjectURL(new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a'); a.href = url; a.download = fname(); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    msg(`保存した：${a.download}`);
  } catch (e) { msg('保存できなかった：' + (e && e.message || e), 1); }
  finally { busy = false; $('toXl').disabled = !st.sel.length; }
}

// ---------- 起動・合言葉 ----------
function gate(err) {
  const g = $('gate'); $('app').hidden = true; g.hidden = false;
  g.innerHTML = `<div class="login"><h2>合言葉を入れてください</h2><p class="note">労務稼働予定（山積み）と同じ合言葉です。一度入れると、この端末では次から入れなくて大丈夫です。</p>${err ? `<p class="msg err">${esc(err)}</p>` : ''}<input id="pass" type="password" autocomplete="current-password" placeholder="合言葉"><button class="big pri" id="login" type="button">開く</button><p class="note" id="lmsg"></p><p class="note"><a href="?demo=1">体験モード（架空のデータ）で見る</a></p></div>`;
  const go = async () => {
    const p = $('pass').value; $('lmsg').textContent = '確認中…';
    const token = await decryptSecret(CONFIG.encToken, p);
    if (!token) { $('lmsg').textContent = '合言葉が違います'; return; }
    try { localStorage.setItem(KEY.pass, p); } catch { }
    open(token);
  };
  $('login').onclick = go; $('pass').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
}
async function open(token) {
  $('gate').hidden = false; $('gate').innerHTML = '<p class="note" style="margin:24px 0">読み込み中…</p>';
  try {
    const { doc } = await new GitHubStore({ ...CONFIG, path: PATH, token }).load();
    show(doc, `マスタ ${(doc.sections || []).length}工程`);
  } catch (e) {
    if (e.auth) { try { localStorage.removeItem(KEY.pass); } catch { } return gate('データの鍵が無効です。管理者に連絡してください。'); }
    gate(e.message || String(e));
  }
}
let bound = false;
function show(doc, status) {
  load(doc); restore();
  $('gate').hidden = true; $('app').hidden = false; $('sstat').textContent = status;
  if (!bound) { bind(); bound = true; }
  tab('pick'); render();
}
async function boot() {
  if (new URLSearchParams(location.search).get('demo') === '1') {
    demo = true;
    const r = await fetch('tejun-demo.json'); if (!r.ok) return gate('体験用データがありません');
    return show(await r.json(), '体験モード（架空のデータ）');
  }
  let pass = null; try { pass = localStorage.getItem(KEY.pass); } catch { }
  if (!pass) return gate();
  const token = await decryptSecret(CONFIG.encToken, pass);
  if (!token) { try { localStorage.removeItem(KEY.pass); } catch { } return gate('合言葉が違うか、変更されました。もう一度入れてください。'); }
  open(token);
}
if (typeof document !== 'undefined') boot();
