// 経費精算（補助）の画面。データは非公開リポジトリに暗号化して保存（パトロール履歴と同じ合言葉・同じ鍵）
import CFG from './keihi-config.js';
import { encryptSecret, decryptSecret } from './crypto.js';
import { GitHubStore, ConflictError } from './store.js';
import { PhotoStore, shrinkImage } from './patrol-notes.js';
import * as K from './keihi-core.js';
import * as R from './keihi-read.js';
import { writeXlsx, readXlsx } from './keihi-xlsx.js';
import { buildWorkbook, fileName, DISCLAIMER } from './keihi-export.js';

const $ = s => document.querySelector(s), main = $('#main');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const yen = K.yen;
const S = { demo: new URLSearchParams(location.search).has('demo'), view: 'month', read: null, card: null, busy: false, edits: new Map() };
const DOC = `${CFG.dir}/keihi.json`;
const READ_CONCURRENCY = 3, YEN_PER_PHOTO = 10; // 1枚（領収書数枚）あたりの目安。実際の費用は読み取り後に出す

// ---------- 読み込み・保存 ----------
async function openDoc(doc) { const t = await decryptSecret(doc.blob, S.pass); if (t == null) throw new Error('合言葉が違うか、データが壊れています'); return JSON.parse(t); }
async function load() {
  if (S.demo) { S.data = demoData(); S.sha = null; return; }
  S.store = S.store || new GitHubStore({ owner: CFG.owner, repo: CFG.repo, branch: CFG.branch, path: DOC, token: S.token });
  S.photos = S.photos || new PhotoStore({ owner: CFG.owner, repo: CFG.repo, branch: CFG.branch, token: S.token });
  try { const r = await S.store.load(); S.data = { ...K.DEFAULT_DATA(), ...(await openDoc(r.doc)) }; S.sha = r.sha; }
  catch (e) { if (!/404/.test(e.message)) throw e; S.data = K.DEFAULT_DATA(); S.sha = undefined; }
  S.data.imports = { ...K.DEFAULT_DATA().imports, ...(S.data.imports || {}) };
  reapplyEdits();
}
// 変更して保存（ぶつかったら読み直して同じ変更をもう一度）。fn は data を直接書き換える
async function change(fn, msg, { quiet = false, rerender = true } = {}) {
  if (S.demo) { const r = fn(S.data); if (rerender) render(); if (!quiet) toast('（お試し：保存はしません）'); return r === undefined ? true : r; }
  for (let i = 0; i < 4; i++) {
    const next = structuredClone(S.data), r = fn(next);
    const doc = { schema: K.SCHEMA, kind: 'keihi', blob: await encryptSecret(JSON.stringify(next), S.pass, 300000) };
    try { S.sha = await S.store.save(doc, S.sha, `経費：${msg}（暗号化）`); S.data = next; reapplyEdits(); if (rerender) render(); if (!quiet) toast('保存しました'); return r === undefined ? true : r; }
    catch (e) { if (!(e instanceof ConflictError)) { toast('保存できませんでした：' + (e.auth ? '鍵の期限切れかもしれません' : e.message)); return false; } await load(); }
  }
  toast('ほかの端末と同時に保存されたため、保存できませんでした。もう一度どうぞ'); return false;
}
function toast(t) { $('#status').textContent = t; clearTimeout(S.tt); S.tt = setTimeout(() => { $('#status').textContent = statusText(); }, 3500); }
const statusText = () => S.demo ? 'お試し表示（架空のデータ）' : '補助資料（正式な保存先ではありません）';

