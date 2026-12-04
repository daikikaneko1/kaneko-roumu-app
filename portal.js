// アプリ台帳（apps.json）からメニューを組み立てる。社員メニュー（menu.html）と社長メニュー（home.html）で共通。
// 注意：これは「見せ方」の切り替えで、鍵ではない。boss のアプリも URL を知っていれば開ける（データは各アプリの合言葉で守る）。
export const NEW_DAYS = 14, UPD_DAYS = 7, NEWS_DAYS = 30;
const SEEN_KEY = 'portal.seen';

const day = s => Date.parse(s + 'T00:00:00+09:00');
const daysSince = (s, now) => Math.floor((now - day(s)) / 864e5);
export const todayJST = (now = Date.now()) => new Date(now + 9 * 36e5).toISOString().slice(0, 10);

// level：見る人のレベル（levels の id）。アプリの level 以上の人にだけ出す
export const visibleApps = (reg, level) => reg.apps.filter(a => a.level <= level);
export const levelName = (reg, id) => (reg.levels.find(l => l.id === id) || {}).name || '';
export const minLevel = reg => Math.min(...reg.levels.map(l => l.id));
export const maxLevel = reg => Math.max(...reg.levels.map(l => l.id));

// Cloudflare Access のログイン情報（groups＝M365 のグループ名）から、その人の一番上のレベル。分からなければ null
export function levelOf(reg, identity) {
  const gs = (identity && identity.groups || []).map(g => typeof g === 'string' ? g : (g && (g.name || g.id)));
  const hit = reg.levels.filter(l => gs.includes(l.group)).map(l => l.id);
  return hit.length ? Math.max(...hit) : null;
}
// Access の裏にいるときだけ取れる（GitHub Pages では 404 → null）
export async function fetchIdentity() {
  try { const r = await fetch('/cdn-cgi/access/get-identity', { credentials: 'include' }); return r.ok ? await r.json() : null; } catch { return null; }
}

// 'new'（追加から14日）／'upd'（更新から7日）／null
export function badgeOf(app, now = Date.now()) {
  if (app.added && daysSince(app.added, now) <= NEW_DAYS) return 'new';
  if (app.updated && daysSince(app.updated, now) <= UPD_DAYS) return 'upd';
  return null;
}

// 見えるアプリのお知らせだけ、新しい順に
export function recentNews(reg, apps, now = Date.now(), max = 3) {
  const ids = new Set(apps.map(a => a.id));
  return (reg.news || []).filter(n => ids.has(n.app) && daysSince(n.date, now) <= NEWS_DAYS)
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, max);
}

