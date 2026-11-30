// 経費精算（補助）：費目・自動振り分け・集計・傾向コメント・Gmail取り込みのまとめ（ブラウザ / Node 共通・副作用なし）
// ここでまとめたものは経理に渡す「補助資料」。証憑の正式な保存（電子帳簿保存法）は経理・会計側で行う
export const SCHEMA = 'kaneko-keihi/1';

// 元の Excel「経費精算集計表」と同じ 11 費目・同じ並び・同じ説明
export const CATS = [
  { name: '旅費交通費', desc: '電車・駐車・ガソリン・PASMO' },
  { name: '接待交際費', desc: 'ゴルフ・飲食・手土産' },
  { name: '福利厚生費', desc: '従業員飲食・常備薬' },
  { name: '会議費', desc: '打合せ飲食・飲料代' },
  { name: '新聞図書費', desc: '書籍代' },
  { name: '消耗品費', desc: '資材・道具・OA' },
  { name: '備品費', desc: '工具・事務用品' },
  { name: '諸会費', desc: '月会費・年会費' },
  { name: '通信費', desc: '携帯・サブスク・郵便' },
  { name: '租税公課', desc: '印鑑証明等' },
  { name: '雑費', desc: 'その他' },
];
export const CAT_NAMES = CATS.map(c => c.name);
export const MEAL_CATS = ['接待交際費', '会議費', '福利厚生費']; // 人数・相手を聞く費目
export const KOSAI_LIMIT = 8_000_000;   // 中小法人の交際費の定額控除限度（年800万円・会社全体）
export const MEAL_PER_PERSON = 10_000;  // 1人あたりこの金額以下の飲食は交際費から外せる（2024年4月以降の支出）

// 支払先・内容のことば → 費目（はじめから入っている辞書。設定で足せる。同じ支払先を前に振り分けていれば、そちらが先）
export const DEFAULT_RULES = [
  ['通信費', ['ChatGPT', 'OpenAI', 'Claude', 'Anthropic', 'Grok', 'xAI', 'Gemini', 'Google AI', 'Perplexity', 'Cursor', 'GitHub', 'Microsoft', 'マイクロソフト', 'Office', 'Adobe', 'ドコモ', 'docomo', 'au', 'ソフトバンク', 'SoftBank', '楽天モバイル', '携帯', '郵便', '切手', 'ヤマト', '宅急便', '佐川', 'ゆうパック', 'レターパック', 'AI', 'iCloud', 'Zoom', 'サブスク']],
  ['旅費交通費', ['JR', '電車', 'メトロ', '東武', '西武', '京成', 'つくば', '駐車', 'パーキング', 'タイムズ', 'リパーク', 'ガソリン', 'ENEOS', 'エネオス', '出光', 'コスモ石油', 'シェル', 'PASMO', 'Suica', 'タクシー', 'GO', '高速', 'ETC', 'NEXCO', '首都高', '新幹線', 'ANA', 'JAL', '航空', '宿泊', 'ホテル']],
  ['接待交際費', ['ゴルフ', 'カントリー', 'GC', 'CC', 'ゴルフ場', 'コンペ', '手土産', '贈答', 'お祝', '御祝', '祝儀', '香典', '供花', '花', 'お中元', 'お歳暮', '寿司', '鮨', '焼肉', '居酒屋', '料亭', 'クラブ', 'スナック', '接待', '会食']],
  ['会議費', ['打合せ', '打ち合わせ', '会議', 'スターバックス', 'スタバ', 'ドトール', 'タリーズ', 'コメダ', 'ルノアール', 'カフェ', '喫茶', '飲料']],
  ['福利厚生費', ['ドラッグ', '薬', 'マツモトキヨシ', 'ウエルシア', 'ツルハ', 'スギ薬局', '常備薬', '差し入れ', '従業員', '社員', '弁当', '健康診断']],
  ['新聞図書費', ['書籍', '書店', '本屋', '紀伊國屋', 'ジュンク堂', '丸善', 'TSUTAYA', 'Kindle', '日経', '日本経済新聞', '新聞', '雑誌', '図書']],
  ['消耗品費', ['ホームセンター', 'コーナン', 'カインズ', 'ビバホーム', 'ケーヨー', 'ジョイフル本田', 'モノタロウ', 'MonotaRO', 'ダイソー', 'セリア', '100均', '文具', 'トナー', 'インク', '電池', 'コピー用紙', 'ヨドバシ', 'ビックカメラ', 'アスクル']],
  ['備品費', ['工具', '事務用品', '椅子', 'デスク', '机', 'パソコン', 'PC', 'iPad', 'モニター', 'プリンター', 'マキタ', 'HiKOKI']],
  ['諸会費', ['会費', '年会費', '月会費', '組合', '協会', '協力会', '安全協議会', '商工会', 'ロータリー', 'ライオンズ']],
  ['租税公課', ['印鑑証明', '住民票', '収入印紙', '印紙', '登記', '登録免許', '証明書', '戸籍', '法務局']],
];
// AI のサブスク（Gmail の領収書から自動で入れる対象）
export const AI_RE = /ChatGPT|OpenAI|Claude|Anthropic|Grok|SuperGrok|xAI|Gemini|Google AI|Perplexity|Cursor|Midjourney|Copilot|NotebookLM|Genspark|Felo|Manus/i;