// ---------- 画面：月の明細 ----------
const catOpts = (sel, blank = true) => (blank ? `<option value="">費目を選ぶ</option>` : '') + K.CATS.map(c => `<option ${c.name === sel ? 'selected' : ''}>${c.name}</option>`).join('');
const srcPill = e => e.src === 'gmail' ? `<span class="pill ai">Gmail${e.ai ? '・AI' : ''}</span>` : e.src === 'card' ? '<span class="pill">カード</span>' : e.src === 'photo' ? '<span class="pill">写真</span>' : e.src === 'phone' ? '<span class="pill">携帯PDF</span>' : e.src === 'excel' ? '<span class="pill">Excel</span>' : '';
const evIcons = e => (e.photo ? (e.photoMime === 'application/pdf' ? '📄' : '📷') : '') + (e.receipt && e.receipt.pdfUrl ? '📄' : '');
function entRow(e) {
  const warn = needsCheck(e);
  return `<div class="ent" data-ent="${esc(e.id)}"><div class="d">${e.dateUnknown ? '—' : md(e.date)}</div><div class="n"><b>${esc(e.vendor || '（支払先なし）')}</b><span class="pill">${esc(e.cat)}</span>${srcPill(e)}${warn ? '<span class="pill w">要確認</span>' : ''}<span class="small muted">${evIcons(e)} ${esc(e.memo || '')}</span></div><div class="a">${yen(e.amount)}</div></div>`;
}
// 要確認（支払先なし・飲食で人数なし）
const needsCheck = e => !K.norm(e.vendor) || /内容未記入/.test(e.vendor) || (K.MEAL_CATS.includes(e.cat) && !(e.people > 0) && e.src !== 'excel');
function viewMonth() {
  const [y, m] = S.ym.split('-').map(Number), fy = K.fyOf(S.ym + '-01'), inFy = e => K.fyOf(e.date) === fy, all = K.entriesOf(S.data.entries, fy, m), sum = l => l.reduce((t, e) => t + Number(e.amount), 0);
  const byCat = K.CAT_NAMES.map(c => { const l = all.filter(e => e.cat === c); return [c, sum(l), l.length]; }).sort((a, b) => (b[2] > 0) - (a[2] > 0));
  const warnN = all.filter(needsCheck).length;
  const f = S.fcat || '', inCat = f === '要確認' ? all.filter(needsCheck) : f ? all.filter(e => e.cat === f) : all;
  // 費目の中をさらに支払先で（例：旅費交通費 → 〇〇駐車場だけ）。ボタンはその年度（4月〜翌3月）に出てきた支払先と「よく使う」から出す（今月まだ無くても選べる）
  const realCat = f && f !== '要確認', placeholder = v => !K.norm(v) || /内容未記入/.test(v);
  const yearCat = realCat ? S.data.entries.filter(e => e.cat === f && inFy(e) && !placeholder(e.vendor)) : [];
  const venNames = realCat ? [...new Set([...yearCat.map(e => e.vendor), ...(S.data.templates || []).filter(t => t.cat === f).map(t => t.vendor)])] : [];
  const vens = venNames.map(v => { const l = inCat.filter(e => e.vendor === v); return [v, sum(l), l.length, yearCat.filter(e => e.vendor === v).length]; }).sort((a, b) => b[2] - a[2] || b[3] - a[3]);
  const fv = realCat && S.fvendor ? S.fvendor : '', q = K.norm(S.fq || '');
  const hit = e => (!fv || e.vendor === fv) && (!q || `${e.vendor} ${e.memo || ''}`.includes(q));
  const list = inCat.filter(hit);
  const narrowed = !!(fv || q), yearV = narrowed ? S.data.entries.filter(e => inFy(e) && (!realCat || e.cat === f) && hit(e)) : [];
  const pend = S.data.imports.pending.length;
  const chip = (key, label, zero) => `<button type="button" class="chip ${f === key ? 'on' : ''} ${zero ? 'zero' : ''}" data-fcat="${esc(key)}">${label}</button>`;
  return `<div class="sw"><button data-ym="-1">◀</button><b>${y}年${m}月</b><button data-ym="1">▶</button></div>
  ${pend ? `<div class="note">✉️ Gmail の領収書で、入れるか決めていないものが ${pend} 件あります。<a href="#add">まとめ入力 →</a></div>` : ''}
  <p class="small muted" style="margin:4px 2px 0">費目をタップすると、その費目だけ表示（もう一度で全部）</p>
  <div class="chips">${chip('', `すべて ${yen(sum(all))}`)}${byCat.map(([c, v, n]) => chip(c, n ? `${c} ${yen(v)}<small class="muted">（${n}）</small>` : c, !n)).join('')}${warnN ? chip('要確認', `⚠️ 要確認 ${warnN}件`) : ''}</div>
  ${realCat ? `<p class="small muted" style="margin:8px 2px 0">「${esc(f)}」の支払先で絞る</p>${vens.length ? `<div class="chips">${vens.map(([v, a, n]) => `<button type="button" class="chip ${fv === v ? 'on' : ''} ${n ? '' : 'zero'}" data-fven="${esc(v)}">${esc(v)}${n ? ` ${yen(a)}<small class="muted">（${n}）</small>` : '<small>（この月なし）</small>'}</button>`).join('')}</div>` : '<p class="small muted" style="margin:2px">この費目の支払先は、まだ今年度入っていません（Excelから取り込んだ分は支払先が空のため出ません）。まとめ入力で入れると、ここにボタンが出ます。</p>'}` : ''}
  <input type="search" id="fq" value="${esc(S.fq || '')}" placeholder="🔍 支払先・メモで探す（例：駐車場）" style="margin:8px 0" enterkeyhint="search">
  <div class="sum"><div><small>合計</small><b>${yen(sum(list))}</b></div><div><small>件数</small><b>${list.length}</b></div>${narrowed ? `<div><small>${fy}年度の合計</small><b>${yen(sum(yearV))}</b><small>${yearV.length}件</small></div>` : f && f !== '要確認' && sum(all) ? `<div><small>月の中の割合</small><b>${Math.round(sum(list) / sum(all) * 100)}%</b></div>` : ''}</div>
  <div class="card">${list.length ? list.map(entRow).join('') + '<p class="small muted" style="margin:8px 0 0">明細をタップすると、費目や金額を直せます</p>' : (f || narrowed) && all.length ? `<p class="muted">この月には当てはまる明細がありません。</p>` : '<p class="muted">この月の明細はまだありません。下の「＋1件」か「まとめ入力」から入れてください。</p>'}</div>
  <button class="primary fab" data-new>＋1件</button>`;
}
function entryForm(e) {
  const n = e || { date: S.ym === jstToday().slice(0, 7) ? jstToday() : S.ym + '-01', vendor: '', memo: '', amount: '', cat: '', people: '', party: '' };
  S.form = { id: e ? e.id : null, old: e || null, cat: n.cat };
  const sug = n.vendor ? K.suggest(n.vendor, n.memo, S.data) : { cat: '', why: '' };
  sheet(`<h3>${e ? '明細を直す' : '1件入れる'}</h3>
  <label class="f">日付</label><input type="date" id="fdate" value="${esc(n.date)}">
  <label class="f">支払先（店・会社）</label><input type="text" id="fvendor" list="vendors" value="${esc(n.vendor)}" autocomplete="off"><datalist id="vendors">${K.vendorsOf(S.data.entries).slice(0, 300).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
  <label class="f">金額（税込・円）</label><input type="number" inputmode="numeric" id="famount" value="${esc(n.amount)}">
  <label class="f">費目 <span id="fwhy" class="small">${sug.why ? `（自動：${esc(sug.why)}）` : ''}</span></label>
  <div class="chips" id="fcats">${K.CATS.map(c => `<button type="button" class="chip ${c.name === n.cat ? 'on' : ''} ${!n.cat && c.name === sug.cat ? 'sug' : ''}" data-cat="${c.name}" title="${c.desc}">${c.name}</button>`).join('')}</div>
  <div id="fmeal" ${K.MEAL_CATS.includes(n.cat) ? '' : 'hidden'}><label class="f">人数（自分も入れて）・相手（会社名など）</label><div style="display:flex;gap:6px"><input type="number" inputmode="numeric" id="fpeople" style="max-width:90px" value="${esc(n.people || '')}" placeholder="人数"><input type="text" id="fparty" value="${esc(n.party || '')}" placeholder="相手"></div></div>
  <label class="f">内容・メモ（任意）</label><input type="text" id="fmemo" value="${esc(n.memo || '')}">
  ${e && e.receipt && (e.receipt.pdfUrl || e.receipt.mailUrl) ? `<p class="small">根拠：${e.receipt.pdfUrl ? `<a href="${esc(e.receipt.pdfUrl)}" target="_blank" rel="noopener">PDF</a> ` : ''}${e.receipt.mailUrl ? `<a href="${esc(e.receipt.mailUrl)}" target="_blank" rel="noopener">メール</a>` : ''}${e.receipt.orderNo ? `（注文番号 ${esc(e.receipt.orderNo)}）` : ''}</p>` : ''}
  ${e && e.photo ? `<div class="ph" data-phpath="${esc(e.photo)}">根拠を読み込み中…</div>` : ''}
  <p id="ferr" style="color:var(--ng)"></p>
  <div style="display:flex;gap:8px">${e ? '<button class="danger" data-del>削除</button>' : ''}<button class="primary" style="flex:1" data-save>保存</button></div>`);
  if (!n.cat && sug.cat) S.form.sugCat = sug.cat;
  const ph = $('#sheet [data-phpath]'); if (ph) showPhoto(ph);
}
function pickCat(cat) { S.form.cat = cat; for (const b of document.querySelectorAll('#fcats .chip')) { b.classList.toggle('on', b.dataset.cat === cat); b.classList.remove('sug'); } $('#fmeal').hidden = !K.MEAL_CATS.includes(cat); }
function vendorTyped() { if (S.form.cat && !S.form.sugCat) return; const s = K.suggest($('#fvendor').value, $('#fmemo').value, S.data); S.form.sugCat = s.cat; $('#fwhy').textContent = s.why ? `（自動：${s.why}）` : ''; for (const b of document.querySelectorAll('#fcats .chip')) { b.classList.toggle('sug', !S.form.cat && b.dataset.cat === s.cat); } $('#fmeal').hidden = !K.MEAL_CATS.includes(S.form.cat || s.cat); }
async function saveEntry() {
  const F = S.form, now = new Date().toISOString(), old = F.old || {};
  const e = { ...old, id: F.id || K.newId(), date: $('#fdate').value, vendor: K.norm($('#fvendor').value), amount: Math.round(Number($('#famount').value) || 0), cat: F.cat || F.sugCat || '', memo: K.norm($('#fmemo').value), src: old.src || 'manual', created: old.created || now, updated: now };
  const p = $('#fpeople') ? Number($('#fpeople').value) : 0; e.people = K.MEAL_CATS.includes(e.cat) && p > 0 ? p : undefined; e.party = K.MEAL_CATS.includes(e.cat) ? K.norm($('#fparty').value) : undefined;
  if (old.dateUnknown && e.date !== old.date) delete e.dateUnknown;
  const err = K.validEntry(e); if (err) { $('#ferr').textContent = err; return; }
  closeSheet(); S.ym = e.date.slice(0, 7);
  await change(d => { d.entries = K.upsert(d.entries, e); K.learn(d, e.vendor, e.cat); }, F.id ? '明細を直す' : '明細を追加');
}
async function deleteEntry(id) {
  const e = S.data.entries.find(x => x.id === id); if (!e || !confirmInline('この明細を削除します')) return;
  closeSheet(); await change(d => { d.entries = d.entries.filter(x => x.id !== id); }, '明細を削除');
}
// 確かめ（ダイアログを使わず、2回押しで確定）
function confirmInline(msg) { const b = $('#sheet [data-del]'); if (b && b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'もう一度押すと削除'; $('#ferr').textContent = msg; return false; } return true; }
async function showPhoto(el) {
  try { const b = S.demo ? null : await S.photos.get(el.dataset.phpath, S.pass); if (!b) { el.textContent = '（お試し：写真なし）'; return; } const u = URL.createObjectURL(b); el.innerHTML = b.type === 'application/pdf' ? `<a class="btn wide" href="${u}" target="_blank" rel="noopener">📄 保存した PDF を開く</a>` : `<img src="${u}" alt="領収書の写真">`; }
  catch (e) { el.textContent = '写真を読めませんでした：' + e.message; }
}

