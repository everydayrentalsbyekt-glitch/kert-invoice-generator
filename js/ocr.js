/* KERT Invoice Generator — on-device photo reading (Tesseract.js, no internet needed).
 * Reads the DR / invoice photo and guesses: client, amount, DR No., date, qty.
 * Pass 1 reads the printed text (and finds where the "DELIVERED TO" / "Date" labels are).
 * Pass 2 cleans up the handwriting next to those labels and matches it against the client list,
 * treating look-alike handwritten letters (V/U/W/N/M, A/R/H/K, F/T/P/E…) as near-matches.
 * Anything it can't read with confidence is left for the user to type.
 */
const ReceiptOCR = (() => {
  let workerP = null;

  function worker() {
    if (!workerP) {
      const base = new URL('vendor/tesseract/', location.href).href;
      workerP = Tesseract.createWorker('eng', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base,
        langPath: base + 'lang',
        gzip: true,
        cacheMethod: 'write',
        workerBlobURL: false,
      }).catch((e) => { workerP = null; throw e; });
    }
    return workerP;
  }

  function loadImage(blob) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(blob);
      const i = new Image();
      i.onload = () => { URL.revokeObjectURL(url); res(i); };
      i.onerror = (e) => { URL.revokeObjectURL(url); rej(e); };
      i.src = url;
    });
  }

  // Grayscale + stretch contrast so faint print reads better.
  function prepare(img, maxSide) {
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    const px = data.data;
    let min = 255, max = 0;
    const g = new Uint8ClampedArray(px.length / 4);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const v = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      g[j] = v; if (v < min) min = v; if (v > max) max = v;
    }
    const range = Math.max(1, max - min);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const v = ((g[j] - min) / range) * 255;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    ctx.putImageData(data, 0, 0);
    return { canvas: c, k };
  }

  /* Cut out a region of the original photo and turn handwriting into clean black-on-white:
   * a pixel is ink if it is clearly darker than the paper around it (works on coloured / carbon paper),
   * then the printed ruled lines and box borders (long straight runs) are erased. */
  function inkCrop(img, x, y, cw, ch, scale, delta) {
    const W = img.naturalWidth, H = img.naturalHeight;
    x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
    cw = Math.round(Math.min(W - x, cw)); ch = Math.round(Math.min(H - y, ch));
    if (cw < 10 || ch < 10) return null;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(cw * scale)); cv.height = Math.max(1, Math.round(ch * scale));
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, x, y, cw, ch, 0, 0, cv.width, cv.height);
    const w2 = cv.width, h2 = cv.height, d = g.getImageData(0, 0, w2, h2), px = d.data;
    const L = new Float32Array(w2 * h2);
    for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
    const I = new Float64Array((w2 + 1) * (h2 + 1));  // integral image for fast local averages
    for (let yy = 1; yy <= h2; yy++) {
      let row = 0;
      for (let xx = 1; xx <= w2; xx++) { row += L[(yy - 1) * w2 + xx - 1]; I[yy * (w2 + 1) + xx] = I[(yy - 1) * (w2 + 1) + xx] + row; }
    }
    const r = Math.max(8, Math.round(h2 / 4));
    const ink = new Uint8Array(w2 * h2);
    for (let yy = 0; yy < h2; yy++) {
      const ya = Math.max(0, yy - r), yb = Math.min(h2, yy + r + 1);
      for (let xx = 0; xx < w2; xx++) {
        const xa = Math.max(0, xx - r), xb = Math.min(w2, xx + r + 1);
        const sum = I[yb * (w2 + 1) + xb] - I[ya * (w2 + 1) + xb] - I[yb * (w2 + 1) + xa] + I[ya * (w2 + 1) + xa];
        ink[yy * w2 + xx] = L[yy * w2 + xx] < sum / ((xb - xa) * (yb - ya)) - delta ? 1 : 0;
      }
    }
    const maxH = Math.round(h2 * 1.05), maxV = Math.round(h2 * 0.7);
    for (let yy = 0; yy < h2; yy++) {
      let st = -1;
      for (let xx = 0; xx <= w2; xx++) {
        const on = xx < w2 && ink[yy * w2 + xx];
        if (on && st < 0) st = xx;
        if (!on && st >= 0) { if (xx - st > maxH) for (let q = st; q < xx; q++) ink[yy * w2 + q] = 0; st = -1; }
      }
    }
    for (let xx = 0; xx < w2; xx++) {
      let st = -1;
      for (let yy = 0; yy <= h2; yy++) {
        const on = yy < h2 && ink[yy * w2 + xx];
        if (on && st < 0) st = yy;
        if (!on && st >= 0) { if (yy - st > maxV) for (let q = st; q < yy; q++) ink[q * w2 + xx] = 0; st = -1; }
      }
    }
    for (let j = 0, i = 0; j < ink.length; j++, i += 4) { const v = ink[j] ? 0 : 255; px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255; }
    g.putImageData(d, 0, 0);
    return cv;
  }

  // ---------- handwriting look-alike matching ----------
  const LOOKALIKE = ['VUWNMY', 'ARHK4', 'FTPE7', 'IL1J|!', 'SZ5', 'OCGDQ0', 'B8'];
  const shape = (s) => s.toUpperCase().replace(/[^A-Z0-9&]/g, '').split('')
    .map((ch) => { const g = LOOKALIKE.find((x) => x.includes(ch)); return g ? g[0] : ch; }).join('');
  // edit distance where the name may sit anywhere inside the (noisy) read
  function fitDistance(p, t) {
    let prev = new Array(t.length + 1).fill(0);
    for (let i = 1; i <= p.length; i++) {
      const cur = [i];
      for (let j = 1; j <= t.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (p[i - 1] === t[j - 1] ? 0 : 1));
      prev = cur;
    }
    return Math.min(...prev);
  }
  // Alignment cost: same letter 0, handwriting look-alike 0.45, different letter / extra / missing 1.
  const lookGroup = (c) => LOOKALIKE.find((x) => x.includes(c)) || c;
  const clean = (v) => v.toUpperCase().replace(/[’']/g, '').replace(/[^A-Z0-9&]/g, '');
  const subCost = (a, b) => (a === b ? 0 : lookGroup(a) === lookGroup(b) ? 0.45 : 1);
  function alignCost(p, t, semi) {
    let prev = new Array(t.length + 1);
    for (let j = 0; j <= t.length; j++) prev[j] = semi ? 0 : j;
    for (let i = 1; i <= p.length; i++) {
      const cur = [i];
      for (let j = 1; j <= t.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + subCost(p[i - 1], t[j - 1]));
      prev = cur;
    }
    return semi ? Math.min(...prev) : prev[t.length];
  }
  // How much one read looks like a client name (0..1): the name must appear in order inside the read,
  // and the read shouldn't be much longer or shorter than the name.
  function readScore(name, read) {
    const p = clean(name), t = clean(read);
    if (t.length < 3 || !p.length) return 0;
    const inside = Math.max(0, 1 - alignCost(p, t, true) / p.length);
    const whole = Math.max(0, 1 - alignCost(p, t, false) / Math.max(p.length, t.length));
    return 0.6 * inside + 0.4 * whole;
  }
  function handwritingScore(name, reads) {
    const ok = reads.filter((r) => clean(r).length >= 3);
    return ok.length ? ok.reduce((sum, r) => sum + readScore(name, r), 0) / ok.length : 0;
  }
  // Choose a client only when it clearly beats every other client. Unclear → leave blank for the user.
  function pickByHandwriting(reads, clients) {
    if (!clients.length) return null;
    const ranked = clients.map((c) => ({ c, s: handwritingScore(c.name, reads) })).sort((a, b) => b.s - a.s);
    const [a, b] = ranked;
    return a.s >= 0.38 && (!b || a.s - b.s >= 0.07) ? a.c : null;
  }

  // ---------- parsing ----------
  const norm = (s) => s.toLowerCase().replace(/[’'`]/g, '').replace(/[^a-z0-9&]+/g, ' ').trim();

  // Levenshtein distance for fuzzy word matching (OCR often swaps a letter or two)
  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m || !n) return m || n;
    let prev = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }
  function wordFound(word, textWords) {
    if (word.length <= 2) return textWords.includes(word) ? 1 : 0;
    const allowed = word.length <= 4 ? 1 : 2;
    let best = 0;
    for (const t of textWords) {
      const d = lev(word, t);
      if (d === 0) return 1;
      if (d <= allowed) best = Math.max(best, 1 - d / (word.length + 1));
    }
    return best;
  }
  // Words in a client's name. Words shared by several clients (e.g. "Maharlika") count for little;
  // a word only one client has (e.g. "Savanna", "Hotel", "Events") is enough on its own.
  const nameWords = (name) => norm(name).split(' ').filter((w) => w.length > 2 || w === 'l&j');

  function scoreClients(text, clients) {
    const words = norm(text).split(' ').filter(Boolean);
    const freq = new Map();
    for (const c of clients) for (const w of new Set(nameWords(c.name))) freq.set(w, (freq.get(w) || 0) + 1);
    return clients.map((c) => {
      let score = 0, distinct = 0;
      for (const w of nameWords(c.name)) {
        const f = wordFound(w, words);
        if (f < 0.6) continue;
        if (freq.get(w) === 1) { score += 2 * f; distinct++; } else score += 0.5 * f;
      }
      return { client: c, score, distinct };
    }).sort((a, b) => b.score - a.score);
  }

  function pickClient(text, clients) {
    const ranked = scoreClients(text, clients);
    const [a, b] = ranked;
    if (!a || !a.distinct) return null;              // need at least one word only this client has
    if (b && b.score >= a.score - 0.25) return null;  // too close to call
    return a.client;
  }

  function matchClient(text, clients) {
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    // 1) The "Delivered to / Sold to / Customer / Name" line (and the line after it) wins.
    const label = /deliver|sold|customer|client|charge|bill|name|\bto\b/i;
    for (let i = 0; i < lines.length; i++) {
      if (!label.test(lines[i])) continue;
      const chunk = lines[i].replace(/^.*?(deliver(?:ed)?\s*to|sold\s*to|customer|client|charge\s*to|bill\s*to|name)\s*[:.\-]?/i, '') + '\n' + (lines[i + 1] || '');
      const c = pickClient(chunk, clients);
      if (c) return c;
    }
    // 2) Otherwise look at the whole receipt, ignoring our own business header lines.
    const body = lines.filter((l) => !/kert|water\s*supply|montenegro|pajo|alfonso/i.test(l)).join('\n');
    return pickClient(body, clients);
  }

  const toNum = (s) => Number(String(s).replace(/[^\d.]/g, ''));

  function findAmount(text) {
    const lines = text.split('\n');
    const moneyRe = /(?:₱|php|p)?\s*(\d{1,3}(?:[,.\s]\d{3})+(?:\.\d{2})?|\d+\.\d{2}|\d{3,6})(?!\d)/gi;
    // Prefer a number on a line that says total / amount
    for (const kw of [/total/i, /amount|amt/i, /₱|php/i]) {
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!kw.test(lines[i])) continue;
        const nums = [...lines[i].matchAll(moneyRe)].map((m) => parseMoney(m[1])).filter((n) => n >= 50);
        if (nums.length) return Math.max(...nums);
      }
    }
    // Otherwise the biggest money-looking value with decimals or thousands separator
    const all = [...text.matchAll(/(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2})(?!\d)/g)].map((m) => parseMoney(m[1]));
    return all.length ? Math.max(...all) : null;
  }
  function parseMoney(s) {
    s = s.replace(/\s/g, '');
    // "1.200.00" or "1,200.00" -> 1200.00 ; "1.200" -> 1200
    const m = s.match(/^(.*?)(?:[.,](\d{2}))?$/);
    const whole = m[1].replace(/[.,]/g, '');
    return Number(whole + (m[2] ? '.' + m[2] : ''));
  }

  function findDR(text) {
    const m = text.match(/\b(?:d\.?\s?r\.?|delivery\s*receipt|receipt)\s*(?:no\.?|n[o°º]|#|number)?\s*[:.]?\s*([0-9]{3,7})\b/i)
      || text.match(/\b(?:no\.?|n[o°º]|#)\s*[:.]?\s*([0-9]{3,7})\b/i)
      || text.match(/(?:^|[\s\\|])[nN]\S{0,3}\s+(0\d{4,6})\b/)          // "NC 001460", "\NC 001460"
      || text.match(/(?:^|\s)(0{1,3}\d{3,5})(?=\s|$)(?![-\d])/m);        // a lone zero-padded number
    return m ? String(Number(m[1])) : ''; // 000177 -> 177
  }

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function findDate(text) {
    const pad = (n) => String(n).padStart(2, '0');
    const valid = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2020 && y <= 2099;
    let m = text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
    if (m) {
      let [, a, b, y] = m.map(Number);
      if (y < 100) y += 2000;
      if (valid(y, a, b)) return `${y}-${pad(a)}-${pad(b)}`; // MM/DD/YYYY (Philippine usage)
      if (valid(y, b, a)) return `${y}-${pad(b)}-${pad(a)}`;
    }
    m = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i);
    if (m) {
      const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, d = +m[2], y = +m[3];
      if (valid(y, mo, d)) return `${y}-${pad(mo)}-${pad(d)}`;
    }
    m = text.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/i);
    if (m) {
      const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, d = +m[1], y = +m[3];
      if (valid(y, mo, d)) return `${y}-${pad(mo)}-${pad(d)}`;
    }
    return '';
  }

  function findQty(text) {
    const m = text.match(/\b(?:qty|quantity)\s*[:.]?\s*(\d{1,3})\b/i)
      || text.match(/\b(\d{1,3})\s*(?:pcs|units?|gal(?:lons?)?|containers?|drums?|trips?|loads?)\b/i);
    return m ? Number(m[1]) : null;
  }

  function parse(text, clients) {
    return {
      client: matchClient(text, clients),
      amount: findAmount(text),
      drNo: findDR(text),
      date: findDate(text),
      qty: findQty(text),
      text,
    };
  }

  /** Read a photo blob. onProgress(0..1) is called while reading. */
  async function recognizeWith(w, canvas, params) {
    await w.setParameters(params);
    try { return (await w.recognize(canvas)).data.text || ''; }
    finally { await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '3' }); }
  }

  function wordsOf(data, k) {
    const out = [];
    for (const bl of data.blocks || []) for (const pa of bl.paragraphs || []) for (const li of pa.lines || []) for (const wd of li.words || []) {
      out.push({ t: wd.text, x0: wd.bbox.x0 / k, y0: wd.bbox.y0 / k, x1: wd.bbox.x1 / k, y1: wd.bbox.y1 / k });
    }
    return out;
  }

  /** Read a photo (use the original camera file for best results). onProgress(0..1, label). */
  async function read(blob, clients, onProgress) {
    const w = await worker();
    const img = await loadImage(blob);
    const W = img.naturalWidth;
    let lastP = 0, label = 'Reading printed text…';
    const tick = setInterval(() => { lastP = Math.min(0.95, lastP + 0.03); onProgress && onProgress(lastP, label); }, 250);
    try {
      // Pass 1: printed text + word positions
      const { canvas, k } = prepare(img, 2000);
      await w.setParameters({ tessedit_pageseg_mode: '3', tessedit_char_whitelist: '' });
      const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
      const result = parse(data.text || '', clients);
      const words = wordsOf(data, k);
      result.handwriting = [];

      const near = (w0, re) => words.find((x) => x !== w0 && x.x0 > w0.x0 && re.test(x.t) &&
        Math.abs((x.y0 + x.y1) / 2 - (w0.y0 + w0.y1) / 2) < (w0.y1 - w0.y0));
      const hs = words.map((x) => x.y1 - x.y0).filter((v) => v > 5).sort((x, y) => x - y);
      const typH = hs.length ? hs[Math.floor(hs.length / 2)] : W / 60;   // typical printed text height
      const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ&' ";

      async function readRegion(x, y, cw, ch, h, params, sizes, deltas) {
        const out = [];
        for (const delta of deltas) for (const sz of sizes) {
          const cv = inkCrop(img, x, y, cw, ch, (sz * 40) / h, delta);
          if (!cv) continue;
          if (window.KERT_DEBUG) (result.debug = result.debug || []).push(cv.toDataURL('image/png'));
          const t = (await recognizeWith(w, cv, params)).trim();
          if (t) out.push(t);
        }
        return out;
      }

      // Pass 2a: handwritten client name — beside "DELIVERED TO / SOLD TO / CUSTOMER" and on the
      // "Registered Name" line below it (whichever has writing).
      if (!result.client) {
        label = 'Reading handwritten client name…';
        const deliv = words.find((x) => /^(DELIVERED|DELIVER|SOLD|CUSTOMER|CHARGED?)\b/i.test(x.t) && !/^DELIVERY/i.test(x.t));
        const reg = words.find((x) => /^(Regist|Name:?$)/i.test(x.t));
        const regions = [];
        if (deliv) {
          const h = deliv.y1 - deliv.y0;
          const end = near(deliv, /^TO:?$/i) || deliv;
          regions.push([end.x1 + h * 0.4, deliv.y0 - h * 1.5, W * 0.85 - end.x1, h * 4.0, h]);
          if (!reg) regions.push([deliv.x0 + h * 5, deliv.y1 + h * 0.2, W * 0.85 - deliv.x0 - h * 5, h * 3.6, h]);
        }
        if (reg) {
          const h = reg.y1 - reg.y0;
          const end = near(reg, /^Name:?$/i) || reg;
          regions.push([end.x1 + h * 0.4, reg.y0 - h * 1.5, W * 0.85 - end.x1, h * 4.0, h]);
        }
        let best = null;
        for (const [x, y, cw, ch, h] of regions) {
          // two crop heights (tight and loose) × 2 sizes × 3 ink thresholds
          const reads = [
            ...await readRegion(x, y + h * 0.3, cw, ch - h, h, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: UPPER }, [0.8, 1.3], [12, 20, 30]),
            ...await readRegion(x, y, cw, ch, h, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: UPPER }, [0.8, 1.3], [12, 20, 30]),
          ];
          result.handwriting.push(...reads.map((t) => 'Name: ' + t));
          const c = pickByHandwriting(reads, clients);
          if (c) { best = c; break; }
        }
        if (best) { result.client = best; result.clientFromHandwriting = true; }
      }

      // Pass 2b: handwritten date in the "Date:" box (found by its label, or on the DELIVERY RECEIPT line).
      if (!result.date) {
        label = 'Reading handwritten date…';
        const dl = words.find((x) => /^Date:?$/i.test(x.t)) || words.find((x) => /^(Dat|ate:)/i.test(x.t));
        const rc = words.find((x) => /^RECEIPT/i.test(x.t));
        let region = null;
        if (dl) { const h = dl.y1 - dl.y0; region = [dl.x1 + h * 0.2, dl.y0 - h * 1.6, W - dl.x1 - h * 0.2, h * 4.0, h]; }
        else if (rc) { const h = rc.y1 - rc.y0; region = [rc.x1 + h * 2, rc.y0 - h * 2.6, W - rc.x1 - h * 2, h * 5.2, h]; }
        if (region) {
          const [x, y, cw, ch, h] = region;
          const wl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-/.,' ";
          const reads = [
            ...await readRegion(x, y, cw, ch, h, { tessedit_pageseg_mode: '7', tessedit_char_whitelist: wl }, [1.0, 1.4], [15, 25]),
            ...await readRegion(x, y, cw, ch, h, { tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' }, [1.0, 1.4], [15, 25]),
          ];
          result.handwriting.push(...reads.map((t) => 'Date: ' + t.replace(/\s+/g, ' ')));
          // Handwritten digits are easy to misread (29 → 27), so a date is used only when 2+ reads agree.
          const tally = {};
          reads.map(handwrittenDate).filter(Boolean).forEach((d) => { tally[d] = (tally[d] || 0) + 1; });
          const top = Object.entries(tally).sort((p1, p2) => p2[1] - p1[1]);
          if (top.length && top[0][1] >= 2 && (!top[1] || top[1][1] < top[0][1])) {
            result.date = top[0][0];
            result.dateFromHandwriting = true;
          }
        }
      }

      // Pass 2c: handwritten amount in the item table (only used if it makes sense with the price,
      // e.g. 1,200 or 2,400 when the price is 1,200 — so a misread can't create a strange amount).
      if (!result.amount) {
        const top = words.find((x) => /DESCRIPTION|^Q.?TY/i.test(x.t));
        const bottom = words.find((x) => /^Received/i.test(x.t));
        if (top && bottom && bottom.y0 > top.y1) {
          label = 'Reading handwritten amount…';
          const h = top.y1 - top.y0;
          const reads = await readRegion(W * 0.45, top.y1, W * 0.55, bottom.y0 - top.y1, h * 1.3,
            { tessedit_pageseg_mode: '11', tessedit_char_whitelist: '0123456789,.' }, [1.0], [15, 25]);
          result.handwriting.push(...reads.map((t) => 'Amount: ' + t.replace(/\s+/g, ' ')));
          const nums = reads.join(' ').match(/\d{1,3}(?:[,.]\d{3})+|\d{3,6}/g) || [];
          result.amountCandidates = nums.map((n) => Number(n.replace(/[,.]/g, ''))).filter((n) => n >= 100);
        }
      }
      return result;
    } finally { clearInterval(tick); }
  }

  // Handwritten dates: "NOV. 29, 2026", "Nov 29 2026", "29 Nov 2026", "11-29-26", "11/29/2026".
  // Month words are compared by handwriting shape (so "N0U" or "MOV" still mean NOV).
  // The year is taken from the writing if sensible, otherwise the year that puts the date nearest today.
  // Only dates within ~2 months of today are accepted.
  const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  // Possible months for a handwritten month word (exact shape match first, then 1-letter-off matches).
  function monthsFromWord(wd) {
    const t = shape(wd.slice(0, 3));
    if (t.length < 3) return [];
    const exact = MONTH_NAMES.map((m, i) => (shape(m) === t ? i + 1 : 0)).filter(Boolean);
    if (exact.length) return exact;
    return MONTH_NAMES.map((m, i) => (fitDistance(shape(m), t) <= 1 ? i + 1 : 0)).filter(Boolean);
  }
  // Of the possible months, keep the ones giving a date near today; accept only if exactly one does.
  function dateFromMonthWord(wd, d, y) {
    const hits = [...new Set(monthsFromWord(wd).map((mo) => closestDate(mo, d, y)).filter(Boolean))];
    return hits.length === 1 ? hits[0] : '';
  }
  function closestDate(mo, d, yWritten) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    const now = new Date();
    const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];
    if (yWritten >= 2020 && yWritten <= 2099) years.unshift(yWritten);
    for (const y of years) {
      const dt = new Date(y, mo - 1, d);
      if (dt.getMonth() !== mo - 1) continue; // e.g. Feb 30
      if (Math.abs(dt - now) <= 62 * 86400000) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }
  function handwrittenDate(t) {
    const s = String(t).replace(/'/g, ' ');
    let m = s.match(/\b(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{2,4})/);
    if (m) {
      let y = Number(m[3].slice(0, 4)); if (y < 100) y += 2000;
      return closestDate(+m[1], +m[2], y) || closestDate(+m[2], +m[1], y);
    }
    // month word then day (then maybe year)
    const fixDigits = (v) => v.replace(/[Oo]/g, '0').replace(/[lI]/g, '1').replace(/S/g, '5');
    for (const mm of s.matchAll(/([A-Za-z][A-Za-z0-9]{2,})[\s.,]*([0-9OolIS]{1,2})(?![0-9])[\s.,]*(\d{2,5})?/g)) {
      if (/^dat/i.test(mm[1])) continue; // the printed "Date:" label
      const d = dateFromMonthWord(mm[1].replace(/[0-9]/g, (c) => ({ 0: 'O', 1: 'I', 5: 'S' }[c] || c)), Number(fixDigits(mm[2])), Number((mm[3] || '').slice(0, 4)));
      if (d) return d;
    }
    // day then month word
    m = s.match(/\b(\d{1,2})[\s.,]+([A-Za-z]{3,})/);
    if (m) return dateFromMonthWord(m[2], +m[1], 0);
    return '';
  }

  // Start loading the engine in the background so the first photo reads faster.
  function warmUp() { worker().catch(() => {}); }

  return { read, warmUp, parse, handwritingScore, pickByHandwriting };
})();
