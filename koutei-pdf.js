// 工程表PDF（大成の「全体工程表」など、図形で描かれたPDF）から、塗りつぶしの四角（工程の棒）と文字を位置つきで取り出す。
// pdf.js（vendor/pdfjs）をブラウザ / Node どちらでも使う。PDFは外に送らない（ブラウザの中だけで読む）。
// 出力：[{ w, h, rects: [{ x0, x1, top, bottom, color: '#rrggbb' }], words: [{ x0, x1, top, bottom, size, str }] }]（y は上から下）

const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const hex2 = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
function colorOf(args) {
  if (!args) return null;
  if (typeof args[0] === 'string') return args[0].toLowerCase(); // pdf.js 4 は '#rrggbb'
  if (args.length >= 3) { const s = args.some(v => v > 1) ? 1 : 255; return '#' + hex2(args[0] * s) + hex2(args[1] * s) + hex2(args[2] * s); }
  return null;
}

export async function readPdf(data, pdfjs, { pages: want } = {}) {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false }).promise;
  const O = pdfjs.OPS, out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    if (want && !want.includes(p)) { out.push(null); continue; }
    const page = await doc.getPage(p), vp = page.getViewport({ scale: 1 }), V = vp.transform;
    const rects = [], words = [];
    // ---- 図形
    const ops = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0], fill = null; const stack = [];
    let pending = []; // 直前の constructPath の外形（ユーザー空間の bbox）
    const addFill = () => {
      for (const b of pending) {
        const pts = [apply(ctm, b[0], b[1]), apply(ctm, b[2], b[1]), apply(ctm, b[0], b[3]), apply(ctm, b[2], b[3])].map(([x, y]) => apply(V, x, y));
        const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
        rects.push({ x0: Math.min(...xs), x1: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), color: fill });
      }
    };
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], a = ops.argsArray[i];
      if (fn === O.save) stack.push({ ctm, fill });
      else if (fn === O.restore) { const s = stack.pop(); if (s) ({ ctm, fill } = s); }
      else if (fn === O.transform) ctm = mul(ctm, a);
      else if (fn === O.setFillRGBColor || fn === O.setFillColor) fill = colorOf(a);
      else if (fn === O.setFillGray) fill = colorOf([a[0], a[0], a[0]]);
      else if (fn === O.setFillColorN || fn === O.setFillColorSpace) fill = fn === O.setFillColorN ? null : fill;
      else if (fn === O.constructPath) {
        pending = [];
        const [sub, coords] = a; let k = 0, cur = null;
        for (const s of sub) {
          if (s === O.rectangle) { const [x, y, w, h] = coords.slice(k, k + 4); k += 4; pending.push([Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)]); cur = null; }
          else if (s === O.moveTo || s === O.lineTo) { const [x, y] = coords.slice(k, k + 2); k += 2; if (!cur || s === O.moveTo && cur.n > 1) { if (cur && cur.n > 2) pending.push(cur.b); cur = { b: [x, y, x, y], n: 0 }; } cur.b = [Math.min(cur.b[0], x), Math.min(cur.b[1], y), Math.max(cur.b[2], x), Math.max(cur.b[3], y)]; cur.n++; }
          else if (s === O.curveTo) { k += 6; if (cur) cur.n = -99; }
          else if (s === O.curveTo2 || s === O.curveTo3) { k += 4; if (cur) cur.n = -99; }
          else if (s === O.closePath) { /* 何もしない */ }
        }
        if (cur && cur.n > 2) pending.push(cur.b);
      } else if (fn === O.fill || fn === O.eoFill || fn === O.fillStroke || fn === O.eoFillStroke || fn === O.closeFillStroke || fn === O.closeEOFillStroke) { if (fill) addFill(); pending = []; }
      else if (fn === O.stroke || fn === O.closeStroke || fn === O.endPath) pending = [];
    }
    // ---- 文字
    const tc = await page.getTextContent();
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const m = mul(V, it.transform), size = Math.hypot(m[2], m[3]) || Math.hypot(m[0], m[1]);
      const x0 = m[4], y = m[5], w = Math.abs(it.width * (V[0] || V[1] ? Math.hypot(V[0], V[1]) : 1));
      words.push({ x0, x1: x0 + w, top: y - size, bottom: y, size, str: it.str.trim() });
    }
    out.push({ w: vp.width, h: vp.height, rects, words });
  }
  return out;
}

// ブラウザで pdf.js を読み込む（初回だけ）
let _pdfjs = null;
export async function loadPdfjs(base = './vendor/pdfjs/') {
  if (_pdfjs) return _pdfjs;
  const m = await import(base + 'pdf.min.mjs');
  m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  return (_pdfjs = m);
}
