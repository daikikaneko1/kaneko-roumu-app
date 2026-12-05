// 作業員名簿（カード表示）。合言葉・鍵は労務稼働予定と同じ（config.js の encToken）。
// データは非公開リポジトリ kaneko-roumu-data の data/meibo/meibo.json。生年月日の日・住所・電話・健診は持たない。
import { decryptSecret } from './crypto.js';
import { GitHubStore, MemoryStore, Sync } from './store.js';
import CONFIG from './config.js';
import QINFO from './qualinfo.js';
import KCFG from './kintai-config.js';
import { open as openEnv, importPriv } from './dk-crypto.js';
import { importLine, importsOf } from './imports.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KEY = { kpass: 'meibo.kpass', pass: 'roumu.pass', who: 'roumu.who', grp: 'meibo.grp', pending: 'meibo.pending', view: 'meibo.view' };
const PATH = 'data/meibo/meibo.json';
const TODAY = new Date(Date.now() + 9 * 3600e3); // 日本時間
const todayStr = () => TODAY.toISOString().slice(0, 10);
const dLab = d => { const [, m, dd] = d.split('-'); return `${+m}/${+dd}`; };
const sl = s => String(s || '').replace(/-/g, '/');
const TR = { 鳶: '--tobi', 土工: '--doko', 管理: '--kan' };
const RO = { 番頭: 0, 管理者: 1, 特級職長: 2, 一級職長: 3, 職長: 4, 職長教育修了: 5 };
const ORG = ['金子建設工業', '瀬川架設', '鈴高組', 'ハルク', '真耀建設', '彩友興業', '彩友興業（桜聖）', '伸羽', '金富建設工業', '根本建設', '新和建設', '大村建設'];

// ---------- データの変更（op）。競合したら最新に op を当て直す（store.js の Sync） ----------
export function applyOps(base, ops) {
  const d = structuredClone(base || {});
  d.workers = d.workers || {}; d.dispatch = d.dispatch || {};
  for (const o of ops) {
    if (o.t === 'w') d.workers[o.id] = { ...(d.workers[o.id] || {}), ...o.d, updatedAt: o.at };
    else if (o.t === 'wdel') delete d.workers[o.id];
    else if (o.t === 'quals') d.quals = o.items;
  }
  return d;
}

// ---------- 年齢・経験（生年月＝YYYY-MM、経験開始＝YYYY-MM-DD） ----------
const yrs = (y, m, dd = 1) => { let a = TODAY.getUTCFullYear() - y; const mm = TODAY.getUTCMonth() + 1 - m; if (mm < 0 || (mm === 0 && TODAY.getUTCDate() < dd)) a--; return a; };
const ageOf = p => { const m = /^(\d{4})-(\d{2})/.exec(p.by || ''); return m ? yrs(+m[1], +m[2]) : (p.a === '' || p.a == null ? null : +p.a); };
const expOf = p => { const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(p.s || ''); return m ? yrs(+m[1], +m[2], +(m[3] || 1)) : null; };

// ---------- 資格マスタ（資格管理台帳 v4「資格取得要件一覧」「CCUS判定基準」より） ----------
const GROUPS = ['国家資格・技能士', '安全衛生教育', '特別教育', '技能講習'];
const SCOPES = ['共通', '鳶', '土工', '非表示'];
// f=正式名（作業員データの照合キー） sh=カード表示名 g=区分 sc=表示する職種 rq=必須の職種
const DEFQ = [
  ['建築施工管理技士1級1次', '1級施工 1次', 0, '共通'], ['建築施工管理技士1級2次', '1級施工 2次', 0, '共通'], ['建築施工管理技士2級1次', '2級施工 1次', 0, '共通'], ['建築施工管理技士2級2次', '2級施工 2次', 0, '共通'],
  ['とび技能士1級', 'とび技能士1級', 0, '鳶'], ['とび技能士2級', 'とび技能士2級', 0, '鳶'], ['とび技能士3級', 'とび技能士3級', 0, '鳶'], ['クレーン限定', 'クレーン限定', 0, '鳶'], ['コンクリート打込締固め工1級', '打込締固め工1級', 0, '土工'],
  ['職長・安責者教育', '職長・安責者', 1, '共通'], ['安責者能力向上教育', '安責 能力向上', 1, '共通'], ['玉掛再教育', '玉掛 再教育', 1, '共通'], ['丸鋸取扱安全衛生教育', '丸鋸', 1, '共通'],
  ['フルハーネス型安全帯', 'フルハーネス', 2, '共通', ['鳶', '土工']], ['足場作業従事者', '足場従事者', 2, '共通', ['鳶', '土工']], ['ロープ高所作業特別教育', 'ロープ高所', 2, '非表示'], ['酸欠（第1種）', '酸欠 1種', 2, '共通'],
  ['登録鳶・土工基幹技能者', '基幹技能者(鳶)', 3, '鳶'], ['登録土工基幹技能者', '基幹技能者(土工)', 3, '土工'], ['足場作業主任者', '足場主任者', 3, '共通'], ['玉掛け', '玉掛け', 3, '共通', ['鳶']], ['鉄骨作業主任者', '鉄骨主任者', 3, '共通'], ['型枠支保工作業主任者', '型枠支保工主任者', 3, '共通'], ['地山掘削土止支保工主任者', '地山・土止主任者', 3, '土工'], ['フォークリフト', 'フォークリフト', 3, '共通'], ['高所作業車', '高所作業車', 3, '共通'], ['移動式クレーン（小型）', '小型移動式クレーン', 3, '共通'], ['酸欠・硫化水素作業主任者', '酸欠硫化水素主任者', 3, '共通'], ['石綿作業主任者', '石綿主任者', 3, '共通'],
  ['車両系建設機械（整地等）', '車両系(整地)', 3, '非表示'], ['車両系建設機械（解体）', '車両系(解体)', 3, '非表示'], ['車両系建設機械（基礎工事）', '車両系(基礎)', 3, '非表示'], ['コンクリート造工作物解体等作業主任者', 'コンクリ解体主任者', 3, '非表示'], ['木造建築物組立等作業主任者', '木造組立主任者', 3, '非表示'], ['ガス溶接', 'ガス溶接', 3, '非表示'],
].map(([f, sh, g, sc, rq]) => ({ f, sh, g: GROUPS[g], sc, rq: rq || [] }));
const cleanQ = items => (Array.isArray(items) && items.length ? items.filter(x => x && x.f).map(x => ({ f: String(x.f), sh: String(x.sh || x.f), g: GROUPS.includes(x.g) ? x.g : GROUPS[3], sc: SCOPES.includes(x.sc) ? x.sc : '共通', rq: Array.isArray(x.rq) ? x.rq.filter(r => r === '鳶' || r === '土工') : [], custom: !!x.custom })) : DEFQ.map(x => ({ ...x, rq: [...x.rq] })));