// ---------- 画面：まとめ入力 ----------
function viewAdd() {
  const d = S.data, hasKey = !!(d.claude && d.claude.key), hasGas = !!(d.gas && d.gas.url && d.gas.token);
  return `<h2>まとめ入力</h2>
  ${reviewBlock()}
  <div class="card"><h3>📷 領収書をまとめて読む（紙の写真・PDF）</h3>
    <p class="small muted">机に4〜6枚並べて撮った写真を、何枚でもまとめて選んでください（iPhone の「書類をスキャン」でもOK）。メールやサイトでもらった領収書の PDF もここで一緒に選べます。AI が全部読んで一覧にします。黄色の行だけ確認すれば大丈夫です。</p>
    ${hasKey || S.demo ? `<div style="display:flex;gap:8px"><label class="filebtn" style="flex:1">📷 写真を選ぶ<input type="file" id="rfiles" accept="image/*" multiple hidden></label><label class="filebtn" style="flex:1">📄 PDF を選ぶ<input type="file" id="rpdfs" accept="application/pdf,.pdf" multiple hidden></label></div>
      <p class="small muted" style="margin:4px 0 0">PDF は「ファイル」アプリやメールで保存した領収書。どちらも複数まとめて選べます。</p>
      <label class="small" style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" id="rkeep" ${d.keepPhotos === false ? '' : 'checked'}> 写真・PDF も根拠として保存する（暗号化）</label>
      <p class="small muted">費用の目安：写真1枚あたり約${YEN_PER_PHOTO}円（Claude の API）。${d.readCost ? `これまでの読み取り：約${Math.round(d.readCost)}円` : ''}</p>` : '<p class="note">使う前に、設定で Claude の API キーを入れてください。<a href="#settings">設定へ</a></p>'}
    ${readProgress()}
  </div>
  ${bulkCard()}
  <div class="card"><h3>📱 携帯料金（ドコモの請求書 PDF）</h3>
    <p class="small muted">My docomo の「料金・明細」から請求書（料金明細）を PDF で保存して選ぶだけ。何か月分でもまとめて選べます。AI が請求額を読んで「通信費」で下の確認一覧に入れます。PDF は根拠として暗号化して保存します。</p>
    <label class="f">仕事で使っている割合（請求額に掛けます）</label><div style="display:flex;gap:6px;align-items:center"><input type="number" inputmode="numeric" id="pratio" min="1" max="100" value="${esc(d.phoneRatio || 100)}" style="max-width:110px"><b>%</b></div>
    ${hasKey || S.demo ? `<label class="filebtn" style="margin-top:8px">📄 PDF を選ぶ（複数OK）<input type="file" id="pfiles" accept="application/pdf,.pdf" multiple hidden></label>` : '<p class="note">使う前に、設定で Claude の API キーを入れてください。<a href="#settings">設定へ</a></p>'}
    ${S.phone ? `<div class="note">携帯の PDF：${S.phone.done}/${S.phone.n}件 ${S.phone.running ? '…読み取り中' : '終わり'}${S.phone.errs.length ? `<br>${S.phone.errs.map(esc).join('<br>')}` : ''}</div>` : ''}
  </div>
  <div class="card"><h3>💳 カード明細（CSV）</h3>
    <p class="small muted">AMEX のサイト（ご利用明細 → ダウンロード → CSV）から明細を落として選ぶだけ。個人カードなので、会社の経費だけチェックして入れます。チェックを外した支払先は「私用」として覚えて、次から最初からチェックなしになります。経費で入れた支払先は次から最初からチェック済み。</p>
    <label class="f">カードの名前（明細に残す）</label><input type="text" id="ccard" value="${esc(d.lastCard || 'AMEX')}">
    <label class="filebtn" style="margin-top:8px">💳 CSV を選ぶ<input type="file" id="cfile" accept=".csv,text/csv" hidden></label>
  </div>
  <div class="card"><h3>✉️ Gmail の AI の領収書</h3>
    ${hasGas || S.demo ? `<p class="small muted">毎朝自動で取り込みます（ChatGPT・Claude・Grok・Google AI など）。${d.imports.lastRun ? `最後に取り込んだ日時：${esc(d.imports.lastRun.slice(0, 16).replace('T', ' '))}` : ''}</p><button class="wide" data-gas>今すぐ取り込む</button>` : '<p class="note">最初に1回だけ設定が要ります（5分）。<a href="#settings">設定へ</a></p>'}
    ${pendingBlock()}
  </div>
  <div class="card"><h3>📗 今までの Excel（経費精算集計表）を取り込む</h3>
    <p class="small muted">前の年度の分を入れておくと、前年度比のコメントが出せます。各月シートの金額を、その月の1日付けで入れます（日付は不明として扱う）。</p>
    <label class="f">何年度の表？（2026年度＝2026年4月〜2027年3月）</label><input type="number" id="xyear" value="${K.fyOf(S.ym + '-01')}">
    <label class="f">表の区切り</label><select id="xkind"><option value="fy">4月〜翌3月（年度）</option><option value="cal">1月〜12月（昔の暦年の表。入れた数字の年）</option></select>
    <label class="filebtn" style="margin-top:8px">📗 Excel（.xlsx）を選ぶ<input type="file" id="xfile" accept=".xlsx" hidden></label>
  </div>`;
}
function readProgress() {
  const r = S.read; if (!r) return '';
  const done = r.items.filter(x => x.status === 'done').length, fail = r.items.filter(x => x.status === 'fail');
  return `<div class="note">読み取り：${done}/${r.items.length}枚 ${r.running ? '…読み取り中（画面はこのままで）' : '終わり'}${r.cost ? `（約${Math.round(r.cost)}円）` : ''}
    ${fail.length ? `<br>⚠ 読めなかった写真 ${fail.length}枚：${fail.map(x => esc(x.name) + '（' + esc(x.err) + '）').join('、')}${r.running ? '' : '<br><button data-retry>読めなかった写真をもう一度</button>'}` : ''}</div>`;
}
// 確認する一覧（写真・カード明細どちらも）
function reviewBlock() {
  const rows = (S.data.imports.draft || []); if (!rows.length) return '';
  const low = rows.filter(r => r.confidence === 'low' || r.dup), ok = rows.filter(r => !(r.confidence === 'low' || r.dup)), on = rows.filter(r => r.checked).length;
  const one = r => `<div class="rv ${r.private ? 'dup' : ''} ${r.confidence === 'low' ? 'low' : ''} ${r.dup ? 'dup' : ''}" data-rv="${esc(r.key)}">
    <div class="top"><input type="checkbox" data-rck ${r.checked ? 'checked' : ''}><b style="flex:1">${esc(r.vendor || '（支払先が読めない）')}</b><b>${yen(r.amount)}</b></div>
    ${r.kind === 'phone' && r.memo ? `<div class="small muted">${esc(r.memo)}</div>` : ''}
    ${r.note || r.dupNote ? `<div class="small" style="color:#9a3412">${esc([r.note, r.dupNote].filter(Boolean).join(' ／ '))}</div>` : ''}
    <div class="g"><input type="date" data-rf="date" value="${esc(r.date)}"><input type="number" inputmode="numeric" data-rf="amount" value="${esc(r.amount)}">
    <input type="text" class="full" data-rf="vendor" value="${esc(r.vendor)}" placeholder="支払先"><select data-rf="cat">${catOpts(r.cat)}</select><input type="number" inputmode="numeric" data-rf="people" value="${esc(r.people || '')}" placeholder="人数（飲食）"></div></div>`;
  return `<div class="card" style="border:2px solid var(--accent)"><h3 data-rhead>確認して入れる（${rows.length}件・チェック ${on}件）</h3>
    <p class="small muted">${low.length ? `黄色・薄い行（${low.length}件）だけ見てください。` : ''}読み取りに自信のある ${ok.length} 件は下にまとめてあります。この一覧は暗号化して下書き保存しているので、閉じても消えません。</p>
    ${low.map(one).join('')}
    ${ok.length ? `<details ${low.length ? '' : 'open'}><summary class="small">自信のある ${ok.length} 件を見る</summary>${ok.map(one).join('')}</details>` : ''}
    <div style="display:flex;gap:8px;margin-top:8px"><button class="danger" data-rclear>下書きを捨てる</button><button class="primary" style="flex:1" data-radd>チェックした ${on} 件を入れる</button></div></div>`;
}
function pendingBlock() {
  const p = S.data.imports.pending; if (!p.length) return '';
  return `<h3 style="margin-top:12px">入れるか選んでください（${p.length}件）</h3><p class="small muted">AI 以外（Apple Music・iCloud・新聞など）や、ドル払いのもの。私用なら「無視」。ドルは円の金額に直してから入れてください。</p>` +
    p.map(r => `<div class="rv" data-pend="${esc(r.id)}"><div class="top"><b style="flex:1">${esc(r.date)} ${esc(r.vendor)}</b><b>${r.currency && r.currency !== 'JPY' ? esc(r.currency) + ' ' + r.amount : yen(r.amount)}</b></div><div class="small muted">${esc(r.item || '')} ${r.pdfUrl ? `<a href="${esc(r.pdfUrl)}" target="_blank" rel="noopener">PDF</a>` : ''}</div>
    <div class="g">${r.currency && r.currency !== 'JPY' ? `<input type="number" inputmode="numeric" data-pyen placeholder="円の金額（カード明細の額）" class="full">` : ''}<select data-pcat>${catOpts(r.cat)}</select><div style="display:flex;gap:6px"><button data-pign style="flex:1">無視</button><button class="primary" data-pok style="flex:1">入れる</button></div></div></div>`).join('');
}

