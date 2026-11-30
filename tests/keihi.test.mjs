// node --test tests/  （架空のデータだけ。本物の領収書・金額は入れない）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import vm from 'vm';
import * as K from '../keihi-core.js';
import { writeXlsx, readXlsx } from '../keihi-xlsx.js';
import { buildWorkbook } from '../keihi-export.js';

const gas = (() => { const ctx = { Utilities: {}, console }; vm.createContext(ctx); vm.runInContext(fs.readFileSync(new URL('../gas/keihi-gmail.gs', import.meta.url), 'utf8'), ctx); return ctx; })();

const APPLE_NEW = `<html><body><h1>領収書</h1><p>2026年3月28日</p><p>注文番号：</p><p>MQZTEST001</p><p>書類：</p><p>700000000001</p><p>Apple Account：</p><p>someone@example.com</p>
<table><tr><td>ChatGPT ChatGPT Plan ChatGPT Plus（月額） 更新日：2026年4月28日</td><td>¥3,000 JCT（10%）を含む ¥273</td></tr></table>
<h2>請求とお支払い</h2><p>〒000-0000 東京都どこか1-2-3</p><p>小計</p><p>¥2,727</p><p>JCT（10%）課税</p><p>¥273</p><p>Visa •••• 0000 (Apple Pay)</p><p>¥3,000</p><p>更新時の領収書をオフにすると…</p><p>¥999</p></body></html>`;
const APPLE_OLD = `<html><body><style>a{color:red}</style><div class="aapl-desktop-div"><td>領収書</td><span>APPLE ACCOUNT</span><br>someone@example.com <span>請求先</span><br>Visa .... 0000<br>テスト太郎<br>000-0000<br>東京都 どこか<br>JPN
<span>日付</span><br><span dir="auto">2026年3月17日 </span><span>ご注文番号</span><br><a>MQZTEST002</a><span>書類番号</span><br>600000000002
<span>App Store</span><span class="title">Google AI Pro (2 TB)</span><br><span>Google AI Pro (2 TB)（毎月）</span><br><span>更新：2026年4月17日 </span>
<span>¥2,900</span><span>JCT（<b>10%</b>）を含む</span><span>¥264</span><span>小計</span><span>¥2,636</span><span>JCT10%課税</span><span>¥264</span><td>合計</td><td> ¥2,900 </td>
<div>iPhoneで全国の電車やバスに乗ろう。</div></div><div class="aapl-mobile-div">領収書 ¥1</div></body></html>`;

test('Apple の領収書（新しい形）を読む', () => {
  const r = gas.parseReceipt('Apple <no_reply@email.apple.com>', 'Apple からの領収書です', APPLE_NEW, '', new Date('2026-03-29'));
  assert.equal(r.date, '2026-03-28'); assert.equal(r.amount, 3000); assert.equal(r.tax, 273); assert.equal(r.orderNo, 'MQZTEST001');
  assert.equal(r.vendor, 'ChatGPT（OpenAI）'); assert.match(r.item, /^ChatGPT Plan ChatGPT Plus（月額）$/); assert.equal(r.currency, 'JPY');
});
test('Apple の領収書（古い形・PC用とスマホ用が2回）を読む', () => {
  const r = gas.parseReceipt('no_reply@email.apple.com', 'Appleからの購入', APPLE_OLD, '', new Date('2026-03-18'));
  assert.equal(r.date, '2026-03-17'); assert.equal(r.amount, 2900); assert.equal(r.tax, 264); assert.equal(r.orderNo, 'MQZTEST002'); assert.equal(r.docNo, '600000000002');
  assert.equal(r.vendor, 'Google AI Pro（Google）'); assert.doesNotMatch(r.item, /someone|App Store|更新/);
});
test('各社から直接（ドル）は円の確認が要る形で返す', () => {
  const r = gas.parseReceipt('Anthropic <invoice+statements@mail.anthropic.com>', 'Your receipt from Anthropic, PBC #2000-0000', '<p>Receipt number 2000-0000</p><p>Amount paid $20.00</p><p>Paid March 5, 2026</p>', '', new Date('2026-03-05T03:00:00Z'));
  assert.equal(r.currency, 'USD'); assert.equal(r.amount, 20); assert.equal(r.vendor, 'Claude（Anthropic）'); assert.equal(r.date, '2026-03-05');
});
test('支払い方法の更新のお願いなどは取り込まない', () => {
  assert.equal(gas.parseReceipt('payments-noreply@google.com', 'お支払い方法を更新してください', '<p>¥1,000</p>', '', new Date()), null);
});