// この端末で前回までに見たことのないアプリ。初めて開いた端末では全部「見た」ことにする（初回に全部が新着にならないように）
export function takeUnseen(apps, storage) {
  let seen = null;
  try { seen = JSON.parse(storage.getItem(SEEN_KEY) || 'null'); } catch { }
  const fresh = Array.isArray(seen) ? apps.filter(a => !seen.includes(a.id)) : [];
  try { storage.setItem(SEEN_KEY, JSON.stringify([...new Set([...(seen || []), ...apps.map(a => a.id)])])); } catch { }
  return fresh;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BADGE = { new: '<em class="bdg new">NEW</em>', upd: '<em class="bdg upd">更新</em>' };
const md = s => { const [, m, d] = s.split('-'); return `${+m}/${+d}`; };

export const tileHTML = (a, now) =>
  `<a class="tile" href="${esc(a.url)}"><span class="ic" style="background:${esc(a.color || '#eef1f5')}">${esc(a.icon)}</span><span><b>${esc(a.name)}${BADGE[badgeOf(a, now)] || ''}</b><span class="d">${esc(a.desc)}</span></span><span class="ar">›</span></a>`;
export const subHTML = (a, now, lvName) => `<a href="${esc(a.url)}">${esc(a.icon)} ${esc(a.name)}${BADGE[badgeOf(a, now)] || ''}${lvName && a.level > 1 ? `<small class="lv">${esc(lvName)}〜</small>` : ''}</a>`;

// お知らせ（前回から増えたアプリ＋最近の更新）
export function newsHTML(reg, apps, fresh, now) {
  const byId = Object.fromEntries(apps.map(a => [a.id, a]));
  const items = recentNews(reg, apps, now);
  if (!fresh.length && !items.length) return '';
  const head = fresh.length ? `<p class="fresh">🆕 前回から <b>${fresh.length}個</b> 増えました：${fresh.map(a => `<a href="${esc(a.url)}">${esc(a.icon)} ${esc(a.name)}</a>`).join('、')}</p>` : '';
  const list = items.length ? `<ul>${items.map(n => `<li><span class="dt">${md(n.date)}</span>${esc(byId[n.app].icon)} ${esc(n.text)}</li>`).join('')}</ul>` : '';
  return `<section class="news"><h3>お知らせ</h3>${head}${list}</section>`;
}

// カテゴリごとの折りたたみ（ツリー）。開閉は端末ごとに覚える
export function treeHTML(reg, apps, now) {
  return reg.categories.map(c => {
    const xs = apps.filter(a => a.category === c.id);
    if (!xs.length) return '';
    const n = xs.filter(a => badgeOf(a, now) === 'new').length;
    return `<details class="cat" data-cat="${esc(c.id)}" open><summary>${esc(c.name)}<span class="cnt">${xs.length}</span>${n ? `<em class="bdg new">NEW ${n}</em>` : ''}</summary><div class="tiles">${xs.map(a => tileHTML(a, now)).join('')}</div></details>`;
  }).join('');
}

export async function loadRegistry() {
  const r = await fetch('apps.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('apps.json が読めません（' + r.status + '）');
  return r.json();
}

export function rememberFolds(root, view) {
  const key = 'portal.closed.' + view;
  let closed = [];
  try { closed = JSON.parse(localStorage.getItem(key) || '[]'); } catch { }
  root.querySelectorAll('details.cat').forEach(d => {
    if (closed.includes(d.dataset.cat)) d.open = false;
    d.addEventListener('toggle', () => {
      const s = new Set(closed); d.open ? s.delete(d.dataset.cat) : s.add(d.dataset.cat); closed = [...s];
      try { localStorage.setItem(key, JSON.stringify(closed)); } catch { }
    });
  });
}

export const PORTAL_CSS = `
.bdg{font-style:normal;font-size:10px;font-weight:700;border-radius:999px;padding:1px 7px;margin-left:6px;vertical-align:2px;letter-spacing:.03em}
.bdg.new{background:#e8790c;color:#fff}.bdg.upd{background:#dbe7f5;color:#1f4e79}
.news{background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px 14px;margin:4px 0 6px}
.news h3{margin:2px 0 6px!important}
.news ul{list-style:none;margin:0;padding:0}.news li{font-size:13px;padding:3px 0;border-top:1px solid #f0f2f5}.news li:first-child{border-top:0}
.news .dt{color:var(--mut);display:inline-block;min-width:3.2em}
.news .fresh{margin:0 0 6px;font-size:13px;background:#fff4e8;border-radius:10px;padding:8px 10px}.news .fresh a{color:var(--ink)}
details.cat{margin-top:14px}
.sub small.lv{flex-basis:100%;font-size:11px;color:var(--mut)}
details.cat>summary{list-style:none;cursor:pointer;font-size:13px;color:var(--mut);font-weight:600;padding:6px 4px;display:flex;align-items:center;gap:6px}
details.cat>summary::-webkit-details-marker{display:none}
details.cat>summary::before{content:'▸';transition:transform .15s;display:inline-block}
details.cat[open]>summary::before{transform:rotate(90deg)}
details.cat .cnt{background:#e6eaf0;border-radius:999px;padding:0 7px;font-size:11px}
details.cat .tiles{margin-top:6px}
`;
