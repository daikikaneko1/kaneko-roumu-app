// 工程山積み：マスター工程表（PDF）を読み込む → 上に工程の棒、下に鳶・土工の 日数・班人数・人工・請求額、実施（手配表・請求）と差。
// 合言葉・鍵は労務稼働予定と同じ（config.js の encToken）。データは非公開リポジトリ kaneko-roumu-data の data/koutei/koutei.json。
// 工程表PDFはブラウザの中だけで読む（外に送らない）。
import { decryptSecret } from './crypto.js';
import { GitHubStore, MemoryStore, Sync } from './store.js';
import CONFIG from './config.js';
import * as K from './koutei-core.js';
import { mergeDispatch } from './yojitsu.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = { pass: 'roumu.pass', who: 'roumu.who', site: 'koutei.site', pending: 'koutei.pending', all: 'koutei.showAll', detail: 'koutei.detail' };
const PATH = 'data/koutei/koutei.json';
const TODAY = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 日本時間
const N1 = v => v == null || v === '' || !Number(v) ? '' : (Math.round(v * 10) / 10).toLocaleString('ja-JP', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const MAN = v => v == null || v === '' || !Number(v) ? '' : (v / 10000).toLocaleString('ja-JP', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); // 万円
const YEN = v => (Math.round(v || 0)).toLocaleString('ja-JP');
const tradeCls = b => { const t = new Set((b.alloc || []).map(a => a.trade)); return t.size > 1 ? 'both' : t.has('tobi') ? 'tobi' : t.has('doko') ? 'doko' : 'other'; };

let sync = null, TOKEN = null, dispatch = null, dispatchErr = '';
const ui = { site: localStorage.getItem(KEY.site) || '', showAll: localStorage.getItem(KEY.all) === '1', detail: localStorage.getItem(KEY.detail) !== '0' };

// 無いときは空から始める（最初の保存でファイルができる）
class KouteiStore extends GitHubStore {
  async load() {
    try { return await super.load(); } catch (e) { if (/\(404\)/.test(e.message)) return { doc: { schema: 'kaneko-koutei/1', sites: {} }, sha: undefined }; throw e; }
  }
}

// ---------- 起動・合言葉 ----------
async function boot() {
  const q = new URLSearchParams(location.search);
  if (q.get('demo') === '1') { const { plan, disp } = demoData(); dispatch = disp; return start(new MemoryStore({ schema: 'kaneko-koutei/1', sites: { demo: plan } }), true); }
  if (!CONFIG.encToken) return gate('まだ準備中です（データの鍵が設定されていません）。');
  const pass = localStorage.getItem(KEY.pass); if (!pass) return login();
  const token = await decryptSecret(CONFIG.encToken, pass);
  if (!token) { localStorage.removeItem(KEY.pass); return login('合言葉が違うか、変更されました。'); }
  TOKEN = token; start(new KouteiStore({ ...CONFIG, path: PATH, token }));
}
function gate(msg) { $('main').innerHTML = `<div class="login"><p>${esc(msg)}</p></div>`; }
function login(err = '') {
  $('main').innerHTML = `<div class="login"><h2>合言葉を入れてください</h2><p class="note">労務稼働予定と同じ合言葉です。</p>
    <input id="pass" type="password" autocomplete="current-password" placeholder="合言葉"><button class="pri" id="go" style="width:100%;background:var(--navy);color:#fff">開く</button>
    <p class="note" style="color:#c62828">${esc(err)}</p><p class="note"><a href="?demo=1">体験モード（架空のデータ）で見る</a></p></div>`;
  const go = async () => {
    const p = $('pass').value; const token = await decryptSecret(CONFIG.encToken, p);
    if (!token) return login('合言葉が違います');
    localStorage.setItem(KEY.pass, p); TOKEN = token; start(new KouteiStore({ ...CONFIG, path: PATH, token }));
  };
  $('go').onclick = go; $('pass').onkeydown = e => { if (e.key === 'Enter') go(); };
}
async function start(store, demo = false) {
  sync = new Sync(store, K.applyOps, { onChange: showStat, persist: p => { if (!demo) try { localStorage.setItem(KEY.pending, JSON.stringify(p)); } catch { } } });
  sync.demo = demo;
  try { await sync.load(); } catch (e) { return gate(e.auth ? 'データの鍵が無効です。管理者に連絡してください。' : e.message); }
  try { const p = JSON.parse(localStorage.getItem(KEY.pending) || '[]'); if (!demo && p.length) { sync.pending = p; scheduleSave(); } } catch { }
  if (!demo) loadDispatch();
  render();
}
async function loadDispatch() {
  const get = p => new GitHubStore({ ...CONFIG, path: p, token: TOKEN }).load().then(r => r.doc).catch(() => null);
  try {
    const [meibo, portal] = await Promise.all([get('data/meibo/meibo.json'), get('data/dispatch/portal.json')]);
    dispatch = mergeDispatch(portal && portal.days, meibo && meibo.dispatch);
  } catch (e) { dispatchErr = e.message; }
  render();
}
function showStat() {
  const el = $('stat'); if (!el || !sync) return;
  el.className = '';
  if (sync.demo) el.textContent = '体験モード（保存されません）';
  else if (sync.status === 'saving') { el.textContent = '保存中…'; el.className = 'pend'; }
  else if (sync.status === 'error') { el.textContent = '保存できません'; el.className = 'err'; }
  else if (sync.pending.length) { el.textContent = '未保存'; el.className = 'pend'; }
  else el.textContent = '保存済み';
}
let saveTimer = null;
function scheduleSave() {
  if (sync.demo) { sync.base = sync.doc; sync.pending = []; showStat(); return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => sync.save(localStorage.getItem(KEY.who) || '').catch(e => alert(e.auth ? '保存できません：データの鍵が無効です。' : e.message)), 800);
}
const sites = () => Object.entries((sync.doc && sync.doc.sites) || {}).map(([id, s]) => ({ id, ...s }));
const cur = () => { const all = sites(); return all.find(s => s.id === ui.site) || all[0] || null; };
function saveSite(id, plan) { const { id: _drop, updatedAt: _u, ...d } = plan; sync.push({ t: 'site', id, d }); scheduleSave(); render(); }

// ---------- 実施人工（手配表） ----------
function actualMan(plan) {
  if (!dispatch || !(plan.dispatchNames || []).length) return null;
  const a = K.dispatchActual(dispatch, plan.dispatchNames), have = new Set(Object.keys(dispatch).map(d => d.slice(0, 7)));
  for (const t of Object.keys(a)) for (const ym of have) if (a[t][ym] == null) a[t][ym] = 0;
  a.months = have; return a;
}

// ---------- 画面 ----------
function render() {
  if (!sync) return;
  const all = sites(), p = cur();
  $('site').innerHTML = all.length ? all.map(s => `<option value="${esc(s.id)}"${p && s.id === p.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('') : '<option>（現場なし）</option>';
  if (!p) { $('main').innerHTML = `<div class="warn"><b>まだ現場がありません。</b> 上の「📄 工程表PDFを読み込む」で、大成のマスター工程表（全体工程表のPDF）を選んでください。工程の棒を読み取って、鳶・土工の山積みの下書きを作ります。</div>`; return; }
  ui.site = p.id;
  const c = K.compute(p), M = c.months, act = actualMan(p);
  if (!M.length) { $('main').innerHTML = `<div class="warn">鳶・土工に当てはめた工程がありません。「⚙ 現場の設定」→ 工程を開いて当てはめてください。</div>${ganttOnly(p)}`; return; }
  // 上のカード
  const card = (t) => { const T = c.total[t]; let am = 0, pm = 0, aa = 0, pa = 0; for (const ym of M) { const a = act && act.months.has(ym) ? act[t][ym] : T.act[ym]; if (a != null) { am += a; pm += T.man[ym] || 0; } if (T.actAmt[ym] != null) { aa += T.actAmt[ym]; pa += T.amt[ym] || 0; } }
    return `<div class="card ${t}"><span>${K.TRADES[t]} 予定人工（全期間）</span><b>${N1(T.sumMan)}</b><span>請求予定 ${MAN(T.sumAmt)}万円</span></div>
      <div class="card ${t}"><span>${K.TRADES[t]} 実施 ÷ 予定（実施がある月）</span><b>${pm ? Math.round(am / pm * 100) + '%' : '—'}</b><span>${pm ? `人工 ${N1(am)} / ${N1(pm)}` : 'まだ実施なし'}${pa ? `・請求 ${Math.round(aa / pa * 100)}%` : ''}</span></div>`; };
  const linkNote = !(p.dispatchNames || []).length ? `<div class="warn">実施人工（ポータル手配表）を出すには「⚙ 現場の設定」で、手配表のどの現場がこの現場かを選んでください。選ぶまでは実施人工を手で入れられます。</div>` : dispatchErr ? `<div class="warn">手配表を読めません：${esc(dispatchErr)}</div>` : '';
  $('main').innerHTML = `<div class="cards">${card('tobi')}${card('doko')}</div>${linkNote}
    <div class="tools">
      <label><input type="checkbox" data-a="showall" ${ui.showAll ? 'checked' : ''}> 当てはめのない工程も表示</label>
      <label><input type="checkbox" data-a="detail" ${ui.detail ? 'checked' : ''}> 区分の内訳（日数・班人数）を表示</label>
      <button data-a="addbar">＋ 工程を足す</button>
      <span class="legend"><span><i class="dot tobi"></i>鳶</span><span><i class="dot doko"></i>土工</span><span><i class="dot both"></i>鳶＋土工</span><span><i class="dot other"></i>当てはめなし</span><span>金額は万円。工程名を押すと当てはめを直せます</span></span>
    </div>
    <div class="sheetwrap">${sheet(p, c, act)}</div>
    <div class="chart"><h3>請求の累計（予定 vs 実施）</h3>${sCurve(c)}<p class="note">線が予定の累計、点線が実施の累計。実施が予定の線より下なら、予定より請求が少ない（人が出ていない・単価が合っていない）。</p></div>
    <p class="note">日数＝工程の暦日×稼働率${Math.round(c.rate * 100)}%×人がいる割合（同じ区分が重なっても その月の稼働日まで）。予想人工＝日数×班人数。請求額＝人工×単価。実施人工＝ポータル手配表（昼＋夜）。実施請求額＝出来高管理の当月請求（今は黄色のマスに手入力）。</p>`;
  const td = document.querySelector('.sh td.m.now'); if (td && !ui.scrolled) { ui.scrolled = true; td.closest('.sheetwrap').scrollLeft = Math.max(0, td.offsetLeft - 420); }
}
const tw = M => 230 + 150 + 58 * M.length + 84;
function headRows(M) {
  const yr = M.map((ym, i) => i === 0 || ym.endsWith('-01') ? `<th class="m y1">${ym.slice(0, 4)}</th>` : '<th class="m"></th>').join('');
  const mo = M.map(ym => `<th class="m${ym.endsWith('-01') ? ' y1' : ''}">${+ym.slice(5)}月</th>`).join('');
  const cg = `<colgroup><col style="width:230px"><col style="width:150px">${M.map(() => '<col style="width:58px">').join('')}<col style="width:84px"></colgroup>`;
  return `${cg}<thead><tr><th class="l1">工程 / 職種</th><th class="l2">区分・項目</th>${yr}<th class="tt"></th></tr><tr><th class="l1"></th><th class="l2"></th>${mo}<th class="tt">合計</th></tr></thead>`;
}
function barCells(p, M) {
  const mw = 58, idx = Object.fromEntries(M.map((ym, i) => [ym, i]));
  const pos = (d, end) => { const ym = d.slice(0, 7); const [y, m] = ym.split('-').map(Number); let i = idx[ym]; if (i == null) return d < M[0] ? 0 : M.length * mw; const f = (Number(d.slice(8)) - (end ? 0 : 1)) / K.dim(y, m); return (i + f) * mw; };
  const tIdx = idx[TODAY.slice(0, 7)], today = tIdx == null ? '' : `<i class="today" style="left:${pos(TODAY, true)}px"></i>`;
  const bars = (p.bars || []).filter(b => ui.showAll || (b.alloc || []).length).slice().sort((a, b) => (a.start || '').localeCompare(b.start || '') || (a.end || '').localeCompare(b.end || ''));
  return bars.map(b => {
    const l = pos(b.start), r = pos(b.end, true), cls = tradeCls(b), who = [...new Set((b.alloc || []).map(a => K.TRADES[a.trade]))].join('・');
    const tip = `${b.name}\n${b.start}〜${b.end}${(b.alloc || []).map(a => `\n${K.TRADES[a.trade]} ${a.kubun} ${a.crew}人×${Math.round(a.rate * 100)}%`).join('')}`;
    return `<tr class="bar"><td class="l1" data-a="bar" data-id="${esc(b.id)}" title="${esc(tip)}"><i class="dot ${cls}"></i>${esc(b.name)}</td><td class="l2 note">${esc((b.start || '').slice(5).replace('-', '/'))}〜${esc((b.end || '').slice(2).replace(/-/g, '/'))}${who ? '' : ''}</td>
      <td class="gantt" colspan="${M.length}">${r > l ? `<span class="gb ${cls}${b.section === '常駐' ? ' st' : ''}" data-a="bar" data-id="${esc(b.id)}" title="${esc(tip)}" style="left:${l}px;width:${Math.max(3, r - l)}px"></span>` : ''}${today}</td><td class="tt"></td></tr>`;
  }).join('');
}
function sheet(p, c, act) {
  const M = c.months, nowYm = TODAY.slice(0, 7);
  const mcls = ym => `m${ym.endsWith('-01') ? ' y1' : ''}${ym === nowYm ? ' now' : ''}`;
  const line = (cls, l1, l2, cell, total = '') => `<tr class="${cls}"><td class="l1">${l1}</td><td class="l2">${l2}</td>${M.map(ym => cell(ym)).join('')}<td class="tt">${total}</td></tr>`;
  const num = (f, v, extra = '') => `<td class="${f}${extra}">${v}</td>`;
  const diff = (d, fmt) => d == null ? '' : `<span>${d > 0 ? '+' : ''}${fmt(d) || (d === 0 ? '0' : '')}</span>`;
  let h = headRows(M) + '<tbody>';
  h += `<tr class="sec"><td class="l1">■ 工程（マスター工程表）</td><td class="l2">${esc((p.source && p.source.title) ? 'PDFから読み取り' : '')}</td><td colspan="${M.length + 1}"></td></tr>`;
  h += barCells(p, M);
  for (const t of Object.keys(K.KUBUN)) {
    const T = c.total[t];
    h += `<tr class="sec ${t}"><td class="l1">■ ${K.TRADES[t]}</td><td class="l2"></td><td colspan="${M.length + 1}"></td></tr>`;
    for (const k of K.KUBUN[t]) {
      const R = c.rows[`${t}|${k}`]; if (!M.some(ym => R.man[ym])) continue;
      if (ui.detail) {
        h += line('', `${K.TRADES[t]}　${esc(k)}`, '日数', ym => num(mcls(ym), N1(R.days[ym])), N1(M.reduce((s, ym) => s + (R.days[ym] || 0), 0)));
        h += line('', '', '班人数', ym => num(mcls(ym), N1(R.crew[ym])));
      }
      h += line('bold', ui.detail ? '' : `${K.TRADES[t]}　${esc(k)}`, '予想人工', ym => num(mcls(ym), N1(R.man[ym])), N1(M.reduce((s, ym) => s + (R.man[ym] || 0), 0)));
      h += line('', '', `請求額(予)　@${YEN(R.price)}`, ym => num(mcls(ym), MAN(R.amt[ym])), MAN(M.reduce((s, ym) => s + (R.amt[ym] || 0), 0)));
    }
    // 合計・実施・差
    const aMan = ym => act && act.months.has(ym) ? act[t][ym] : T.act[ym];
    const linked = !!(act);
    h += line('tot', `${K.TRADES[t]} 合計`, '予想人工 計', ym => num(mcls(ym), N1(T.man[ym])), N1(T.sumMan));
    h += line('act', '', linked ? '実施人工（手配表）' : '実施人工（手入力）', ym => linked ? num(mcls(ym), act.months.has(ym) ? (N1(aMan(ym)) || '0') : '') : `<td class="${mcls(ym)} in"><input inputmode="decimal" data-in="man" data-t="${t}" data-ym="${ym}" value="${T.act[ym] ?? ''}"></td>`, N1(M.reduce((s, ym) => s + (aMan(ym) || 0), 0)));
    h += line('', '', '差 人工（実施−予定）', ym => { const a = aMan(ym); if (a == null) return num(mcls(ym), ''); const d = Math.round((a - (T.man[ym] || 0)) * 10) / 10; return num(mcls(ym), diff(d, N1), d > 0 ? ' plus' : d < 0 ? ' minus' : ''); });
    h += line('tot', '', '請求額(予) 計（万円）', ym => num(mcls(ym), MAN(T.amt[ym])), MAN(T.sumAmt));
    h += line('act', '', '実施請求額（万円で入力）', ym => `<td class="${mcls(ym)} in"><input inputmode="decimal" data-in="amt" data-t="${t}" data-ym="${ym}" value="${T.actAmt[ym] == null ? '' : Math.round(T.actAmt[ym] / 1000) / 10}" title="出来高管理の当月請求（税抜）を万円で。例 332.1＝332万1千円"></td>`, MAN(M.reduce((s, ym) => s + (T.actAmt[ym] || 0), 0)));
    h += line('', '', '差 金額（万円）', ym => { const a = T.actAmt[ym]; if (a == null) return num(mcls(ym), ''); const d = a - (T.amt[ym] || 0); return num(mcls(ym), diff(d, MAN), d > 0 ? ' plus' : d < 0 ? ' minus' : ''); });
    h += line('', '', '請求累計 予定（万円）', ym => num(mcls(ym), MAN(T.cum[ym])));
    h += line('', '', '請求累計 実施（万円）', ym => num(mcls(ym), T.actAmt[ym] != null || ym <= nowYm ? MAN(T.actCum[ym]) : ''));
  }
  return `<table class="sh" style="width:${tw(M)}px">${h}</tbody></table>`;
}
function ganttOnly(p) { const M = K.monthsBetween((p.bars || []).map(b => b.start).sort()[0]?.slice(0, 7) || TODAY.slice(0, 7), (p.bars || []).map(b => b.end).sort().pop()?.slice(0, 7) || TODAY.slice(0, 7)); ui.showAll = true; return `<div class="sheetwrap"><table class="sh" style="width:${tw(M)}px">${headRows(M)}<tbody>${barCells(p, M)}</tbody></table></div>`; }

// 請求累計のS字（SVGだけ）
function sCurve(c) {
  const M = c.months, W = Math.max(600, M.length * 36), H = 220, L = 60, B = 24, max = Math.max(1, ...Object.values(c.total).map(T => Math.max(T.cum[M.at(-1)] || 0, T.actCum[M.at(-1)] || 0)));
  const x = i => L + (i + 0.5) * (W - L - 10) / M.length, y = v => H - B - v / max * (H - B - 10);
  const col = { tobi: '#0072B2', doko: '#D55E00' }, nowYm = TODAY.slice(0, 7);
  let s = '';
  for (let g = 0; g <= 4; g++) { const v = max * g / 4; s += `<line x1="${L}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" stroke="#eee"/><text x="${L - 6}" y="${y(v) + 4}" font-size="10" text-anchor="end" fill="#777">${Math.round(v / 10000).toLocaleString()}万</text>`; }
  M.forEach((ym, i) => { if (i === 0 || ym.endsWith('-01') || ym.endsWith('-07')) s += `<text x="${x(i)}" y="${H - 6}" font-size="10" text-anchor="middle" fill="#777">${ym.endsWith('-01') || i === 0 ? ym.slice(2, 4) + '/' : ''}${+ym.slice(5)}</text>`; });
  for (const [t, T] of Object.entries(c.total)) {
    s += `<polyline fill="none" stroke="${col[t]}" stroke-width="2.5" points="${M.map((ym, i) => `${x(i)},${y(T.cum[ym] || 0)}`).join(' ')}"/>`;
    const upto = M.filter(ym => ym <= nowYm || T.actAmt[ym] != null);
    if (upto.some(ym => T.actAmt[ym] != null)) s += `<polyline fill="none" stroke="${col[t]}" stroke-width="2" stroke-dasharray="5 4" points="${upto.map(ym => `${x(M.indexOf(ym))},${y(T.actCum[ym] || 0)}`).join(' ')}"/>`;
    s += `<text x="${x(M.length - 1) - 4}" y="${y(T.cum[M.at(-1)] || 0) - 6}" font-size="11" text-anchor="end" fill="${col[t]}" font-weight="700">${K.TRADES[t]} ${Math.round((T.cum[M.at(-1)] || 0) / 10000).toLocaleString()}万</text>`;
  }
  const ti = M.indexOf(nowYm); if (ti >= 0) s += `<line x1="${x(ti)}" x2="${x(ti)}" y1="6" y2="${H - B}" stroke="#e53935" stroke-dasharray="3 3"/>`;
  return `<div style="overflow-x:auto"><svg width="${W}" height="${H}" role="img" aria-label="請求の累計">${s}</svg></div>`;
}

// ---------- 工程の編集 ----------
function openBar(id) {
  const p = cur(); if (!p) return;
  const b = id ? structuredClone((p.bars || []).find(x => x.id === id)) : { id: 'u' + Date.now().toString(36), name: '', start: TODAY, end: TODAY, section: '手入力', alloc: [{ trade: 'tobi', kubun: '躯体工事', crew: 4, rate: 1 }] };
  if (!b) return;
  const alRow = (a, i) => `<div class="al" data-i="${i}">
    <select data-f="trade">${Object.entries(K.TRADES).map(([k, v]) => `<option value="${k}"${a.trade === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
    <select data-f="kubun">${K.KUBUN[a.trade].map(k => `<option${a.kubun === k ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select>
    <input type="number" data-f="crew" min="0" step="0.5" value="${a.crew}" title="班人数">
    <input type="number" data-f="rate" min="0" max="100" step="5" value="${Math.round(a.rate * 100)}" title="人がいる割合（%）">
    <button data-a="aldel" data-i="${i}" title="消す">✕</button></div>`;
  const draw = () => {
    $('panel').innerHTML = `<div class="in"><h2>${id ? '工程の当てはめ' : '工程を足す'}</h2>
      <label>工程名</label><input type="text" id="bn" value="${esc(b.name)}">
      <div class="row2"><div><label>開始</label><input type="date" id="bs" value="${esc(b.start)}"></div><div><label>終了</label><input type="date" id="be" value="${esc(b.end)}"></div></div>
      <label>当てはめ（職種・区分・班人数・人がいる割合%）</label>
      <div class="note">人がいる割合＝工程の期間のうち人が入る日の割合。例：打設は打設日だけなので15〜20%。空にすると山積みに入れません。</div>
      <div class="alh"><span>職種</span><span>区分</span><span>班人数</span><span>割合%</span><span></span></div>
      <div id="als">${b.alloc.map(alRow).join('') || '<p class="note">（入れない）</p>'}</div>
      <button data-a="aladd">＋ 当てはめを足す</button>
      <div class="btns"><button class="pri" data-a="barsave" style="background:var(--navy);color:#fff">保存</button><button data-a="close">閉じる</button>${id ? '<button data-a="bardel" style="color:#c62828;border-color:#c62828">この工程を消す</button>' : ''}</div>
      <p class="note">${esc(b.section ? '区分（工程表）：' + b.section : '')}</p></div>`;
    $('panel').hidden = false;
  };
  const read = () => {
    b.name = $('bn').value.trim() || '（名前なし）'; b.start = $('bs').value || b.start; b.end = $('be').value || b.end;
    b.alloc = [...document.querySelectorAll('#als .al')].map(r => ({ trade: r.querySelector('[data-f=trade]').value, kubun: r.querySelector('[data-f=kubun]').value, crew: Number(r.querySelector('[data-f=crew]').value) || 0, rate: (Number(r.querySelector('[data-f=rate]').value) || 0) / 100 }));
    b.alloc = b.alloc.map(a => K.KUBUN[a.trade].includes(a.kubun) ? a : { ...a, kubun: K.KUBUN[a.trade][0] });
  };
  panelH = {
    aladd: () => { read(); b.alloc.push({ trade: 'tobi', kubun: '躯体工事', crew: 4, rate: 1 }); draw(); },
    aldel: el => { read(); b.alloc.splice(Number(el.dataset.i), 1); draw(); },
    change: () => { read(); draw(); },
    barsave: () => { read(); if (b.end < b.start) return alert('終了が開始より前です'); const bars = (p.bars || []).filter(x => x.id !== b.id); bars.push(b); closePanel(); saveSite(p.id, { ...p, bars }); },
    bardel: () => { if (!confirm(`「${b.name}」を消しますか？`)) return; closePanel(); saveSite(p.id, { ...p, bars: (p.bars || []).filter(x => x.id !== b.id) }); },
  };
  draw();
}
let panelH = {};
function closePanel() { $('panel').hidden = true; $('panel').innerHTML = ''; panelH = {}; }

// ---------- 現場の設定（名前・稼働率・単価・手配表の紐付け） ----------
function openSettings() {
  const p = cur(); if (!p) return alert('先に工程表PDFを読み込んでください');
  const list = dispatch ? K.dispatchNames(dispatch) : [], sel = new Set(p.dispatchNames || []);
  const draw = (filter = '') => {
    const f = filter.normalize('NFKC');
    const items = list.filter(d => sel.has(d.key) || !f || d.name.normalize('NFKC').includes(f)).slice(0, 80);
    $('panel').innerHTML = `<div class="in"><h2>現場の設定</h2>
      <label>現場名</label><input type="text" id="sn" value="${esc(p.name)}">
      <label>稼働率（%）　大成の工程表の「工程条件」の値（休日・天候不良を除いた割合）</label><input type="number" id="sr" min="10" max="100" value="${Math.round((p.rate || K.DEFAULT_RATE) * 100)}">
      <label>単価（円/人工）</label>
      ${Object.entries(K.KUBUN).map(([t, ks]) => ks.map(k => { const key = `${t}|${k}`; return `<div class="row2" style="align-items:center"><span>${K.TRADES[t]}　${esc(k)}</span><input type="number" data-price="${esc(key)}" value="${(p.prices || {})[key] ?? K.DEFAULT_PRICES[key]}" step="500"></div>`; }).join('')).join('')}
      <label>実施人工：ポータル手配表のどの現場か（いくつでも）</label>
      ${dispatch ? `<input type="text" id="df" placeholder="名前でしぼる" value="${esc(filter)}">
      <div class="dm">${items.map(d => `<label style="margin:0"><input type="checkbox" data-dk="${esc(d.key)}" ${sel.has(d.key) ? 'checked' : ''}> ${esc(K.TRADES[d.trade])}｜${esc(d.name)}</label><span class="note">${d.days}日</span>`).join('') || '<span class="note">手配表に現場がありません</span>'}</div>` : `<p class="note">${sync.demo ? '体験モードでは架空の手配表につながっています。' : '手配表を読み込み中、または読めません。'}</p>`}
      <div class="btns"><button class="pri" data-a="setsave" style="background:var(--navy);color:#fff">保存</button><button data-a="close">閉じる</button><button data-a="sitedel" style="color:#c62828;border-color:#c62828">この現場を消す</button></div></div>`;
    $('panel').hidden = false;
    const df = $('df'); if (df) { df.oninput = () => { keep(); draw(df.value); const n = $('df'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }; }
  };
  const keep = () => { document.querySelectorAll('[data-dk]').forEach(el => el.checked ? sel.add(el.dataset.dk) : sel.delete(el.dataset.dk)); p.name = $('sn').value; p.rate = (Number($('sr').value) || 62) / 100; p.prices = { ...(p.prices || {}) }; document.querySelectorAll('[data-price]').forEach(el => { p.prices[el.dataset.price] = Number(el.value) || 0; }); };
  panelH = {
    setsave: () => { keep(); closePanel(); saveSite(p.id, { ...p, name: p.name.trim() || '現場', dispatchNames: [...sel] }); },
    sitedel: () => { if (!confirm(`「${p.name}」の山積みを消しますか？（工程・単価・入力した実施請求もなくなります）`)) return; closePanel(); sync.push({ t: 'del', id: p.id }); scheduleSave(); ui.site = ''; render(); },
  };
  draw();
}

// ---------- 工程表PDFの読み込み ----------
async function onPdf(file) {
  $('main').insertAdjacentHTML('afterbegin', '<div class="warn" id="reading">工程表を読み取り中…（PDFはこの端末の中だけで読みます）</div>');
  let parsed;
  try {
    const { loadPdfjs, readPdf } = await import('./koutei-pdf.js');
    const pdfjs = await loadPdfjs(new URL('./vendor/pdfjs/', location.href).href);
    const pages = await readPdf(new Uint8Array(await file.arrayBuffer()), pdfjs);
    parsed = K.parseSchedule(pages);
  } catch (e) { $('reading')?.remove(); return alert('PDFを読めませんでした：' + e.message); }
  $('reading')?.remove();
  if (!parsed || !parsed.bars.length) return alert('工程の棒が見つかりませんでした。月の見出し（「5月」など）と色の付いた棒がある工程表PDFを選んでください（スキャンした画像のPDFは読めません）。');
  const plan = K.planFromSchedule(parsed), used = plan.bars.filter(b => b.alloc.length && b.section !== '常駐').length, p = cur();
  $('panel').innerHTML = `<div class="in"><h2>工程表を読み取りました</h2>
    <p><b>${esc(parsed.title || file.name)}</b>（${parsed.page}ページ目）</p>
    <p>工程の棒 <b>${parsed.bars.length}本</b>、うち鳶・土工に当てはめ <b>${used}本</b>。期間 ${esc(parsed.axis.months[0])}〜${esc(parsed.axis.months.at(-1))}</p>
    <p class="note">班人数・人がいる割合は仮の値です。工程名を押して直してください。工程表にない常駐ぶん（場内清掃・供用仮設の維持）も仮で足してあります。</p>
    <div class="btns" style="flex-direction:column">
      <button class="pri" data-a="pdfnew" style="background:var(--navy);color:#fff">新しい現場として追加</button>
      ${p ? `<button data-a="pdfrep">「${esc(p.name)}」の工程を差し替え（単価・実施・紐付けは残す）</button>` : ''}
      <button data-a="close">やめる</button></div></div>`;
  $('panel').hidden = false;
  panelH = {
    pdfnew: () => { const id = 'k' + Date.now().toString(36); closePanel(); ui.site = id; localStorage.setItem(KEY.site, id); saveSite(id, plan); },
    pdfrep: () => {
      if (!confirm('今の工程（手で直した当てはめも）を、読み取った工程で置きかえます。よろしいですか？')) return;
      closePanel(); saveSite(p.id, { ...p, bars: plan.bars, source: plan.source });
    },
  };
}

// ---------- Excel ----------
async function downloadXlsx() {
  const p = cur(); if (!p) return alert('現場がありません');
  const { planXlsx } = await import('./koutei-xlsx.js');
  const act = actualMan(p);
  const u8 = await planXlsx(p, { actualMan: act ? { tobi: Object.fromEntries([...act.months].map(ym => [ym, act.tobi[ym] || 0])), doko: Object.fromEntries([...act.months].map(ym => [ym, act.doko[ym] || 0])) } : null, showAll: ui.showAll });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = `${(p.name || '現場').replace(/[\\/:*?"<>|]/g, '')}_山積み_${TODAY.replace(/-/g, '')}.xlsx`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------- 入力・ボタン ----------
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'); if (!el) return;
  const a = el.dataset.a;
  if (el.tagName === 'INPUT' && el.type === 'checkbox') return; // change で扱う
  if (panelH[a]) return panelH[a](el);
  if (a === 'close') return closePanel();
  if (a === 'upload') return $('file').click();
  if (a === 'xlsx') return downloadXlsx().catch(err => alert('Excelを作れませんでした：' + err.message));
  if (a === 'settings') return openSettings();
  if (a === 'bar') return openBar(el.dataset.id);
  if (a === 'addbar') return openBar(null);
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.closest('#panel') && el.dataset.f === 'trade' && panelH.change) return panelH.change();
  if (el.dataset.a === 'showall') { ui.showAll = el.checked; localStorage.setItem(KEY.all, ui.showAll ? '1' : '0'); return render(); }
  if (el.dataset.a === 'detail') { ui.detail = el.checked; localStorage.setItem(KEY.detail, ui.detail ? '1' : '0'); return render(); }
  if (el.dataset.in) {
    const p = cur(); if (!p) return;
    const v = el.value.replace(/[,，\s円]/g, '').normalize('NFKC'), t = el.dataset.t, ym = el.dataset.ym;
    if (v !== '' && !Number.isFinite(Number(v))) { alert('数字で入れてください'); return; }
    const actual = structuredClone(p.actual || {}); actual[t] = actual[t] || {}; actual[t][ym] = { ...(actual[t][ym] || {}), [el.dataset.in]: v === '' ? null : el.dataset.in === 'amt' ? Math.round(Number(v) * 10000) : Number(v) };
    saveSite(p.id, { ...p, actual });
  }
});
$('panel').addEventListener('click', e => { if (e.target === $('panel')) closePanel(); });
$('site').onchange = e => { ui.site = e.target.value; ui.scrolled = false; localStorage.setItem(KEY.site, ui.site); render(); };
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) onPdf(f); };
setInterval(() => { if (sync && !sync.demo && !sync.pending.length && document.visibilityState === 'visible' && $('panel').hidden) sync.refresh().then(ch => ch && render()).catch(() => { }); }, 60000);

// ---------- 体験モード（架空の現場・架空の手配表） ----------
function demoData() {
  const B = (name, start, end) => ({ name, start, end, section: '新築工事' });
  const raw = [
    B('仮設事務所設置', '2026-06-01', '2026-06-20'), B('仮囲い・場内整備', '2026-06-10', '2026-06-25'), B('既製杭打設', '2026-06-25', '2026-08-31'),
    B('掘削・床付・レベルコン①', '2026-08-20', '2026-09-20'), B('基礎躯体工事①', '2026-09-10', '2026-10-31'), B('1F床躯体工事①', '2026-10-20', '2026-11-30'),
    B('建物外周部埋戻し①', '2026-11-25', '2026-12-10'), B('建方準備', '2026-12-01', '2026-12-15'), B('鉄骨建方①', '2026-12-15', '2027-02-10'),
    B('外部足場組立', '2027-01-20', '2027-03-31'), B('本締め・溶接・デッキ敷', '2027-01-15', '2027-03-20'), B('2F床躯体工事', '2027-02-15', '2027-03-31'),
    B('3F床躯体工事', '2027-03-15', '2027-04-30'), B('4F床躯体工事', '2027-04-15', '2027-05-31'), B('RF床躯体工事', '2027-05-15', '2027-06-30'),
    B('内装工事', '2027-06-01', '2027-11-30'), B('外部足場解体', '2027-08-01', '2027-09-15'), B('外構工事', '2027-09-01', '2027-11-20'),
    B('120t クローラークレーン', '2026-12-01', '2027-06-30'),
  ].map((b, i) => ({ id: 'd' + i, ...b, color: '#0070c0' }));
  const plan = K.planFromSchedule({ bars: raw, axis: { months: ['2026-06', '2027-11'] }, title: '（体験）みなと台ビル新築工事 全体工程表', page: 1 });
  const c = K.compute(plan), disp = {};
  for (const ym of c.months.filter(m => m <= TODAY.slice(0, 7))) { // 予定の 85〜115% くらい出た架空の手配
    const [y, m] = ym.split('-').map(Number);
    for (let d = 1; d <= K.dim(y, m); d++) {
      const date = `${ym}-${String(d).padStart(2, '0')}`; if (date > TODAY) break;
      const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); if (wd === 0 || wd === 6) continue;
      const sites = [];
      for (const t of ['tobi', 'doko']) { const per = (c.total[t].man[ym] || 0) / K.workDays(ym, c.rate) * (0.85 + ((d * 7 + m) % 7) / 20); const n = Math.round(per); if (n > 0) sites.push({ name: 'みなと台ビル', sub: t === 'tobi' ? '鳶工' : '土工', n }); }
      disp[date] = { sites };
    }
    plan.actual.tobi = plan.actual.tobi || {}; plan.actual.tobi[ym] = { amt: Math.round((c.total.tobi.amt[ym] || 0) * 0.93) };
    plan.actual.doko = plan.actual.doko || {}; plan.actual.doko[ym] = { amt: Math.round((c.total.doko.amt[ym] || 0) * 1.04) };
  }
  plan.dispatchNames = ['tobi|みなと台ビル', 'doko|みなと台ビル'];
  return { plan, disp };
}

boot();