// --- 写真の一括読み取り（多い前提：3枚ずつ並べて送る・429 は待ってやり直し・途中で下書き保存） ---
async function startRead(files) {
  if (!files.length) return;
  const keep = $('#rkeep') ? $('#rkeep').checked : true;
  if ((S.data.keepPhotos !== false) !== keep) await change(d => { d.keepPhotos = keep; }, '写真の保存の設定', { quiet: true, rerender: false });
  S.read = { items: [...files].map((f, i) => ({ f, name: f.name || `写真${i + 1}`, status: 'wait' })), running: true, cost: 0, keep };
  await runRead();
}
async function runRead() {
  const r = S.read; r.running = true; render();
  let lastSave = Date.now(), unsaved = [];
  const flush = async () => { if (!unsaved.length) return; const add = unsaved; unsaved = []; await change(d => { d.imports.draft = [...(d.imports.draft || []), ...add]; d.readCost = (d.readCost || 0) + add.reduce((t, x) => t + (x._cost || 0), 0); }, `写真の読み取り ${add.length}件を下書き`, { quiet: true, rerender: false }); };
  const worker = async () => {
    for (;;) {
      const it = r.items.find(x => x.status === 'wait'); if (!it) return; it.status = 'run';
      try {
        const rows = await readOne(it, r.keep);
        it.status = 'done'; unsaved.push(...rows);
        if (Date.now() - lastSave > 20000 || unsaved.length >= 25) { lastSave = Date.now(); await flush(); }
      } catch (e) { it.status = 'fail'; it.err = e.message; }
      renderProgress();
    }
  };
  await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
  await flush(); r.running = false; render();
  const n = (S.data.imports.draft || []).length; toast(`読み取りが終わりました（確認待ち ${n}件）`);
}
function renderProgress() { if (S.view !== 'add') return; const el = main.querySelector('.card .note'); render(); if (el) { /* 再描画で更新 */ } }
async function readOne(it, keep) {
  const head = new Uint8Array(await it.f.slice(0, 8).arrayBuffer());
  const isPdf = R.isPdfBytes(head) || it.f.type === 'application/pdf';
  if (isPdf && it.f.size > 20 * 1024 * 1024) throw new Error('PDF が大きすぎます（20MB まで）');
  if (isPdf && !R.isPdfBytes(head)) throw new Error('PDF として開けませんでした（壊れているか、PDF ではないファイルです）');
  let u8;
  try { u8 = isPdf ? new Uint8Array(await it.f.arrayBuffer()) : new Uint8Array(await (await shrinkImage(it.f, { maxEdge: 2576, maxBytes: 3.5 * 1024 * 1024 })).blob.arrayBuffer()); }
  catch (e) { throw new Error(isPdf ? 'PDF を読み込めませんでした' : '写真を読み込めませんでした（JPEG・PNG・HEIC か、PDF なら「PDF を選ぶ」から）'); }
  const mime = isPdf ? 'application/pdf' : 'image/jpeg';
  let photo = '';
  if (keep && !S.demo) { photo = `${CFG.dir}/photos/${jstToday().slice(0, 7)}/${K.newId()}.json`; await S.photos.put(photo, u8, S.pass, mime); }
  if (S.demo) { await new Promise(ok => setTimeout(ok, 600)); return demoRead(it.name); }
  const body = JSON.stringify(R.buildReadRequest(b64(u8), mime));
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: R.READ_HEADERS(S.data.claude.key), body });
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { const wait = Number(res.headers.get('retry-after')) || 5 * 2 ** attempt; await new Promise(ok => setTimeout(ok, wait * 1000)); continue; }
    const j = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('API キーが違うか無効です（設定で入れ直してください）');
    if (!res.ok) throw new Error((j && j.error && j.error.message) || `読み取りに失敗（${res.status}）`);
    const cost = R.usageYen(j.usage); S.read.cost += cost;
    const rows = R.parseReadResponse(j, S.data);
    if (!rows.length) throw new Error('領収書が見つかりませんでした');
    return rows.map((x, i) => ({ ...x, key: `${K.newId()}-${i}`, kind: 'photo', photo, photoMime: isPdf ? mime : undefined, _cost: i === 0 ? cost : 0, dupNote: x.dup ? 'もう入っている明細と同じかも（同じ金額・近い日付）。重ねて入れないなら外す' : '', checked: x.checked && !x.dup }));
  }
}
// --- 同じ領収書をまとめて入れる（駐車場など）：支払先・金額・費目を1回入れて、日付をカレンダーでタップ ---
function bulkState() {
  if (!S.bulk) { const t = (S.data.templates || [])[0] || {}; S.bulk = { ym: S.ym, days: new Set(), amt: {}, vendor: t.vendor || '', amount: t.amount || '', cat: t.cat || '', memo: t.memo || '' }; }
  return S.bulk;
}
function bulkCard() {
  const B = bulkState(), [y, m] = B.ym.split('-').map(Number), first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const tpl = S.data.templates || [], cat = B.cat || (B.vendor ? K.suggest(B.vendor, B.memo, S.data).cat : '');
  const have = new Set(S.data.entries.filter(e => B.vendor && e.vendor === K.norm(B.vendor) && e.date.startsWith(B.ym)).map(e => Number(e.date.slice(8))));
  const cells = [...Array(first).fill('<span></span>'), ...Array.from({ length: n }, (_, i) => { const d = i + 1; return `<button type="button" class="day ${B.days.has(d) ? 'on' : ''} ${have.has(d) ? 'had' : ''}" data-bday="${d}">${d}</button>`; })].join('');
  const days = [...B.days].sort((a, b) => a - b), tot = days.reduce((t, d) => t + (Number(B.amt[d] ?? B.amount) || 0), 0);
  return `<div class="card"><h3>🅿️ 同じ領収書をまとめて入れる（駐車場など）</h3>
    <p class="small muted">支払先・金額・費目を1回入れて、日付をカレンダーでタップするだけ。日によって金額が違うときは下の一覧で直せます。</p>
    ${tpl.length ? `<div class="chips">${tpl.map((t, i) => `<button type="button" class="chip" data-btpl="${i}">${esc(t.vendor)} ${yen(t.amount)}</button>`).join('')}</div>` : ''}
    <label class="f">支払先</label><input type="text" id="bvendor" list="vendors" value="${esc(B.vendor)}" placeholder="例：〇〇パーキング">
    <div style="display:flex;gap:8px"><div style="flex:1"><label class="f">1枚の金額（円）</label><input type="number" inputmode="numeric" id="bamount" value="${esc(B.amount)}"></div>
    <div style="flex:1"><label class="f">費目</label><select id="bcat">${catOpts(cat)}</select></div></div>
    <label class="f">内容・メモ（任意。例：社用車の駐車）</label><input type="text" id="bmemo" value="${esc(B.memo)}">
    <div class="sw" style="margin-top:10px"><button type="button" data-bym="-1">◀</button><b>${y}年${m}月</b><button type="button" data-bym="1">▶</button></div>
    <div class="cal">${'日月火水木金土'.split('').map(w => `<span class="w">${w}</span>`).join('')}${cells}</div>
    ${have.size ? '<p class="small muted">点線の日：同じ支払先がもう入っている日</p>' : ''}
    ${days.length ? `<div style="margin-top:8px">${days.map(d => `<div style="display:flex;align-items:center;gap:8px;margin:4px 0"><b style="min-width:56px">${m}/${d}</b><input type="number" inputmode="numeric" data-bamt="${d}" value="${esc(B.amt[d] ?? B.amount)}"></div>`).join('')}</div>` : ''}
    <button class="primary wide" style="margin-top:8px" data-bsave ${days.length ? '' : 'disabled'}>${days.length ? `${days.length}件（${yen(tot)}）を入れる` : '日付をタップしてください'}</button>
  </div>`;
}
async function bulkSave() {
  const B = bulkState(), vendor = K.norm(B.vendor), cat = $('#bcat') ? $('#bcat').value : B.cat, memo = K.norm(B.memo), now = new Date().toISOString();
  const days = [...B.days].sort((a, b) => a - b);
  if (!vendor) return toast('支払先を入れてください'); if (!cat) return toast('費目を選んでください');
  const rows = days.map(d => ({ date: `${B.ym}-${String(d).padStart(2, '0')}`, amount: Math.round(Number(B.amt[d] ?? B.amount) || 0) }));
  if (rows.some(r => !(r.amount > 0))) return toast('金額が入っていない日があります');
  const res = await change(dd => {
    let added = 0, skip = 0;
    for (const r of rows) {
      if (dd.entries.some(e => e.date === r.date && e.vendor === vendor && Number(e.amount) === r.amount)) { skip++; continue; }
      dd.entries.push({ id: K.newId(), date: r.date, vendor, memo, amount: r.amount, cat, src: 'manual', created: now, updated: now }); added++;
    }
    K.learn(dd, vendor, cat);
    const t = { vendor, amount: Math.round(Number(B.amount) || 0), cat, memo };
    dd.templates = [t, ...(dd.templates || []).filter(x => !(x.vendor === vendor && x.amount === t.amount))].slice(0, 6);
    return `${added}件を入れました${skip ? `（同じ日・同じ金額がもう入っていた ${skip}件は飛ばしました）` : ''}`;
  }, `${vendor} ${rows.length}件をまとめて追加`, { quiet: true });
  if (res) { B.days = new Set(); B.amt = {}; toast(res); render(); }
}
// --- 携帯料金の PDF（1件ずつ順に。PDF は根拠として暗号化して保存） ---
async function readPhones(files) {
  if (S.phone && S.phone.running) return toast('読み取り中です。終わってからもう一度どうぞ');
  const ratio = S.data.phoneRatio || 100;
  S.phone = { n: files.length, done: 0, errs: [], running: true }; render();
  for (const f of files) {
    try {
      if (f.size > 20 * 1024 * 1024) throw new Error('PDF が大きすぎます（20MB まで）');
      const u8 = new Uint8Array(await f.arrayBuffer());
      let j, cost = 0;
      if (S.demo) { await new Promise(ok => setTimeout(ok, 500)); j = demoPhone(); }
      else {
        const body = JSON.stringify(R.buildPhoneRequest(b64(u8)));
        for (let attempt = 0; ; attempt++) {
          const res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: R.READ_HEADERS(S.data.claude.key), body });
          if ((res.status === 429 || res.status >= 500) && attempt < 4) { const wait = Number(res.headers.get('retry-after')) || 5 * 2 ** attempt; await new Promise(ok => setTimeout(ok, wait * 1000)); continue; }
          j = await res.json().catch(() => null);
          if (res.status === 401) throw new Error('API キーが違うか無効です（設定で入れ直してください）');
          if (!res.ok) throw new Error((j && j.error && j.error.message) || `読み取りに失敗（${res.status}）`);
          break;
        }
        cost = R.usageYen(j.usage);
      }
      const row = R.parsePhoneResponse(j, S.data, ratio);
      if ((S.data.imports.draft || []).some(x => x.kind === 'phone' && x.key === row.key)) throw new Error(`${f.name}：同じ請求書がもう確認一覧にあります`);
      let photo = '';
      if (!S.demo) { photo = `${CFG.dir}/photos/${(row.date || jstToday()).slice(0, 7)}/${K.newId()}.json`; await S.photos.put(photo, u8, S.pass, 'application/pdf'); }
      const add = { ...row, kind: 'phone', photo, photoMime: 'application/pdf', _cost: cost, dupNote: '' };
      await change(d => { d.imports.draft = [...(d.imports.draft || []), add]; d.readCost = (d.readCost || 0) + cost; }, '携帯料金の PDF を下書き', { quiet: true, rerender: false });
    } catch (e) { S.phone.errs.push(e.message.includes(f.name) ? e.message : `${f.name}：${e.message}`); }
    S.phone.done++; if (S.view === 'add') render();
  }
  S.phone.running = false; render();
  toast(S.phone.errs.length ? `読めなかった PDF が ${S.phone.errs.length}件あります` : '携帯料金を読み取りました（上の確認一覧で確認して入れてください）');
}
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
// 確認一覧で触った内容。保存の途中（暗号化に数秒かかる）に S.data が差し替わっても消えないよう、
// 下書きを入れるか捨てるまで覚えておいて、差し替えのたびに当て直す

