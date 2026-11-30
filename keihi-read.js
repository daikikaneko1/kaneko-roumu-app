// まとめ入力：①カード明細 CSV ②まとめ撮りした領収書の写真を Claude で読む ③すでにある明細との突き合わせ（ブラウザ / Node 共通）
import * as K from './keihi-core.js';

// ---------- 突き合わせ：同じ金額で日付が近い（±3日）明細があれば「同じもの」 ----------
const days = (a, b) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);
export function findMatch(entries, { date, amount }, tol = 3) {
  const a = Math.round(Number(amount) || 0); if (!a || !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
  let best = null;
  for (const e of entries) {
    if (Math.round(Number(e.amount)) !== a || e.dateUnknown) continue;
    const d = days(e.date, date); if (d <= tol && (!best || d < best.d)) best = { e, d };
  }
  return best ? best.e : null;
}

// ---------- カード明細 CSV ----------
export function decodeCsv(u8) { // Shift_JIS（カード会社の多く）か UTF-8 か
  const utf = new TextDecoder('utf-8', { fatal: false }).decode(u8);
  if (!utf.includes('�')) return utf.replace(/^﻿/, '');
  try { return new TextDecoder('shift_jis').decode(u8); } catch { return utf; }
}
export function parseCsvText(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.map(r => r.map(s => s.trim())).filter(r => r.some(Boolean));
}
const toDate = s => {
  const t = K.norm(s); let m = /(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(t); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})[\/.](\d{1,2})[\/.](\d{1,2})$/.exec(t); if (m) return `20${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return '';
};
const toYen = s => { const t = K.norm(s).replace(/[¥円,\s]/g, ''); if (!/^-?\d+(\.\d+)?$/.test(t)) return NaN; return Math.round(Number(t)); };
// 見出しの行を探して、日付・お店・金額の列を当てる（AMEX・三井住友・楽天・JCB・セゾンなど、見出しのことばで判断）
const H_DATE = /ご?利用日|利用年月日|日付|取引日|購入日|ご利用年月日/, H_SHOP = /ご?利用(店名?|先|内容)|加盟店|店名|摘要|内容|ご利用店名/, H_AMT = /ご?利用金額|金額|支払(い)?金額|請求金額|お支払金額|今回請求額/;
export function parseCardCsv(text) {
  const rows = parseCsvText(text); let hi = -1, cd = -1, cs = -1, ca = -1;
  for (let i = 0; i < Math.min(rows.length, 30) && hi < 0; i++) {
    const r = rows[i].map(K.norm), d = r.findIndex(c => H_DATE.test(c)), a = r.findIndex(c => H_AMT.test(c)), s = r.findIndex((c, j) => j !== d && j !== a && H_SHOP.test(c));
    if (d >= 0 && a >= 0 && s >= 0) { hi = i; cd = d; cs = s; ca = a; }
  }
  if (hi < 0) { // 見出しが無い：日付・文字・金額の並びから当てる
    for (const r of rows.slice(0, 10)) { const d = r.findIndex(c => toDate(c)), a = r.map(toYen).findIndex((v, j) => j > d && v > 0); if (d >= 0 && a > d) { cd = d; ca = a; cs = r.findIndex((c, j) => j !== d && j !== a && c && !toDate(c) && isNaN(toYen(c))); break; } }
    if (cd < 0 || cs < 0) return { rows: [], error: 'カード明細の列（日付・ご利用先・金額）が見つかりませんでした' };
  }
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const date = toDate(r[cd] || ''), vendor = K.norm(r[cs] || ''), amount = toYen(r[ca] || '');
    if (!date || !vendor || !(amount > 0)) continue; // 返金（マイナス）・合計行は飛ばす
    out.push({ date, vendor, amount });
  }
  return { rows: out, error: out.length ? '' : '明細の行がありませんでした' };
}
// CSV の行 → 候補（会社の経費かどうかは人が選ぶ。前に入れた支払先・辞書に当たったものは最初からチェック）
export function cardCandidates(rows, data, card = 'カード') {
  return rows.map((r, i) => {
    const s = K.suggest(r.vendor, '', data), dup = findMatch(data.entries, r);
    const viaApple = /APPLE\.COM|APPLE COM|ｱｯﾌﾟﾙ|アップル/i.test(r.vendor), priv = K.isPrivate(data, r.vendor);
    const note = dup ? 'もう入っている明細と同じ（日付が近く同じ金額）' : viaApple ? 'Apple の支払い（AIのサブスクは Gmail から自動で入ります）' : priv ? '前に私用にした支払先' : !s.cat ? '会社の経費か分からないので、経費ならチェック' : '';
    return { key: `csv-${r.date}-${r.amount}-${i}`, ...r, cat: s.cat, why: s.why, dup: dup ? dup.id : '', private: priv, checked: !dup && !viaApple && !priv && !!s.cat, note, card };
  });
}

// ---------- 領収書の写真を Claude で読む ----------
export const READ_MODEL = 'claude-opus-5-5';
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['receipts'],
  properties: { receipts: { type: 'array', items: {
    type: 'object', additionalProperties: false,
    required: ['date', 'vendor', 'amount', 'tax', 'items', 'payment', 'people', 'category', 'confidence', 'note'],
    properties: {
      date: { type: 'string', description: 'YYYY-MM-DD。読めなければ空文字' },
      vendor: { type: 'string', description: '発行者（店名・会社名）。支店名があれば含める' },
      amount: { type: 'integer', description: '税込の合計金額（円）。読めなければ0' },
      tax: { type: 'integer', description: '消費税額（円）。書いていなければ0' },
      items: { type: 'string', description: '品名・内容の要約（30文字まで）' },
      payment: { type: 'string', enum: ['現金', 'カード', '電子マネー', '不明'] },
      people: { type: 'integer', description: '飲食なら人数（書いてあれば）。分からなければ0' },
      category: { type: 'string', enum: [...K.CAT_NAMES, ''] },
      confidence: { type: 'string', enum: ['high', 'medium', 'low'], description: '日付・店名・金額をすべてはっきり読めたら high' },
      note: { type: 'string', description: '読みにくい所・気になる点（なければ空文字）' },
    } } } },
};
const PROMPT = `写真（または PDF）には日本の領収書・レシート・請求書が1枚から数枚写っています。PDF で複数ページあるときは全ページを見ること。写っている領収書を1枚ずつすべて読み取ってください。
- 1枚の領収書は1行。同じ領収書を2回数えないこと。写真の端で切れていて金額が読めないものも、読める所だけ入れて confidence を low に。
- amount は税込の合計（「合計」「お支払」「領収金額」）。お預り・お釣りは使わない。
- date は西暦の YYYY-MM-DD（令和8年＝2026年）。
- category は次の費目から一番近いもの：${K.CATS.map(c => `${c.name}（${c.desc}）`).join('、')}。飲食は相手が社外なら接待交際費、社内の打合せなら会議費、従業員向けなら福利厚生費。迷えば空文字。
- 推測で数字を作らない。読めない数字があれば confidence を low にして note に書く。`;
// 1枚の写真（JPEG の base64）→ Messages API に送る中身
export function buildReadRequest(b64, mediaType = 'image/jpeg') {
  return {
    model: READ_MODEL, max_tokens: 16000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    fallbacks: 'default',
    messages: [{ role: 'user', content: [mediaType === 'application/pdf' ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } } : { type: 'image', source: { type: 'base64', media_type: mediaType, data: b64 } }, { type: 'text', text: PROMPT }] }],
  };
}
// 中身の先頭で PDF か判定（iPhone ではファイル名や種類が空のことがあるため）
export const isPdfBytes = u8 => u8 && u8.length > 4 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46; // %PDF
export const READ_HEADERS = apiKey => ({ 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01', 'anthropic-dangerous-direct-browser-access': 'true' });
// 返事 → 読み取った領収書（費目は：前に選んだ支払先 → 辞書 → Claude の案 の順）
export function parseReadResponse(res, data) {
  if (!res || res.type === 'error') throw new Error((res && res.error && res.error.message) || '読み取りに失敗しました');
  if (res.stop_reason === 'refusal') throw new Error('この写真は読み取れませんでした（別の写真でお試しください）');
  if (res.stop_reason === 'max_tokens') throw new Error('領収書が多すぎて読み切れませんでした（1枚の写真は10枚くらいまでに）');
  const t = (res.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  let j; try { j = JSON.parse(t); } catch { throw new Error('読み取り結果を開けませんでした'); }
  return (j.receipts || []).map((r, i) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : '', amount = Math.max(0, Math.round(Number(r.amount) || 0));
    const s = K.suggest(r.vendor || '', r.items || '', data);
    const cat = (s.why.startsWith('前に') ? s.cat : '') || (K.CAT_NAMES.includes(r.category) ? r.category : '') || s.cat;
    const low = r.confidence === 'low' || !date || !amount || !K.norm(r.vendor);
    const dup = findMatch(data.entries, { date, amount });
    return { key: `img-${i}-${amount}`, date, vendor: K.norm(r.vendor), amount, tax: Math.max(0, Math.round(Number(r.tax) || 0)), memo: K.norm(r.items), payment: r.payment || '不明', people: Math.max(0, Math.round(Number(r.people) || 0)), cat, confidence: low ? 'low' : r.confidence, note: K.norm(r.note), dup: dup ? dup.id : '', checked: !low || !!(date && amount) };
  });
}
// 使った量（あとで設定画面に「今月の読み取り費用の目安」を出す）
export const usageYen = (u, yenPerUsd = 155) => u ? Math.round(((u.input_tokens || 0) * 4 + (u.output_tokens || 0) * 20) / 1e6 * yenPerUsd * 10) / 10 : 0;

// ---------- 携帯料金（docomo などの請求書・料金明細 PDF） ----------
// 個人回線を会社に精算する前提。業務の割合（%）を掛けた額を「通信費」で下書きに入れる。
const PHONE_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['carrier', 'billing_month', 'issue_date', 'total', 'device_installment', 'lines', 'confidence', 'note'],
  properties: {
    carrier: { type: 'string', description: '請求元（例：NTTドコモ）' },
    billing_month: { type: 'string', description: '何月ご請求分か。YYYY-MM。読めなければ空' },
    issue_date: { type: 'string', description: '請求書の発行日・請求確定日（YYYY-MM-DD）。無ければ空' },
    total: { type: 'integer', description: 'ご請求金額の合計（税込・円）' },
    device_installment: { type: 'integer', description: '合計のうち端末代（分割支払金・割賦）の額。無ければ 0' },
    lines: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['number_last4', 'amount'], properties: { number_last4: { type: 'string', description: '電話番号の下4桁' }, amount: { type: 'integer', description: 'その回線の請求額（税込・円）' } } }, description: '回線ごとの請求額。1回線なら1件' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    note: { type: 'string', description: '気になる点（読めない・複数月が混ざる など）。無ければ空' },
  },
};
const PHONE_PROMPT = `これは日本の携帯電話会社（主に NTTドコモ）の請求書または料金明細の PDF です。
- billing_month は「YYYY年M月ご請求分」の年月（利用月ではなく請求月）を YYYY-MM で。
- total はご請求金額の合計（税込）。dポイント充当などで減っていれば、減った後の実際の請求額。
- device_installment は合計に含まれる端末代（分割支払金・割賦金）。
- lines は電話番号ごとの請求額。番号は下4桁だけ。
- 読めない項目は空文字か 0 にし、confidence を low にして note に理由を書く。推測で埋めない。`;
export function buildPhoneRequest(b64) {
  return {
    model: READ_MODEL, max_tokens: 4000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: PHONE_SCHEMA } },
    fallbacks: 'default',
    messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } }, { type: 'text', text: PHONE_PROMPT }] }],
  };
}
const lastDay = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
// 返事 → 下書き1行。ratio は業務の割合（1〜100）
export function parsePhoneResponse(res, data, ratio = 100) {
  if (!res || res.type === 'error') throw new Error((res && res.error && res.error.message) || '読み取りに失敗しました');
  if (res.stop_reason === 'refusal') throw new Error('この PDF は読み取れませんでした');
  const t = (res.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  let j; try { j = JSON.parse(t); } catch { throw new Error('読み取り結果を開けませんでした'); }
  const bm = /^\d{4}-\d{2}$/.test(j.billing_month || '') ? j.billing_month : '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(j.issue_date || '') ? j.issue_date : bm ? lastDay(bm) : '';
  const total = Math.max(0, Math.round(Number(j.total) || 0)), dev = Math.max(0, Math.round(Number(j.device_installment) || 0));
  const r = Math.min(100, Math.max(1, Math.round(Number(ratio) || 100)));
  const amount = Math.round(total * r / 100);
  const carrier = /docomo|ドコモ/i.test(j.carrier || '') || !K.norm(j.carrier) ? 'NTTドコモ' : K.norm(j.carrier);
  const lines = (j.lines || []).filter(l => l && l.amount > 0);
  const notes = [K.norm(j.note)];
  if (lines.length > 1) notes.push(`回線が${lines.length}つ（${lines.map(l => `${l.number_last4 || '?'}：${Number(l.amount).toLocaleString('ja-JP')}円`).join('・')}）。自分の回線分だけにするなら金額を直す`);
  if (dev) notes.push(`端末代 ${dev.toLocaleString('ja-JP')}円を含む`);
  // 同じ月の携帯代がもう入っていないか（カード明細から入れた分も含む）
  const ym = date.slice(0, 7);
  const dup = ym && (data.entries || []).find(e => /docomo|ドコモ/i.test(e.vendor || '') && (e.date || '').slice(0, 7) === ym);
  if (dup) notes.push('同じ月のドコモの明細がもう入っている（カード明細と二重にしないよう確認）');
  const low = j.confidence === 'low' || !date || !total || lines.length > 1;
  const memo = `${bm ? `${Number(bm.slice(0, 4))}年${Number(bm.slice(5))}月ご請求分 ` : ''}請求額${total.toLocaleString('ja-JP')}円${r < 100 ? `×業務${r}%` : ''}（個人携帯）`;
  return { key: `phone-${bm}-${total}`, date, vendor: `${carrier}（個人携帯）`, amount, total, ratio: r, memo, cat: '通信費', payment: '不明', people: 0, confidence: low ? 'low' : (j.confidence || 'medium'), note: notes.filter(Boolean).join(' ／ '), dup: dup ? dup.id : '', checked: !low && !dup };
}