test('自動振り分け：辞書・覚えた支払先・短い英字は単語だけ', () => {
  const d = K.DEFAULT_DATA();
  assert.equal(K.suggest('ENEOS 東伊興SS').cat, '旅費交通費');
  assert.equal(K.suggest('ChatGPT（OpenAI）').cat, '通信費');
  assert.equal(K.suggest('〇〇カントリー倶楽部').cat, '接待交際費');
  assert.equal(K.suggest('Paula').cat, ''); // 「au」を含むが単語ではない
  K.learn(d, '居酒屋さくら', '会議費');
  assert.deepEqual(K.suggest('居酒屋 さくら', '', d), { cat: '会議費', why: '前に同じ支払先で選んだ費目' });
  d.rules.push({ word: 'さくら', cat: '福利厚生費' });
  assert.equal(K.suggest('さくら食堂', '', d).cat, '福利厚生費');
});

test('集計と傾向コメント', () => {
  const E = (date, cat, amount, extra = {}) => ({ id: date + cat + amount, date, vendor: 'テスト', amount, cat, ...extra });
  const list = [
    E('2025-04-10', '接待交際費', 100000), E('2025-05-10', '接待交際費', 100000), E('2025-06-10', '通信費', 20000),
    E('2026-04-10', '接待交際費', 300000), E('2026-05-10', '接待交際費', 100000), E('2026-06-10', '通信費', 20000, { ai: true }),
    E('2026-07-10', '会議費', 10000), E('2026-08-10', '接待交際費', 900000), E('2026-08-20', '接待交際費', 30000, { people: 4 }),
  ];
  const s = K.yearSummary(list, 2026);
  assert.equal(s.total, 1360000); assert.equal(s.months[4], 930000); // 年度の並び：0=4月 … 4=8月 assert.equal(s.maxMonth, 8);
  assert.equal(s.rows.find(r => r.cat === '接待交際費').total, 1330000);
  const c = K.trendComments(list, 2026).map(x => x.text).join('\n');
  assert.match(c, /8月が月平均の/); assert.match(c, /接待交際費が全体の/); assert.match(c, /前年度の同じ月/); assert.match(c, /AIのサブスク/); assert.match(c, /1人あたり1万円以下/);
  assert.match(K.trendComments(list, 2030)[0].text, /まだデータがありません/);
});

test('Gmail 取り込み：AI（円）は自動で明細に、ほかは候補。2回目は増えない', () => {
  const d = K.DEFAULT_DATA();
  const rec = [
    { id: 'm1', date: '2026-11-28', vendor: 'ChatGPT（OpenAI）', item: 'ChatGPT Pro', amount: 16800, tax: 1527, currency: 'JPY', orderNo: 'X1', pdfUrl: 'https://drive.google.com/file/d/a', mailUrl: 'https://mail.google.com/x' },
    { id: 'm2', date: '2026-11-10', vendor: 'Apple Music（Apple）', item: 'Apple Music 個人', amount: 1180, currency: 'JPY' },
    { id: 'm3', date: '2026-11-05', vendor: 'Claude（Anthropic）', item: 'receipt', amount: 20, currency: 'USD' },
  ];
  const r = K.mergeImports(d, rec);
  assert.equal(r.added.length, 1); assert.equal(d.entries[0].cat, '通信費'); assert.equal(d.entries[0].receipt.pdfUrl, 'https://drive.google.com/file/d/a');
  assert.equal(d.imports.pending.length, 2);
  assert.equal(K.mergeImports(d, rec).added.length, 0); assert.equal(d.imports.pending.length, 2);
  K.ignorePending(d, 'm2'); const e = K.acceptPending(d, 'm3', '通信費'); assert.equal(e.amount, 20);
  assert.equal(d.imports.pending.length, 0); assert.equal(K.mergeImports(d, rec).pending.length, 0);
});