function applyEdit(r, field, value) {
  if (field === 'checked') r.checked = value; else if (field === 'amount' || field === 'people') r[field] = Math.round(Number(value) || 0); else r[field] = K.norm(value);
  if (field !== 'checked' && r.date && r.amount && r.vendor) { if (r.confidence === 'low') r.confidence = 'medium'; r.checked = true; }
}
function reapplyEdits() {
  if (!S.edits.size || !S.data || !S.data.imports) return;
  for (const r of S.data.imports.draft || []) { const ed = S.edits.get(r.key); if (ed) for (const [f, v] of ed) applyEdit(r, f, v); }
}
function reviewEdit(key, field, value) {
  const r = (S.data.imports.draft || []).find(x => x.key === key); if (!r) return;
  if (!S.edits.has(key)) S.edits.set(key, []);
  const ed = S.edits.get(key); ed.push([field, value]); if (field !== 'checked' && r.date && r.amount && r.vendor) ed.push(['checked', true]);
  applyEdit(r, field, value);
  reviewCounts(key, r.checked);
  S.draftDirty = true; clearTimeout(S.draftT); S.draftT = setTimeout(saveDraft, 4000);
}
// 全体を描き直さずに、件数・ボタン・チェックの見た目だけ合わせる（入力中のカーソルを飛ばさないため）
function reviewCounts(key, checked) {
  const rows = S.data.imports.draft || [], on = rows.filter(r => r.checked).length;
  const box = document.querySelector(`[data-rv="${CSS.escape(key)}"] [data-rck]`); if (box) box.checked = !!checked;
  const h = document.querySelector('[data-rhead]'); if (h) h.textContent = `確認して入れる（${rows.length}件・チェック ${on}件）`;
  const b = document.querySelector('[data-radd]'); if (b) b.textContent = `チェックした ${on} 件を入れる`;
}
async function saveDraft() { if (!S.draftDirty) return; S.draftDirty = false; const draft = S.data.imports.draft; await change(d => { d.imports.draft = draft; }, '確認中の一覧を下書き', { quiet: true, rerender: false }); }
async function addReviewed() {
  clearTimeout(S.draftT);
  const rows = S.data.imports.draft || [], pick = rows.filter(r => r.checked), now = new Date().toISOString();
  const bad = pick.filter(r => K.validEntry({ ...r, vendor: r.vendor || '' }));
  if (bad.length) { toast(`日付・支払先・金額・費目が足りない行が ${bad.length} 件あります（チェックを外すか直してください）`); return; }
  const keys = new Set(rows.map(r => r.key));
  const n = await change(d => {
    let added = 0, merged = 0;
    for (const r of pick) {
      // 写真の領収書がカード明細と同じなら、新しく足さずに根拠（写真）をつける
      const m = r.kind === 'photo' && r.dup && d.entries.find(e => e.id === r.dup);
      if (m && !r.forceNew) { if (r.photo && !m.photo) { m.photo = r.photo; m.photoMime = r.photoMime || undefined; } m.people = m.people || r.people || undefined; m.updated = now; merged++; continue; }
      d.entries.push({ id: K.newId(), date: r.date, vendor: r.vendor, memo: r.memo || '', amount: r.amount, cat: r.cat, people: K.MEAL_CATS.includes(r.cat) && r.people > 0 ? r.people : undefined, src: r.kind === 'card' ? 'card' : r.kind === 'phone' ? 'phone' : 'photo', card: r.card, photo: r.photo || undefined, photoMime: r.photoMime || undefined, tax: r.tax || undefined, created: now, updated: now });
      K.learn(d, r.vendor, r.cat); added++;
    }
    // 個人カード：チェックを外したまま入れた行の支払先は「私用」として覚える（次から最初はチェックなし）
    let priv = 0; for (const r of rows) if (r.kind === 'card' && !r.checked && !r.dup && !/APPLE/i.test(r.vendor)) { K.markPrivate(d, r.vendor); priv++; }
    d.imports.draft = (d.imports.draft || []).filter(r => !keys.has(r.key));
    return `${added}件を入れました${priv ? `・私用 ${priv}件は精算から外しました` : ''}${merged ? `（${merged}件はカード明細に写真をつけました）` : ''}`;
  }, `まとめて ${pick.length}件を追加`, { quiet: true });
  if (n) { for (const k of keys) S.edits.delete(k); toast(n); }
}
// --- カード明細 ---
async function readCard(file) {
  const text = R.decodeCsv(new Uint8Array(await file.arrayBuffer())), p = R.parseCardCsv(text);
  if (p.error) { toast(p.error); return; }
  const card = K.norm($('#ccard').value) || 'カード';
  const drafts = new Set((S.data.imports.draft || []).map(r => `${r.date}|${r.amount}|${r.vendor}`));
  const rows = R.cardCandidates(p.rows, S.data, card).filter(r => !drafts.has(`${r.date}|${r.amount}|${r.vendor}`))
    .map(r => ({ ...r, key: K.newId() + r.key, kind: 'card', confidence: r.cat ? 'high' : 'low', dupNote: r.note, note: '' }));
  await change(d => { d.imports.draft = [...(d.imports.draft || []), ...rows]; d.lastCard = card; }, `カード明細 ${rows.length}行を下書き`, { quiet: true });
  toast(`カード明細 ${rows.length}行を読みました。上の一覧で、会社の経費だけチェックして入れてください`);
}
// --- Gmail（Apps Script） ---
async function pullGas() {
  if (S.demo) { await change(d => { K.mergeImports(d, demoGmail()); }, 'Gmail'); return; }
  const g = S.data.gas; toast('Gmail から取り込み中…（1分くらいかかることがあります）');
  try {
    const res = await fetch(`${g.url}?token=${encodeURIComponent(g.token)}&run=1`, { redirect: 'follow' });
    const j = await res.json(); if (!j.ok) throw new Error(j.error === 'unauthorized' ? '鍵が違います（設定で入れ直してください）' : (j.error || '取り込めませんでした'));
    const r = await change(d => K.mergeImports(d, j.receipts), 'Gmail の領収書を取り込み', { quiet: true });
    if (r) toast(`AI のサブスク ${r.added.length}件を入れました${r.pending.length ? `・選ぶもの ${r.pending.length}件` : ''}`);
  } catch (e) { toast('Gmail から取り込めませんでした：' + e.message); }
}
// --- 前の Excel ---
async function readOldExcel(file) {
  const year = Number($('#xyear').value), calendar = $('#xkind').value === 'cal', lbl = calendar ? `${year}年` : `${year}年度`; if (!(year > 2000)) { toast('何年度の表か入れてください'); return; }
  try {
    const sheets = await readXlsx(new Uint8Array(await file.arrayBuffer())), r = K.fromExcel(sheets, year, undefined, { calendar }), yms = new Set(r.entries.map(e => e.date.slice(0, 7))), same = e => e.src === 'excel' && yms.has(e.date.slice(0, 7));
    if (!r.entries.length) { toast('取り込める金額が見つかりませんでした（「N月集計」のシートを探します）'); return; }
    const had = S.data.entries.filter(same).length;
    const total = r.entries.reduce((t, e) => t + e.amount, 0);
    await change(d => { d.entries = d.entries.filter(e => !same(e)).concat(r.entries); }, `${lbl}の Excel を取り込み`, { quiet: true });
    toast(`${lbl}の Excel から ${r.entries.length}件（${yen(total)}）を入れました${had ? '（前に取り込んだ分は入れ替え）' : ''}`);
  } catch (e) { toast('Excel を読めませんでした：' + e.message); }
}