let view = 'mini', detail = null, TOKEN = '', KT = null; // KT＝出勤・有給（勤怠の合言葉で開けたときだけ）
let sync = null, saveTimer = null, P = [], QS = cleanQ(null), DISP = {}, dsel = '', editing = null, delArmed = false;
const canWrite = true; // 合言葉を知っている人は直せる（山積みと同じ）

const forT = t => GROUPS.map(g => [g, QS.filter(x => x.g === g && x.sc !== '非表示' && (x.sc === '共通' || t === '管理' || x.sc === t))]).filter(g => g[1].length);
const reqOf = t => QS.filter(x => x.rq.includes(t));
// 上位資格で充足とみなす（安衛則37条：足場の作業主任者技能講習修了者は足場の特別教育を省略可）
const COVER = { '足場作業従事者': ['足場作業主任者'] };
const coverBy = (p, f) => (COVER[f] || []).find(c => p.q.includes(c)) || '';
const hasQ = (p, f) => p.q.includes(f) || !!coverBy(p, f);
const lacks = p => (p.q.length ? reqOf(p.t).filter(x => !hasQ(p, x.f)) : []);

// ---------- 起動・合言葉 ----------
async function boot() {
  const params = new URLSearchParams(location.search);
  if (params.get('demo') === '1') {
    const r = await fetch('meibo-demo.json'); if (!r.ok) return gate('体験用データがありません');
    return start(new MemoryStore(await r.json()), true);
  }
  if (!CONFIG.encToken) return gate('まだ準備中です。管理者に連絡してください。');
  const pass = localStorage.getItem(KEY.pass);
  if (!pass) return login();
  const token = await decryptSecret(CONFIG.encToken, pass);
  if (!token) { localStorage.removeItem(KEY.pass); return login('合言葉が違うか、変更されました。もう一度入れてください。'); }
  TOKEN = token; start(new GitHubStore({ ...CONFIG, path: PATH, token }));
}
function gate(msg) { $('app').hidden = true; const g = $('gate'); g.hidden = false; g.innerHTML = `<h2>作業員名簿</h2><p>${esc(msg)}</p>`; }
function login(err = '') {
  $('app').hidden = true; const g = $('gate'); g.hidden = false;
  g.innerHTML = `<h2>合言葉を入れてください</h2><p style="color:var(--sub)">労務稼働予定（山積み）と同じ合言葉です。一度入れると、この端末では次から入れなくて大丈夫です。</p>
    ${err ? `<p style="color:var(--ng)">${esc(err)}</p>` : ''}<input id="pass" type="password" autocomplete="current-password" placeholder="合言葉"><button class="btn pri" id="go" type="button" style="width:100%">開く</button><p id="lmsg" style="color:var(--sub)"></p>`;
  const go = async () => {
    const p = $('pass').value.trim(); if (!p) return; $('lmsg').textContent = '確認中…';
    const token = await decryptSecret(CONFIG.encToken, p);
    if (!token) { $('lmsg').textContent = '合言葉が違います'; return; }
    localStorage.setItem(KEY.pass, p); TOKEN = token; start(new GitHubStore({ ...CONFIG, path: PATH, token }));
  };
  $('go').onclick = go; $('pass').onkeydown = e => { if (e.key === 'Enter') go(); };
}
async function start(store, demo = false) {
  $('gate').hidden = true;
  sync = new Sync(store, applyOps, { onChange: showStatus, persist: p => { if (!demo) try { localStorage.setItem(KEY.pending, JSON.stringify(p)); } catch { } } });
  sync.demo = demo;
  try { await sync.load(); } catch (e) {
    if (e.auth) return gate('データの鍵が使えません（期限切れか無効）。管理者に連絡してください。');
    return gate('読み込みできませんでした。電波の良い所でもう一度開いてください。（' + e.message + '）');
  }
  try { const p = JSON.parse(localStorage.getItem(KEY.pending) || '[]'); if (!demo && p.length) { sync.pending = p; scheduleSave(); } } catch { }
  $('app').hidden = false;
  try { $('grp').checked = localStorage.getItem(KEY.grp) !== '0'; } catch { }
  load(); $('kbtn').hidden = demo; if (!demo && localStorage.getItem(KEY.kpass)) unlockKintai(localStorage.getItem(KEY.kpass), true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(refresh, 60000);
  window.addEventListener('beforeunload', e => { if (sync.pending.length) { e.preventDefault(); e.returnValue = ''; } });
}
async function refresh() { try { if (await sync.refresh()) load(); } catch { } }
function showStatus() {
  const el = $('sstat'); if (!sync) return; el.className = 'sstat';
  if (sync.demo) el.textContent = '体験モード（保存されません）';
  else if (sync.status === 'error') { el.className = 'sstat err'; el.textContent = '⚠ 保存できていません'; }
  else if (sync.status === 'saving') el.textContent = '保存中…';
  else if (sync.pending.length) el.textContent = `未保存 ${sync.pending.length}件`;
  else el.textContent = '保存済み ✓';
}
function op(o) { sync.push(o); scheduleSave(); load(); }
function scheduleSave() {
  if (sync.demo) { sync.base = sync.doc; sync.pending = []; showStatus(); return; }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => { try { const before = sync.merged || 0; await sync.save(localStorage.getItem(KEY.who) || ''); if ((sync.merged || 0) > before) load(); } catch (e) { if (e.auth) alert('保存できません：データの鍵が無効です。管理者に連絡してください。'); } }, 800);
}
// doc → 画面用の配列
function load() {
  const d = sync.doc;
  P = Object.entries(d.workers || {}).map(([id, w]) => { const p = { id, ...w, q: Array.isArray(w.q) ? w.q : [] }; p.age = ageOf(p); p.exp = expOf(p); return p; });
  QS = cleanQ(d.quals); fillQf();
  DISP = {}; Object.entries(d.dispatch || {}).forEach(([k, v]) => { if (v && Array.isArray(v.sites)) DISP[k] = v; });
  const ds = Object.keys(DISP).sort(), t = todayStr();
  if (!DISP[dsel]) dsel = DISP[t] ? t : (ds.filter(x => x <= t).pop() || ds[0] || '');
  FG.site[1] = siteList(); if (!FG.site[1].includes(cur.site)) cur.site = 'すべて';
  $('who').innerHTML = sync.demo ? '体験用データ' : importLine(importsOf(d), localStorage.getItem(KEY.kpass) ? ['dispatch', 'master', 'kintai', 'gf'] : ['dispatch', 'master', 'gf']);
  $('status').textContent = P.length ? 'カードをタップすると詳細・出典・編集' : 'まだ作業員が登録されていません。';
  stats(); drawChips(); render();
}

