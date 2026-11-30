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
const PROMPT = `写真には日本の領収書・レシートが1枚から数枚写っています。写っている領収書を1枚ずつすべて読み取ってください。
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
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: b64 } }, { type: 'text', text: PROMPT }] }],
  };
}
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
