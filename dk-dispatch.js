// 出来高の人工 ↔ ポータル手配表（実データ）の突き合わせ。画面に依存しない計算だけ。
// 手配表は 予実 と同じ元（data/dispatch/portal.json の写し＋ data/meibo/meibo.json の dispatch。Mac mini が毎朝・夕方に読むだけで取り込む）。
// 手配の現場 → 労務の現場（roumu.json settings.dispatchMap、予実の「現場の紐付け」）→ 出来高の現場（settings.sites[].roumuIds）。
// 手配表の人工＝その締め月（21日〜翌20日）にその現場・業種で手配された人数の合計（1人1日＝1人工）。上書きはしない。並べて差を見るだけ。
import * as YJ from './yojitsu.js';
import { closeMonthOf, siteKeisho, tradeOf, val } from './dk-core.js';

const TR = { 鳶: 'tobi', 土工: 'doko' };
// dispatch: 日付 → { sites }、roumuDoc: 労務の roumu.json、suggest: 紐付けの案
export function buildIndex(dispatch, roumuDoc, suggest = {}, cycleDay = 21) {
  const map = YJ.resolveMap(roumuDoc, dispatch, suggest), by = {}, days = {};
  for (const d of YJ.dispatchDates(dispatch)) {
    const ym = closeMonthOf(d, cycleDay); (days[ym] || (days[ym] = new Set())).add(d);
    for (const st of dispatch[d].sites) {
      const tr = YJ.tradeOfSub(st.sub); if (!tr) continue;
      const m = map[YJ.keyOf(st.name, tr)]; if (!m || !m.id || m.id === YJ.IGNORE) continue;
      const k = `${m.id}|${tr}|${ym}`; const x = by[k] || (by[k] = { n: 0, days: new Set() });
      x.n += YJ.countOf(st); x.days.add(d);
    }
  }
  return { by, days, cycleDay };
}
// 締め月の暦日数（前月21日〜当月20日）
export function periodDays(ym, cycleDay = 21) {
  const [y, m] = ym.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, cycleDay) - Date.UTC(y, m - 2, cycleDay)) / 864e5);
}
// 出来高の現場（roumuIds）・業種（'鳶'|'土工'）・締め月 → { n, workDays, covered, total }
export function lookup(ix, roumuIds, trade, ym) {
  const tr = TR[trade]; if (!ix || !tr || !(roumuIds || []).length) return null;
  let n = 0; const wd = new Set();
  for (const id of roumuIds) { const x = ix.by[`${id}|${tr}|${ym}`]; if (x) { n += x.n; x.days.forEach(d => wd.add(d)); } }
  const covered = ix.days[ym] ? ix.days[ym].size : 0;
  return { n, workDays: wd.size, covered, total: periodDays(ym, ix.cycleDay) };
}
// 入力された人工（その現場・業種の請書ぜんぶ、小口も）
export function enteredNinku(doc, sid, trade, ym) {
  let s = 0, any = false;
  for (const k of siteKeisho(doc, sid, true)) { if (tradeOf(k) !== trade) continue; const v = val(doc, k.id, ym, 'ninku'); if (typeof v === 'number') { s += v; any = true; } }
  return any ? s : null;
}
// 突き合わせの表の行（手配データのある締め月だけ、新しい順）
export function compareRows(ix, doc, sid, roumuIds, trade, limit = 8) {
  if (!ix) return [];
  return Object.keys(ix.days).sort().reverse().slice(0, limit).map(ym => {
    const d = lookup(ix, roumuIds, trade, ym) || { n: 0, workDays: 0, covered: 0, total: periodDays(ym, ix.cycleDay) };
    const e = enteredNinku(doc, sid, trade, ym);
    const diff = e == null ? null : e - d.n, full = d.covered >= d.total;
    const warn = e != null && full && d.n > 0 && Math.abs(diff) / d.n >= 0.1;
    return { ym, entered: e, dispatch: d.n, diff, covered: d.covered, total: d.total, full, warn };
  }).filter(r => r.dispatch > 0 || r.entered != null);
}
