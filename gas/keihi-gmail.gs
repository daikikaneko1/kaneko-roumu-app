/**
 * 経費精算（補助）：Gmail の AI 関連の領収書 → PDF にして Google ドライブへ → 経費アプリが読み込む
 *
 * どこで動く？：金子さんの Google アカウントの Apps Script（https://script.google.com）。メールも PDF も Google の外に出しません。
 * アプリ（GitHub Pages）には「日付・支払先・品名・金額・注文番号・PDF と Gmail へのリンク」だけを返します（合言葉の代わりの長い鍵が必要）。
 *
 * 使い方（最初の1回だけ・5分）は README の「経費精算 → Gmail 自動取り込みの設定」を見てください。
 *   1. このファイルの中身を新しい Apps Script プロジェクトに貼る → 保存
 *   2. 関数「setup」を選んで ▶実行（Gmail・ドライブの許可を聞かれるので「許可」）
 *   3. デプロイ → 新しいデプロイ → 種類「ウェブアプリ」／実行するユーザー「自分」／アクセスできるユーザー「全員」→ デプロイ
 *   4. 出てきた URL と、実行ログに出た「鍵」を、経費アプリの「取込 → 設定」に貼る
 * 以後は毎朝6時ごろ自動で取り込みます（アプリの「今すぐ取り込む」でも動きます）。
 *
 * ※ これは経理に渡す「補助」です。電子帳簿保存法の正式な保存は、経理・会計側（またはメールそのもの）で行ってください。
 */

var CONFIG = {
  FOLDER: '経費精算_領収書（自動取込）',
  LABEL: '経費/取込済',
  // Apple 経由のサブスク（ChatGPT・Claude・Grok・Google AI Pro など）と、各社から直接届く領収書
  QUERY: '(from:no_reply@email.apple.com OR from:anthropic.com OR from:openai.com OR from:x.ai OR from:stripe.com OR from:payments-noreply@google.com) ' +
         '(領収書 OR 購入 OR receipt OR invoice OR 請求 OR "payment")',
  DAYS: 30,          // 毎朝は直近30日を見る（取り込み済みは飛ばす）
  FIRST_DAYS: 400,   // 最初の setup では1年分さかのぼる
  MAX_THREADS: 100,
  HOUR: 6,
};

// ---------- 最初の1回 ----------
function setup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('TOKEN')) p.setProperty('TOKEN', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  folder_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'collect') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('collect').timeBased().everyDays(1).atHour(CONFIG.HOUR).create();
  var r = collect(CONFIG.FIRST_DAYS);
  Logger.log('取り込み：新しく %s 件（全部で %s 件）', r.added, r.total);
  Logger.log('アプリに貼る「鍵」：%s', p.getProperty('TOKEN'));
  Logger.log('次に：デプロイ → 新しいデプロイ → ウェブアプリ（実行：自分／アクセス：全員）。出てきた URL も アプリに貼ってください。');
}
// 鍵を作り直す（漏れたかもしれないとき）。アプリ側も貼り直す
function resetToken() {
  PropertiesService.getScriptProperties().setProperty('TOKEN', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  Logger.log('新しい鍵：%s', PropertiesService.getScriptProperties().getProperty('TOKEN'));
}

// ---------- アプリからの読み込み（GET ?token=…&run=1） ----------
function doGet(e) {
  var q = (e && e.parameter) || {}, tok = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!tok || q.token !== tok) return json_({ ok: false, error: 'unauthorized' });
  var ran = null;
  if (q.run === '1') { try { ran = collect(); } catch (err) { ran = { error: String(err) }; } }
  var db = load_(), list = Object.keys(db.items).map(function (k) { return db.items[k]; });
  if (q.since) list = list.filter(function (r) { return r.date >= q.since; });
  list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  return json_({ ok: true, updatedAt: db.updatedAt, ran: ran, receipts: list });
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// ---------- 取り込み本体（毎朝） ----------
function collect(days) {
  days = typeof days === 'number' ? days : CONFIG.DAYS;
  var lock = LockService.getScriptLock(); if (!lock.tryLock(30000)) return { added: 0, total: 0, busy: true };
  try {
    var db = load_(), label = GmailApp.getUserLabelByName(CONFIG.LABEL) || GmailApp.createLabel(CONFIG.LABEL), added = 0, skipped = 0, t0 = Date.now(), more = false;
    var threads = [];
    for (var s0 = 0; s0 < 500; s0 += CONFIG.MAX_THREADS) { var page = GmailApp.search(CONFIG.QUERY + ' newer_than:' + days + 'd', s0, CONFIG.MAX_THREADS); threads = threads.concat(page); if (page.length < CONFIG.MAX_THREADS) break; }
    threads.forEach(function (th) {
      if (Date.now() - t0 > 4.5 * 60e3) { more = true; return; } // 6分の制限の前に止めて保存（残りは次回）
      var done = true;
      th.getMessages().forEach(function (m) {
        var id = m.getId(); if (db.items[id] || db.skip[id]) return;
        try {
          var r = parseReceipt(m.getFrom(), m.getSubject(), m.getBody(), m.getPlainBody(), m.getDate());
          if (!r) { db.skip[id] = 1; skipped++; return; }
          r.id = id; r.mailUrl = 'https://mail.google.com/mail/u/0/#all/' + id;
          r.pdfUrl = savePdf_(m, r); r.savedAt = new Date().toISOString();
          db.items[id] = r; added++; if (added % 10 === 0) save_(db);
        } catch (err) { done = false; Logger.log('読めなかったメール %s：%s', id, err); }
      });
      if (done) th.addLabel(label);
    });
    db.updatedAt = new Date().toISOString(); save_(db);
    return { added: added, skipped: skipped, total: Object.keys(db.items).length, more: more };
  } finally { lock.releaseLock(); }
}

// ---------- 領収書を読む（Node のテストでも同じ関数を使う） ----------
var VENDORS = [
  [/ChatGPT|OpenAI/i, 'ChatGPT（OpenAI）'], [/Claude|Anthropic/i, 'Claude（Anthropic）'], [/SuperGrok|Grok|x\.ai/i, 'Grok（xAI）'],
  [/Google AI|Gemini/i, 'Google AI Pro（Google）'], [/Perplexity/i, 'Perplexity'], [/Cursor/i, 'Cursor'],
  [/日本経済新聞|日経/, '日本経済新聞（日経電子版）'], [/iCloud/i, 'iCloud+（Apple）'], [/Apple Music/i, 'Apple Music（Apple）'],
];
function htmlText_(html) {
  var h = String(html || '');
  var cut = h.indexOf('aapl-mobile-div'); if (cut > 0) h = h.slice(0, cut); // Apple はPC用とスマホ用で同じ中身が2回ある
  return h.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&yen;/g, '¥').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); })
    .replace(/￥/g, '¥').replace(/[\s　]+/g, ' ').trim();
}
function num_(s) { return Number(String(s || '').replace(/[^\d.]/g, '')) || 0; }
function ymd_(y, m, d) { return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2); }
function vendorOf_(text, fallback) { for (var i = 0; i < VENDORS.length; i++) if (VENDORS[i][0].test(text)) return VENDORS[i][1]; return fallback; }

