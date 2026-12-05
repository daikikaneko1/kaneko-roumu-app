// 「最終取り込み」の表示（Mac mini が毎朝・夕方に実データを読んで data/meibo/meibo.json の imports に時刻を残す）
// 実データの元：手配＝ポータル手配表、名簿（氏名・職種・所属・在籍）＝ポータル手配表マスタ、勤怠＝クラフトバンク、作業員情報＝グリーンファイル。どれも読むだけ。
export const SOURCES = {
  dispatch: { label: '手配', from: 'ポータル手配表', maxH: 14 },     // 6:47・18:47
  master: { label: '名簿', from: 'ポータル手配表マスタ', maxH: 14 },
  kintai: { label: '勤怠', from: 'クラフトバンク', maxH: 26 },        // 朝だけ
  gf: { label: 'GF', from: 'グリーンファイル', maxH: 24 * 40 },     // 月1回
};
const fmt = d => d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtD = d => d.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric' });
// imports: { dispatch, master, kintai, gf }（ISO 文字列）。keys: 出す順。now: テスト用
export function importStatus(imports, keys = Object.keys(SOURCES), now = Date.now()) {
  return keys.map(k => {
    const s = SOURCES[k], v = imports && imports[k], t = v ? new Date(v.length === 10 ? v + 'T00:00:00+09:00' : v) : null;
    const ok = t && !isNaN(t), stale = !ok || (now - t.getTime()) / 36e5 > s.maxH;
    return { key: k, label: s.label, from: s.from, at: ok ? t : null, text: ok ? (v.length === 10 ? fmtD(t) : fmt(t)) : 'まだ無し', stale };
  });
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// 1行の HTML。古い（止まっている）ものは赤＋「止まっているかも」
export function importLine(imports, keys, now) {
  const st = importStatus(imports, keys, now);
  const parts = st.map(s => `<span class="imp${s.stale ? ' stale' : ''}" title="${esc(s.from)}（読むだけ）">${esc(s.label)} ${esc(s.text)}</span>`);
  const bad = st.filter(s => s.stale);
  return `<span class="imps">最終取り込み：${parts.join('・')}${bad.length ? ` <b class="stale">⚠ ${bad.map(s => esc(s.label)).join('・')}の取り込みが止まっているかも（Mac mini・ログイン切れを確認）</b>` : ''}</span>`;
}
// グリーンファイルの取り込み日（imports.gf が無ければ 資格情報の更新日 qd の一番新しい日）
export function gfDate(doc) {
  if (doc && doc.imports && doc.imports.gf) return doc.imports.gf;
  const ds = Object.values((doc && doc.workers) || {}).map(w => w.qd).filter(Boolean).sort();
  return ds.length ? ds[ds.length - 1] : null;
}
// 手配の時刻は imports.dispatch、無ければ手配データの fetchedAt の一番新しいもの
export function importsOf(doc) {
  const o = { ...((doc && doc.imports) || {}), gf: gfDate(doc) };
  if (!o.dispatch) { const f = Object.values((doc && doc.dispatch) || {}).map(v => v && v.fetchedAt).filter(Boolean).sort(); if (f.length) o.dispatch = f[f.length - 1]; }
  return o;
}