// ---------- 画面：年間 ----------
function viewYear() {
  const y = S.year, s = K.yearSummary(S.data.entries, y), mx = Math.max(1, ...s.months), cm = K.trendComments(S.data.entries, y, { today: jstToday(), sales: Number(S.data.sales[y]) || 0 });
  const cell = v => v ? `<td>${Math.round(v).toLocaleString('ja-JP')}</td>` : '<td class="z">—</td>';
  return `<div class="sw"><button data-yr="-1">◀</button><b>${y}年度</b><small class="muted">（${y}年4月〜${y + 1}年3月）</small><button data-yr="1">▶</button></div>
  <div class="sum"><div><small>年度の合計</small><b>${yen(s.total)}</b></div><div><small>月平均</small><b>${yen(s.avg)}</b></div></div>
  <div class="card"><h3>傾向コメント</h3>${cm.map(c => `<div class="cm ${c.level}">${c.level === 'warn' ? '⚠ ' : c.level === 'good' ? '✓ ' : ''}${esc(c.text)}</div>`).join('')}</div>
  <div class="card"><h3>月ごとの合計</h3><div class="bars">${s.months.map((v, i) => `<div class="${K.FY_MONTHS[i] === s.maxMonth ? 'mx' : ''}" style="height:${Math.round(v / mx * 100)}%" title="${K.FY_MONTHS[i]}月 ${yen(v)}"></div>`).join('')}</div><div class="bl">${K.FY_MONTHS.map(m => `<span>${m}</span>`).join('')}</div></div>
  <div class="tw"><table><thead><tr><th>費目</th>${K.FY_MONTHS.map(m => `<th>${m}月</th>`).join('')}<th>年度計</th><th>構成比</th></tr></thead><tbody>
  ${s.rows.map(r => `<tr><td>${r.cat}</td>${r.m.map(cell).join('')}${cell(r.total)}<td>${(r.share * 100).toFixed(1)}%</td></tr>`).join('')}
  <tr class="tot"><td>合計</td>${s.months.map(cell).join('')}${cell(s.total)}<td>100%</td></tr></tbody></table></div>`;
}