const K_norm = s => String(s ?? '').normalize('NFKC');
export const norm = s => String(s ?? '').normalize('NFKC').replace(/[\s　]+/g, ' ').trim();
export const vkey = s => norm(s).toLowerCase().replace(/[\s()（）［］\[\]【】「」・,.、。-]/g, '');
export const newId = () => 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const ymOf = d => String(d || '').slice(0, 7);
export const yearOf = d => Number(String(d || '').slice(0, 4));
export const monthOf = d => Number(String(d || '').slice(5, 7));
// 会社の年度は3月決算：4月〜翌3月。fy=2026 は 2026-04〜2027-03
export const FY_MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
export const fyOf = d => { const y = yearOf(d), m = monthOf(d); return m >= 4 ? y : y - 1; };
export const fyIdx = m => (m + 8) % 12; // 4月→0 … 3月→11
export const fyCalYear = (fy, m) => m >= 4 ? fy : fy + 1;
export const fyLabel = fy => `${fy}年度`;
export const yen = n => '¥' + Math.round(Number(n) || 0).toLocaleString('ja-JP');
const man = n => (Math.round((Number(n) || 0) / 1000) / 10).toLocaleString('ja-JP') + '万円';
const pct = (a, b) => b ? Math.round(a / b * 1000) / 10 : 0;

export const DEFAULT_DATA = () => ({
  entries: [],   // { id, date:YYYY-MM-DD, vendor, memo, amount, cat, people, party, src:'manual'|'gmail'|'excel', ai, receipt:{ pdfUrl, mailUrl, orderNo, msgId }, photo, created, updated }
  learned: {},   // 支払先キー → 費目（振り分けを直すと覚える）
  privateVendors: {}, // 個人カードの明細で「私用」にした支払先（次から最初はチェックなし）
  rules: [],     // 追加のことば：{ word, cat }
  imports: { seen: {}, pending: [], lastRun: '' }, // Gmail：seen[msgId] = 'added'|'ignored'
  gas: { url: '', token: '' }, // Apps Script の取り込み口（暗号化して保存）
  sales: {},     // 年 → 売上（入れたら「売上に対する経費率」も出す）
  submitter: '金子大企',
});

