/* KERT Invoice Generator — app logic */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const DEFAULT_SETTINGS = {
    businessName: 'KERT Water Supply Delivery Services',
    address1: '68 Montenegro St. Brgy. Pajo,',
    address2: 'Alfonso, Cavite 4123',
    phone: '0927 815 9275',
    contactName: 'Krister Tenorio',
    contactPhone: '0927 815 9275',
    currency: '₱',
    defaultPrice: 1200,
    defaultDescription: 'Potable Water',
  };
  const SEED_CLIENTS = [
    { name: 'Maharlika Events', address: 'Tagaytay City' },
    { name: 'Maharlika Hotel', address: 'Tagaytay City' },
    { name: "Neri's L&J", address: '' },
    { name: 'Savanna Farm', address: 'Sikat, Cavite' },
  ];

  // ---------- helpers ----------
  const pad2 = (n) => String(n).padStart(2, '0');
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  const monthOf = (iso) => iso.slice(0, 7);
  const shiftMonth = (month, step) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + step, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  };
  const money = InvoicePDF.money;
  const ICONS = {
    truck: '<svg viewBox="0 0 24 24"><path d="M2.5 6.5h11v9h-11zM13.5 9.5h4l3 3v3h-7z"/><circle cx="6.5" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></svg>',
    noPhoto: '<svg viewBox="0 0 24 24"><path d="M3 8.5h2.2l1.6-2.6h4.4l1.6 2.6H21v10.5H3z"/><path d="M4 4l16 16"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M4 20h16"/></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M12 15V3M7 8l5-5 5 5M5 12v8h14v-8"/></svg>',
    warn: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/></svg>',
    invoice: '<svg viewBox="0 0 24 24"><path d="M6 2.8h9l4 4v14.4H6z"/><path d="M14.5 2.8v4.5H19M9 12h7M9 15.5h7M9 8.5h3"/></svg>',
    users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3.3"/><path d="M2.8 19.5c.6-3.3 3.1-5.2 6.2-5.2s5.6 1.9 6.2 5.2"/></svg>',
  };
  const initials = (name) => {
    const w = String(name).replace(/[’']/g, '').split(/[^A-Za-z0-9&]+/).filter(Boolean);
    return ((w[0] || '?')[0] + (w[1] ? w[1][0] : (w[0] || '')[1] || '')).toUpperCase();
  };
  // each client gets its own colour (by position in the client list, so neighbours never share one)
  const avatar = (name) => {
    const sorted = state.clients.map((c) => c.name).sort((x, y) => x.localeCompare(y));
    let i = sorted.indexOf(name);
    if (i < 0) { i = 0; for (const ch of String(name)) i = (i * 31 + ch.charCodeAt(0)) >>> 0; }
    return `<span class="avatar av-${i % 6}">${esc(initials(name))}</span>`;
  };
  const cur = () => state.settings.currency || '';
  const priceFor = (client) => (client && client.unitPrice != null && client.unitPrice !== '' ? Number(client.unitPrice) : Number(state.settings.defaultPrice || 0));

  function toast(msg, ms = 2500) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), ms);
  }
  function busy(on, text = 'Working…') {
    $('#busyText').textContent = text;
    $('#busy').hidden = !on;
  }

  // ---------- state ----------
  const now = new Date();
  const state = {
    settings: { ...DEFAULT_SETTINGS },
    clients: [],
    delMonth: monthOf(todayISO()),
    // In the first 10 days of a month you are usually billing the month that just ended.
    invMonth: now.getDate() <= 10 ? shiftMonth(monthOf(todayISO()), -1) : monthOf(todayISO()),
    clientFilter: '',
    lastClientId: localStorage.getItem('kert:lastClient') || '',
  };

  async function loadSettings() {
    const saved = await DB.get('settings', 'main');
    state.settings = { ...DEFAULT_SETTINGS, ...(saved || {}) };
    $('#bizName').textContent = state.settings.businessName;
  }
  async function loadClients() {
    state.clients = (await DB.all('clients')).sort((a, b) => a.name.localeCompare(b.name));
  }
  const clientById = (id) => state.clients.find((c) => c.id === id);

  async function firstRun() {
    if (await DB.get('settings', 'seeded')) return;
    for (const c of SEED_CLIENTS) await DB.put('clients', { id: DB.uid(), ...c, unitPrice: '' });
    await DB.put('settings', true, 'seeded');
  }

  // ---------- image processing ----------
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image')); };
      img.src = url;
    });
  }
  function drawScaled(img, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  async function processPhoto(file) {
    const img = await loadImage(file);
    const big = drawScaled(img, 1600);
    const blob = await new Promise((r) => big.toBlob(r, 'image/jpeg', 0.8));
    const thumb = drawScaled(img, 200).toDataURL('image/jpeg', 0.7);
    return { blob, thumb };
  }

  // ---------- tabs ----------
  function showTab(name) {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${name}`));
    $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    window.scrollTo(0, 0);
    render(name);
  }
  function currentTab() { return $('.tabbar button.active').dataset.tab; }
  async function render(name = currentTab()) {
    if (name === 'deliveries') return renderDeliveries();
    if (name === 'invoices') return renderInvoices();
    if (name === 'clients') return renderClients();
    if (name === 'settings') return renderSettings();
  }

  // ---------- deliveries ----------
  async function renderDeliveries() {
    $('#tab-deliveries .month-label').textContent = InvoicePDF.monthName(state.delMonth);

    const sel = $('#delClientFilter');
    sel.innerHTML = '<option value="">All clients</option>' +
      state.clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    sel.value = state.clientFilter;

    let list = await DB.byMonth(state.delMonth);
    if (state.clientFilter) list = list.filter((d) => d.clientId === state.clientFilter);
    list.sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt - a.createdAt));

    const total = list.reduce((s, d) => s + d.qty * d.unitPrice, 0);
    const units = list.reduce((s, d) => s + d.qty, 0);
    const missing = list.filter((d) => !d.hasPhoto).length;
    $('#delSummary').innerHTML = `
      <div class="big-total"><div class="k">Delivered this month</div><div class="v">${esc(cur())}${money(total)}</div></div>
      <div class="stat-row">
        <span class="stat-chip"><b>${list.length}</b> deliveries</span>
        <span class="stat-chip"><b>${units}</b> units</span>
        ${list.length ? (missing
          ? `<span class="stat-chip warn"><b>${missing}</b> without photo</span>`
          : '<span class="stat-chip good">All photos ✓</span>') : ''}
      </div>`;

    if (!list.length) {
      $('#delList').innerHTML = `<div class="empty-state">
        <div class="ico">${ICONS.truck}</div>
        <strong>No deliveries for ${InvoicePDF.monthName(state.delMonth)} yet</strong><br>
        After each delivery, tap <strong>Add delivery</strong> and take a photo of the signed DR.</div>`;
      return;
    }

    const groups = new Map();
    for (const d of list) {
      if (!groups.has(d.clientId)) groups.set(d.clientId, []);
      groups.get(d.clientId).push(d);
    }
    const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    $('#delList').innerHTML = [...groups.entries()].map(([cid, items]) => {
      const c = clientById(cid);
      const name = c ? c.name : 'Deleted client';
      const sub = items.reduce((s, d) => s + d.qty * d.unitPrice, 0);
      return `<div class="group">
        <div class="group-head">
          ${avatar(name)}
          <div class="name">${esc(name)}<small>${items.length} deliver${items.length > 1 ? 'ies' : 'y'}</small></div>
          <span class="tot">${esc(cur())}${money(sub)}</span>
        </div>
        ${items.map((d) => `
          <button class="del-item" data-edit="${d.id}">
            <div class="date-tile"><div class="d">${+d.date.slice(8, 10)}</div><div class="m">${MON[+d.date.slice(5, 7) - 1]}</div></div>
            <div class="del-main">
              <div class="l1">DR ${esc(d.drNo || '—')}</div>
              <div class="l2">${esc(d.qty)} × ${esc(d.description)} @ ${money(d.unitPrice)}</div>
            </div>
            <div class="del-amt">${money(d.qty * d.unitPrice)}</div>
            ${d.thumb ? `<img class="thumb" src="${d.thumb}" alt="Receipt photo">` : `<div class="thumb" title="No photo">${ICONS.noPhoto}</div>`}
          </button>`).join('')}
      </div>`;
    }).join('');
  }

  // delivery dialog
  const dlg = $('#deliveryDialog');
  const form = $('#deliveryForm');
  let editing = null;        // delivery being edited (or null)
  let pendingPhoto = null;   // {blob, thumb} picked in this dialog session

  function updateAmount() {
    const q = Number(form.qty.value || 0), p = Number(form.unitPrice.value || 0);
    $('#deliveryAmount').textContent = `${cur()}${money(q * p)}`;
  }

  async function checkDR() {
    const dr = form.drNo.value.trim();
    const w = $('#drWarning');
    if (!dr) { w.hidden = true; return; }
    const all = await DB.all('deliveries');
    const dup = all.find((d) => String(d.drNo).trim() === dr && (!editing || d.id !== editing.id));
    if (dup) {
      const c = clientById(dup.clientId);
      w.textContent = `⚠ DR No. ${dr} is already saved (${c ? c.name : 'client'}, ${InvoicePDF.fmtRowDate(dup.date)}).`;
      w.hidden = false;
    } else w.hidden = true;
  }

  async function openDelivery(id) {
    if (!state.clients.length) { toast('Add a client first'); showTab('clients'); return; }
    editing = id ? await DB.get('deliveries', id) : null;
    pendingPhoto = null;
    form.reset();
    touched.clear();
    ocrToken++;
    ocrStatus('');
    $$('.autofilled, .needs-pick', form).forEach((el) => el.classList.remove('autofilled', 'needs-pick'));
    if (typeof ReceiptOCR !== 'undefined') ReceiptOCR.warmUp();
    form.clientId.innerHTML = state.clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');

    if (editing) {
      $('#deliveryDialogTitle').textContent = 'Edit delivery';
      form.clientId.value = editing.clientId;
      form.date.value = editing.date;
      form.drNo.value = editing.drNo || '';
      form.qty.value = editing.qty;
      form.unitPrice.value = editing.unitPrice;
      form.description.value = editing.description;
      $('#deleteDeliveryBtn').hidden = false;
      const photo = editing.hasPhoto ? await DB.get('photos', editing.id) : null;
      setPreview(photo && photo.blob ? URL.createObjectURL(photo.blob) : null);
    } else {
      $('#deliveryDialogTitle').textContent = 'Add delivery';
      const cid = state.clientFilter || (clientById(state.lastClientId) ? state.lastClientId : state.clients[0].id);
      form.clientId.value = cid;
      // default date: today if viewing the current month, otherwise the 1st of the viewed month
      form.date.value = monthOf(todayISO()) === state.delMonth ? todayISO() : `${state.delMonth}-01`;
      form.qty.value = 1;
      form.unitPrice.value = priceFor(clientById(cid));
      form.description.value = state.settings.defaultDescription;
      $('#deleteDeliveryBtn').hidden = true;
      setPreview(null);
    }
    $('#drWarning').hidden = true;
    updateAmount();
    syncChips();
    dlg.showModal();
  }

  function setPreview(url) {
    const p = $('#photoPreview');
    if (url) { p.classList.remove('empty'); p.innerHTML = `<img src="${url}" alt="Receipt photo">`; }
    else { p.classList.add('empty'); p.textContent = 'Take a photo of the signed DR — the app will read the details for you'; }
  }

  async function onPhotoPicked(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      busy(true, 'Processing photo…');
      pendingPhoto = await processPhoto(file);
      setPreview(URL.createObjectURL(pendingPhoto.blob));
    } catch (err) {
      toast(err.message || 'Could not use that photo');
      return;
    } finally { busy(false); }
    autoFillFromPhoto(file);
  }

  function syncChips() {
    const v = form.clientId.value;
    const needs = form.clientId.classList.contains('needs-pick');
    const box = $('#clientChips');
    box.classList.toggle('needs-pick', needs);
    box.innerHTML = state.clients.map((c) =>
      `<button type="button" class="chip ${c.id === v ? 'on' : ''} ${c.id === v && form.clientId.classList.contains('autofilled') ? 'auto' : ''}" data-cid="${c.id}">${esc(c.name)}</button>`).join('');
  }

  // ---------- read details from the photo (on-device OCR) ----------
  let ocrToken = 0;
  const touched = new Set();   // fields the user typed in since the dialog opened — never overwrite those

  function ocrStatus(html, kind = '') {
    const el = $('#ocrStatus');
    el.className = 'ocr-status ' + kind;
    el.innerHTML = html;
    el.hidden = !html;
  }
  function markFilled(name) {
    const el = form[name];
    el.classList.add('autofilled');
  }

  async function autoFillFromPhoto(blob) {
    if (typeof ReceiptOCR === 'undefined') return;
    const token = ++ocrToken;
    ocrStatus('<span class="mini-spin"></span> <span id="ocrLabel">Reading details from photo…</span> <span id="ocrPct"></span>');
    let r;
    try {
      r = await ReceiptOCR.read(blob, state.clients, (p, label) => {
        const pct = $('#ocrPct'); if (pct) pct.textContent = Math.round(p * 100) + '%';
        const lb = $('#ocrLabel'); if (lb && label) lb.textContent = label;
      });
    } catch (err) {
      console.error(err);
      if (token === ocrToken) ocrStatus('Could not read the photo. Please type the details.', 'bad');
      return;
    }
    if (token !== ocrToken || !dlg.open) return; // dialog closed or another photo picked

    const filled = [];
    const set = (name, value, label) => {
      if (touched.has(name) || value === '' || value == null) return;
      form[name].value = value; markFilled(name);
      if (label && !filled.includes(label)) filled.push(label);
    };

    if (r.client) {
      set('clientId', r.client.id, 'Client');
      if (!touched.has('unitPrice') && !editing) form.unitPrice.value = priceFor(r.client);
    } else if (!touched.has('clientId') && !editing) {
      // Don't silently keep the last-used client — make the user pick.
      if (!form.clientId.querySelector('option[value=""]')) {
        form.clientId.insertAdjacentHTML('afterbegin', '<option value="">— Choose client —</option>');
      }
      form.clientId.value = '';
      form.clientId.classList.add('needs-pick');
    }
    set('date', r.date, 'Date');
    if (!r.date && !touched.has('date') && !editing) {
      // Don't silently use today's date — ask for it.
      form.date.value = '';
      form.date.classList.add('needs-pick');
    }
    set('drNo', r.drNo, 'DR No.');

    const price = Number(form.unitPrice.value) || 0;
    // Handwritten amount: only trust a number that is a whole number of units at this client's price.
    if (!r.amount && r.amountCandidates && price > 0) {
      const ok = r.amountCandidates.filter((n) => n % price === 0 && n / price >= 1 && n / price <= 20);
      if (ok.length) {
        const tally = {}; ok.forEach((n) => { tally[n] = (tally[n] || 0) + 1; });
        r.amount = Number(Object.entries(tally).sort((x, y) => y[1] - x[1] || y[0] - x[0])[0][0]);
      }
    }
    if (r.amount) {
      if (price > 0 && r.amount % price === 0 && r.amount / price >= 1 && r.amount / price <= 200) {
        set('qty', r.amount / price, 'Amount');
      } else if (r.qty && r.qty > 0) {
        set('qty', r.qty, 'Qty');
        set('unitPrice', +(r.amount / r.qty).toFixed(2), 'Amount');
      } else {
        set('qty', 1);
        set('unitPrice', r.amount, 'Amount');
      }
    } else if (r.qty) {
      set('qty', r.qty, 'Qty');
    }
    updateAmount();
    checkDR();
    syncChips();

    const missing = ['Client', 'Amount', 'DR No.', 'Date'].filter((f) => !filled.includes(f) && !(f === 'Amount' && filled.includes('Qty')));
    const raw = `<details class="ocr-raw"><summary>What the phone read</summary><pre>${esc(r.text.trim() || '(nothing)')}${r.handwriting && r.handwriting.length ? '\n\n— Handwriting attempts —\n' + esc(r.handwriting.join('\n')) : ''}</pre></details>`;
    if (filled.length) {
      ocrStatus(`✓ Filled from photo: <strong>${filled.join(', ')}</strong>${filled[filled.length - 1].endsWith('.') ? '' : '.'}${r.clientFromHandwriting || r.dateFromHandwriting ? ' Read from handwriting — please double-check.' : ' Please check before saving.'}` +
        (missing.length ? `<br>Not found: <strong>${missing.join(', ')}</strong>${missing.includes('Client') ? ' — please tap the client' : ''}${missing.includes('Date') ? (missing.includes('Client') ? ' and enter the date.' : ' — please enter the date.') : (missing.includes('Client') ? '.' : '.')}` : '') + raw, 'ok');
    } else {
      ocrStatus('Couldn’t read the details from this photo (handwriting is hard to read). Please type them.' + raw, 'bad');
    }
  }

  async function saveDelivery(ev) {
    ev.preventDefault();
    if (!form.clientId.value) { form.clientId.classList.add('needs-pick'); syncChips(); toast('Please tap the client first'); return; }
    if (!form.date.value) { form.date.classList.add('needs-pick'); form.date.focus(); toast('Please enter the delivery date'); return; }
    const id = editing ? editing.id : DB.uid();
    const date = form.date.value;
    const rec = {
      ...(editing || {}),
      id,
      clientId: form.clientId.value,
      date,
      month: monthOf(date),
      drNo: form.drNo.value.trim(),
      qty: Number(form.qty.value),
      unitPrice: Number(form.unitPrice.value),
      description: form.description.value.trim(),
      createdAt: editing ? editing.createdAt : Date.now(),
    };
    if (pendingPhoto) {
      await DB.put('photos', { id, blob: pendingPhoto.blob });
      rec.thumb = pendingPhoto.thumb; rec.hasPhoto = true;
    } else if (!editing) { rec.thumb = ''; rec.hasPhoto = false; }
    await DB.put('deliveries', rec);

    state.lastClientId = rec.clientId;
    localStorage.setItem('kert:lastClient', rec.clientId);
    dlg.close();
    if (rec.month !== state.delMonth) { state.delMonth = rec.month; }
    toast(editing ? 'Delivery updated' : (rec.hasPhoto ? 'Delivery saved with photo ✓' : 'Delivery saved (no photo)'));
    renderDeliveries();
  }

  async function deleteDelivery() {
    if (!editing || !confirm('Delete this delivery and its photo?')) return;
    await DB.del('deliveries', editing.id);
    await DB.del('photos', editing.id);
    dlg.close();
    toast('Delivery deleted');
    render();
  }

  // ---------- invoices ----------
  const invStatusKey = (cid, month) => `${cid}|${month}`;

  async function renderInvoices() {
    $('#tab-invoices .month-label').textContent = InvoicePDF.monthName(state.invMonth);
    if (!$('#invDate').value) $('#invDate').value = todayISO();

    const list = await DB.byMonth(state.invMonth);
    const invRecs = await DB.all('invoices');
    const groups = new Map();
    for (const d of list) {
      if (!groups.has(d.clientId)) groups.set(d.clientId, []);
      groups.get(d.clientId).push(d);
    }
    const entries = [...groups.entries()]
      .map(([cid, items]) => ({ client: clientById(cid), items }))
      .filter((e) => e.client)
      .sort((a, b) => a.client.name.localeCompare(b.client.name));

    $('#downloadAllBtn').hidden = entries.length < 2;

    // billing summary in the header
    const statusOf = (cid) => { const r = invRecs.find((x) => x.id === invStatusKey(cid, state.invMonth)); return r ? r.status : 'unpaid'; };
    const sumBy = (st) => entries.filter((e) => statusOf(e.client.id) === st)
      .reduce((s, e) => s + e.items.reduce((t, d) => t + d.qty * d.unitPrice, 0), 0);
    const grand = entries.reduce((s, e) => s + e.items.reduce((t, d) => t + d.qty * d.unitPrice, 0), 0);
    const nPaid = entries.filter((e) => statusOf(e.client.id) === 'paid').length;
    $('#invSummary').innerHTML = `
      <div class="big-total"><div class="k">To bill for ${InvoicePDF.monthName(state.invMonth)}</div><div class="v">${esc(cur())}${money(grand)}</div></div>
      <div class="stat-row">
        <span class="stat-chip"><b>${entries.length}</b> invoice${entries.length === 1 ? '' : 's'}</span>
        ${entries.length ? `<span class="stat-chip ${nPaid === entries.length ? 'good' : ''}"><b>${nPaid}/${entries.length}</b> paid</span>` : ''}
        ${sumBy('unpaid') + sumBy('sent') > 0 ? `<span class="stat-chip warn">Unpaid <b>${esc(cur())}${money(sumBy('unpaid') + sumBy('sent'))}</b></span>` : ''}
      </div>`;

    if (!entries.length) {
      $('#invList').innerHTML = `<div class="empty-state">
        <div class="ico">${ICONS.invoice}</div>
        <strong>No deliveries in ${InvoicePDF.monthName(state.invMonth)}</strong><br>
        Use the arrows above to pick the month you want to bill.</div>`;
      return;
    }

    $('#invList').innerHTML = entries.map(({ client, items }) => {
      const total = items.reduce((s, d) => s + d.qty * d.unitPrice, 0);
      const qty = items.reduce((s, d) => s + d.qty, 0);
      const noPhoto = items.filter((d) => !d.hasPhoto).length;
      const rec = invRecs.find((r) => r.id === invStatusKey(client.id, state.invMonth));
      const status = rec ? rec.status : 'unpaid';
      const gen = rec && rec.generatedAt ? `Last generated ${new Date(rec.generatedAt).toLocaleString()}` : 'Not generated yet';
      return `<div class="inv-card st-${status}" data-client="${client.id}">
        <div class="inv-top">
          <div class="who">
            ${avatar(client.name)}
            <div>
              <h3>${esc(client.name)}</h3>
              <div class="sub">${items.length} deliver${items.length > 1 ? 'ies' : 'y'} · ${qty} unit${qty > 1 ? 's' : ''}</div>
            </div>
          </div>
          <div class="inv-total">${esc(cur())}${money(total)}</div>
        </div>
        ${noPhoto ? `<div class="inv-warn">${ICONS.warn} ${noPhoto} deliver${noPhoto > 1 ? 'ies have' : 'y has'} no photo</div>` : ''}
        <div class="inv-actions">
          <button class="btn secondary small" data-act="preview">${ICONS.eye}Preview</button>
          <button class="btn small" data-act="download">${ICONS.download}Download PDF</button>
          ${navigator.share ? `<button class="btn secondary small" data-act="share">${ICONS.share}Share</button>` : ''}
        </div>
        <div class="status-row">
          <span class="lbl">Status</span>
          ${['unpaid', 'sent', 'paid'].map((s) => `<button class="pill s-${s} ${status === s ? 'on' : ''}" data-status="${s}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}
        </div>
        <div class="gen-note">${gen}</div>
      </div>`;
    }).join('');
  }

  async function buildInvoice(clientId) {
    const client = clientById(clientId);
    const deliveries = (await DB.byMonth(state.invMonth)).filter((d) => d.clientId === clientId);
    const result = await InvoicePDF.build({
      settings: state.settings,
      client,
      month: state.invMonth,
      invoiceDate: $('#invDate').value || todayISO(),
      deliveries,
      includePhotos: $('#invPhotos').checked,
      getPhoto: async (id) => { const p = await DB.get('photos', id); return p && p.blob; },
    });
    const key = invStatusKey(clientId, state.invMonth);
    const prev = await DB.get('invoices', key);
    await DB.put('invoices', {
      id: key, clientId, month: state.invMonth,
      status: prev ? prev.status : 'unpaid',
      total: result.total, generatedAt: Date.now(),
    });
    return result;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function invoiceAction(clientId, act) {
    try {
      busy(true, 'Creating invoice PDF…');
      const r = await buildInvoice(clientId);
      busy(false);
      if (act === 'download') {
        downloadBlob(r.blob, r.filename);
        toast(`Saved “${r.filename}”`);
      } else if (act === 'share') {
        const file = new File([r.blob], r.filename, { type: 'application/pdf' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: r.filename.replace(/\.pdf$/, '') });
        } else {
          downloadBlob(r.blob, r.filename);
          toast('Sharing files is not supported here — downloaded instead');
        }
      } else if (act === 'preview') {
        showPreview(r, clientId);
      }
      renderInvoices();
    } catch (err) {
      busy(false);
      if (err && err.name === 'AbortError') return; // share sheet cancelled
      console.error(err);
      toast('Could not create the PDF: ' + (err.message || err));
    }
  }

  function showPreview(r, clientId) {
    const body = $('#viewerBody');
    body.innerHTML = `
      <div class="preview-pages">
        ${r.previews.map((src) => `<img src="${src}" alt="Invoice page">`).join('')}
        ${r.photoCount ? `<p style="color:#fff;text-align:center;margin:4px 0">+ ${r.photoCount} receipt photo${r.photoCount > 1 ? 's' : ''} on the following page(s)</p>` : ''}
      </div>
      <div class="preview-bar">
        <button class="btn" id="pvDownload">${ICONS.download}Download PDF</button>
        ${navigator.share ? `<button class="btn secondary" id="pvShare">${ICONS.share}Share</button>` : ''}
      </div>`;
    $('#pvDownload').onclick = () => { downloadBlob(r.blob, r.filename); toast(`Saved “${r.filename}”`); };
    const sh = $('#pvShare');
    if (sh) sh.onclick = () => { $('#viewerDialog').close(); invoiceAction(clientId, 'share'); };
    $('#viewerDialog').showModal();
  }

  async function setStatus(clientId, status) {
    const key = invStatusKey(clientId, state.invMonth);
    const prev = (await DB.get('invoices', key)) || { id: key, clientId, month: state.invMonth };
    await DB.put('invoices', { ...prev, status });
    renderInvoices();
  }

  async function downloadAll() {
    const ids = $$('#invList .inv-card').map((c) => c.dataset.client);
    try {
      for (let i = 0; i < ids.length; i++) {
        busy(true, `Creating invoice ${i + 1} of ${ids.length}…`);
        const r = await buildInvoice(ids[i]);
        downloadBlob(r.blob, r.filename);
        await new Promise((res) => setTimeout(res, 700));
      }
      toast(`${ids.length} invoices downloaded`);
    } catch (err) {
      toast('Stopped: ' + (err.message || err));
    } finally { busy(false); renderInvoices(); }
  }

  // ---------- clients ----------
  async function renderClients() {
    if (!state.clients.length) {
      $('#clientList').innerHTML = '<div class="empty-state">No clients yet.</div>';
      return;
    }
    $('#clientList').innerHTML = state.clients.map((c) => `
      <button class="client-item" data-client="${c.id}">
        ${avatar(c.name)}
        <div class="info"><div class="n">${esc(c.name)}</div><div class="a">${esc(c.address || 'No address yet')}</div></div>
        <span class="price">${esc(cur())}${money(priceFor(c))}/unit</span>
      </button>`).join('');
  }

  const cdlg = $('#clientDialog');
  const cform = $('#clientForm');
  let editingClient = null;

  function openClient(id) {
    editingClient = id ? clientById(id) : null;
    cform.reset();
    $('#clientDialogTitle').textContent = editingClient ? 'Edit client' : 'Add client';
    cform.unitPrice.placeholder = `Default: ${money(state.settings.defaultPrice)}`;
    if (editingClient) {
      cform.name.value = editingClient.name;
      cform.address.value = editingClient.address || '';
      cform.unitPrice.value = editingClient.unitPrice ?? '';
    }
    $('#deleteClientBtn').hidden = !editingClient;
    cdlg.showModal();
  }

  async function saveClient(ev) {
    ev.preventDefault();
    const rec = {
      id: editingClient ? editingClient.id : DB.uid(),
      name: cform.name.value.trim(),
      address: cform.address.value.trim(),
      unitPrice: cform.unitPrice.value === '' ? '' : Number(cform.unitPrice.value),
    };
    await DB.put('clients', rec);
    await loadClients();
    cdlg.close();
    toast('Client saved');
    renderClients();
  }

  async function deleteClient() {
    if (!editingClient) return;
    const used = (await DB.all('deliveries')).some((d) => d.clientId === editingClient.id);
    if (used) { alert('This client has saved deliveries. Delete or move those deliveries first.'); return; }
    if (!confirm(`Delete ${editingClient.name}?`)) return;
    await DB.del('clients', editingClient.id);
    await loadClients();
    cdlg.close();
    renderClients();
  }

  // ---------- settings / backup ----------
  async function renderSettings() {
    const f = $('#settingsForm');
    for (const [k, v] of Object.entries(state.settings)) if (f[k]) f[k].value = v;
    if (navigator.storage && navigator.storage.estimate) {
      const { usage } = await navigator.storage.estimate();
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
      $('#storageInfo').textContent = `Using about ${(usage / 1048576).toFixed(1)} MB on this device.` +
        (persisted ? ' Storage is protected from automatic clean-up.' : '');
    }
  }

  async function saveSettings(ev) {
    ev.preventDefault();
    const f = ev.target;
    const s = {};
    for (const k of Object.keys(DEFAULT_SETTINGS)) s[k] = f[k].value.trim();
    s.defaultPrice = Number(s.defaultPrice || 0);
    await DB.put('settings', s, 'main');
    await loadSettings();
    toast('Settings saved');
  }

  function blobToDataURL(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  }

  async function exportBackup() {
    busy(true, 'Preparing backup…');
    try {
      const photos = await DB.all('photos');
      const data = {
        app: 'kert-invoice-generator', version: 1, exportedAt: new Date().toISOString(),
        settings: state.settings,
        clients: await DB.all('clients'),
        deliveries: await DB.all('deliveries'),
        invoices: await DB.all('invoices'),
        photos: await Promise.all(photos.map(async (p) => ({ id: p.id, data: await blobToDataURL(p.blob) }))),
      };
      const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      downloadBlob(blob, `KERT Invoice Backup ${todayISO()}.json`);
      toast('Backup downloaded');
    } finally { busy(false); }
  }

  async function importBackup(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { toast('That file is not a valid backup'); return; }
    if (data.app !== 'kert-invoice-generator') { toast('That file is not a KERT Invoice backup'); return; }
    if (!confirm(`Replace ALL data on this device with the backup from ${data.exportedAt?.slice(0, 10) || 'file'}?\n\n${data.deliveries.length} deliveries, ${data.clients.length} clients.`)) return;
    busy(true, 'Restoring backup…');
    try {
      for (const s of ['clients', 'deliveries', 'photos', 'invoices']) await DB.clear(s);
      await DB.put('settings', data.settings, 'main');
      await DB.put('settings', true, 'seeded');
      for (const c of data.clients) await DB.put('clients', c);
      for (const d of data.deliveries) await DB.put('deliveries', d);
      for (const i of data.invoices || []) await DB.put('invoices', i);
      for (const p of data.photos || []) {
        const blob = await (await fetch(p.data)).blob();
        await DB.put('photos', { id: p.id, blob });
      }
      await loadSettings(); await loadClients();
      toast('Backup restored');
      render();
    } catch (err) {
      toast('Restore failed: ' + err.message);
    } finally { busy(false); }
  }

  async function viewPhoto(id) {
    const p = await DB.get('photos', id);
    if (!p) return;
    $('#viewerBody').innerHTML = `<img src="${URL.createObjectURL(p.blob)}" alt="Receipt photo">`;
    $('#viewerDialog').showModal();
  }

  // ---------- events ----------
  function bind() {
    $$('.tabbar button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

    $$('[data-month-step]').forEach((b) => b.addEventListener('click', () => {
      const step = Number(b.dataset.monthStep);
      if (b.closest('#tab-deliveries')) { state.delMonth = shiftMonth(state.delMonth, step); renderDeliveries(); }
      else { state.invMonth = shiftMonth(state.invMonth, step); renderInvoices(); }
    }));

    $('#delClientFilter').addEventListener('change', (e) => { state.clientFilter = e.target.value; renderDeliveries(); });
    $('#addDeliveryBtn').addEventListener('click', () => openDelivery());
    $('#delList').addEventListener('click', (e) => {
      const thumb = e.target.closest('img.thumb');
      const item = e.target.closest('[data-edit]');
      if (!item) return;
      if (thumb) viewPhoto(item.dataset.edit); else openDelivery(item.dataset.edit);
    });

    $('#photoCamera').addEventListener('change', onPhotoPicked);
    $('#photoGallery').addEventListener('change', onPhotoPicked);
    form.addEventListener('submit', saveDelivery);
    $('#clientChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cid]');
      if (!b) return;
      form.clientId.value = b.dataset.cid;
      touched.add('clientId');
      form.clientId.classList.remove('autofilled', 'needs-pick');
      form.clientId.dispatchEvent(new Event('change'));
      syncChips();
    });
    ['clientId', 'date', 'drNo', 'qty', 'unitPrice', 'description'].forEach((n) => {
      form[n].addEventListener('input', (e) => {
        if (!e.isTrusted) return;
        touched.add(n);
        form[n].classList.remove('autofilled', 'needs-pick');
      });
    });
    form.qty.addEventListener('input', updateAmount);
    form.unitPrice.addEventListener('input', updateAmount);
    form.drNo.addEventListener('change', checkDR);
    form.clientId.addEventListener('change', () => {
      if (!editing) { form.unitPrice.value = priceFor(clientById(form.clientId.value)); updateAmount(); }
    });
    $('#deleteDeliveryBtn').addEventListener('click', deleteDelivery);

    $('#invList').addEventListener('click', (e) => {
      const card = e.target.closest('.inv-card');
      if (!card) return;
      const actBtn = e.target.closest('[data-act]');
      const stBtn = e.target.closest('[data-status]');
      if (actBtn) invoiceAction(card.dataset.client, actBtn.dataset.act);
      if (stBtn) setStatus(card.dataset.client, stBtn.dataset.status);
    });
    $('#downloadAllBtn').addEventListener('click', downloadAll);

    $('#addClientBtn').addEventListener('click', () => openClient());
    $('#clientList').addEventListener('click', (e) => {
      const it = e.target.closest('[data-client]');
      if (it) openClient(it.dataset.client);
    });
    cform.addEventListener('submit', saveClient);
    $('#deleteClientBtn').addEventListener('click', deleteClient);

    $('#settingsForm').addEventListener('submit', saveSettings);
    $('#exportBtn').addEventListener('click', exportBackup);
    $('#importInput').addEventListener('change', importBackup);

    $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
    // tap on backdrop closes the viewer
    $('#viewerDialog').addEventListener('click', (e) => { if (e.target.id === 'viewerDialog') e.target.close(); });
  }

  // ---------- start ----------
  async function init() {
    bind();
    await firstRun();
    await loadSettings();
    await loadClients();
    $('#invDate').value = todayISO();
    render('deliveries');
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }
  init().catch((e) => { console.error(e); alert('Could not start: ' + e.message); });
})();