test('Excel を書いて読み直す（元の形式の月シート・年間サマリー・明細）', async () => {
  const list = [
    { id: 'a', date: '2026-04-03', vendor: 'ENEOS', memo: 'ガソリン', amount: 5000, cat: '旅費交通費' },
    { id: 'b', date: '2026-04-20', vendor: 'ChatGPT（OpenAI）', memo: '', amount: 16800, cat: '通信費', src: 'gmail', receipt: { pdfUrl: 'https://drive.google.com/file/d/a', mailUrl: 'https://mail.google.com/x', orderNo: 'X1' } },
    { id: 'c', date: '2026-05-01', vendor: '〇〇CC', memo: 'ゴルフ', amount: 30000, cat: '接待交際費', people: 4, party: '△△建設' },
  ];
  const wb = buildWorkbook(list, 2026, { submitter: 'テスト' });
  const sheets = await readXlsx(await writeXlsx(wb));
  assert.ok(sheets['年間サマリー'] && sheets['4月集計'] && sheets['明細'] && sheets['傾向コメント']);
  const ex = K.fromExcel(sheets, 2026); // 自分の出力をもう一度取り込める
  assert.equal(ex.entries.reduce((t, e) => t + e.amount, 0), 51800);
  assert.equal(ex.entries.find(e => e.cat === '通信費').amount, 16800);
  const sum = Object.entries(sheets['年間サマリー']).find(([k, v]) => v === '旅費交通費'); assert.ok(sum);
  assert.match(JSON.stringify(sheets['年間サマリー']), /補助資料/);
});

test('年度は4月〜翌3月（3月決算）', async () => {
  assert.equal(K.fyOf('2026-03-31'), 2025); assert.equal(K.fyOf('2026-04-01'), 2026); assert.equal(K.fyOf('2027-01-15'), 2026);
  const E = (date, amount) => ({ id: date, date, vendor: 'テスト', amount, cat: '旅費交通費' });
  const list = [E('2026-03-20', 1000), E('2026-04-05', 2000), E('2026-12-10', 3000), E('2027-03-25', 4000), E('2027-04-01', 5000)];
  const s = K.yearSummary(list, 2026);
  assert.equal(s.total, 9000); assert.equal(s.months[0], 2000); assert.equal(s.months[11], 4000); assert.equal(s.maxMonth, 3);
  assert.deepEqual(K.entriesOf(list, 2026, 3).map(e => e.date), ['2027-03-25']);
  const wb = buildWorkbook(list, 2026, { submitter: 'テスト' });
  assert.deepEqual(wb.slice(1, 13).map(x => x.name), K.FY_MONTHS.map(m => `${m}月集計`));
  const sheets = await readXlsx(await writeXlsx(wb));
  const ex = K.fromExcel(sheets, 2026); // 1〜3月は翌年の日付になる
  assert.deepEqual(ex.entries.map(e => e.date).sort(), ['2026-04-01', '2026-12-01', '2027-03-01']);
  assert.ok(K.fromExcel(sheets, 2026, undefined, { calendar: true }).entries.some(e => e.date === '2026-03-01')); // 昔の暦年の表
  assert.match(JSON.stringify(sheets['年間サマリー']), /2026年度/);
});