// ---------- 出典・現場・資格の表示 ----------
function srcOf(p) {
  const s = p.src || '', has = k => s.includes(k), gf = has('＋グリーンファイル') || has('GF'), added = has('カードから追加');
  const R = [['氏名・職種・所属・在籍', added ? 'カードで追加（ポータルに無い）' : 'ポータル手配表マスタ（毎朝・夕方に自動で合わせる）' + (p.padd ? `／${sl(p.padd)} 自動追加` : '') + (p.pa && !p.padd ? `／${sl(p.pa)} 自動更新` : '')],
    ['生年月・カナ', gf ? 'グリーンファイル作業員名簿' : '未取得'],
    ['経験年数', p.sso || (p.s ? '登録時の値' : '未取得')],
    ['今の会社の雇入日', p.hd ? p.hd.replace(/-/g, '/') + '（グリーンファイル）' : '—'],
    ['保有資格', gf ? (has('資格登録なし') ? 'グリーンファイル（資格の登録なし）' : 'グリーンファイル作業員名簿') : '未取得（グリーンファイルに無し）'],
    ['グリーンファイル上の会社', p.gfo || '—'], ['資格情報の更新日', p.qd ? p.qd.replace(/-/g, '/') + '（グリーンファイル）' : '—'], ['CCUSレベル', p.lv ? 'グリーンファイルの写真タイトル' : '未取得']];
  const tags = [added ? 'カード追加' : 'ポータル', gf && 'GF'].filter(Boolean);
  return { R, tags, ed: p.updatedAt ? new Date(p.updatedAt) : null };
}
const srcHTML = p => { const o = srcOf(p); return `<div class="src">出典 ${o.tags.map(t => `<i>${t}</i>`).join('')}${o.ed ? `<i class="ed" title="カードで手修正">手修正 ${o.ed.getMonth() + 1}/${o.ed.getDate()}</i>` : ''}</div>`; };
function siteOf(p) { const D = DISP[dsel]; if (!D) return null; for (const st of D.sites || []) if ((st.ids || []).includes(p.id)) return st; return false; }
function siteHTML(p) {
  if (!dsel || !DISP[dsel]) return ''; const st = siteOf(p), lab = dsel === todayStr() ? '今日' : dLab(dsel);
  return st ? `<div class="site">${lab}の現場 <b>${esc(st.name)}</b>${st.leader === p.id ? ' <b style="color:var(--ng)">長</b>' : ''}<br><small>${esc(st.dept)}・${esc(st.sub)}</small></div>` : `<div class="site off">${lab}は手配なし</div>`;
}
function qualHTML(p) {
  const G = forT(p.t), held = new Set(p.q), unk = !p.q.length; let n = 0, tot = 0;
  const rows = G.map(([g, xs]) => `<div class="qrow"><span class="qg">${g}</span>` + xs.map(x => { tot++; const cv = held.has(x.f) ? '' : coverBy(p, x.f), h = held.has(x.f) || !!cv, r = x.rq.includes(p.t); if (h) n++; return `<span data-f="${esc(x.f)}" data-h="${h ? (cv ? esc(cv) : '1') : ''}" class="q ${h ? 'on' : 'off'}${cv ? ' cov' : ''}${r && !h && !unk ? ' need' : ''}" title="${esc(x.f)}${cv ? '：' + esc(cv) + '保有のため特別教育省略' : h ? '：保有' : '：未保有'}${r ? '（必須）' : ''}">${h ? '✓ ' : ''}${esc(x.sh)}${cv ? '<small>（主任者により省略）</small>' : ''}${r && !h && !unk ? ' 必須' : ''}</span>`; }).join('') + '</div>').join('');
  const ex = p.q.filter(x => !G.some(g => g[1].some(y => y.f === x)));
  const exr = ex.length ? `<div class="qrow"><span class="qg">その他</span>${ex.map(x => `<span data-f="${esc(x)}" data-h="1" class="q on ex">✓ ${esc(x)}</span>`).join('')}</div>` : '';
  const miss = lacks(p).length, rq = reqOf(p.t).length && !unk ? (miss ? `<span class="unk ng">必須 ${miss}つ不足</span>` : '<span class="okr">必須 充足</span>') : '';
  return `<div class="qh"><span>保有資格 ${unk ? '' : `<b>${n}</b> / ${tot}`}${p.qd ? `<small class="qd" title="資格情報をグリーンファイルから読んだ日">更新 ${esc(p.qd.replace(/-/g, '/'))}</small>` : ''}</span>${unk ? '<span class="unk">資格情報 未取得</span>' : rq}</div><div class="quals${unk ? ' unknown' : ''}">${rows}${exr}</div>`;
}
function fillQf() { const v = $('qf').value; $('qf').innerHTML = '<option value="">（資格で絞り込み）</option>' + GROUPS.map(g => `<optgroup label="${g}">` + QS.filter(x => x.g === g).map(x => `<option value="${esc(x.f)}">${esc(x.sh)}</option>`).join('') + '</optgroup>').join(''); $('qf').value = v; }