// ---------- 自動振り分け ----------
// いちばん先：前に同じ支払先で選んだ費目 → 追加のことば → はじめからの辞書（長いことばが当たった方を優先）
export function suggest(vendor, memo = '', data = DEFAULT_DATA()) {
  const k = vkey(vendor);
  if (k && data.learned && data.learned[k] && CAT_NAMES.includes(data.learned[k])) return { cat: data.learned[k], why: '前に同じ支払先で選んだ費目' };
  const text = norm([vendor, memo].join(' '));
  const lower = text.toLowerCase();
  let best = null;
  const tryWord = (cat, w, how) => {
    const nw = norm(w); if (!nw) return;
    // 英字だけの短いことば（AI・au・GO・CC・PC など）は単語として当たったときだけ
    const hit = /^[A-Za-z]{1,3}$/.test(nw) ? new RegExp(`(^|[^A-Za-z])${nw}([^A-Za-z]|$)`).test(text) : lower.includes(nw.toLowerCase());
    if (hit && (!best || nw.length > best.len)) best = { cat, len: nw.length, why: `${how}「${nw}」` };
  };
  for (const r of data.rules || []) if (CAT_NAMES.includes(r.cat)) tryWord(r.cat, r.word, '追加したことば');
  if (best) return { cat: best.cat, why: best.why };
  for (const [cat, words] of DEFAULT_RULES) for (const w of words) tryWord(cat, w, 'ことば');
  return best ? { cat: best.cat, why: best.why } : { cat: '', why: '' };
}
// 費目を選んだら支払先を覚える（同じ支払先の次からはこれを出す）
export function learn(data, vendor, cat) { const k = vkey(vendor); if (k && CAT_NAMES.includes(cat)) { data.learned[k] = cat; if (data.privateVendors) delete data.privateVendors[k]; } return data; }
// 個人カードの明細で入れなかった支払先は「私用」として覚える（会社の経費として入れたら外れる）
export function markPrivate(data, vendor) { const k = vkey(vendor); if (!k) return data; data.privateVendors = data.privateVendors || {}; if (!data.learned[k]) data.privateVendors[k] = true; return data; }
export const isPrivate = (data, vendor) => !!(data.privateVendors && data.privateVendors[vkey(vendor)]);