import * as R from '../keihi-read.js';
test('カード明細 CSV（見出しあり・Shift_JIS 相当の文字・返金は飛ばす）', () => {
  const csv = 'ご利用日,データ処理日,ご利用内容,金額\n2026/11/03,2026/11/04,"ENEOS ﾃｽﾄSS",5500\n2026/11/05,2026/11/06,ｽﾀｰﾊﾞｯｸｽ,"1,320"\n2026/11/07,2026/11/08,APPLE.COM/BILL,16800\n2026/11/09,2026/11/09,返金,-500\n';
  const p = R.parseCardCsv(csv); assert.equal(p.rows.length, 3); assert.deepEqual(p.rows[1], { date: '2026-11-05', vendor: 'スターバックス', amount: 1320 });
  const d = K.DEFAULT_DATA(); d.entries.push({ id: 'x', date: '2026-11-06', vendor: 'スタバ', amount: 1320, cat: '会議費' });
  const c = R.cardCandidates(p.rows, d);
  assert.equal(c[0].cat, '旅費交通費'); assert.equal(c[0].checked, true);
  assert.equal(c[1].dup, 'x'); assert.equal(c[1].checked, false); // もう入っている
  assert.equal(c[2].checked, false); // Apple は Gmail から
});
test('写真の読み取り結果：自信のない行・突き合わせ・費目', () => {
  const d = K.DEFAULT_DATA(); d.entries.push({ id: 'card1', date: '2026-11-20', vendor: 'ENEOS', amount: 4400, cat: '旅費交通費' });
  const body = { receipts: [
    { date: '2026-11-19', vendor: 'ENEOS 東伊興', amount: 4400, tax: 400, items: 'レギュラー', payment: 'カード', people: 0, category: '旅費交通費', confidence: 'high', note: '' },
    { date: '2026-11-21', vendor: '寿司 いろは', amount: 38500, tax: 3500, items: '飲食', payment: '現金', people: 4, category: '接待交際費', confidence: 'high', note: '' },
    { date: '', vendor: 'ドトール', amount: 0, tax: 0, items: '', payment: '不明', people: 0, category: '会議費', confidence: 'medium', note: '金額が切れている' },
  ] };
  const rows = R.parseReadResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(body) }] }, d);
  assert.equal(rows[0].dup, 'card1'); assert.equal(rows[1].cat, '接待交際費'); assert.equal(rows[1].people, 4);
  assert.equal(rows[2].confidence, 'low'); assert.equal(rows[2].checked, false);
  assert.throws(() => R.parseReadResponse({ stop_reason: 'refusal', content: [] }, d), /読み取れません/);
  const req = R.buildReadRequest('AAAA'); assert.equal(req.model, 'claude-opus-5-5'); assert.equal(req.output_config.format.type, 'json_schema');
});
test('個人カード：私用にした支払先は次から最初はチェックなし・経費で入れたら外れる', () => {
  const d = K.DEFAULT_DATA();
  K.markPrivate(d, 'ユニクロ 北千住');
  const c = R.cardCandidates([{ date: '2026-11-01', vendor: 'ユニクロ 北千住', amount: 3990 }, { date: '2026-11-02', vendor: 'ENEOS', amount: 5000 }], d);
  assert.equal(c[0].checked, false); assert.equal(c[0].private, true); assert.equal(c[1].checked, true);
  K.learn(d, 'ユニクロ 北千住', '消耗品費'); assert.equal(K.isPrivate(d, 'ユニクロ 北千住'), false);
});

test('携帯料金 PDF の読み取り結果：業務割合・端末代・二重チェック', async () => {
  const R = await import('../keihi-read.js'); const K = await import('../keihi-core.js');
  const res = j => ({ content: [{ type: 'text', text: JSON.stringify({ carrier: 'NTTドコモ', billing_month: '2026-10', issue_date: '', total: 10000, device_installment: 2000, lines: [{ number_last4: '1234', amount: 10000 }], confidence: 'high', note: '', ...j }) }] });
  const d = K.DEFAULT_DATA();
  let r = R.parsePhoneResponse(res({}), d, 80);
  assert.equal(r.amount, 8000); assert.equal(r.date, '2026-10-31'); assert.equal(r.cat, '通信費'); assert.equal(r.checked, true);
  assert.match(r.vendor, /ドコモ/); assert.match(r.note, /端末代 2,000円/); assert.match(r.memo, /2026年10月ご請求分.*業務80%/);
  r = R.parsePhoneResponse(res({ lines: [{ number_last4: '1111', amount: 6000 }, { number_last4: '2222', amount: 4000 }] }), d, 100);
  assert.equal(r.confidence, 'low'); assert.equal(r.checked, false); assert.match(r.note, /回線が2つ/);
  d.entries.push({ id: 'x1', date: '2026-10-15', vendor: 'NTTドコモ', amount: 10000, cat: '通信費' });
  r = R.parsePhoneResponse(res({}), d, 100);
  assert.equal(r.dup, 'x1'); assert.equal(r.checked, false);
});

test('領収書 PDF：中身で PDF と判定し、document ブロックで送る', async () => {
  const R = await import('../keihi-read.js');
  const pdf = new TextEncoder().encode('%PDF-1.4\n...'), jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  assert.equal(R.isPdfBytes(pdf), true); assert.equal(R.isPdfBytes(jpg), false); assert.equal(R.isPdfBytes(new Uint8Array()), false);
  const req = R.buildReadRequest('JVBERi0=', 'application/pdf'), c = req.messages[0].content;
  assert.equal(c[0].type, 'document'); assert.equal(c[0].source.media_type, 'application/pdf'); assert.equal(c[1].type, 'text');
  assert.equal(R.buildReadRequest('AAAA').messages[0].content[0].type, 'image');
  assert.ok(req.output_config.format.schema);
});