// ---------- 画面：経理へ ----------
function viewExport() {
  const years = [...new Set(S.data.entries.map(e => K.fyOf(e.date)))].sort().reverse(); if (!years.includes(S.year)) years.unshift(S.year);
  const yl = S.data.entries.filter(e => K.fyOf(e.date) === S.year), noVendor = yl.filter(e => !K.norm(e.vendor) || /内容未記入/.test(e.vendor)).length, noPeople = yl.filter(e => K.MEAL_CATS.includes(e.cat) && !(e.people > 0) && e.src !== 'excel').length;
  return `<h2>経理に渡す</h2>
  <div class="card"><label class="f">年度（4月〜翌3月）</label><select id="eyear">${years.map(y => `<option value="${y}" ${y === S.year ? 'selected' : ''}>${y}年度</option>`).join('')}</select>
  <p class="small muted">今の Excel と同じ形（年間サマリー＋4月〜翌3月の月集計）に、明細（PDF・メールへのリンク付き）と傾向コメントのシートを足した Excel を作ります。経理が月シートを直せば年間サマリーも自動で合います。</p>
  ${noVendor || noPeople ? `<div class="note">渡す前に：${noVendor ? `支払先が空の明細 ${noVendor}件` : ''}${noVendor && noPeople ? '・' : ''}${noPeople ? `飲食の人数が未入力 ${noPeople}件` : ''}（「月の明細」で「要確認」の印が付いています）</div>` : ''}
  <button class="primary wide" data-xlsx>📤 Excel をダウンロード（${yl.length}件）</button>
  <p class="small muted">PDF のリンクは金子さんの Google ドライブ（非公開）を指します。経理の人も開けるようにするには、ドライブの「${esc('経費精算_領収書（自動取込）')}」フォルダを経理の人に「閲覧者」で共有してください。</p></div>
  <p class="disc">${esc(DISCLAIMER)}</p>`;
}
async function downloadXlsx() {
  const y = S.year, wb = buildWorkbook(S.data.entries, y, { submitter: S.data.submitter || '金子大企', sales: Number(S.data.sales[y]) || 0, today: jstToday() });
  const u8 = await writeXlsx(wb, { title: `経費精算集計表 ${y}年度`, author: S.data.submitter || '' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = fileName(y, jstToday()); document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast('Excel を作りました');
}

// ---------- 画面：設定 ----------
function viewSettings() {
  const d = S.data, learned = Object.entries(d.learned || {});
  return `<h2>設定</h2>
  <div class="card"><h3>Claude の API キー（写真の読み取り）</h3>
    <p class="small muted">${d.claude && d.claude.key ? '✅ 入っています（合言葉で暗号化して保存）。' : '未設定。'}<a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">API キーを作る</a> → 「sk-ant-」で始まる文字を貼ってください。写真は読み取りのときだけ Anthropic に送られます。</p>
    <input type="password" id="skey" autocomplete="off" placeholder="sk-ant-…"><button class="wide" data-skey style="margin-top:6px">保存</button></div>
  <div class="card"><h3>Gmail の自動取り込み（Apps Script）</h3>
    <p class="small muted">${d.gas && d.gas.url ? '✅ 設定済み。' : '未設定。'}手順は <a href="https://github.com/daikikaneko1/kaneko-roumu-app#gmail-の自動取り込みの設定5分最初の1回だけ" target="_blank" rel="noopener">README</a> にあります（1回だけ・5分）。</p>
    <label class="f">ウェブアプリの URL</label><input type="url" id="gurl" value="${esc(d.gas ? d.gas.url : '')}" placeholder="https://script.google.com/macros/s/…/exec">
    <label class="f">鍵（実行ログに出た長い文字）</label><input type="password" id="gtok" autocomplete="off" placeholder="${d.gas && d.gas.token ? '（入っています。変えるときだけ）' : ''}">
    <button class="wide" data-sgas style="margin-top:6px">保存</button></div>
  <div class="card"><h3>そのほか</h3>
    <label class="f">提出者（Excel に出る名前）</label><input type="text" id="ssub" value="${esc(d.submitter || '')}">
    <label class="f">${S.year}年度の売上（任意・入れると「売上に対する経費率」も出します）</label><input type="number" inputmode="numeric" id="ssales" value="${esc(d.sales[S.year] || '')}">
    <button class="wide" data-sother style="margin-top:6px">保存</button></div>
  <div class="card"><h3>自動振り分けで覚えた支払先（${learned.length}）</h3>
    <p class="small muted">明細で費目を選ぶと、同じ支払先は次からその費目になります。ことばを足すこともできます。</p>
    <div style="display:flex;gap:6px"><input type="text" id="rword" placeholder="ことば（例：〇〇ゴルフ）"><select id="rcat" style="max-width:140px">${catOpts('', false)}</select><button data-radd2>足す</button></div>
    ${(d.rules || []).map((r, i) => `<div class="ent" style="cursor:default"><div class="n">「${esc(r.word)}」→ ${esc(r.cat)}</div><button data-rdel="${i}">外す</button></div>`).join('')}
    <details><summary class="small">覚えた支払先を見る</summary>${learned.slice(0, 400).map(([k, c]) => `<div class="ent" style="cursor:default"><div class="n">${esc(k)} → ${esc(c)}</div><button data-ldel="${esc(k)}">忘れる</button></div>`).join('')}</details></div>
  <div class="card"><button class="wide" data-logout>この端末からログアウト（パトロール履歴もログアウトします）</button></div>
  <p class="disc">${esc(DISCLAIMER)}</p>`;
}

// ---------- 全体 ----------
function render() {
  for (const a of document.querySelectorAll('nav a')) a.classList.toggle('on', a.dataset.nav === S.view);
  const v = { month: viewMonth, add: viewAdd, year: viewYear, export: viewExport, settings: viewSettings }[S.view] || viewMonth;
  main.innerHTML = v();
}
function sheet(html) { const s = $('#sheet'); s.innerHTML = `<div class="box">${html}<p><button data-close class="wide">閉じる</button></p></div>`; s.hidden = false; }
function closeSheet() { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; }
const addYm = (ym, n) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)).toISOString().slice(0, 7);
window.addEventListener('hashchange', () => { S.view = location.hash.slice(1) || 'month'; render(); window.scrollTo(0, 0); });
document.addEventListener('click', async ev => {
  const t = ev.target.closest('button,[data-ent],.chip'); if (!t) return;
  const D = t.dataset;
  if (D.close !== undefined) return closeSheet();
  if (D.ym) { S.ym = addYm(S.ym, Number(D.ym)); return render(); }
  if (D.fcat !== undefined) { S.fcat = S.fcat === D.fcat ? '' : D.fcat; S.fvendor = ''; return render(); }
  if (D.fven !== undefined) { S.fvendor = S.fvendor === D.fven ? '' : D.fven; return render(); }
  if (D.yr) { S.year += Number(D.yr); return render(); }
  if (D.new !== undefined) return entryForm(null);
  if (D.ent) return entryForm(S.data.entries.find(e => e.id === D.ent));
  if (D.cat && t.closest('#fcats')) return pickCat(D.cat);
  if (D.save !== undefined) return saveEntry();
  if (D.del !== undefined) return deleteEntry(S.form.id);
  if (D.retry !== undefined) { for (const it of S.read.items) if (it.status === 'fail') it.status = 'wait'; return runRead(); }
  if (D.radd !== undefined) return addReviewed();
  if (D.rclear !== undefined) { if (t.dataset.armed !== '1') { t.dataset.armed = '1'; t.textContent = 'もう一度押すと捨てます'; return; } S.edits.clear(); return change(d => { d.imports.draft = []; }, '下書きを捨てる'); }
  if (D.bday !== undefined) { const B = bulkState(), d = Number(D.bday); if (B.days.has(d)) B.days.delete(d); else B.days.add(d); return render(); }
  if (D.bym !== undefined) { const B = bulkState(); B.ym = addYm(B.ym, Number(D.bym)); B.days = new Set(); B.amt = {}; return render(); }
  if (D.btpl !== undefined) { const t = (S.data.templates || [])[Number(D.btpl)]; if (t) Object.assign(bulkState(), { vendor: t.vendor, amount: t.amount, cat: t.cat, memo: t.memo || '' }); return render(); }
  if (D.bsave !== undefined) { t.disabled = true; return bulkSave(); }
  if (D.gas !== undefined) { t.disabled = true; return pullGas(); }
  if (D.pok !== undefined || D.pign !== undefined) {
    const box = t.closest('[data-pend]'), id = box.dataset.pend, cat = box.querySelector('[data-pcat]').value, yenIn = box.querySelector('[data-pyen]');
    if (D.pign !== undefined) return change(d => { K.ignorePending(d, id); }, 'Gmail の候補を無視');
    if (!cat) return toast('費目を選んでください');
    if (yenIn && !(Number(yenIn.value) > 0)) return toast('円の金額を入れてください');
    return change(d => { const p = d.imports.pending.find(x => x.id === id); if (p && yenIn) { p.memo = `${p.currency} ${p.amount}`; p.amount = Math.round(Number(yenIn.value)); p.currency = 'JPY'; } K.acceptPending(d, id, cat); }, 'Gmail の候補を入れる');
  }
  if (D.xlsx !== undefined) return downloadXlsx();
  if (D.skey !== undefined) { const k = $('#skey').value.trim(); if (!/^sk-ant-/.test(k)) return toast('sk-ant- で始まるキーを貼ってください'); return change(d => { d.claude = { key: k }; }, 'API キーを保存'); }
  if (D.sgas !== undefined) { const u = $('#gurl').value.trim(), tk = $('#gtok').value.trim(); if (u && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u)) return toast('URL は https://script.google.com/macros/s/…/exec の形です'); return change(d => { d.gas = { url: u, token: tk || (d.gas && d.gas.token) || '' }; }, 'Gmail の設定'); }
  if (D.sother !== undefined) return change(d => { d.submitter = K.norm($('#ssub').value) || '金子大企'; const v = Number($('#ssales').value); if (v > 0) d.sales[S.year] = v; else delete d.sales[S.year]; }, '設定');
  if (D.radd2 !== undefined) { const w = K.norm($('#rword').value), c = $('#rcat').value; if (w.length < 2) return toast('2文字以上のことばを入れてください'); return change(d => { d.rules = [...(d.rules || []).filter(r => r.word !== w), { word: w, cat: c }]; }, '振り分けのことばを追加'); }
  if (D.rdel !== undefined) return change(d => { d.rules.splice(Number(D.rdel), 1); }, '振り分けのことばを外す');
  if (D.ldel !== undefined) return change(d => { delete d.learned[D.ldel]; }, '覚えた支払先を忘れる');
  if (D.logout !== undefined) { await forget(); location.reload(); }
});
document.addEventListener('change', async ev => {
  const t = ev.target;
  if (t.id === 'rfiles' || t.id === 'rpdfs') return startRead(t.files).catch(e => { toast('読み取りを始められませんでした：' + e.message); if (S.read) { S.read.running = false; render(); } });
  if (t.id === 'cfile' && t.files[0]) return readCard(t.files[0]);
  if (t.id === 'pfiles' && t.files.length) return readPhones([...t.files]);
  if (t.id === 'pratio') { const v = Math.min(100, Math.max(1, Math.round(Number(t.value) || 100))); t.value = v; return change(d => { d.phoneRatio = v; }, '携帯の仕事の割合', { quiet: true, rerender: false }); }
  if (t.id === 'xfile' && t.files[0]) return readOldExcel(t.files[0]);
  if (t.id === 'fq') { S.fq = t.value; return render(); }
  if (t.id === 'eyear') { S.year = Number(t.value); return render(); }
  const rv = t.closest('[data-rv]');
  if (rv) { if (t.matches('[data-rck]')) reviewEdit(rv.dataset.rv, 'checked', t.checked); else if (t.dataset.rf) reviewEdit(rv.dataset.rv, t.dataset.rf, t.value); }
});
document.addEventListener('input', ev => {
  const t = ev.target;
  if (t.id === 'fvendor' || t.id === 'fmemo') return vendorTyped();
  if (S.bulk && ['bvendor', 'bamount', 'bmemo', 'bcat'].includes(t.id)) {
    const B = S.bulk; B[t.id.slice(1)] = t.value;
    if (t.id === 'bvendor' && !B.catTouched) { const c = K.suggest(t.value, B.memo, S.data).cat; if (c && $('#bcat')) { $('#bcat').value = c; B.cat = c; } }
    if (t.id === 'bcat') B.catTouched = true;
    if (t.id === 'bamount') { for (const el of document.querySelectorAll('[data-bamt]')) if (S.bulk.amt[el.dataset.bamt] === undefined) el.value = t.value; bulkButton(); }
    return;
  }
  if (S.bulk && t.dataset.bamt) { S.bulk.amt[t.dataset.bamt] = t.value; bulkButton(); }
});
function bulkButton() { const B = S.bulk, b = $('[data-bsave]'); if (!b || !B.days.size) return; const tot = [...B.days].reduce((s, d) => s + (Number(B.amt[d] ?? B.amount) || 0), 0); b.textContent = `${B.days.size}件（${yen(tot)}）を入れる`; }
window.addEventListener('beforeunload', ev => { if ((S.read && S.read.running) || S.draftDirty) { ev.preventDefault(); ev.returnValue = ''; } });

