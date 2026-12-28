/* =====================================================================
   CYCLE COUNT – Dashboard (Store Head, Store Manager, City Manager, Head)
   Uses: sb, me, stores, $, esc, norm, sortN, showMsg, clearMsg, errText, ROLE (from app.js)
   ===================================================================== */
const D = { view: 'all', storeId: null, tab: 'overview', all: null, one: null, hist: null, loading: 0 };
const T = {};                                  // tables on screen: id -> { title, head, rows, opt }
const UPLOAD_ROLES = ['store_head', 'store_manager', 'head'];
const ROUND_ROLES = ['store_manager', 'city_manager', 'head'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---------- number / date text ---------- */
const nf = n => n == null || n === '' ? '–' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const rs = n => n == null || n === '' ? '–' : (Number(n) < 0 ? '-₹' : '₹') + Math.abs(Number(n)).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const pc = n => n == null || n === '' ? '–' : Number(n).toFixed(2) + '%';
const acc = (part, total) => total ? Math.floor(Math.max(part, 0) * 10000 / total) / 100 : null;   // same as SQL pct2
function dd(v) {                                   // '2026-12-28' -> 28-Dec-2026
  if (!v) return '';
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${MON[+m[2] - 1]}-${m[1]}` : String(v);
}
function dt(v) { return v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; }
function isToday(v) { return v && new Date(v).toDateString() === new Date().toDateString(); }

/* ---------- table card with search + CSV ---------- */
function tableCard(id, title, head, rows, opt = {}) {
  T[id] = { title, head, rows, opt };
  return `<div class="card"><div class="bar"><b>${esc(title)}</b><span class="row" style="gap:6px">
      ${opt.noSearch ? '' : `<input type="search" placeholder="Search…" style="width:190px;padding:6px 8px;font-size:14px" oninput="drawT('${id}', this.value)">`}
      <button class="btn-sec btn-sm" onclick="csvT('${id}')">⬇ CSV</button></span></div>
    ${opt.note ? `<div class="muted" style="margin-bottom:8px">${opt.note}</div>` : ''}
    <div class="scroll" id="T_${id}"></div></div>`;
}
function tone(c) {
  c = String(c);
  return /^Complete/.test(c) ? 'g' : /^Partial/.test(c) ? 'y' : /^Pending/.test(c) ? 'o' : /^(New SKU|Qty increased)/.test(c) ? 'r' : '';
}
function drawT(id, q) {
  const t = T[id], el = $('T_' + id);
  if (!t || !el) return;
  q = norm(q);
  const idx = t.rows.map((r, i) => i).filter(i => !q || t.rows[i].join(' ').toLowerCase().includes(q) || (t.opt.total && i === t.rows.length - 1));
  const head = t.head.map((h, i) => `<th class="${(t.opt.headCls || [])[i] || ''}">${esc(h)}</th>`).join('');
  const body = idx.slice(0, 1000).map(i => {
    const r = t.rows[i], isTot = t.opt.total && i === t.rows.length - 1, click = t.opt.onRow && !isTot && t.opt.onRow(i) != null;
    return `<tr class="${isTot ? 'total' : ''} ${click ? 'click' : ''}"${click ? ` onclick="${t.opt.onRow(i)}"` : ''}>` +
      r.map(c => `<td class="${tone(c)}" title="${esc(c)}">${esc(c)}</td>`).join('') + '</tr>';
  }).join('');
  el.innerHTML = idx.length ? `<table><tr>${head}</tr>${body}</table>` +
    (idx.length > 1000 ? `<p class="muted">Showing first 1000 of ${idx.length} rows. CSV has all.</p>` : '') : '<p class="muted">No data.</p>';
}
function drawAllT() { Object.keys(T).forEach(id => drawT(id, '')); }
function csvT(id) {
  const t = T[id], q = x => { let s = String(x ?? ''); if (/^[=+\-@]/.test(s) && isNaN(s.replace(/[₹,%]/g, ''))) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + [t.head, ...t.rows].map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = 'cc-' + t.title.replace(/\W+/g, '-').toLowerCase() + '.csv';
  a.click();
}

/* ---------- the 2 summary tables (format of the screenshot) ---------- */
const H1 = ['Node Code', 'Store Name', 'Total Bin Count', 'Error Bin Count', 'Bin Accuracy %', 'Total SKU Count', 'Error SKU Count', 'SKU Accuracy %', 'Total Qty Count', 'Phy. Qty Count', 'Qty Accuracy %'];
const H1C = ['', '', 'y1', 'y1', 'y1', 'b1', 'b1', 'b1', 'b1', 'b1', 'b1'];
const H2 = ['Node Code', 'Store Name', 'Price', 'Total SKU', 'Total SKU Value', 'Excess SKU Count', 'Excess Value', 'Short SKU Count', 'Short Value', 'Final Vari. SKU', 'Final Vari. Value'];
const H2C = ['', '', '', 'o1', 'o1', 'o1', 'o1', 'o1', 'o1', 'o1', 'o1'];
const row1 = s => [s.store_code, s.store_name, nf(s.bins_counted), nf(s.error_bins), pc(s.bin_accuracy), nf(s.sku_lines), nf(s.error_skus), pc(s.sku_accuracy), nf(s.system_qty), nf(s.phy_qty), pc(s.qty_accuracy)];
const PRICES = [['unit', 'Unit Price'], ['mrp', 'MRP']];
const rows2 = s => PRICES.map(([k, label]) => [s.store_code, s.store_name, label, nf(s.sku_lines), rs(s[k].total_value), nf(s.excess_skus), rs(s[k].excess_value),
  nf(s.short_skus), rs(s[k].short_value), nf(s.var_skus), rs(s[k].var_value)]);
function totalOf(list) {
  const t = { store_code: 'TOTAL', store_name: list.length + ' stores', unit: {}, mrp: {} };
  ['bins_counted', 'error_bins', 'sku_lines', 'error_skus', 'system_qty', 'phy_qty', 'short_qty', 'excess_qty', 'damage_qty', 'sold_qty',
   'excess_skus', 'short_skus', 'var_skus', 'total_bins', 'bins_complete', 'bins_partial', 'bins_pending'].forEach(k => { t[k] = list.reduce((a, s) => a + Number(s[k] || 0), 0); });
  PRICES.forEach(([p]) => ['total_value', 'excess_value', 'short_value', 'var_value'].forEach(k => { t[p][k] = Math.round(list.reduce((a, s) => a + Number(s[p][k] || 0), 0) * 100) / 100; }));
  t.bin_accuracy = acc(t.bins_counted - t.error_bins, t.bins_counted);
  t.sku_accuracy = acc(t.sku_lines - t.error_skus, t.sku_lines);
  t.qty_accuracy = acc(t.system_qty - t.short_qty - t.excess_qty, t.system_qty);
  t.cc_pct = acc(t.bins_complete, t.total_bins);
  return t;
}

/* =====================================================================
   START
   ===================================================================== */
function dashStart() {
  const many = stores.length > 1;
  $('dashBox').innerHTML = `
    <div class="card"><div class="dtop">
      ${many ? `<div style="flex:2;min-width:240px"><label>Store</label><select id="dStore" onchange="pickStore(this.value)">
        <option value="">All stores (${stores.length})</option>${stores.map(s => `<option value="${s.id}">${esc(s.code)} – ${esc(s.name)}</option>`).join('')}</select></div>`
        : `<div style="flex:2"><label>Store</label><b>${stores[0] ? esc(stores[0].code + ' – ' + stores[0].name) : 'No store is linked to your login'}</b></div>`}
      <div><label>From date</label><input type="date" id="dFrom" onchange="dashReload()"></div>
      <div><label>To date</label><input type="date" id="dTo" onchange="dashReload()"></div>
      <div style="min-width:0"><button class="btn-sec" onclick="$('dFrom').value='';$('dTo').value='';dashReload(true)">All dates</button></div>
      <div style="min-width:0"><button class="btn-sec" onclick="dashReload(true)">⟳ Refresh</button></div>
      <div style="min-width:0;margin-left:auto"><button class="btn-red" onclick="logout()">Logout</button></div>
    </div><div class="muted" style="margin-top:8px">Dates filter the accuracy tables, pickers and issues. Racks, bins and progress always show the current status.</div></div>
    <div id="dashBody"><p class="muted">Loading…</p></div>`;
  if (!stores.length) { $('dashBody').innerHTML = '<p class="msg err">No store is linked to your login. Ask the Head.</p>'; return; }
  if (many) pickStore(''); else pickStore(String(stores[0].id));
}
function pickStore(v) {
  if ($('dStore')) $('dStore').value = v;
  D.view = v ? 'store' : 'all';
  D.storeId = v ? Number(v) : null;
  D.tab = 'overview';
  dashReload();
}
function range() { return { p_from: $('dFrom').value || null, p_to: $('dTo').value || null }; }
async function dashReload() {
  const my = ++D.loading;
  clearMsg();
  $('dashBody').innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (D.view === 'all') {
      const [a, h] = await Promise.all([sb.rpc('dash_all', range()), sb.rpc('dash_history')]);
      if (a.error) throw a.error; if (h.error) throw h.error;
      if (my !== D.loading) return;
      D.all = a.data; D.hist = h.data;
      renderAll();
    } else {
      const { data, error } = await sb.rpc('dash_store', Object.assign({ p_store: D.storeId }, range()));
      if (error) throw error;
      if (my !== D.loading) return;
      D.one = data;
      renderStore();
    }
  } catch (e) {
    if (my !== D.loading) return;
    $('dashBody').innerHTML = `<p class="msg err">${esc(errText(e))}</p><button class="btn-sec" onclick="dashReload()">Try again</button>`;
  }
}

/* =====================================================================
   ALL STORES (City Manager, Head, or a Store Manager with 2+ stores)
   ===================================================================== */
function renderAll() {
  Object.keys(T).forEach(k => delete T[k]);
  const a = D.all, tot = totalOf(a), open = i => `pickStore('${a[i].store_id}')`;
  const prog = a.map(s => [s.store_code, s.store_name, s.month + (s.round > 1 ? ' · R' + s.round : ''), nf(s.total_bins), nf(s.bins_complete), nf(s.bins_partial),
    nf(s.bins_pending), pc(s.cc_pct), s.upload_at ? dt(s.upload_at) : 'No stock file']);
  prog.push(['TOTAL', tot.store_name, '', nf(tot.total_bins), nf(tot.bins_complete), nf(tot.bins_partial), nf(tot.bins_pending), pc(tot.cc_pct), '']);
  const t2 = a.flatMap(rows2).concat(rows2(tot).map(r => r));
  const head = me.role === 'head'
    ? `<div class="card"><b>Month close</b><p class="muted" style="margin:6px 0">Use on the 1st of the month, after all counts are sent. Saves every store's result and clears the stock files.</p>
       <button class="btn-red" onclick="newMonth()">Start New Month (all stores)</button></div>` : '';
  $('dashBody').innerHTML =
    tableCard('acc', 'Accuracy (bins counted in this round)', H1, a.map(row1).concat([row1(tot)]), { total: true, headCls: H1C, onRow: i => open(i), note: 'Tap a store to open it.' }) +
    tableCard('val', 'Value variance', H2, t2, { headCls: H2C, onRow: i => i < a.length * 2 ? open(Math.floor(i / 2)) : null, note: 'Two rows per store: at Unit Price and at MRP. The last 2 rows are the TOTAL.' }) +
    tableCard('prog', 'Progress (current round)', ['Node Code', 'Store Name', 'Round', 'Total Bins', 'Complete', 'Partial', 'Pending', 'CC %', 'Stock file updated'], prog, { total: true, onRow: i => open(i) }) +
    monthlyCard() + head;
  drawAllT();
  // TOTAL rows of the value table in bold
  const vt = $('T_val'); if (vt) [...vt.querySelectorAll('tr')].slice(-2).forEach(tr => tr.classList.add('total'));
}
function monthlyCard() {
  const h = D.hist || [];
  if (!h.length) return '<div class="card"><b>📅 Monthly CC %</b><p class="muted">No month or round has been closed yet.</p></div>';
  const months = [...new Set(h.map(x => x.month))];
  const codes = [...new Set(h.map(x => x.store_code))].sort();
  const rows = codes.map(c => [c, h.find(x => x.store_code === c).store_name, ...months.map(m => {
    const r = h.filter(x => x.store_code === c && x.month === m).sort((a, b) => a.round - b.round);
    return r.length ? r.map(x => (r.length > 1 ? 'R' + x.round + ': ' : '') + pc(x.result.cc_pct) + ' · acc ' + pc(x.result.qty_accuracy)).join(' | ') : '–';
  })]);
  return tableCard('month', '📅 Monthly CC % (closed months and rounds)', ['Node Code', 'Store Name', ...months], rows, { note: 'CC % · Qty Accuracy %' });
}

/* =====================================================================
   ONE STORE
   ===================================================================== */
function renderStore() {
  Object.keys(T).forEach(k => delete T[k]);
  const d = D.one, s = d.summary, st = d.store;
  const p = n => s.total_bins ? n * 100 / s.total_bins : 0;
  const up = d.upload;
  const tabs = [['overview', 'Overview'], ['racks', 'Racks'], ['bins', 'Bins'], ['pickers', 'Pickers'], ['issues', `Issues (${d.issues.length})`],
    ['recount', `Recount (${d.changes.length})`], ['history', 'History']];
  if (UPLOAD_ROLES.includes(me.role)) tabs.push(['upload', '⬆ Upload stock']);
  $('dashBody').innerHTML = `
    <div class="card">
      <div class="bar"><b style="font-size:17px">${esc(st.code)} – ${esc(st.name)}</b>
        <span class="muted">${esc(d.cycle.month)}${d.cycle.round > 1 ? ' · Round ' + d.cycle.round : ''}</span></div>
      <b>${pc(s.cc_pct)} complete (${nf(s.bins_complete)} of ${nf(s.total_bins)} bins)</b>
      <div class="meter"><i style="width:${p(s.bins_complete)}%"></i><u style="width:${p(s.bins_partial)}%"></u></div>
      <div class="muted">🟩 Complete ${nf(s.bins_complete)} · 🟧 Partial (recount) ${nf(s.bins_partial)} · ⬜ Pending ${nf(s.bins_pending)}
        ${st.bin_prefixes.length ? ' · Bin code: ' + esc(st.bin_prefixes.join(', ')) : ' · <b style="color:#b91c1c">No bin code set for this store</b>'}</div>
      <p style="margin:8px 0 0;font-size:14px;color:${up && isToday(up.at) ? '#15803d' : '#b45309'}">${up ? `${isToday(up.at) ? '✅' : '⚠️'} Stock file: <b>${esc(dt(up.at))}</b> · ${esc(up.file || '')} · ${nf(up.lines)} lines${up.by ? ' · by ' + esc(up.by) : ''}` : '⚠️ No stock file uploaded yet'}</p>
      <div class="row" style="margin-top:10px;flex-wrap:wrap">
        ${stores.length > 1 ? `<button class="btn-sec" onclick="pickStore('')">← All stores</button>` : ''}
        ${ROUND_ROLES.includes(me.role) ? `<button class="btn-sec" onclick="newRound()">Start New Round (this store)</button>` : ''}
        ${me.role === 'head' ? `<button class="btn-red" onclick="newMonth()">Start New Month (all stores)</button>` : ''}
      </div>
    </div>
    <div class="dtabs">${tabs.map(t => `<button class="${D.tab === t[0] ? 'on' : ''}" onclick="storeTab('${t[0]}')">${t[1]}</button>`).join('')}</div>
    <div id="tabBody"></div>`;
  storeTab(D.tab);
}
function storeTab(t) {
  D.tab = t;
  document.querySelectorAll('.dtabs button').forEach(b => b.classList.toggle('on', b.getAttribute('onclick') === `storeTab('${t}')`));
  Object.keys(T).forEach(k => delete T[k]);
  const d = D.one, s = d.summary, body = $('tabBody'), panel = $('uploadPanel');
  panel.classList.add('hide');
  $('mgrBox').appendChild(panel);
  if (t === 'overview') {
    const racks = d.racks, rc = x => racks.filter(r => r[1] === x).length;
    const cards = [['Total Racks', racks.length], ['Racks Complete', rc('Complete')], ['Racks Partial', rc('Partial')], ['Racks Pending', rc('Pending')],
      ['Total Bins', s.total_bins], ['Bins Complete', s.bins_complete], ['Bins Partial', s.bins_partial], ['Bins Pending', s.bins_pending],
      ['Bins Counted', s.bins_counted], ['Short Qty', s.short_qty], ['Excess Qty', s.excess_qty], ['Damage Qty', s.damage_qty], ['Sold Qty', s.sold_qty],
      ['Qty Accuracy', pc(s.qty_accuracy)], ['Bin Accuracy', pc(s.bin_accuracy)], ['SKU Accuracy', pc(s.sku_accuracy)]];
    body.innerHTML = `<div class="cards">${cards.map(c => `<div>${c[0]}<b>${typeof c[1] === 'string' ? esc(c[1]) : nf(c[1])}</b></div>`).join('')}</div>` +
      tableCard('acc', 'Accuracy', H1, [row1(s)], { noSearch: true, headCls: H1C }) +
      tableCard('val', 'Value variance', H2, rows2(s), { noSearch: true, headCls: H2C });
  } else if (t === 'racks') {
    const rows = d.racks.slice().sort((a, b) => sortN(a[0], b[0])).map(r => [r[0], r[1], nf(r[2]), nf(r[3]), nf(r[4]), nf(r[5]), r[6] ? dd(r[6]) : 'Never', r[7] || '', r[8] == null ? '' : nf(r[8])]);
    const old = d.old_racks.map(r => [r[0], '(not in stock file)', '', '', '', '', dd(r[1]), r[2] || '', nf(r[3])]);
    body.innerHTML = tableCard('racks', 'Rack CC Status', ['Rack', 'Status', 'Bins', 'Complete', 'Partial', 'Pending', 'Last CC Date', 'Last CC By', 'Days Since Last CC'], rows.concat(old),
      { note: 'Status = this round. Last CC = last count ever (all months).' });
  } else if (t === 'bins') {
    const rows = d.bins.slice().sort((a, b) => sortN(a[0], b[0])).map(b => [b[0], b[1], b[2], nf(b[3]), nf(b[4]), dd(b[5]), b[6] || '', b[7] ? nf(b[7]) : '', b[8] ? nf(b[8]) : '']);
    body.innerHTML = tableCard('bins', 'Bins (current status)', ['Bin', 'Rack', 'Status', 'SKUs', 'System Qty', 'Counted On', 'Counted By', 'New SKUs', 'Qty Up'], rows,
      { note: 'Type Pending, Partial or Complete in Search to filter.' });
  } else if (t === 'pickers') {
    body.innerHTML = tableCard('pickers', 'Picker wise (every count, also recounts)', ['Date', 'Picker', 'Racks', 'Bins', 'SKU Lines', 'System Qty', 'Counted Qty', 'Short', 'Excess', 'Damage', 'Sold', 'Minutes'],
      d.pickers.map(r => [dd(r[0]), r[1], ...r.slice(2).map(nf)]));
  } else if (t === 'issues') {
    body.innerHTML = tableCard('issues', 'Short / Excess / Damage / Sold (latest count of each bin)',
      ['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Counted', 'Short', 'Excess', 'Damage', 'Sold', 'Value Diff (Unit)', 'Value Diff (MRP)', 'Remarks'],
      d.issues.map(r => [dd(r[0]), r[1], r[2], r[3], r[4], r[5], ...r.slice(6, 12).map(nf), rs(r[12]), rs(r[13]), r[14] || '']));
  } else if (t === 'recount') {
    body.innerHTML = tableCard('recount', 'Recount needed: New SKU / Qty increased after the count', ['Found At', 'Rack', 'Bin', 'SKU Code', 'SKU Name', 'Qty at CC', 'Qty Now', 'Type', 'CC Date', 'CC By'],
      d.changes.map(r => [dt(r[0]), r[1], r[2], r[3], r[4], nf(r[5]), nf(r[6]), r[7], dd(r[8]), r[9] || '']),
      { note: 'Found when a new stock file was uploaded. The bin shows as Recount in the picker app until it is counted again.' });
  } else if (t === 'history') {
    body.innerHTML = tableCard('hist', 'Closed months and rounds', ['Month', 'Round', 'CC %', 'Bins Complete', 'Total Bins', 'Bin Acc %', 'SKU Acc %', 'Qty Acc %', 'Short Qty', 'Excess Qty', 'Short Value (Unit)', 'Excess Value (Unit)', 'Closed At'],
      d.history.map(h => { const r = h.result; return [h.month, h.round, pc(r.cc_pct), nf(r.bins_complete), nf(r.total_bins), pc(r.bin_accuracy), pc(r.sku_accuracy), pc(r.qty_accuracy),
        nf(r.short_qty), nf(r.excess_qty), rs(r.unit.short_value), rs(r.unit.excess_value), dt(h.closed_at)]; }));
  } else if (t === 'upload') {
    body.innerHTML = '';
    body.appendChild(panel);
    panel.classList.remove('hide');
    $('upStore').value = D.storeId;
    $('upFile').value = ''; parsed = null; $('upInfo').textContent = ''; $('upBtn').disabled = true;
    loadUploads();
  }
  drawAllT();
}

/* ---------- Round / Month ---------- */
async function newRound() {
  const d = D.one;
  if (!confirm(`Start a NEW ROUND for ${d.store.code}?\n\nRound ${d.cycle.round}: ${pc(d.summary.cc_pct)} complete. Its result is saved.\nCounting starts again from 0% for this store only. The stock file stays.\n\nThis cannot be undone.`)) return;
  const { data, error } = await sb.rpc('start_new_round', { p_store: d.store.id });
  if (error) return showMsg('❌ New round NOT started: ' + error.message, 'err');
  showMsg(`✅ Round ${data.new_round} started for ${d.store.code}. Round ${data.closed_round} was saved in History.`, 'ok');
  dashReload();
}
async function newMonth() {
  if (!confirm('Start a NEW MONTH for ALL stores?\n\n• Make sure all counts are sent.\n• Every store\'s result is saved in History.\n• Every stock file is cleared.\n• Counting starts again from 0%.')) return;
  if (!confirm('Are you really sure? This cannot be undone.\n\nAfter this, upload the new stock file for every store.')) return;
  const { data, error } = await sb.rpc('start_new_month');
  if (error) return showMsg('❌ New month NOT started: ' + error.message, 'err');
  showMsg(`✅ New month started. ${data.stores_closed} stores closed and saved.\nNow upload the new stock file for every store.`, 'ok');
  dashReload();
}