function parseReceipt(from, subject, html, plain, date) {
  from = String(from || ''); var t = htmlText_(html) || String(plain || '').replace(/[\s　]+/g, ' ');
  if (/apple\.com/i.test(from)) return parseApple(t, date);
  if (/stripe\.com|anthropic\.com|openai\.com|x\.ai|google\.com/i.test(from)) return parseDirect(from, subject, t, date);
  return null;
}
// Apple の領収書（新しい形「注文番号：」と、古い形「ご注文番号」の両方）
function parseApple(t, date) {
  if (!/領収書|Receipt/i.test(t)) return null;
  var foot = t.search(/更新時の領収書|サブスクリプションおよび購入|プライバシーについて|iPhoneで全国|Apple Pay の?Suica|Apple PayのSuica/);
  var body = foot > 0 ? t.slice(0, foot) : t;
  var dm = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(body);
  var order = (/(?:ご注文番号|注文番号)[：:\s]*([A-Z0-9]{8,14})/.exec(body) || [])[1] || '';
  var docm = /(?:書類番号|書類)[：:\s]*(\d{9,15})/.exec(body), doc = docm ? docm[1] : '';
  var amounts = []; body.replace(/¥\s*([\d,]+)/g, function (_, n) { amounts.push(num_(n)); return _; });
  if (!amounts.length) return null;
  var total = num_((/合計\s*¥\s*([\d,]+)/.exec(body) || [])[1]) || amounts[amounts.length - 1];
  var tax = num_((/JCT[^¥]{0,12}課税\s*¥\s*([\d,]+)/.exec(body) || [])[1]) || num_((/JCT（?\s*10%\s*）?を含む\s*¥\s*([\d,]+)/.exec(body) || [])[1]);
  // 品名：書類番号のあと、最初の ¥ まで
  var start = docm ? docm.index + docm[0].length : 0, end = body.indexOf('¥', start);
  var item = body.slice(start, end > start ? end : start + 120)
    .replace(/Apple Account[：:]?\s*\S+@\S+/gi, ' ').replace(/APPLE ACCOUNT/gi, ' ').replace(/App Store/g, ' ')
    .replace(/更新日?[：:]\s*\d{4}年\d{1,2}月\d{1,2}日/g, ' ').replace(/\s+/g, ' ').trim();
  // 同じことばが2回つづく（例「ChatGPT ChatGPT Plan」）ときは1回に
  item = item.replace(/^(\S+) \1(?=\s|$)/, '$1').slice(0, 120);
  var d = dm ? ymd_(dm[1], dm[2], dm[3]) : Utilities_ymd_(date);
  return { date: d, vendor: vendorOf_(item, 'Apple（' + item.slice(0, 24) + '）'), item: item, amount: total, tax: tax, currency: 'JPY',
    orderNo: order, docNo: doc, issuer: 'iTunes株式会社（Apple）', invoiceNo: 'T8011101043359', via: 'Apple' };
}
// 各社から直接（Stripe の Receipt / Invoice など）。円でなければアプリで「候補」になり、円の金額を確認して入れる
function parseDirect(from, subject, t, date) {
  if (!/receipt|invoice|領収書|請求|お支払い|payment/i.test(subject + ' ' + t)) return null;
  if (/failed|失敗|更新してください|update your payment/i.test(subject)) return null;
  var m = /(?:Amount paid|Total|合計|お支払い金額|支払額)[^\d¥$€]{0,20}([¥$€])\s*([\d,]+(?:\.\d{1,2})?)/i.exec(t) || /([¥$€])\s*([\d,]+(?:\.\d{1,2})?)/.exec(t);
  if (!m) return null;
  var cur = m[1] === '¥' ? 'JPY' : m[1] === '$' ? 'USD' : 'EUR';
  var dm = /(\d{4})年(\d{1,2})月(\d{1,2})日/.exec(t) || /(\d{4})-(\d{2})-(\d{2})/.exec(t);
  var inv = (/(?:Invoice number|Receipt number|請求書番号|領収書番号)[：:\s#]*([A-Z0-9-]{6,})/i.exec(t) || [])[1] || '';
  return { date: dm ? ymd_(dm[1], dm[2], dm[3]) : Utilities_ymd_(date), vendor: vendorOf_(from + ' ' + subject + ' ' + t.slice(0, 400), from.replace(/.*<|>.*/g, '')),
    item: String(subject || '').slice(0, 120), amount: num_(m[2]), tax: 0, currency: cur, orderNo: inv, via: 'direct' };
}
function Utilities_ymd_(date) { var d = date ? new Date(date) : new Date(); d = new Date(d.getTime() + 9 * 3600e3); return d.toISOString().slice(0, 10); }

// ---------- ドライブ：PDF と台帳（receipts.json） ----------
function folder_() {
  var it = DriveApp.getFoldersByName(CONFIG.FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.FOLDER);
}
function sub_(parent, name) { var it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function savePdf_(m, r) {
  var dir = sub_(folder_(), r.date.slice(0, 7)), base = [r.date, r.vendor.replace(/[\\\/:*?"<>|（）()]/g, ''), (r.currency === 'JPY' ? '' : r.currency) + r.amount, r.orderNo].filter(String).join('_');
  // 添付の PDF（各社の Invoice / Receipt）があればそのまま保存
  var pdfs = m.getAttachments().filter(function (a) { return /pdf/i.test(a.getContentType()) || /\.pdf$/i.test(a.getName()); });
  if (pdfs.length) { var f0 = null; pdfs.forEach(function (a, i) { var f = dir.createFile(a.copyBlob()).setName(base + (pdfs.length > 1 ? '_' + (i + 1) : '') + '.pdf'); if (!f0) f0 = f; }); return f0.getUrl(); }
  // ないとき（Apple など）：メール本文を PDF にする。上に「どのメールか」を付ける
  var head = '<div style="font:12px sans-serif;border:1px solid #999;padding:8px;margin-bottom:12px">' +
    '<b>経費精算（補助）：Gmail から自動で PDF にしたもの</b><br>受信：' + Utilities.formatDate(m.getDate(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') +
    '　差出人：' + esc_(m.getFrom()) + '<br>件名：' + esc_(m.getSubject()) + '<br>メッセージID：' + m.getId() +
    '<br>※ 正式な保存（電子帳簿保存法）は経理・会計側で行ってください。</div>';
  var blob = Utilities.newBlob('<html><head><meta charset="utf-8"></head><body>' + head + m.getBody() + '</body></html>', 'text/html', base + '.html').getAs('application/pdf').setName(base + '.pdf');
  return dir.createFile(blob).getUrl();
}
function esc_(s) { return String(s || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function load_() {
  var it = folder_().getFilesByName('receipts.json');
  if (!it.hasNext()) return { items: {}, skip: {}, updatedAt: '' };
  var d = JSON.parse(it.next().getBlob().getDataAsString()); d.items = d.items || {}; d.skip = d.skip || {}; return d;
}
function save_(db) {
  var f = folder_(), it = f.getFilesByName('receipts.json'), s = JSON.stringify(db);
  if (it.hasNext()) it.next().setContent(s); else f.createFile('receipts.json', s, 'application/json');
}
