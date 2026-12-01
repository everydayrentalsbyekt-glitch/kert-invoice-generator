/* KERT Invoice Generator — PDF builder.
 * Page 1..n: the invoice, laid out like the KERT Excel template (US Letter).
 * Following pages: photos of the delivery receipts (2 per page), if requested.
 */
const InvoicePDF = (() => {
  const PAGE_W = 816;   // US Letter at 96 dpi (8.5in)
  const PAGE_H = 1056;  // 11in
  const ROWS_PER_PAGE = 23;
  const MIN_ROWS = 10;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function fmtRowDate(iso) { // 11/05/2026
    const [y, m, d] = iso.split('-');
    return `${m}/${d}/${y}`;
  }
  function fmtInvDate(iso) { // 12/1/26
    const [y, m, d] = iso.split('-');
    return `${+m}/${+d}/${y.slice(2)}`;
  }
  function monthName(month) { // '2026-11' -> 'November 2026'
    const [y, m] = month.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
  }
  function fileName(client, month) {
    const safe = client.name.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim();
    return `${safe} - ${monthName(month)}.pdf`;
  }

  const CSS = `
    .inv{width:${PAGE_W}px;height:${PAGE_H}px;background:#fff;color:#111;position:relative;
      font-family:"Segoe UI",Helvetica,Arial,sans-serif;box-sizing:border-box;padding:0 71px;}
    .inv *{box-sizing:border-box;}
    .inv .title{position:absolute;left:75px;top:82px;font-size:24px;letter-spacing:.1px;}
    .inv .word{position:absolute;right:76px;top:70px;font-size:34px;font-weight:700;color:#8496d0;letter-spacing:.5px;}
    .inv .addr{position:absolute;left:75px;top:138px;font-size:13px;line-height:21px;}
    .inv .datelbl{position:absolute;left:475px;top:138px;font-size:13px;font-weight:700;line-height:21px;}
    .inv .datebox{position:absolute;left:618px;width:127px;top:138px;height:21px;background:#e3e7f4;
      font-size:13px;line-height:21px;text-align:center;}
    .inv .page{position:absolute;right:76px;top:170px;font-size:11px;color:#666;}
    .inv .billto{position:absolute;left:71px;top:243px;width:256px;height:22px;background:#3d4f8a;color:#fff;
      font-size:13.5px;font-weight:700;line-height:22px;padding-left:4px;}
    .inv .cname{position:absolute;left:75px;top:268px;font-size:20px;}
    .inv .caddr{position:absolute;left:75px;top:298px;font-size:12.5px;}
    .inv table{position:absolute;left:71px;top:337px;width:674px;border-collapse:collapse;table-layout:fixed;font-size:13px;}
    .inv th{background:#3d4f8a;color:#fff;font-weight:700;height:22px;padding:0;font-size:13.5px;}
    .inv td{height:21px;padding:0 4px;text-align:center;border-left:1px solid #111;white-space:nowrap;overflow:hidden;}
    .inv td:first-child{border-left:1px solid #bbb;}
    .inv td:last-child{text-align:right;border-right:1px solid #111;}
    .inv tbody tr:nth-child(odd) td{background:#f2f2f2;}
    .inv tbody tr:last-child td{border-bottom:1px solid #111;}
    .inv tfoot td{background:#fff;border:0;font-weight:700;font-size:13.5px;}
    .inv tfoot td.lbl{border:1px solid #111;text-align:left;}
    .inv tfoot td.val{border:1px solid #111;background:#e3e7f4;text-align:right;}
    .inv tfoot td.blank{border-left:1px solid #111;}
    .inv .foot{position:absolute;left:0;right:0;text-align:center;font-size:13px;line-height:21px;}
    .inv .cont{text-align:right;font-size:12px;color:#666;padding-top:6px;}
  `;

  function pageHTML({ settings, client, invoiceDate, rows, pageNo, pageCount, isLast, total }) {
    const cur = settings.currency || '';
    const pad = isLast ? Math.min(ROWS_PER_PAGE, Math.max(MIN_ROWS, rows.length + 3)) : rows.length;
    const body = [];
    for (let i = 0; i < pad; i++) {
      const r = rows[i];
      body.push(r
        ? `<tr><td>${fmtRowDate(r.date)}</td><td>${esc(r.qty)}</td><td>${esc(r.description)}</td><td>${esc(r.drNo)}</td><td>${money(r.qty * r.unitPrice)}</td></tr>`
        : '<tr><td></td><td></td><td></td><td></td><td></td></tr>');
    }
    const tableTop = 337;
    const tableH = 22 + pad * 21 + 23;
    const footTop = tableTop + tableH + 48;
    const footer = isLast
      ? `<tfoot><tr><td class="blank" colspan="3"></td><td class="lbl">TOTAL Amount:</td><td class="val">${esc(cur)}${money(total)}</td></tr></tfoot>`
      : `<tfoot><tr><td colspan="5" class="cont">Continued on next page…</td></tr></tfoot>`;
    const contact = [settings.contactName, settings.contactPhone].filter(Boolean).join(', ');
    return `
      <div class="inv">
        <div class="title">${esc(settings.businessName)}</div>
        <div class="word">INVOICE</div>
        <div class="addr">${esc(settings.address1)}<br>${esc(settings.address2)}<br>${settings.phone ? 'Phone: ' + esc(settings.phone) : ''}</div>
        <div class="datelbl">DATE:</div>
        <div class="datebox">${fmtInvDate(invoiceDate)}</div>
        ${pageCount > 1 ? `<div class="page">Page ${pageNo} of ${pageCount}</div>` : ''}
        <div class="billto">BILL TO</div>
        <div class="cname">${esc(client.name)}</div>
        <div class="caddr">${esc(client.address)}</div>
        <table>
          <colgroup><col style="width:136px"><col style="width:103px"><col style="width:135px"><col style="width:138px"><col style="width:162px"></colgroup>
          <thead><tr><th>Dates</th><th>Qty</th><th>Description</th><th>DR No.</th><th>AMOUNT</th></tr></thead>
          <tbody>${body.join('')}</tbody>
          ${footer}
        </table>
        ${isLast && contact ? `<div class="foot" style="top:${footTop}px">If you have any questions about this invoice, please contact<br>${esc(contact)}</div>` : ''}
      </div>`;
  }

  async function renderPage(html) {
    const stage = document.getElementById('pdfStage');
    stage.innerHTML = `<style>${CSS}</style>${html}`;
    const el = stage.querySelector('.inv');
    const canvas = await html2canvas(el, {
      scale: 2.5, backgroundColor: '#ffffff', logging: false,
      width: PAGE_W, height: PAGE_H, windowWidth: PAGE_W,
    });
    stage.innerHTML = '';
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  function imgSize(src) {
    return new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve({ w: i.naturalWidth, h: i.naturalHeight });
      i.onerror = reject;
      i.src = src;
    });
  }

  /**
   * @returns {Promise<{blob: Blob, filename: string, previews: string[], photoCount: number}>}
   */
  async function build({ settings, client, month, invoiceDate, deliveries, includePhotos, getPhoto }) {
    const rows = [...deliveries].sort((a, b) =>
      a.date.localeCompare(b.date) || String(a.drNo).localeCompare(String(b.drNo), undefined, { numeric: true }));
    const total = rows.reduce((s, r) => s + r.qty * r.unitPrice, 0);

    const chunks = [];
    for (let i = 0; i < rows.length; i += ROWS_PER_PAGE) chunks.push(rows.slice(i, i + ROWS_PER_PAGE));
    if (!chunks.length) chunks.push([]);

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'letter', compress: true });
    doc.setProperties({ title: fileName(client, month).replace(/\.pdf$/, ''), creator: 'KERT Invoice Generator' });
    const W = doc.internal.pageSize.getWidth();   // 612
    const H = doc.internal.pageSize.getHeight();  // 792
    const previews = [];

    for (let p = 0; p < chunks.length; p++) {
      const img = await renderPage(pageHTML({
        settings, client, invoiceDate, rows: chunks[p], total,
        pageNo: p + 1, pageCount: chunks.length, isLast: p === chunks.length - 1,
      }));
      if (p > 0) doc.addPage();
      doc.addImage(img, 'JPEG', 0, 0, W, H);
      previews.push(img);
    }

    let photoCount = 0;
    if (includePhotos) {
      const withPhotos = rows.filter((r) => r.hasPhoto);
      const perPage = 2;
      const margin = 36;
      const headerH = 34;
      const slotH = (H - margin * 2 - headerH) / perPage;
      for (let i = 0; i < withPhotos.length; i++) {
        const r = withPhotos[i];
        const blob = await getPhoto(r.id);
        if (!blob) continue;
        if (photoCount % perPage === 0) {
          doc.addPage();
          doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(61, 79, 138);
          doc.text(`Delivery Receipts - ${client.name} - ${monthName(month)}`, margin, margin + 12);
          doc.setDrawColor(61, 79, 138); doc.setLineWidth(1);
          doc.line(margin, margin + 20, W - margin, margin + 20);
        }
        const slot = photoCount % perPage;
        const top = margin + headerH + slot * slotH;
        const src = await blobToDataURL(blob);
        const { w, h } = await imgSize(src);
        const boxW = W - margin * 2, boxH = slotH - 30;
        const scale = Math.min(boxW / w, boxH / h);
        const dw = w * scale, dh = h * scale;
        doc.addImage(src, 'JPEG', margin + (boxW - dw) / 2, top + 4, dw, dh);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(40, 40, 40);
        const caption = `${fmtRowDate(r.date)}   |   DR No. ${r.drNo || '-'}   |   Qty ${r.qty}   |   ${r.description}`;
        doc.text(caption, W / 2, top + 4 + dh + 16, { align: 'center' });
        photoCount++;
      }
    }

    return { blob: doc.output('blob'), filename: fileName(client, month), previews, photoCount, total };
  }

  return { build, fileName, monthName, money, fmtRowDate };
})();