// ---------- 出勤・有給（クラフトバンク、社長・事務だけ） ----------
// kintai.json は暗号文。勤怠の合言葉で秘密鍵を開け、封筒を開ける。名簿の合言葉だけでは読めない。
async function unlockKintai(pass, quiet = false) {
  const say = m => { if (!quiet && $('kmsg')) $('kmsg').textContent = m; };
  try {
    say('確認中…');
    const priv = await decryptSecret(KCFG.encPriv, pass);
    if (!priv) { if (quiet) localStorage.removeItem(KEY.kpass); return say('勤怠の合言葉が違います'), false; }
    const f = (await new GitHubStore({ ...CONFIG, path: KCFG.path, token: TOKEN }).load()).doc;
    const d = await openEnv(f.env, 'kintai', await importPriv(priv), KCFG.aad);
    if (!d) return say('データを開けませんでした（鍵が作り直された可能性）。管理者に連絡してください。'), false;
    KT = d; localStorage.setItem(KEY.kpass, pass); kbtnLabel(); $('qsheet').hidden = true; render(); if (detail) openDetail(P.find(p => p.id === detail.id) || detail);
    return true;
  } catch (e) { say('読み込みできませんでした（' + e.message + '）'); return false; }
}
function kbtnLabel() { $('kbtn').textContent = KT ? '📊 勤怠一覧（金子建設工業）' : '🔒 出勤・有給'; }
function kintaiSheet() {
  if (KT) return openKList();
  {
    $('qbody').innerHTML = `<h3>出勤・有給を見る</h3><p style="color:var(--sub)">社長・事務だけ。名簿とは別の「勤怠の合言葉」を入れてください。一度入れると、この端末では次から入れなくて大丈夫です。</p><input id="kpass" type="password" autocomplete="off" placeholder="勤怠の合言葉" style="width:100%"><button class="btn pri" id="kgo" type="button" style="width:100%;margin-top:8px">開く</button><p id="kmsg" style="color:var(--sub)"></p>`;
    const go = () => { const v = $('kpass').value.trim(); if (v) unlockKintai(v); };
    $('kgo').onclick = go; $('kpass').onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  $('qsheet').hidden = false; if ($('kpass')) $('kpass').focus();
}
const kAsof = () => KT ? new Date(KT.asof).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const kOf = p => (KT && KT.w && KT.w[p.id]) || null;
const ymNow = () => todayStr().slice(0, 7);
const KIND = { c: ['会社指定', 'kc'], p: ['本人申請', 'kp'], a: ['事務入力', 'ka'], '?': ['不明', 'ka'] };
const nd = n => (Number.isInteger(n) ? n : +n.toFixed(1));
function kSum(k) { const s = { c: 0, p: 0, a: 0, t: 0 }; for (const [, n, t] of k.used) { s[t === 'p' || t === 'c' ? t : 'a'] += n; s.t += n; } return s; }
function kMini(p) { const k = kOf(p); if (!k) return ''; const m = (k.m[ymNow()] || [0])[0]; return `<span class="mk">今月${nd(m)}日・有給残${k.rem ?? '–'}</span>`; }
// 個人カードは数字だけ
function kintaiHTML(p) {
  const k = kOf(p); if (!k) return '';
  return `<div class="kin"><span>今月 <b>${nd((k.m[ymNow()] || [0])[0])}</b>日出勤</span><span>有給残 <b>${k.rem ?? '–'}</b>日</span></div>`;
}
function kForget() { localStorage.removeItem(KEY.kpass); KT = null; kbtnLabel(); $('qsheet').hidden = true; $('ksheet').hidden = true; render(); if (detail) openDetail(detail); }

// ---------- 勤怠一覧（金子建設工業の社員全体。社長・事務だけ） ----------
let ksort = 'kana', kopen = '';
function kRows() {
  return P.filter(p => p.o === '金子建設工業' && p.ret !== '退職' && kOf(p)).map(p => { const k = kOf(p), s = kSum(k); return { p, k, s, now: (k.m[ymNow()] || [0])[0], rem: +k.rem || 0 }; });
}
function openKList() { drawKList(); $('ksheet').hidden = false; document.querySelector('.kpanel').scrollTop = 0; }
function drawKList() {
  const R = kRows(), ms = KT.months, mm = ym => `${+ym.slice(5)}月`;
  const SO = { kana: (a, b) => cmpK(a.p, b.p), now: (a, b) => b.now - a.now, rem_a: (a, b) => a.rem - b.rem, rem_d: (a, b) => b.rem - a.rem, used: (a, b) => b.s.t - a.s.t, self_a: (a, b) => a.s.p - b.s.p };
  R.sort((a, b) => (SO[ksort] || SO.kana)(a, b) || cmpK(a.p, b.p));
  // 月ごと：延べ出勤日数（人日）と1人あたり
  const tot = ms.map(ym => { const v = R.map(r => (r.k.m[ym] || [0])[0]); const n = v.filter(x => x > 0).length; return { ym, sum: v.reduce((a, x) => a + x, 0), n }; });
  const mx = Math.max(1, ...tot.map(t => t.sum)), W = 320, bw = W / ms.length;
  const chart = `<svg class="kch" viewBox="0 0 ${W} 96" role="img" aria-label="月ごとの延べ出勤日数">` + tot.map((t, i) => { const h = Math.round(t.sum / mx * 60), x = i * bw + bw * .15, w = bw * .7, now = t.ym === ymNow();
    return `<rect x="${x.toFixed(1)}" y="${74 - h}" width="${w.toFixed(1)}" height="${h}" rx="2" fill="${now ? '#1d4f91' : '#9db8e0'}"/><text x="${(x + w / 2).toFixed(1)}" y="${70 - h}" text-anchor="middle" class="kv">${t.sum}</text><text x="${(x + w / 2).toFixed(1)}" y="86" text-anchor="middle" class="kx${now ? ' now' : ''}">${mm(t.ym)}</text><text x="${(x + w / 2).toFixed(1)}" y="95" text-anchor="middle" class="kx">${t.n}人</text>`; }).join('') + '</svg>';
  const S = R.reduce((a, r) => ({ c: a.c + r.s.c, p: a.p + r.s.p, a: a.a + r.s.a, rem: a.rem + r.rem }), { c: 0, p: 0, a: 0, rem: 0 });
  const bar = (s, rem) => { const seg = (n, c) => n > 0 ? `<i class="${c}" style="flex:${n}"></i>` : ''; return `<div class="kbar">${seg(s.c, 'kc')}${seg(s.p, 'kp')}${seg(s.a, 'ka')}${seg(rem, 'kr')}</div>`; };
  const heat = v => v ? `background:rgba(29,79,145,${(0.08 + Math.min(v, 26) / 26 * 0.55).toFixed(2)});color:${v >= 16 ? '#fff' : 'inherit'}` : '';
  const used = k => k.used.map(([d, n, t]) => `<span class="ku ${KIND[t][1]}" title="${KIND[t][0]}">${+d.slice(5, 7)}/${+d.slice(8)}${n !== 1 ? `<small>${nd(n)}日</small>` : ''}</span>`).join('') || '<small>今年の取得なし</small>';
  const rows = R.map(r => `<tr data-id="${esc(r.p.id)}" class="${kopen === r.p.id ? 'open' : ''}"><th>${esc(r.p.n)}</th><td class="num"><b>${nd(r.rem)}</b></td><td class="lv"><div class="lvn"><span class="c">${nd(r.s.c)}</span><span class="p">${nd(r.s.p)}</span>${r.s.a ? `<span class="a">${nd(r.s.a)}</span>` : ''}</div>${bar(r.s, r.rem)}</td>${ms.map(ym => { const v = (r.k.m[ym] || [0])[0]; return `<td class="hm${ym === ymNow() ? ' now' : ''}" style="${heat(v)}">${v ? nd(v) : ''}</td>`; }).join('')}</tr>`
    + (kopen === r.p.id ? `<tr class="kx2"><td colspan="${ms.length + 3}">${(r.k.d || []).length ? `<div class="kd">今月出た日：${r.k.d.map(d => +d.slice(8)).join('・')}</div>` : ''}<div class="kus">${used(r.k)}</div></td></tr>` : '')).join('');
  $('kbody').innerHTML = `<h2 style="margin:0 0 2px">勤怠一覧 <small style="font-size:13px;color:var(--sub)">金子建設工業 ${R.length}人・クラフトバンク ${esc(kAsof())}時点</small></h2>
   <h3 class="ksec">月ごとの出勤（延べ日数・出勤した人数）</h3>${chart}
   <h3 class="ksec">今年の有給</h3>${bar(S, S.rem)}
   <div class="klg"><span><em class="kc"></em>会社指定 ${nd(S.c)}日</span><span><em class="kp"></em>本人申請 ${nd(S.p)}日</span><span><em class="ka"></em>事務入力 ${nd(S.a)}日</span><span><em class="kr"></em>残り ${nd(S.rem)}日</span></div>
   ${(KT.plan || []).length ? `<div class="kd">会社指定の日：${KT.plan.map(d => `${+d.slice(5, 7)}/${+d.slice(8)}`).join('・')}（${KT.plan.length}日）</div>` : ''}
   <div class="ktools"><h3 class="ksec" style="margin:0">一人ずつ</h3><label class="sortl">並び順 <select id="ksort">${[['kana', '名前'], ['now', '今月の出勤 多い順'], ['rem_d', '有給残 多い順'], ['rem_a', '有給残 少ない順'], ['used', '有給取得 多い順'], ['self_a', '本人申請 少ない順']].map(([v, l]) => `<option value="${v}" ${v === ksort ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
   <div class="ktw"><table class="ktab"><thead><tr><th>名前</th><th>有給残</th><th>今年の有給<br><small><span class="c">会社</span>・<span class="p">本人</span>・<span class="a">事務</span></small></th>${ms.map(ym => `<th class="${ym === ymNow() ? 'now' : ''}">${mm(ym)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
   <p class="kd">月の欄は出勤日数（濃いほど多い）。名前を押すと有給の取得日と今月出た日。</p>`;
  $('ksort').onchange = e => { ksort = e.target.value; drawKList(); };
}

// ---------- 絞り込み・並び替え ----------
const FG = { kb: ['区分', ['すべて', '本日の手配者']], t: ['職種', ['すべて', '鳶', '土工', '管理']], st: ['状態', ['すべて', '必須資格不足', '資格未登録', '退職者']], o: ['所属', ['すべて']], site: ['現場', ['すべて']] };
const cur = { kb: 'すべて', t: 'すべて', st: 'すべて', o: 'すべて', site: 'すべて' };
const oi = o => { const i = ORG.indexOf(o); return i < 0 ? 99 : i; };
const cmpO = (a, b) => oi(a) - oi(b) || String(a).localeCompare(String(b), 'ja');
const cmpK = (a, b) => String(a.k || a.n || '').localeCompare(String(b.k || b.n || ''), 'ja');
const nv = v => (v == null ? -1 : v);
const SORT = {
  kana: cmpK, age_d: (a, b) => nv(b.age) - nv(a.age) || cmpK(a, b), age_a: (a, b) => (a.age ?? 999) - (b.age ?? 999) || cmpK(a, b),
  exp_d: (a, b) => nv(b.exp) - nv(a.exp) || cmpK(a, b), exp_a: (a, b) => (a.exp ?? 999) - (b.exp ?? 999) || cmpK(a, b),
  role: (a, b) => (RO[a.r] ?? 9) - (RO[b.r] ?? 9) || nv(b.exp) - nv(a.exp), qual: (a, b) => b.q.length - a.q.length || cmpK(a, b),
  qual_a: (a, b) => (a.q.length || 999) - (b.q.length || 999) || cmpK(a, b), trade: (a, b) => String(a.t).localeCompare(String(b.t), 'ja') || (RO[a.r] ?? 9) - (RO[b.r] ?? 9),
  org: (a, b) => cmpO(a.o, b.o) || (RO[a.r] ?? 9) - (RO[b.r] ?? 9),
};
function siteList() { const D = DISP[dsel]; if (!D) return ['すべて']; return ['すべて', ...new Set((D.sites || []).map(s => s.name)), '手配なし']; }
function siteCount(n) { const D = DISP[dsel]; if (!D || n === 'すべて') return ''; if (n === '手配なし') { const on = new Set((D.sites || []).flatMap(s => s.ids || [])); return P.filter(p => p.ret !== '退職' && !on.has(p.id)).length; } return (D.sites || []).filter(s => s.name === n).reduce((a, s) => a + (s.ids || []).length, 0); }
function dateSel() { const ds = Object.keys(DISP).sort().reverse(); if (!ds.length) return '<small style="color:var(--sub)">手配データなし</small>'; return `<select id="dsel" aria-label="手配日">${ds.map(d => `<option value="${d}" ${d === dsel ? 'selected' : ''}>${d === todayStr() ? '今日 ' : ''}${dLab(d)}</option>`).join('')}</select>`; }
const todayIds = () => new Set(((DISP[todayStr()] || {}).sites || []).flatMap(s => s.ids || []));
const chipsOf = ents => ents.map(([k, [l, vs]]) => `<div class="fg"><span>${l}</span>` + (k === 'site' ? dateSel() : '') + vs.map(v => `<button class="chip" type="button" aria-pressed="${v === cur[k]}" data-k="${k}" data-v="${esc(v)}">${esc(v)}${k === 'site' && v !== 'すべて' ? ` <small>${siteCount(v)}</small>` : k === 'kb' && v !== 'すべて' ? ` <small>${DISP[todayStr()] ? todayIds().size : '手配データなし'}</small>` : ''}</button>`).join('') + '</div>').join('');
function drawChips() { const e = Object.entries(FG); $('quick').innerHTML = chipsOf(e.filter(([k]) => k === 'kb')); $('chips').innerHTML = chipsOf(e.filter(([k]) => k !== 'kb')); }
const siteOk = p => { if (cur.site === 'すべて' || !DISP[dsel]) return true; const st = siteOf(p); return cur.site === '手配なし' ? !st : (st && st.name === cur.site); };
const stOk = p => (cur.st === '退職者' ? p.ret === '退職' : p.ret !== '退職' && (cur.st === 'すべて' || (cur.st === '資格未登録' && !p.q.length) || (cur.st === '必須資格不足' && lacks(p).length > 0)));

function stats() {
  const A0 = P.filter(p => p.ret !== '退職'), n = A0.length;
  const A = A0.filter(p => p.age != null), avg = A.length ? Math.round(A.reduce((a, p) => a + p.age, 0) / A.length) : '–', over60 = A.filter(p => p.age >= 60).length, lack = A0.filter(p => lacks(p).length).length;
  $('stats').innerHTML = [[n, '在籍（人）'], [avg, '平均年齢'], [over60, '60歳以上'], [lack, '必須資格 不足', 'alert']].map(([v, l, c]) => `<div class="stat ${c || ''}"><b>${v}</b><span>${l}</span></div>`).join('');
  const cnt = {}; A0.forEach(p => { cnt[p.t] = (cnt[p.t] || 0) + 1; }); const ks = Object.keys(cnt);
  $('bar').innerHTML = n ? ks.map(k => `<i style="width:${cnt[k] / n * 100}%;background:var(${TR[k] || '--kan'})"></i>`).join('') : '';
  $('legend').innerHTML = ks.map(k => `<span><em style="background:var(${TR[k] || '--kan'})"></em>${esc(k)} ${cnt[k]}人</span>`).join('');
  const os = ['すべて', ...[...new Set(P.map(p => p.o).filter(Boolean))].sort(cmpO)]; FG.o[1] = os; if (!os.includes(cur.o)) cur.o = 'すべて';
  $('orgs').innerHTML = os.slice(1).map(o => `<option value="${esc(o)}">`).join('');
}
function cardHTML(p, tag = 'button') {
  return `<${tag} ${tag === 'button' ? 'type="button" ' : ''}class="card" data-id="${esc(p.id)}" style="--c:var(${TR[p.t] || '--kan'})">
  <div class="top"><div class="face">${esc((p.n || '?')[0])}</div><div>
   <div class="nm">${esc(p.n)}</div><div class="kana">${esc(p.k || ' ')}</div>
   <div class="tags">${p.ret === '退職' ? `<span class="tag" style="background:var(--ng)">退職 ${esc(sl(p.retAt || ''))}</span>` : ''}<span class="tag">${esc(p.t)}</span>${p.r ? `<span class="tag role">${esc(p.r)}</span>` : ''}${p.lv ? `<span class="tag lv">CCUS ${esc(String(p.lv).replace(/\s*\(.*\)/, ''))}</span>` : ''}<span class="tag org">${esc(p.o)}</span>${p.gfo && p.gfo.replace(/\s/g,'') !== String(p.o).replace(/\s/g,'') ? `<span class="gfo" title="グリーンファイル上の会社">GF: ${esc(p.gfo)}</span>` : ''}</div></div></div>
  <dl><div><dt>年齢</dt><dd>${p.age ?? '–'}<small>歳</small></dd></div><div><dt>経験</dt><dd>${p.exp ?? '–'}<small>年</small></dd></div><div><dt>資格</dt><dd>${p.q.length || '–'}<small>${p.q.length ? '件' : ''}</small></dd></div></dl>
  ${siteHTML(p)}
  ${kintaiHTML(p)}
  ${qualHTML(p)}
  ${srcHTML(p)}
 </${tag}>`;
}
function miniHTML(p) {
  const st = siteOf(p), miss = lacks(p).length;
  return `<button type="button" class="mc${p.ret === '退職' ? ' ret' : ''}" data-id="${esc(p.id)}" style="--c:var(${TR[p.t] || '--kan'})" aria-label="${esc(p.n)}の詳細">
  <span class="mtop"><span class="mt">${esc(p.t)}</span>${p.r ? `<span class="mrole">${esc(p.r)}</span>` : ''}${miss ? `<span class="mwarn" title="必須資格 ${miss}つ不足">!</span>` : ''}</span>
  <span class="mn">${esc(p.n)}</span>
  <span class="ms">${p.age ?? '–'}歳・経験${p.exp ?? '–'}年</span>
  ${p.ret === '退職' ? '<span class="ms" style="color:var(--ng)">退職</span>' : st ? `<span class="msite">${st.leader === p.id ? '長 ' : ''}${esc(st.name)}</span>` : ''}
  ${kMini(p)}
 </button>`;
}
function openDetail(p) { detail = p; $('dcard').innerHTML = cardHTML(p, 'div'); $('dsheet').hidden = false; document.querySelector('.dpanel').scrollTop = 0; $('dedit').focus({ preventScroll: true }); }
function qTap(e) {
  const c = e.target.closest('.q[data-f]'); if (!c) return false; e.stopPropagation();
  const f = c.dataset.f, h = c.dataset.h, m = QS.find(x => x.f === f), i = QINFO[f];
  const st = !h ? '<span class="qi-st off">未保有</span>' : h === '1' ? '<span class="qi-st on">保有</span>' : `<span class="qi-st on">${esc(h)}により省略</span>`;
  $('qbody').innerHTML = `<h3>${esc(f)}</h3><div class="qi-k">${i ? esc(i.k) : ''} ${st}</div>` + (i ? `<dl class="qi"><dt>できること</dt><dd>${esc(i.can)}</dd><dt>責任・注意</dt><dd>${esc(i.duty)}</dd><dt>根拠</dt><dd>${esc(i.law)}</dd></dl>` : '<p class="qi-none">この資格の説明はまだ登録されていません。</p>') + '<p class="qi-note">概要です。正確な範囲は法令・講習機関で確認してください。</p>';
  $('qsheet').hidden = false; return true;
}
const closeDetail = () => { $('dsheet').hidden = true; detail = null; };
function setView(v) { view = v === 'full' ? 'full' : 'mini'; document.querySelectorAll('.vsw .chip').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === view)); $('grid').classList.toggle('mini', view === 'mini'); try { localStorage.setItem(KEY.view, view); } catch { } }
function fsum() { const on = Object.entries(cur).filter(([k, v]) => k !== 'kb' && v !== 'すべて').map(([, v]) => v); if ($('qf').value) on.push(($('qm').value === 'has' ? '' : '無:') + (QS.find(x => x.f === $('qf').value) || {}).sh); $('fsum').textContent = on.length ? '（' + on.join('・') + '）' : ''; }

function render() {
  const q = $('q').value.trim(), grp = $('grp').checked, qf = $('qf').value, qm = $('qm').value;
  const L = P.filter(p => (cur.kb === 'すべて' || todayIds().has(p.id)) && (cur.t === 'すべて' || p.t === cur.t) && (cur.o === 'すべて' || p.o === cur.o) && siteOk(p) && stOk(p)
    && (!q || (p.n + (p.k || '') + (p.o || '') + p.q.join(' ')).includes(q))
    && (!qf || (qm === 'has' ? hasQ(p, qf) : (p.q.length > 0 && !hasQ(p, qf)))))
    .sort((a, b) => (grp ? cmpO(a.o, b.o) : 0) || (SORT[$('sort').value] || cmpK)(a, b));
  fsum();
  const g = $('grid');
  const ret = cur.st === '退職者';
  $('cnt').innerHTML = `該当 ${L.length}名<small>／ ${ret ? '退職者' : '在籍'} ${P.filter(p => (p.ret === '退職') === ret).length}名</small>`;
  if (!P.length) { g.innerHTML = ''; return; }
  if (!L.length) { g.innerHTML = '<p class="empty">該当する作業員がいません。</p>'; return; }
  const GC = {}; if (grp) L.forEach(p => { GC[p.o] = (GC[p.o] || 0) + 1; }); let lastO = null;
  g.innerHTML = L.map(p => {
    const hd = grp && p.o !== lastO ? `<h3 class="ogh">${esc(p.o || '所属なし')}<small>${p.o === '金子建設工業' ? '直轄' : '協力'}・${GC[p.o]}名</small></h3>` : ''; lastO = p.o;
    return hd + (view === 'mini' ? miniHTML(p) : cardHTML(p));
  }).join('');
}

// ---------- 作業員の編集 ----------
const F = ['n', 'k', 'kb', 'o', 't', 'r', 'by', 's', 'lv', 'c'];
// 実データの元で決まる欄はカードでは直さない（データ源ルール 2026-12-05）
// 氏名・区分・所属・職種（・在籍）＝ポータル手配表マスタ、カナ・生年月＝グリーンファイル。直すときはポータル／グリーンサイトで。
const LOCK = new Set(['n', 'k', 'kb', 'o', 't', 'by']);
const LOCK_MSG = 'ポータル手配表マスタ・グリーンファイルから自動で入ります。違うときは元（ポータル／グリーンサイト）で直してください。';
function drawCk(q) {
  const t = $('f_t').value, G = forT(t), inM = new Set(G.flatMap(g => g[1].map(x => x.f)));
  $('f_ck').innerHTML = G.map(([g, xs]) => `<div class="ckg">${g}</div><div class="ck">` + xs.map(x => `<label><input type="checkbox" value="${esc(x.f)}" ${q.includes(x.f) ? 'checked' : ''}>${esc(x.sh)}${x.rq.includes(t) ? ' <small style="color:var(--ng)">必須</small>' : ''}</label>`).join('') + '</div>').join('');
  $('f_q').value = q.filter(x => !inM.has(x)).join('\n');
}
const curQ = () => [...$('f_ck').querySelectorAll('input:checked')].map(i => i.value).concat($('f_q').value.split(/\n|、|,/).map(s => s.trim()).filter(Boolean));
function openForm(p) {
  editing = p || null; delArmed = false; $('del').textContent = '誤登録を削除'; $('del').hidden = !p;
  $('ret').hidden = !p; $('ret').textContent = p && p.ret === '退職' ? '在籍に戻す' : '退職にする';
  $('ftitle').textContent = '作業員を編集（例外の手修正）';
  F.forEach(k => { const el = $('f_' + k); el.value = p ? (p[k] ?? '') : ''; el.disabled = LOCK.has(k); el.title = LOCK.has(k) ? LOCK_MSG : ''; });
  $('ret').hidden = true; $('del').hidden = true;
  drawCk(p ? p.q : []);
  if (p) {
    const o = srcOf(p), st = siteOf(p);
    $('fsrc').innerHTML = '<dt style="grid-column:1/-1;font-weight:700;color:var(--ink)">情報の出典</dt>' + o.R.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')
      + (o.ed ? `<dt>手修正</dt><dd>${o.ed.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}（カードで編集。上の出典より優先）</dd>` : '')
      + (st ? `<dt>現場</dt><dd>${esc(st.name)}（ポータル手配表 ${dLab(dsel)}）</dd>` : '');
  } else $('fsrc').innerHTML = '';
  $('fmsg').textContent = ''; $('sheet').hidden = false; $('f_r').focus();
}
const closeForm = () => { $('sheet').hidden = true; editing = null; };

// ---------- 資格の設定 ----------
let SD = null;
function drawSet() {
  $('stb').innerHTML = GROUPS.map(g => `<tr class="gh"><td colspan="5">${g}</td></tr>` + SD.map((x, i) => (x.g !== g ? '' : `<tr data-i="${i}"><td><input type="text" data-k="sh" value="${esc(x.sh)}"><div class="fn">${esc(x.f)}</div></td><td><select data-k="sc">${SCOPES.map(o => `<option ${o === x.sc ? 'selected' : ''}>${o}</option>`).join('')}</select></td><td class="c"><input type="checkbox" data-r="鳶" ${x.rq.includes('鳶') ? 'checked' : ''} aria-label="鳶 必須"></td><td class="c"><input type="checkbox" data-r="土工" ${x.rq.includes('土工') ? 'checked' : ''} aria-label="土工 必須"></td><td>${x.custom ? `<button class="btn" type="button" data-del="${i}" style="min-height:32px;padding:4px 10px">削除</button>` : ''}</td></tr>`)).join('')).join('');
}
function readSet() { $('stb').querySelectorAll('tr[data-i]').forEach(tr => { const x = SD[+tr.dataset.i]; x.sh = tr.querySelector('[data-k=sh]').value.trim() || x.f; x.sc = tr.querySelector('[data-k=sc]').value; x.rq = [...tr.querySelectorAll('[data-r]:checked')].map(c => c.dataset.r); }); }
const closeSet = () => { $('ssheet').hidden = true; };

// ---------- イベント ----------
function wire() {
  $('quick').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; cur[b.dataset.k] = b.dataset.v; drawChips(); render(); });
  $('chips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; cur[b.dataset.k] = b.dataset.v; drawChips(); render(); });
  $('chips').addEventListener('change', e => { if (e.target.id === 'dsel') { dsel = e.target.value; FG.site[1] = siteList(); if (!FG.site[1].includes(cur.site)) cur.site = 'すべて'; drawChips(); render(); } });
  $('q').addEventListener('input', render); $('sort').addEventListener('change', render); $('qf').addEventListener('change', render); $('qm').addEventListener('change', render);
  $('grp').addEventListener('change', () => { try { localStorage.setItem(KEY.grp, $('grp').checked ? '1' : '0'); } catch { } render(); });
  $('grid').addEventListener('click', e => { if (qTap(e)) return; const m = e.target.closest('.mc'); if (m) return openDetail(P.find(p => p.id === m.dataset.id)); const c = e.target.closest('.card'); if (c) openForm(P.find(p => p.id === c.dataset.id)); });
  document.querySelector('.vsw').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) { setView(b.dataset.view); render(); } });
  $('dcard').addEventListener('click', qTap); $('qclose').onclick = () => { $('qsheet').hidden = true; }; $('qsheet').addEventListener('click', e => { if (e.target === $('qsheet')) $('qsheet').hidden = true; });
  $('kbtn').onclick = kintaiSheet;
  $('kclose').onclick = () => { $('ksheet').hidden = true; }; $('kforget2').onclick = kForget;
  $('ksheet').addEventListener('click', e => { if (e.target === $('ksheet')) { $('ksheet').hidden = true; return; } const tr = e.target.closest('tr[data-id]'); if (tr) { kopen = kopen === tr.dataset.id ? '' : tr.dataset.id; drawKList(); } });
  $('dclose').onclick = closeDetail; $('dsheet').addEventListener('click', e => { if (e.target === $('dsheet')) closeDetail(); });
  $('dedit').onclick = () => { const p = detail; closeDetail(); if (p) openForm(p); };
  let v0 = 'mini'; try { v0 = localStorage.getItem(KEY.view) || 'mini'; } catch { } setView(v0);
  if (matchMedia('(min-width:900px)').matches) $('flt').open = true;
  $('f_t').addEventListener('change', () => drawCk(curQ()));
  $('cancel').onclick = closeForm;
  $('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeForm(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (!$('ksheet').hidden) $('ksheet').hidden = true; else if (!$('qsheet').hidden) $('qsheet').hidden = true; else if (!$('sheet').hidden) closeForm(); else if (!$('dsheet').hidden) closeDetail(); if (!$('ssheet').hidden) closeSet(); } });
  $('add').hidden = true; // 追加はポータル手配表マスタから自動（カードからは足さない）
  $('form').addEventListener('submit', e => {
    e.preventDefault();
    if (!editing) return;
    const d = {}; F.filter(k => !LOCK.has(k)).forEach(k => { d[k] = $('f_' + k).value.trim(); }); d.q = [...new Set(curQ())];
    op({ t: 'w', id: editing.id, d });
    closeForm(); $('status').textContent = '保存しました。';
  });
  $('ret').onclick = () => {
    if (!editing) return; const back = editing.ret === '退職';
    op({ t: 'w', id: editing.id, d: back ? { ret: '在籍', retAt: '' } : { ret: '退職', retAt: todayStr() } });
    closeForm(); $('status').textContent = back ? '在籍に戻しました。' : '退職にしました。「状態：退職者」でいつでも見られます。';
  };
  $('del').onclick = () => {
    if (!editing) return;
    if (!delArmed) { delArmed = true; $('del').textContent = '本当に削除する'; $('fmsg').textContent = '誤って登録した人だけ削除してください。退職者は「退職にする」を使うと記録が残ります。もう一度押すと削除します。'; return; }
    op({ t: 'wdel', id: editing.id }); closeForm(); $('status').textContent = '削除しました。';
  };
  $('sa_g').innerHTML = GROUPS.map(g => `<option>${g}</option>`).join('');
  $('qset').onclick = () => { SD = QS.map(x => ({ ...x, rq: [...x.rq] })); drawSet(); $('smsg').textContent = ''; $('ssheet').hidden = false; };
  $('scancel').onclick = closeSet; $('ssheet').addEventListener('click', e => { if (e.target === $('ssheet')) closeSet(); });
  $('stb').addEventListener('click', e => { const b = e.target.closest('[data-del]'); if (!b) return; readSet(); SD.splice(+b.dataset.del, 1); drawSet(); });
  $('sa_btn').onclick = () => {
    const f = $('sa_f').value.trim(); if (!f) return; readSet();
    if (SD.some(x => x.f === f)) { $('smsg').textContent = '同じ正式名の資格がもうあります。'; return; }
    SD.push({ f, sh: $('sa_sh').value.trim() || f, g: $('sa_g').value, sc: '共通', rq: [], custom: true });
    $('sa_f').value = ''; $('sa_sh').value = ''; $('smsg').textContent = '追加しました。保存で確定。'; drawSet();
  };
  $('sreset').onclick = () => { SD = DEFQ.map(x => ({ ...x, rq: [...x.rq] })); drawSet(); $('smsg').textContent = '初期設定を表示中。保存で確定。'; };
  $('sform').addEventListener('submit', e => { e.preventDefault(); readSet(); op({ t: 'quals', items: SD }); closeSet(); $('status').textContent = '資格の設定を保存しました。'; });
}

wire();
boot();
