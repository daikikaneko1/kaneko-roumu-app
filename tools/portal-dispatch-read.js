// ポータル手配表の読み取り（読むだけ。ポータルのデータは変えない）
// 使い方：ポータルにログインしたブラウザで、ポータルのページを開いたまま開発者ツールのコンソールに貼って実行。
// 各日の「印刷」画面（/dispatch/YYYY-MM-DD/print、GET だけ）を読み、現場×職種ごとの人数（昼＋夜）を集めて
// data/dispatch/portal.json の形（{ schema, updatedAt, days: { 日付: { sites: [{ dept, name, code, sub, n }] } } }）で返す。
// 返った JSON を非公開リポジトリ kaneko-roumu-data の data/dispatch/portal.json に保存すると、予実画面で使われる
// （suggestMap など既存の項目は残して days だけ差し替える）。
async function readPortalDispatch(from, to) {
  const ds = []; for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 864e5) ds.push(new Date(t).toISOString().slice(0, 10));
  const days = {};
  async function one(dt) {
    const r = await fetch('/dispatch/' + dt + '/print'); if (!r.ok) return;
    const d = new DOMParser().parseFromString(await r.text(), 'text/html'), sites = {};
    for (const tb of d.querySelectorAll('table.grid')) {
      const dept = ((tb.querySelector('tr th') || {}).textContent || '').trim();
      const hd = [...tb.querySelectorAll('tr')].find(tr => /現場名/.test(tr.textContent)); if (!hd) continue;
      const H = [...hd.children].map(c => c.textContent.trim()), iD = H.indexOf('昼'), iN = H.indexOf('夜');
      for (const tr of tb.querySelectorAll('tr')) {
        const c = [...tr.children]; if (c[0].tagName !== 'TD') continue;
        const full = c[0].textContent.trim(), sub = c[1].textContent.trim(); if (!full) continue;
        const n = (Number(c[iD] && c[iD].textContent.trim()) || 0) + (Number(c[iN] && c[iN].textContent.trim()) || 0);
        const m = /^(.*\S)\s+(\S{1,2})$/.exec(full), name = m ? m[1] : full, code = m ? m[2] : ''; // 末尾の「3」「M」「外」などは部の印
        const k = dept + '|' + sub + '|' + name;
        if (sites[k]) sites[k].n += n; else sites[k] = { dept: dept.includes('二') ? '工事二部' : '工事一部', name, code, sub, n };
      }
    }
    if (Object.keys(sites).length) days[dt] = { sites: Object.values(sites) };
  }
  for (let i = 0; i < ds.length; i += 8) await Promise.all(ds.slice(i, i + 8).map(one));
  return { schema: 'kaneko-portal-dispatch/1', updatedAt: new Date().toISOString(), days: Object.fromEntries(Object.entries(days).sort()) };
}
// 例：JSON.stringify(await readPortalDispatch('2026-06-01', '2026-12-04'))