// ---------- お試し（架空のデータ） ----------
function demoPhone() { const y = jstToday().slice(0, 7); return { content: [{ type: 'text', text: JSON.stringify({ carrier: 'NTTドコモ', billing_month: y, issue_date: '', total: 9878, device_installment: 3300, lines: [{ number_last4: '0000', amount: 9878 }], confidence: 'high', note: '' }) }] }; }
function demoData() {
  const d = K.DEFAULT_DATA(), y = Number(jstToday().slice(0, 4)), E = (m, day, vendor, amount, cat, x = {}) => d.entries.push({ id: K.newId(), date: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`, vendor, amount, cat, src: 'manual', ...x });
  for (let m = 1; m <= Number(jstToday().slice(5, 7)); m++) {
    E(m, 3, 'サンプル石油 〇〇SS', 9000 + m * 300, '旅費交通費'); E(m, 8, '△△カントリー倶楽部', 30000 + (m % 3) * 12000, '接待交際費', { people: 4, party: '架空建設' });
    E(m, 12, '寿司 架空', m === 8 ? 120000 : 28000, '接待交際費', { people: 3 }); E(m, 15, 'ChatGPT（OpenAI）', 3000, '通信費', { src: 'gmail', ai: true, receipt: { pdfUrl: '', mailUrl: '' } });
    E(m, 20, 'カフェ 架空', 1800, '会議費', { people: 2 }); if (m % 4 === 0) E(m, 25, 'ホームセンター架空', 8800, '消耗品費');
  }
  d.imports.pending.push({ id: 'demo-p1', date: `${y}-${jstToday().slice(5, 7)}-10`, vendor: 'Apple Music（Apple）', item: 'Apple Music 個人', amount: 1180, currency: 'JPY', cat: '' });
  return d;
}
function demoRead(name) { const t = jstToday(); return [
  { key: K.newId(), kind: 'photo', date: t, vendor: '架空食堂', amount: 3200, tax: 290, memo: '定食×3', payment: '現金', people: 3, cat: '会議費', confidence: 'high', note: '', checked: true },
  { key: K.newId(), kind: 'photo', date: '', vendor: 'コンビニ架空', amount: 0, tax: 0, memo: '', payment: '不明', people: 0, cat: '', confidence: 'low', note: `${name}：金額が切れている`, checked: false }]; }
function demoGmail() { const t = jstToday(); return [{ id: 'demo-g' + Date.now(), date: t, vendor: 'Claude（Anthropic）', item: 'Claude Max', amount: 20000, tax: 1818, currency: 'JPY', orderNo: 'DEMO', pdfUrl: '', mailUrl: '' }]; }

// ---------- ログイン（パトロール履歴と同じ合言葉・同じ「この端末で覚える」） ----------
const REM = 'patrol-remember', IDB = 'kaneko-patrol', subtle = crypto.subtle;
const idb = mode => new Promise((ok, ng) => { const r = indexedDB.open(IDB, 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onerror = () => ng(r.error); r.onsuccess = () => ok(r.result.transaction('keys', mode).objectStore('keys')); });
const idbReq = q => new Promise((ok, ng) => { q.onsuccess = () => ok(q.result); q.onerror = () => ng(q.error); });
async function deviceKey(create) {
  let k = await idbReq((await idb('readonly')).get('device')).catch(() => null);
  if (!k && create) { k = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await idbReq((await idb('readwrite')).put(k, 'device')); }
  return k;
}
const bb = u => btoa(String.fromCharCode(...new Uint8Array(u))), unb = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function rememberPass(pass) { try { const k = await deviceKey(true), iv = crypto.getRandomValues(new Uint8Array(12)); const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(pass)); localStorage.setItem(REM, JSON.stringify({ v: 1, iv: bb(iv), ct: bb(ct) })); } catch (e) { localStorage.removeItem(REM); } }
async function recallPass() { try { const r = JSON.parse(localStorage.getItem(REM) || 'null'); if (!r) return null; const k = await deviceKey(false); if (!k) return null; return new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv: unb(r.iv) }, k, unb(r.ct))); } catch (e) { return null; } }
async function forget() { localStorage.removeItem(REM); sessionStorage.removeItem('patrol-session'); try { await idbReq((await idb('readwrite')).delete('device')); } catch (e) { /* なければよい */ } }

async function start() {
  $('#nav').hidden = false; main.innerHTML = '<p>読み込み中…</p>'; await load();
  S.ym = jstToday().slice(0, 7); S.year = K.fyOf(S.ym + '-01'); S.view = location.hash.slice(1) || 'month';
  $('#status').textContent = statusText(); render();
}
function login(msg = '') {
  $('#nav').hidden = true;
  main.innerHTML = `<div class="login card"><h2>🔒 経費精算（補助）</h2><p class="muted">パトロール履歴と同じ合言葉です。この端末では次から入れなくて大丈夫です。</p><form id="lf"><input type="password" id="pw" autocomplete="current-password" placeholder="合言葉"><p style="color:var(--ng)">${esc(msg)}</p><button class="primary wide">ひらく</button></form><p class="small"><a href="?demo=1">お試し表示（架空のデータ）</a></p></div>`;
  $('#lf').addEventListener('submit', async ev => {
    ev.preventDefault(); const pass = $('#pw').value.trim(); main.querySelector('button').disabled = true;
    const token = await decryptSecret(CFG.encToken, pass).catch(() => null);
    if (!token) { login('合言葉が違います'); return; }
    S.pass = pass; S.token = token; await rememberPass(pass);
    try { await start(); } catch (e) { login(e.auth ? '鍵の期限切れかもしれません' : e.message); }
  });
}
(async () => {
  if (S.demo) { await start(); return; }
  const pass = await recallPass();
  if (pass) {
    const token = await decryptSecret(CFG.encToken, pass).catch(() => null);
    if (!token) { await forget(); login('合言葉が変わりました。もう一度入れてください。'); return; }
    S.pass = pass; S.token = token;
    try { await start(); return; } catch (e) { login(e.auth ? '鍵の期限切れかもしれません' : '読み込めませんでした：' + e.message); return; }
  }
  login();
})();