// ---------- 入れる・直す・消す ----------
export function validEntry(e) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) return '日付を入れてください';
  if (!norm(e.vendor)) return '支払先を入れてください（経理が確認するときの根拠になります）';
  if (!(Number(e.amount) > 0)) return '金額を入れてください';
  if (!CAT_NAMES.includes(e.cat)) return '費目を選んでください';
  return '';
}
export function upsert(list, e) { const i = list.findIndex(x => x.id === e.id); const out = [...list]; if (i >= 0) out[i] = e; else out.push(e); return out; }
export const sortEntries = list => [...list].sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.created || '').localeCompare(b.created || ''));
// year は年度（4月〜翌3月）。month を付けると、その年度の中のその月
export const entriesOf = (list, year, month) => sortEntries(list.filter(e => fyOf(e.date) === year && (!month || monthOf(e.date) === month)));
export const vendorsOf = list => [...new Set(list.map(e => norm(e.vendor)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
export const hasEvidence = e => !!(e.photo || (e.receipt && (e.receipt.pdfUrl || e.receipt.mailUrl)));

// ---------- 集計（元の「年間サマリー」と同じ形：費目 × 4月〜3月。配列の0番目が4月） ----------
export function yearSummary(list, year) {
  const rows = CAT_NAMES.map(cat => ({ cat, m: Array(12).fill(0), total: 0, share: 0 }));
  const by = Object.fromEntries(rows.map(r => [r.cat, r]));
  const months = Array(12).fill(0), counts = Array(12).fill(0);
  for (const e of list) {
    if (fyOf(e.date) !== year || !by[e.cat]) continue;
    const i = fyIdx(monthOf(e.date)), a = Math.round(Number(e.amount) || 0);
    by[e.cat].m[i] += a; by[e.cat].total += a; months[i] += a; counts[i]++;
  }
  const total = months.reduce((s, x) => s + x, 0);
  for (const r of rows) r.share = total ? r.total / total : 0;
  const active = months.map((v, i) => ({ v, i })).filter(x => x.v > 0);
  return {
    year, rows, months, counts, total,
    activeMonths: active.length,
    avg: active.length ? Math.round(total / active.length) : 0,
    maxMonth: active.length ? FY_MONTHS[active.reduce((a, b) => b.v > a.v ? b : a).i] : 0,
    minMonth: active.length ? FY_MONTHS[active.reduce((a, b) => b.v < a.v ? b : a).i] : 0,
  };
}

// ---------- 傾向コメント（年度ごと） ----------
// 数字から言えることだけを書く（判断は経理）。level: info / good / warn
export function trendComments(list, year, { today = '', sales = 0 } = {}) {
  const s = yearSummary(list, year), out = [];
  if (!s.total) return [{ level: 'info', text: `${year}年度（4月〜翌3月）はまだデータがありません。` }];
  const ms = s.months.map((v, i) => ({ v, i, m: FY_MONTHS[i] })).filter(x => x.v > 0);
  const range = `${ms[0].m}〜${ms[ms.length - 1].m}月`;
  out.push({ level: 'info', text: `${year}年度（${range}・${s.activeMonths}か月分）の合計は${yen(s.total)}、月平均${yen(s.avg)}。いちばん多い月は${s.maxMonth}月（${yen(s.months[fyIdx(s.maxMonth)])}）、少ない月は${s.minMonth}月（${yen(s.months[fyIdx(s.minMonth)])}）。` });
  // 構成比（経費率）上位
  const top = [...s.rows].filter(r => r.total).sort((a, b) => b.total - a.total);
  out.push({ level: 'info', text: '費目の割合：' + top.slice(0, 3).map(r => `${r.cat} ${pct(r.total, s.total)}%（${man(r.total)}）`).join('、') + '。' });
  if (top[0] && top[0].share >= 0.4) out.push({ level: 'warn', text: `${top[0].cat}が全体の${pct(top[0].total, s.total)}%で、ひとつの費目に偏っています。経理に内訳（相手・目的）を聞かれやすいところです。` });
  if (sales > 0) out.push({ level: 'info', text: `売上${man(sales)}に対する経費率は${(Math.round(s.total / sales * 10000) / 100).toFixed(2)}%（この表の経費だけ）。` });
  // 月の突出
  for (const x of ms) if (s.activeMonths >= 3 && x.v >= s.avg * 1.4) {
    const r = [...s.rows].sort((a, b) => b.m[x.i] - a.m[x.i])[0];
    out.push({ level: 'warn', text: `${x.m}月が月平均の${(x.v / s.avg).toFixed(1)}倍（${yen(x.v)}）。いちばん効いているのは${r.cat}の${yen(r.m[x.i])}。` });
  }
  // 費目ごとの突出（平均の2倍以上・5万円以上）
  for (const r of s.rows) {
    const act = r.m.filter(v => v > 0); if (act.length < 3) continue; const av = r.total / act.length;
    r.m.forEach((v, i) => { if (v >= av * 2 && v >= 50000 && !(s.months[i] >= s.avg * 1.4 && [...s.rows].sort((a, b) => b.m[i] - a.m[i])[0] === r)) out.push({ level: 'info', text: `${r.cat}は${FY_MONTHS[i]}月が${yen(v)}で、この費目の月平均（${yen(av)}）の${(v / av).toFixed(1)}倍。` }); });
  }
  // 直近3か月の流れ
  if (ms.length >= 4) {
    const last3 = ms.slice(-3), prev = ms.slice(0, -3), a3 = last3.reduce((t, x) => t + x.v, 0) / 3, ap = prev.reduce((t, x) => t + x.v, 0) / prev.length;
    const d = Math.round((a3 / ap - 1) * 100);
    if (Math.abs(d) >= 15) out.push({ level: d < 0 ? 'good' : 'warn', text: `直近3か月（${last3.map(x => x.m + '月').join('・')}）の平均は${yen(a3)}で、それより前の月平均より${Math.abs(d)}%${d < 0 ? '少ない（下がってきている）' : '多い（上がってきている）'}。` });
  }
  // 前年との比較（同じ月どうし）
  const p = yearSummary(list, year - 1);
  if (p.total) {
    const same = s.months.map((v, i) => v > 0 && p.months[i] > 0 ? i : -1).filter(i => i >= 0);
    if (same.length) {
      const cur = same.reduce((t, i) => t + s.months[i], 0), old = same.reduce((t, i) => t + p.months[i], 0), d = Math.round((cur / old - 1) * 100);
      out.push({ level: d > 10 ? 'warn' : 'info', text: `前年度の同じ月（${same.length}か月）と比べて${d >= 0 ? '+' : ''}${d}%（${man(old)}→${man(cur)}）。` });
      const diffs = s.rows.map(r => { const pr = p.rows.find(x => x.cat === r.cat); const c = same.reduce((t, i) => t + r.m[i], 0), o = same.reduce((t, i) => t + pr.m[i], 0); return { cat: r.cat, c, o, d: c - o }; }).filter(x => Math.abs(x.d) >= 50000).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3);
      if (diffs.length) out.push({ level: 'info', text: '前年度から大きく動いた費目：' + diffs.map(x => `${x.cat} ${x.d > 0 ? '+' : '−'}${man(Math.abs(x.d))}`).join('、') + '。' });
    }
  }
  // AI の費用
  const ai = list.filter(e => fyOf(e.date) === year && (e.ai || AI_RE.test(e.vendor + ' ' + (e.memo || '')) || /(^|[^A-Za-z])AI([^A-Za-z]|$)/.test(K_norm(e.vendor))));
  if (ai.length) {
    const t = ai.reduce((a, e) => a + Number(e.amount || 0), 0), byM = Array(12).fill(0); for (const e of ai) byM[fyIdx(monthOf(e.date))] += Number(e.amount || 0);
    const am = byM.map((v, i) => ({ v, m: FY_MONTHS[i] })).filter(x => x.v > 0), last = am[am.length - 1], first = am[0];
    out.push({ level: 'info', text: `AIのサブスクは${year}年度で${yen(t)}（通信費の${pct(t, (s.rows.find(r => r.cat === '通信費') || {}).total || t)}%）。` + (am.length >= 2 ? `${first.m}月${yen(first.v)} → ${last.m}月${yen(last.v)}。` : '') });
  }
  // 交際費のペース（会社全体の枠は経理と確認）
  const k = s.rows.find(r => r.cat === '接待交際費');
  if (k.total) {
    const pace = Math.round(k.total / s.activeMonths * 12);
    out.push({ level: pace >= KOSAI_LIMIT * 0.5 ? 'warn' : 'info', text: `接待交際費は${man(k.total)}、このままだと年度で${man(pace)}ペース。損金にできる枠（中小法人は年800万円）は会社全体で見るので、会社が直接払った分と合わせて経理に確認を。` });
  }
  // 1人1万円以下の飲食（交際費から外せるかも）
  const meals = list.filter(e => fyOf(e.date) === year && e.cat === '接待交際費' && Number(e.people) > 0 && Number(e.amount) / Number(e.people) <= MEAL_PER_PERSON);
  if (meals.length) out.push({ level: 'good', text: `接待交際費のうち${meals.length}件（${yen(meals.reduce((a, e) => a + Number(e.amount), 0))}）は1人あたり1万円以下の飲食。相手・人数の記録があれば交際費から外せる可能性があるので経理に伝えてください。` });
  // 記録の抜け
  const yl = list.filter(e => fyOf(e.date) === year);
  const noVendor = yl.filter(e => !norm(e.vendor) || /内容未記入/.test(e.vendor)).length, noEv = yl.filter(e => !hasEvidence(e)).length;
  const noPeople = yl.filter(e => MEAL_CATS.includes(e.cat) && !(Number(e.people) > 0) && e.src !== 'excel').length;
  if (noVendor) out.push({ level: 'warn', text: `支払先・内容が空の明細が${noVendor}件。経理の確認で根拠を聞かれるので、分かるものは埋めておくと楽です。` });
  if (noPeople) out.push({ level: 'warn', text: `飲食系（接待交際費・会議費・福利厚生費）で人数が未入力が${noPeople}件。交際費の判定に使うので入れておくのがおすすめ。` });
  if (noEv && noEv < yl.length) out.push({ level: 'info', text: `領収書の写真・PDFリンクが付いていない明細が${noEv}件（紙の領収書で経理に渡すなら問題なし）。` });
  return out;
}

// ---------- Gmail（Apps Script）からの取り込み ----------
// receipts：{ id(=メッセージID), date, vendor, item, amount, tax, currency, orderNo, mailUrl, pdfUrl }
// AI のサブスク（円）は自動で明細に入れる。ほか（Apple Music・iCloud・ゲームなど）は「候補」にして、入れるか無視するか選ぶ
export function mergeImports(data, receipts, now = new Date().toISOString()) {
  const seen = data.imports.seen, pendingIds = new Set(data.imports.pending.map(r => r.id)), have = new Set(data.entries.map(e => e.receipt && e.receipt.msgId).filter(Boolean));
  const added = [], pending = [];
  for (const r of receipts || []) {
    if (!r || !r.id || seen[r.id] || pendingIds.has(r.id) || have.has(r.id)) continue;
    const text = `${r.vendor || ''} ${r.item || ''}`, isAI = AI_RE.test(text), amount = Math.round(Number(r.amount) || 0);
    const sug = suggest(r.vendor || '', r.item || '', data);
    const cand = { ...r, amount, ai: isAI, cat: isAI ? (data.learned[vkey(r.vendor)] || '通信費') : sug.cat };
    if (isAI && (r.currency || 'JPY') === 'JPY' && amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) {
      const e = { id: newId(), date: r.date, vendor: r.vendor, memo: r.item || '', amount, cat: cand.cat, src: 'gmail', ai: true, receipt: { pdfUrl: r.pdfUrl || '', mailUrl: r.mailUrl || '', orderNo: r.orderNo || '', msgId: r.id, tax: r.tax || 0 }, created: now, updated: now };
      data.entries.push(e); seen[r.id] = 'added'; added.push(e);
    } else { data.imports.pending.push(cand); pending.push(cand); }
  }
  data.imports.lastRun = now;
  return { added, pending };
}
// 候補を明細に入れる／無視する
export function acceptPending(data, id, cat, now = new Date().toISOString()) {
  const r = data.imports.pending.find(x => x.id === id); if (!r || !CAT_NAMES.includes(cat)) return null;
  const e = { id: newId(), date: r.date, vendor: r.vendor, memo: r.item || '', amount: Math.round(Number(r.amount) || 0), cat, src: 'gmail', ai: !!r.ai, receipt: { pdfUrl: r.pdfUrl || '', mailUrl: r.mailUrl || '', orderNo: r.orderNo || '', msgId: r.id, tax: r.tax || 0 }, created: now, updated: now };
  data.entries.push(e); data.imports.pending = data.imports.pending.filter(x => x.id !== id); data.imports.seen[id] = 'added'; learn(data, r.vendor, cat);
  return e;
}
export function ignorePending(data, id) { data.imports.pending = data.imports.pending.filter(x => x.id !== id); data.imports.seen[id] = 'ignored'; return data; }

// ---------- 元の Excel（経費精算集計表）から取り込む ----------
// sheets：{ 'N月集計': { 'A4': 値, ... } }（keihi-xlsx.js の readXlsx の結果）。日付は分からないので各月1日、内容が空なら「（Excelから取込・内容未記入）」
// year は年度：4〜12月は year 年、1〜3月は翌年の日付にする（calendar:true なら 1〜12月とも year 年＝昔の暦年の表）
export function fromExcel(sheets, year, now = new Date().toISOString(), { calendar = false } = {}) {
  const out = [], warn = [];
  for (const [name, cells] of Object.entries(sheets)) {
    const m = /^(\d{1,2})月集計$/.exec(name.trim()); if (!m) continue;
    const mm = Number(m[1]); if (mm < 1 || mm > 12) continue;
    const rows = new Set(Object.keys(cells).map(a => Number(a.replace(/^[A-Z]+/, ''))));
    let cat = '';
    for (const r of [...rows].sort((a, b) => a - b)) {
      const A = norm(cells['A' + r]), B = norm(cells['B' + r]), C = norm(cells['C' + r]), D = cells['D' + r];
      if (A.startsWith('◆')) { const c = CAT_NAMES.find(n => A.replace('◆', '').trim().startsWith(n)); cat = c || ''; continue; }
      if (/小計|合\s*計/.test(A)) continue;
      const amt = typeof D === 'number' ? D : Number(String(D ?? '').replace(/[,¥円\s]/g, ''));
      if (!(amt > 0)) continue;
      const c = CAT_NAMES.includes(B) ? B : cat;
      if (!c) { warn.push(`${name} ${r}行目：費目が分からないので飛ばしました（${amt}円）`); continue; }
      out.push({ id: newId(), date: `${calendar ? year : fyCalYear(year, mm)}-${String(mm).padStart(2, '0')}-01`, vendor: C || '（Excelから取込・内容未記入）', memo: '', amount: Math.round(amt), cat: c, src: 'excel', dateUnknown: true, created: now, updated: now });
    }
  }
  return { entries: out, warn };
}
