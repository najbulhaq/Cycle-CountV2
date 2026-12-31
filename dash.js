/* =====================================================================
   CYCLE COUNT – Dashboard (Store Head, Store Manager, City Manager, Head)
   Uses: sb, me, stores, $, esc, norm, sortN, showMsg, clearMsg, errText, ROLE (from app.js)
   ===================================================================== */
const D = { view: 'all', storeId: null, tab: 'overview', all: null, one: null, hist: null, loading: 0 };
const T = {};                                  // tables on screen: id -> { title, head, rows, opt }
const UPLOAD_ROLES = ['store_manager', 'head'];
const ROUND_ROLES = ['store_manager', 'city_manager', 'head'];
const ACT_ROLES = ['store_manager', 'city_manager', 'head'];      // undo, excess approval, move tasks, Users & Stores
const ESCALATE = { city_manager: 24, head: 48 };                   // excess waiting this many hours shows to them
const DETAIL = ['Bins Counted', 'Bins Complete', 'Short / Damage / Excess', 'Recount Pending', 'Short Qty', 'Excess Qty', 'Damage Qty', 'Sold Qty'];   // cards that open a list on double-click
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
function hm(v) { return v ? new Date(v).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : ''; }
function dur(secs) {                                // 754 -> "12 min 34 s", 3900 -> "1 h 05 min"
  secs = Math.max(0, Math.round(Number(secs) || 0));
  const h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60), x = secs % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : m ? `${m} min ${String(x).padStart(2, '0')} s` : `${x} s`;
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
  const nTot = t.opt.total === true ? 1 : (t.opt.total || 0), isTotal = i => i >= t.rows.length - nTot;   // TOTAL rows always stay
  const idx = t.rows.map((r, i) => i).filter(i => !q || isTotal(i) || t.rows[i].join(' ').toLowerCase().includes(q));
  const head = t.head.map((h, i) => `<th class="${(t.opt.headCls || [])[i] || ''}">${esc(h)}</th>`).join('') + (t.opt.action ? '<th></th>' : '');
  const body = idx.slice(0, 1000).map(i => {
    const r = t.rows[i], isTot = isTotal(i), click = t.opt.onRow && !isTot && t.opt.onRow(i) != null;
    return `<tr class="${isTot ? 'total' : ''} ${click ? 'click' : ''}"${click ? ` onclick="${t.opt.onRow(i)}"` : ''}>` +
      r.map(c => `<td class="${tone(c)}" title="${esc(c)}">${esc(c)}</td>`).join('') + (t.opt.action ? `<td>${t.opt.action(i)}</td>` : '') + '</tr>';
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
  ['bins_counted', 'error_bins', 'sku_lines', 'total_skus', 'error_skus', 'system_qty', 'phy_qty', 'short_qty', 'excess_qty', 'damage_qty', 'sold_qty',
   'excess_skus', 'short_skus', 'var_skus', 'total_bins', 'bins_complete', 'bins_partial', 'bins_pending', 'unverified_qty',
   'racks_total', 'racks_complete', 'racks_partial', 'racks_pending', 'unverified_issues', 'recount_pending'].forEach(k => { t[k] = list.reduce((a, s) => a + Number(s[k] || 0), 0); });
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
      ${many ? `<div style="flex:1;min-width:200px"><label>Find store</label><input type="search" id="dFind" placeholder="🔍 Store code or name" autocomplete="off"
        oninput="findStore(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();findStore(this.value,true);}"><div id="dFindInfo" class="muted" style="font-size:12px;min-height:14px"></div></div>
      <div style="flex:2;min-width:240px"><label>Store</label><select id="dStore" onchange="pickStore(this.value)">
        <option value="">All stores (${stores.length})</option>${stores.map(s => `<option value="${s.id}">${esc(s.code)} – ${esc(s.name)}</option>`).join('')}</select></div>`
        : `<div style="flex:2"><label>Store</label><b>${stores[0] ? esc(stores[0].code + ' – ' + stores[0].name) : 'No store is linked to your login'}</b></div>`}
      <div><label>From date</label><input type="date" id="dFrom" onchange="dashReload()"></div>
      <div><label>To date</label><input type="date" id="dTo" onchange="dashReload()"></div>
      <div style="min-width:0"><button class="btn-sec" onclick="$('dFrom').value='';$('dTo').value='';dashReload(true)">All dates</button></div>
      <div style="min-width:0"><button class="btn-sec" onclick="dashReload(true)">⟳ Refresh</button></div>
      <div style="min-width:0;margin-left:auto"><button class="btn-red" onclick="logout()">Logout</button></div>
    </div><div class="muted" style="margin-top:8px">Dates filter the accuracy tables, pickers and issues. Racks, bins and progress always show the current status.</div>
    <div class="row" style="margin-top:10px;flex-wrap:wrap">
      <button class="btn-sec" id="exBtn" onclick="openView('excess')">⚠ Excess approvals</button>
      ${ACT_ROLES.includes(me.role) ? `<button class="btn-sec" onclick="openView('admin')">👥 Users &amp; Stores</button>` : ''}
    </div></div>
    <div id="dashBody"><p class="muted">Loading…</p></div>`;
  if (!stores.length) { $('dashBody').innerHTML = '<p class="msg err">No store is linked to your login. Ask the Head.</p>'; return; }
  if (many) pickStore(''); else pickStore(String(stores[0].id));
  loadExcessBadge();
}
/* Store search: matching stores go to the top of the list, and the All-stores tables show only them */
function findStore(q, go) {
  const sel = $('dStore');
  if (!sel) return;
  q = norm(q);
  const hit = s => !q || (s.code + ' ' + s.name).toLowerCase().includes(q), hits = stores.filter(hit);
  const cur = sel.value;
  sel.innerHTML = `<option value="">All stores (${stores.length})</option>` + hits.concat(stores.filter(s => !hit(s))).map(s =>
    `<option value="${s.id}"${hit(s) ? '' : ' style="color:#9ca3af"'}>${esc(s.code)} – ${esc(s.name)}</option>`).join('');
  sel.value = cur;
  $('dFindInfo').textContent = q ? (hits.length ? `${hits.length} store(s) match${hits.length === 1 ? ' · press Enter to open' : ''}` : 'No store matches') : '';
  if (D.view === 'all') ['acc', 'val', 'prog', 'month'].forEach(id => drawT(id, q));
  if (go && hits.length === 1) pickStore(String(hits[0].id));
}
function openView(v) { D.view = v; dashReload(); }
function pickStore(v) {
  if ($('dStore')) $('dStore').value = v;
  D.view = v ? 'store' : 'all';
  D.storeId = v ? Number(v) : null;
  D.tab = 'overview';
  dashReload();
}
// The upload panel never moves (moving it into a tab got it deleted on redraw). It is only shown or hidden.
function hideUpload() { const p = $('uploadPanel'); if (p) p.classList.add('hide'); }
function range() { return { p_from: $('dFrom').value || null, p_to: $('dTo').value || null }; }
async function dashReload() {
  const my = ++D.loading;
  clearMsg();
  hideUpload();
  const body = $('dashBody');
  // keep the old screen (dimmed) while the new data loads, so the page does not jump
  if (body.querySelector('table')) { body.style.opacity = '.45'; body.style.pointerEvents = 'none'; }
  else body.innerHTML = '<p class="muted">⏳ Loading…</p>';
  const done = () => { body.style.opacity = ''; body.style.pointerEvents = ''; };
  try {
    if (D.view === 'excess') {
      const { data, error } = await sb.rpc('excess_queue');
      if (error) throw error;
      if (my !== D.loading) return;
      D.queue = data; done(); renderExcessView(); badge(data);
    } else if (D.view === 'admin') {
      const [a, l] = await Promise.all([sb.rpc('admin_list'), sb.rpc('admin_log')]);
      if (a.error) throw a.error; if (l.error) throw l.error;
      if (my !== D.loading) return;
      D.adm = a.data; D.admLog = l.data; done(); renderAdmin();
    } else if (D.view === 'all') {
      const [a, h] = await Promise.all([sb.rpc('dash_all', range()), sb.rpc('dash_history')]);
      if (a.error) throw a.error; if (h.error) throw h.error;
      if (my !== D.loading) return;
      D.all = a.data; D.hist = h.data;
      done(); renderAll();
    } else {
      const { data, error } = await sb.rpc('dash_store', Object.assign({ p_store: D.storeId }, range()));
      if (error) throw error;
      if (my !== D.loading) return;
      D.one = data;
      done(); renderStore();
    }
  } catch (e) {
    if (my !== D.loading) return;
    done();
    $('dashBody').innerHTML = `<p class="msg err">${esc(errText(e))}</p><button class="btn-sec" onclick="dashReload()">Try again</button>`;
  }
}

/* ---------- Overview cards (one store, or the TOTAL of all stores) ---------- */
function cardsHtml(s, rk, exGo, toCheck) {
  const cards = [['Total Racks', rk.total], ['Racks Complete', rk.ok], ['Racks Partial', rk.part], ['Racks Pending', rk.pend],
    ['Total Bins', s.total_bins], ['Bins Complete', s.bins_complete], ['Bins Pending', s.bins_pending], ['Bins Counted', s.bins_counted],
    ['Total SKUs', s.total_skus], ['SKUs Counted', s.sku_lines], ['Short / Damage / Excess', [s.short_qty, s.damage_qty, s.excess_qty]],
    ['Recount Pending', s.recount_pending], ['Unverified Excess', s.unverified_qty], ['Short/Dmg/Sold to Check', toCheck],
    ['Qty Accuracy', pc(s.qty_accuracy)], ['Bin Accuracy', pc(s.bin_accuracy)], ['SKU Accuracy', pc(s.sku_accuracy)]];
  return `<p class="muted" style="margin:0 0 8px">Double-click a <b style="color:#2563eb">blue</b> card to open its list (with date filter and CSV).</p>
      <div class="cards">${cards.map(c => c[0] === 'Recount Pending'
        ? `<div class="tap" style="border-color:#f59e0b" ondblclick="openDetail('Recount Pending')" title="Waiting for a recount by another picker. Not counted yet.">${c[0]} ⧉<b style="color:${Number(c[1]) ? '#b45309' : ''}">${nf(c[1])}</b></div>`
        : c[0] === 'Short/Dmg/Sold to Check'
        ? `<div class="tap" style="border-color:#dc2626" ondblclick="openDetail('To Check')" title="Double-click to check them">${c[0]} ⧉<b style="color:${Number(c[1]) ? '#b91c1c' : ''}">${nf(c[1])}</b></div>`
        : c[0] === 'Unverified Excess'
        ? `<div class="tap" style="border-color:#dc2626" ondblclick="${exGo}" title="Double-click to check them">${c[0]} ⧉<b style="color:${Number(c[1]) ? '#b91c1c' : ''}">${nf(c[1])}</b></div>`
        : c[0] === 'Short / Damage / Excess'
        ? `<div class="tap" ondblclick="D.sdeType='all';openDetail('${c[0]}')" title="Double-click to open the list">${c[0]} ⧉<b><span style="color:#b91c1c" title="Short">${nf(c[1][0])}</span> · <span style="color:#7c3aed" title="Damage">${nf(c[1][1])}</span> · <span style="color:#2563eb" title="Excess">${nf(c[1][2])}</span></b></div>`
        : DETAIL.includes(c[0])
        ? `<div class="tap" ondblclick="openDetail('${c[0]}')" title="Double-click to open the list">${c[0]} ⧉<b>${nf(c[1])}</b></div>`
        : `<div>${c[0]}<b>${typeof c[1] === 'string' ? esc(c[1]) : nf(c[1])}</b></div>`).join('')}</div>`;
}

/* =====================================================================
   ALL STORES (City Manager, Head, or a Store Manager with 2+ stores)
   ===================================================================== */
function renderAll() {
  hideUpload();
  Object.keys(T).forEach(k => delete T[k]);
  const a = D.all, tot = totalOf(a), open = i => `pickStore('${a[i].store_id}')`;
  const prog = a.map(s => [s.store_code, s.store_name, s.month + (s.round > 1 ? ' · R' + s.round : ''), nf(s.total_bins), nf(s.bins_complete), nf(s.bins_partial),
    nf(s.bins_pending), pc(s.cc_pct), s.upload_at ? dt(s.upload_at) : 'No stock file']);
  prog.push(['TOTAL', tot.store_name, '', nf(tot.total_bins), nf(tot.bins_complete), nf(tot.bins_partial), nf(tot.bins_pending), pc(tot.cc_pct), '']);
  const t2 = a.flatMap(rows2).concat(rows2(tot).map(r => r));
  const head = me.role === 'head'
    ? `<div class="card"><b>Month close</b><p class="muted" style="margin:6px 0">Use on the 1st of the month, after all counts are sent. Saves every store's result and clears the stock files.</p>
       <button class="btn-red" onclick="newMonth()">Start New Month (all stores)</button>
       <p class="muted" style="margin:14px 0 6px">Remove trial / test data of every store (counts, rounds, month results):</p>
       <button class="btn-red" onclick="clearAll()">🧹 Clear data of ALL stores</button></div>` : '';
  $('dashBody').innerHTML =
    `<div class="card"><b style="font-size:17px">All stores · ${a.length} stores</b>
      <div class="muted" style="margin-top:4px">${pc(tot.cc_pct)} complete (${nf(tot.bins_complete)} of ${nf(tot.total_bins)} bins). The cards add up all your stores.</div></div>` +
    cardsHtml(tot, { total: tot.racks_total, ok: tot.racks_complete, part: tot.racks_partial, pend: tot.racks_pending }, "openView('excess')", tot.unverified_issues) +
    tableCard('acc', 'Accuracy (bins counted in this round)', H1, a.map(row1).concat([row1(tot)]), { total: true, headCls: H1C, onRow: i => open(i), note: 'Tap a store to open it.' }) +
    tableCard('val', 'Value variance', H2, t2, { total: 2, headCls: H2C, onRow: i => i < a.length * 2 ? open(Math.floor(i / 2)) : null, note: 'Two rows per store: at Unit Price and at MRP. The last 2 rows are the TOTAL.' }) +
    tableCard('prog', 'Progress (current round)', ['Node Code', 'Store Name', 'Round', 'Total Bins', 'Complete', 'Partial', 'Pending', 'CC %', 'Stock file updated'], prog, { total: true, onRow: i => open(i) }) +
    monthlyCard() + head;
  drawAllT();
  if ($('dFind') && $('dFind').value) findStore($('dFind').value);
  if (D.tab === 'detail' && D.detail) openDetail(D.detail);       // came back after a reload (e.g. Undo)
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
  hideUpload();
  Object.keys(T).forEach(k => delete T[k]);
  const d = D.one, s = d.summary, st = d.store;
  const p = n => s.total_bins ? n * 100 / s.total_bins : 0;
  const up = d.upload;
  const unv = d.excess.filter(x => x[12] === 'unverified').length, mopen = d.moves.filter(m => m[8] === 'open').length, chk = d.issues.filter(r => r[17] === 'unverified' && r[23] !== 'pending').length;
  const tabs = [['overview', 'Overview'], ['racks', 'Racks'], ['bins', 'Bins'], ['pickers', 'Pickers'], ['issues', `Issues (${d.issues.filter(r => r[8] > 0 || r[9] > 0 || r[10] > 0 || r[11] > 0).length})`],
    ['excess', `${unv ? '🔴 ' : ''}Excess (${unv} to check)`], ['check', `${chk ? '🔴 ' : ''}Short/Dmg/Sold (${chk} to check)`], ['moves', `Moves (${mopen} open)`],
    ['recount', `Recount (${d.changes.length})`], ['history', 'History'], ['log', 'Change log']];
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
        ${me.role === 'head' ? `<button class="btn-red" onclick="newMonth()">Start New Month (all stores)</button>
          <button class="btn-red" onclick="clearStore()">🧹 Clear data (this store)</button>` : ''}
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
  hideUpload();
  const d = D.one, s = d.summary, body = $('tabBody');
  if (t === 'overview') {
    const racks = d.racks, rc = x => racks.filter(r => r[1] === x).length;
    body.innerHTML = cardsHtml(s, { total: racks.length, ok: rc('Complete'), part: rc('Partial'), pend: rc('Pending') }, "storeTab('excess')", d.issues.filter(r => r[17] === 'unverified' && r[23] !== 'pending').length) +
      `<p class="muted" style="margin:0 0 8px">Excess counts in the tables only after a manager approves it. Unverified excess is shown apart.</p>` +
      tableCard('acc', 'Accuracy', H1, [row1(s)], { noSearch: true, headCls: H1C }) +
      tableCard('val', 'Value variance', H2, rows2(s), { noSearch: true, headCls: H2C });
  } else if (t === 'racks') {
    const rows = d.racks.slice().sort((a, b) => sortN(a[0], b[0])).map(r => [r[0], r[1], nf(r[2]), nf(r[3]), nf(r[4]), nf(r[5]), r[6] ? dd(r[6]) : 'Never', r[7] || '', r[8] == null ? '' : nf(r[8])]);
    const old = d.old_racks.map(r => [r[0], '(not in stock file)', '', '', '', '', dd(r[1]), r[2] || '', nf(r[3])]);
    body.innerHTML = tableCard('racks', 'Rack CC Status', ['Rack', 'Status', 'Bins', 'Complete', 'Partial', 'Pending', 'Last CC Date', 'Last CC By', 'Days Since Last CC'], rows.concat(old),
      { note: 'Status = this round. Last CC = last count ever (all months).' });
  } else if (t === 'bins') {
    const rows = d.bins.slice().sort((a, b) => sortN(a[0], b[0])).map(b => [b[0], b[1], b[2], nf(b[3]), nf(b[4]), dd(b[5]), b[6] || '', b[7] ? nf(b[7]) : '', b[8] ? nf(b[8]) : '']);
    body.innerHTML = '<p class="muted" style="margin:0 0 8px">To undo a wrong count: Overview → double-click <b>Bins Counted</b> → ↩ Undo.</p>' + tableCard('bins', 'Bins (current status)', ['Bin', 'Rack', 'Status', 'SKUs', 'System Qty', 'Counted On', 'Counted By', 'New SKUs', 'Qty Up'], rows,
      { note: 'Type Pending, Partial or Complete in Search to filter.' });
  } else if (t === 'pickers') {
    body.innerHTML = tableCard('pickers', 'Picker wise (every count, also recounts)', ['Date', 'Picker', 'Racks', 'Bins', 'SKU Lines', 'System Qty', 'Counted Qty', 'Short', 'Excess', 'Damage', 'Sold', 'Minutes'],
      d.pickers.map(r => [dd(r[0]), r[1], ...r.slice(2).map(nf)]));
  } else if (t === 'issues') {
    body.innerHTML = tableCard('issues', 'Short / Excess / Damage / Sold (latest count of each bin)',
      ['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Counted', 'Short', 'Excess', 'Excess Status', 'Damage', 'Sold', 'Recount', 'Short/Dmg/Sold Check', 'Value Diff (Unit)', 'Value Diff (MRP)', 'Remarks'],
      d.issues.filter(r => r[8] > 0 || r[9] > 0 || r[10] > 0 || r[11] > 0).map(r => [dd(r[0]), r[1], r[2], r[3], r[4], r[5], ...r.slice(6, 10).map(nf), r[23] === 'pending' ? '–' : exLabel(r[15]), nf(r[10]), nf(r[11]),
        r[23] === 'pending' ? '⏳ Recount pending' : r[23] === 'done' ? '🔁 ' + (r[24] || '') : '', r[23] === 'pending' ? '–' : chLabel(r[17]), rs(r[12]), rs(r[13]), r[14] || '']),
      { note: 'Value diff counts approved excess only.' });
  } else if (t === 'recount') {
    body.innerHTML = tableCard('recount', 'Recount needed: New SKU / Qty increased after the count', ['Found At', 'Rack', 'Bin', 'SKU Code', 'SKU Name', 'Qty at CC', 'Qty Now', 'Type', 'CC Date', 'CC By'],
      d.changes.map(r => [dt(r[0]), r[1], r[2], r[3], r[4], nf(r[5]), nf(r[6]), r[7], dd(r[8]), r[9] || '']),
      { note: 'Found when a new stock file was uploaded. The bin shows as Recount in the picker app until it is counted again.' });
  } else if (t === 'history') {
    body.innerHTML = tableCard('hist', 'Closed months and rounds', ['Month', 'Round', 'CC %', 'Bins Complete', 'Total Bins', 'Bin Acc %', 'SKU Acc %', 'Qty Acc %', 'Short Qty', 'Excess Qty', 'Short Value (Unit)', 'Excess Value (Unit)', 'Closed At'],
      d.history.map(h => { const r = h.result; return [h.month, h.round, pc(r.cc_pct), nf(r.bins_complete), nf(r.total_bins), pc(r.bin_accuracy), pc(r.sku_accuracy), pc(r.qty_accuracy),
        nf(r.short_qty), nf(r.excess_qty), rs(r.unit.short_value), rs(r.unit.excess_value), dt(h.closed_at)]; }));
  } else if (t === 'excess') {
    const can = ACT_ROLES.includes(me.role);
    const rows = d.excess.map(x => [dd(x[1]), x[3], x[4], x[5], x[6], x[7], x[16] ? nf(x[8]) : 'not in this bin', nf(x[11]), nf(x[10]), exLabel(x[12]),
      x[12] === 'unverified' ? waitLabel(x[17]) : (x[13] || ''), x[12] === 'unverified' ? '' : dt(x[14]), x[15] || '']);
    body.innerHTML = tableCard('excess', 'Excess (more than system, or item from another bin)',
      ['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Excess Scanned', 'Excess Now', 'Status', 'Waiting / Decided By', 'Decided At', 'Note'], rows,
      { note: 'Unverified excess waits for a manager. After 24 h it shows to the City Manager, after 48 h to the Head. Approve = it counts as excess. Reject = the extra scans are removed. Correct = set the right qty.',
        action: can ? i => d.excess[i][12] === 'unverified' ? exButtons(d.excess[i][0]) : '' : null });
  } else if (t === 'moves') {
    const can = ACT_ROLES.includes(me.role);
    body.innerHTML = tableCard('moves', 'Move tasks: excess items to carry to their own bin',
      ['Created', 'SKU Code', 'Barcode', 'SKU Name', 'Found In Bin', 'Move To Bin', 'Qty', 'Excess Status', 'Task', 'Done By', 'Done At'],
      d.moves.map(m => [dt(m[1]), m[2], m[3], m[4], m[5], m[6] || '', nf(m[7]), exLabel(m[11]), m[8] === 'open' ? 'Open' : m[8] === 'done' ? 'Moved' : 'Cancelled', m[9] || '', dt(m[10])]),
      { note: 'Made when a picker confirms an item that the stock file keeps in another bin.',
        action: can ? i => d.moves[i][8] === 'open' ? `<button class="btn-pri btn-sm" style="width:auto" onclick="moveDone(${d.moves[i][0]},'done')">✔ Moved</button> <button class="btn-sec btn-sm" onclick="moveDone(${d.moves[i][0]},'cancelled')">Cancel</button>` : '' : null });
  } else if (t === 'log') {
    body.innerHTML = tableCard('log', 'Change log (who, when, what)', ['When', 'By', 'Action', 'What changed'],
      d.log.map(l => [dt(l[0]), l[1] || '', actLabel(l[2]), logText(l[2], l[3])]));
  } else if (t === 'detail') {
    return openDetail(D.detail);
  } else if (t === 'check') {
    return openDetail('To Check');
  } else if (t === 'upload') {
    body.innerHTML = '';
    $('uploadPanel').classList.remove('hide');      // shown in its own place, right below the tabs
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

/* =====================================================================
   DETAIL PAGES (double-click on a card): own date filter + CSV
   ===================================================================== */
function detailData(name) {
  const all = D.view === 'all';
  const d = all ? D.allDet : D.one;                          // all stores: every row starts with the store code
  const S = r => all ? r.slice(1) : r, st = r => all ? [r[0]] : [], sh = all ? ['Store'] : [];
  const pendingRc = r => S(r)[23] === 'pending';
  const I = ((all ? d.issues : d.issues) || []).filter(r => name === 'Recount Pending' ? pendingRc(r) : !pendingRc(r));
  const RC = r => r[23] === 'done' ? `🔁 ${r[24] || ''}` + (r[26] ? ` (first: S${r[26].short} D${r[26].damage} E${r[26].excess} by ${r[26].picker || ''})` : '') : '';
  if (name === 'Recount Pending') return {
    title: 'Recount Pending (waiting for another picker – not counted yet)', qtyLabel: 'SKU lines',
    head: sh.concat(['Date', 'Counted By', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Good', 'Damage', 'Short', 'Excess', 'Sold']),
    items: I.map(x => { const r = S(x); return { date: r[0], qty: 1, line: r, row: st(x).concat([dd(r[0]), r[1], r[2], r[3], r[4], r[5], nf(r[6]), nf(r[7] - r[10]), nf(r[10]), nf(r[8]), nf(r[9]), nf(r[11])]) }; }) };
  const iss = (col, extra) => I.filter(r => Number(S(r)[col]) > 0).map(r => ({ date: S(r)[0], qty: Number(S(r)[col]), line: S(r), row: st(r).concat(extra(S(r))) }));
  if (name === 'Bins Counted') return {
    title: 'Bins Counted (latest count of each bin)', qtyLabel: 'bins',
    head: sh.concat(['Date', 'Picker', 'Bin', 'Rack', 'Start Time', 'End Time', 'Time Taken', 'Status', 'SKU Lines', 'System Qty', 'Counted', 'Short', 'Excess', 'Damage', 'Sold']),
    items: (d.counted || []).map(x => { const r = S(x); return { date: r[0], qty: 1, id: r[12], bin: r[2], received: r[14],
      row: st(x).concat([dd(r[0]), r[1], r[2], r[3], hm(r[15]), hm(r[13]), dur(r[16]), r[11], nf(r[4]), nf(r[5]), nf(r[6]), nf(r[7]), nf(r[8]), nf(r[9]), nf(r[10])]) }; }) };
  if (name === 'Short / Damage / Excess') {
    const T = D.sdeType || 'all', col = { short: 8, damage: 10, excess: 9 };
    const pick = r => T === 'all' ? (r[8] > 0 || r[9] > 0 || r[10] > 0) : r[col[T]] > 0;
    return {
      title: { all: 'Short, Damage and Excess', short: 'Short (found less than system)', damage: 'Damage', excess: 'Excess (found more than system)' }[T],
      qtyLabel: T === 'all' ? 'qty (short + damage + excess)' : T + ' qty', check: T !== 'excess', sde: true,
      head: sh.concat(['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Counted', 'Short', 'Damage', 'Excess', 'Recount', 'Excess Status', 'Check Status', 'Value Diff (Unit)', 'Value Diff (MRP)', 'Remarks']),
      items: I.filter(x => pick(S(x))).map(x => { const r = S(x); return { date: r[0], line: r,
        qty: T === 'all' ? Number(r[8]) + Number(r[10]) + Number(r[9]) : Number(r[col[T]]),
        row: st(x).concat([dd(r[0]), r[1], r[2], r[3], r[4], r[5], nf(r[6]), nf(r[7]), nf(r[8]), nf(r[10]), nf(r[9]), RC(r), exLabel(r[15]), chLabel(r[17]), rs(r[12]), rs(r[13]), r[14] || '']) }; }) };
  }
  if (name === 'Bins Complete') return {
    title: 'Bins Complete (current status)', qtyLabel: 'bins',
    head: sh.concat(['Counted On', 'Counted By', 'Bin', 'Rack', 'SKUs', 'System Qty']),
    items: (d.bins || []).filter(x => S(x)[2] === 'Complete').map(x => { const b = S(x); return { date: b[5], qty: 1, row: st(x).concat([dd(b[5]), b[6] || '', b[0], b[1], nf(b[3]), nf(b[4])]) }; }) };
  const CH = ['Check Status', 'Checked By', 'Note'], ch = r => [chLabel(r[17], r[21]), r[18] || '', r[20] || ''];
  if (name === 'To Check') return {
    title: 'Short / Damage / Sold waiting for the Store Manager', qtyLabel: 'SKU lines', check: true,
    head: sh.concat(['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Good', 'Damage', 'Short', 'Sold', 'Remarks']),
    items: I.filter(r => S(r)[17] === 'unverified').map(x => { const r = S(x); return { date: r[0], qty: 1, line: r, row: st(x).concat([dd(r[0]), r[1], r[2], r[3], r[4], r[5], nf(r[6]), nf(r[7] - r[10]), nf(r[10]), nf(r[8]), nf(r[11]), r[14] || '']) }; }) };
  if (name === 'Short Qty') return {
    title: 'Short Qty (found less than system)', qtyLabel: 'short qty', check: true,
    head: sh.concat(['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Counted', 'Short', 'Short Value (Unit)', 'Short Value (MRP)', 'Remarks'], CH),
    items: iss(8, r => [dd(r[0]), r[1], r[2], r[3], r[4], r[5], nf(r[6]), nf(r[7]), nf(r[8]), rs(r[12]), rs(r[13]), r[14] || '', ...ch(r)]) };
  if (name === 'Sold Qty') return {
    title: 'Sold Qty (already sold before the count)', qtyLabel: 'sold qty', check: true,
    head: sh.concat(['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Counted', 'Sold', 'Remarks'], CH),
    items: iss(11, r => [dd(r[0]), r[1], r[2], r[3], r[4], r[5], nf(r[6]), nf(r[7]), nf(r[11]), r[14] || '', ...ch(r)]) };
  if (name === 'Excess Qty') return {
    title: 'Excess Qty (found more than system)', qtyLabel: 'excess qty',
    head: sh.concat(['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Counted', 'Excess', 'Excess Status', 'Excess Value (Unit)', 'Excess Value (MRP)', 'Remarks']),
    items: iss(9, r => [dd(r[0]), r[1], r[2], r[3], r[4], r[5], nf(r[6]), nf(r[7]), nf(r[9]), exLabel(r[15]), rs(r[12]), rs(r[13]), r[14] || '']) };
  if (name === 'Damage Qty') return {
    title: 'Damage Qty', qtyLabel: 'damage qty', check: true,
    head: sh.concat(['Date', 'Picker', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'Counted', 'Damage', 'Remarks'], CH),
    items: iss(10, r => [dd(r[0]), r[1], r[2], r[3], r[4], r[5], nf(r[7]), nf(r[10]), r[14] || '', ...ch(r)]) };
  return { title: name, head: [], items: [] };
}
// All stores: load the list of one card (all dates of the open round; the page filters dates itself)
const ALL_KEY = { 'Bins Counted': 'counted', 'Bins Complete': 'bins', 'Short / Damage / Excess': 'issues', 'Recount Pending': 'issues', 'Short Qty': 'issues', 'Excess Qty': 'issues', 'Damage Qty': 'issues', 'Sold Qty': 'issues', 'To Check': 'issues' };
async function openDetail(name) {
  const all = D.view === 'all';
  D.tab = 'detail'; D.detail = name;
  document.querySelectorAll('.dtabs button').forEach(b => b.classList.remove('on'));
  Object.keys(T).forEach(k => delete T[k]);
  hideUpload();
  const box = all ? $('dashBody') : $('tabBody');
  const back = all ? "D.tab='overview';renderAll()" : "storeTab('overview')";
  box.innerHTML = `<div class="card">
      <div class="bar"><button class="btn-sec" onclick="${back}">← Back</button><b style="font-size:17px">${esc(name)}${all ? ' · all stores' : ''}</b><span></span></div>
      <div class="dtop">
        <div><label>From date</label><input type="date" id="xFrom" value="${$('dFrom').value}" onchange="drawDetail()"></div>
        <div><label>To date</label><input type="date" id="xTo" value="${$('dTo').value}" onchange="drawDetail()"></div>
        <div style="min-width:0"><button class="btn-sec" onclick="$('xFrom').value='';$('xTo').value='';drawDetail()">All dates</button></div>
      </div>
      ${name === 'Short / Damage / Excess' ? `<div class="row" id="xType" style="gap:6px;flex-wrap:wrap;margin:8px 0 4px">${[['all', 'All'], ['short', 'Short'], ['damage', 'Damage'], ['excess', 'Excess']]
        .map(t => `<button class="${(D.sdeType || 'all') === t[0] ? 'btn-pri' : 'btn-sec'}" style="width:auto" onclick="D.sdeType='${t[0]}';document.querySelectorAll('#xType button').forEach(b=>b.className='btn-sec');this.className='btn-pri';drawDetail()">${t[1]}</button>`).join('')}</div>` : ''}
      <p class="muted" id="xInfo" style="margin-bottom:0"></p></div>
    <div id="xEdit"></div>
    <div id="xTable">${all ? '<p class="muted">⏳ Loading…</p>' : ''}</div>`;
  window.scrollTo(0, 0);
  if (all) {
    const my = ++D.loading;
    const { data, error } = await sb.rpc('dash_all_detail', { p_name: name, p_from: null, p_to: null });
    if (my !== D.loading || D.view !== 'all' || D.detail !== name || !$('xTable')) return;
    if (error) { $('xTable').innerHTML = `<p class="msg err">${esc(errText(error))}</p>`; return; }
    D.allDet = { [ALL_KEY[name]]: data || [] };
  }
  drawDetail();
}
function drawDetail() {
  const x = detailData(D.detail), f = $('xFrom').value, t = $('xTo').value, all = D.view === 'all';
  const list = x.items.filter(i => (!f || (i.date && i.date >= f)) && (!t || (i.date && i.date <= t)));
  const canUndo = D.detail === 'Bins Counted' && ACT_ROLES.includes(me.role);
  const sumOf = c => list.reduce((a, i) => a + Number(i.line[c] || 0), 0);
  $('xInfo').textContent = `${list.length} rows · total ${x.qtyLabel}: ${nf(list.reduce((a, i) => a + i.qty, 0))}` +
    (x.sde ? ` (short ${nf(sumOf(8))} · damage ${nf(sumOf(10))} · excess ${nf(sumOf(9))})` : '') +
    (all ? ` · ${new Set(list.map(i => i.row[0])).size} store(s)` : '') +
    (f || t ? ` · ${f ? dd(f) : '…'} to ${t ? dd(t) : '…'}` : ' · all dates of this round') +
    (canUndo ? ' · ↩ Undo takes back a WRONG count (it stays in history). ' + (me.role === 'store_manager' ? 'Store Manager: same day only.' : '') : '');
  const canCheck = x.check && me.role === 'store_manager';
  D.xList = list;
  if (x.check) $('xInfo').textContent += me.role === 'store_manager'
    ? ' · 🔴 To check: press ✔ Approve if the picker was right, or ✎ Correct to fix Good / Damage / Short / Sold.'
    : ' · Only the Store Manager can approve or correct these.';
  $('xTable').innerHTML = tableCard('detail', x.title + (all ? ' · all stores' : ''), x.head, list.map(i => i.row),
    canUndo ? { action: i => me.role !== 'store_manager' || isToday(list[i].received)
      ? `<button class="btn-red btn-sm" onclick="undoCount('${list[i].id}', '${esc(list[i].bin)}')">↩ Undo</button>`
      : '<span class="muted" title="A Store Manager can undo only on the same day">City Mgr / Head</span>' }
    : canCheck ? { action: i => list[i].line[17] === 'unverified' ? issueButtons(i) : '' } : {});
  drawT('detail', '');
}

/* ---------- Short / Damage / Sold check (Store Manager only) ---------- */
function chLabel(st, inSys) { return st === 'unverified' ? '🔴 To check' : st === 'approved' ? '✅ Approved' : st === 'corrected' ? '✏ Corrected' : ''; }
function issueButtons(i) {
  return `<button class="btn-pri btn-sm" style="width:auto" onclick="decideIssue(${i},'approve')">✔ Approve</button> <button class="btn-sec btn-sm" onclick="issueForm(${i})">✎ Correct</button>`;
}
async function decideIssue(i, action, vals) {
  const r = D.xList[i].line, args = { p_line: r[16], p_action: action };
  if (vals) Object.assign(args, vals);
  const { error } = await sb.rpc('decide_issue', args);
  if (error) return showMsg('❌ Not saved: ' + error.message, 'err');
  await dashReload();
  showMsg(action === 'approve' ? `✅ Approved: bin ${r[2]} · ${r[3] || r[4]}` : `✅ Corrected: bin ${r[2]} · ${r[3] || r[4]}`, 'ok');
}
function issueForm(i) {
  const r = D.xList[i].line, sys = Number(r[6]);
  const f = { good: Number(r[7]) - Number(r[10]), damage: Number(r[10]), short: Number(r[8]), sold: Number(r[11]) };
  const inp = (k, label) => `<div><label>${label}</label><input id="q_${k}" type="text" inputmode="numeric" value="${f[k]}" oninput="issueSum(${sys})" style="width:90px"></div>`;
  $('xEdit').innerHTML = `<div class="card" style="border:2px solid #f59e0b">
    <b>✎ Correct: bin ${esc(r[2])} · ${esc(r[3] || r[4])} – ${esc(r[5] || '')}</b>
    <p class="muted" style="margin:6px 0">System qty is <b>${nf(sys)}</b>. Good + Damage + Short + Sold must be ${nf(sys)}.</p>
    <div class="row" style="flex-wrap:wrap;gap:10px">${inp('good', 'Good')}${inp('damage', 'Damage')}${inp('short', 'Short')}${inp('sold', 'Sold')}</div>
    <div id="q_sum" style="margin:8px 0;font-weight:700"></div>
    <label>Reason (required)</label><input id="q_note" placeholder="Why is it corrected?">
    <div class="row" style="margin-top:10px"><button class="btn-pri" style="width:auto" onclick="saveIssue(${i}, ${sys})">Save</button>
      <button class="btn-sec" onclick="$('xEdit').innerHTML=''">Cancel</button></div></div>`;
  issueSum(sys);
  $('xEdit').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function issueVals() { const v = k => $('q_' + k).value.trim(); return { good: v('good'), damage: v('damage'), short: v('short'), sold: v('sold') }; }
function issueSum(sys) {
  const v = issueVals(), ok = Object.values(v).every(x => /^[0-9]+$/.test(x)), t = ok ? Object.values(v).reduce((a, x) => a + Number(x), 0) : null;
  $('q_sum').innerHTML = !ok ? '<span style="color:#b91c1c">Use numbers only (0, 1, 2 …)</span>'
    : t === sys ? `<span style="color:#15803d">✅ Total ${t} = system qty</span>` : `<span style="color:#b91c1c">❌ Total ${t}, must be ${sys}</span>`;
}
function saveIssue(i, sys) {
  const v = issueVals(), note = $('q_note').value.trim();
  if (!Object.values(v).every(x => /^[0-9]+$/.test(x))) return showMsg('Use numbers only (0, 1, 2 …).', 'warn');
  const t = Object.values(v).reduce((a, x) => a + Number(x), 0);
  if (t !== sys) return showMsg(`Good + Damage + Short + Sold must be ${sys}. Now it is ${t}.`, 'warn');
  if (!note) return showMsg('Write the reason for the correction.', 'warn');
  decideIssue(i, 'correct', { p_good: Number(v.good), p_damage: Number(v.damage), p_short: Number(v.short), p_sold: Number(v.sold), p_note: note });
}

/* =====================================================================
   CLEAR DATA
   ===================================================================== */
async function undoCount(id, bin) {
  const why = prompt(`UNDO the count of bin ${bin}?\n\nUse this only for a WRONG count. It stays in history (marked as undone).\nThe bin goes back to its earlier count (or to Pending) and a picker can count it again.\n\nWrite the reason:`);
  if (why == null) return;
  if (!why.trim()) return showMsg('Write a reason for the undo. Nothing was changed.', 'warn');
  const { error } = await sb.rpc('undo_count', { p_session: id, p_reason: why.trim() });
  if (error) return showMsg('❌ Not undone: ' + error.message, 'err');
  await dashReload();
  showMsg(`✅ Count of bin ${bin} undone. The picker can count it again (press ⟳ Update list in the app).`, 'ok');
}
async function clearStore() {
  const st = D.one.store;
  const code = prompt(`CLEAR ALL DATA of ${st.code} – ${st.name}?\n\nEvery count, round and month result of this store is deleted. Use it to remove trial / test data.\n\nType the store code to confirm:  ${st.code}`);
  if (code == null) return;
  if (code.trim().toUpperCase() !== st.code.toUpperCase()) return showMsg('The store code did not match. Nothing was deleted.', 'warn');
  const keep = confirm('Keep the stock file of this store?\n\nOK = keep it (only counts are deleted)\nCancel = delete the stock file too');
  const { data, error } = await sb.rpc('clear_store_data', { p_store: st.id, p_keep_stock: keep });
  if (error) return showMsg('❌ Not cleared: ' + error.message, 'err');
  D.tab = 'overview';
  await dashReload();
  showMsg(`✅ ${data.store}: ${data.counts_deleted} counts deleted. Round 1 starts fresh.${data.stock_kept ? ' Stock file kept.' : ' Stock file deleted, upload a new one.'}`, 'ok');
}
async function clearAll() {
  const word = prompt('CLEAR DATA OF ALL STORES?\n\nEvery count, round and month result of EVERY store is deleted. Use it only to remove trial / test data before going live.\n\nType  DELETE ALL  to confirm:');
  if (word == null) return;
  if (word.trim().toUpperCase() !== 'DELETE ALL') return showMsg('You did not type DELETE ALL. Nothing was deleted.', 'warn');
  const keep = confirm('Keep the stock files?\n\nOK = keep them (only counts are deleted)\nCancel = delete the stock files too');
  const { data, error } = await sb.rpc('clear_all_data', { p_keep_stock: keep });
  if (error) return showMsg('❌ Not cleared: ' + error.message, 'err');
  await dashReload();
  showMsg(`✅ ${data.stores} stores cleared · ${data.counts_deleted} counts deleted.${data.stock_kept ? ' Stock files kept.' : ' Stock files deleted, upload new ones.'}`, 'ok');
}

/* =====================================================================
   EXCESS APPROVAL (store tab + "⚠ Excess approvals" view with 24 h / 48 h escalation)
   ===================================================================== */
function exLabel(st) { return st === 'unverified' ? '🔴 Unverified' : st === 'approved' ? '✅ Approved' : st === 'rejected' ? '✖ Rejected' : ''; }
function waitLabel(h) { h = Number(h) || 0; return (h >= 48 ? '🔴 ' : h >= 24 ? '🟠 ' : '') + (h < 1 ? 'under 1 h' : h + ' h') + (h >= 48 ? ' · Head' : h >= 24 ? ' · City Mgr' : ''); }
function exButtons(line) {
  return `<button class="btn-pri btn-sm" style="width:auto" onclick="decideExcess(${line},'approve')">✔ Approve</button>
    <button class="btn-sec btn-sm" onclick="decideExcess(${line},'correct')">✎ Correct</button>
    <button class="btn-red btn-sm" onclick="decideExcess(${line},'reject')">✖ Reject</button>`;
}
async function decideExcess(line, action) {
  let qty = null, note = null;
  if (action === 'approve' && !confirm('Approve this excess?\n\nIt will count as excess in the reports.')) return;
  if (action === 'reject') {
    note = prompt('Reject this excess?\n\nThe extra scans are removed from the count (kept in history).\n\nNote (optional):', '');
    if (note == null) return;
  }
  if (action === 'correct') {
    const q = prompt('Correct excess qty (0, 1, 2 …).\n0 = no excess (same as Reject).');
    if (q == null) return;
    if (!/^\d+$/.test(q.trim())) return showMsg('Enter a whole number for the qty. Nothing was changed.', 'warn');
    note = prompt('Why is the qty corrected? (needed)');
    if (note == null) return;
    if (!note.trim()) return showMsg('A note is needed to correct the qty. Nothing was changed.', 'warn');
    qty = Number(q.trim());
  }
  const { data, error } = await sb.rpc('decide_excess', { p_line: line, p_action: action, p_qty: qty, p_note: note });
  if (error) return showMsg('❌ Not saved: ' + error.message, 'err');
  await dashReload();
  loadExcessBadge();
  showMsg(`✅ Excess ${data.status} (bin ${data.bin}, excess ${data.excess}).`, 'ok');
}
async function moveDone(id, status) {
  if (!confirm(status === 'done' ? 'Mark this item as moved to its own bin?' : 'Cancel this move task?')) return;
  const { error } = await sb.rpc('move_done', { p_task: id, p_status: status });
  if (error) return showMsg('❌ Not saved: ' + error.message, 'err');
  await dashReload();
  showMsg(status === 'done' ? '✅ Marked as moved.' : '✅ Move task cancelled.', 'ok');
}
// what this person must look at: Store Manager all, City Manager 24 h+, Head 48 h+
function myExcess(q, all) { const h = ESCALATE[me.role] || 0; return (q || []).filter(x => all || Number(x[13]) >= h); }
function badge(q) {
  const n = myExcess(q).length, b = $('exBtn');
  if (!b) return;
  b.textContent = `⚠ Excess approvals${n ? ' (' + n + ')' : ''}`;
  b.className = n ? 'btn-red' : 'btn-sec';
}
async function loadExcessBadge() { const { data } = await sb.rpc('excess_queue'); if (data) badge(data); }
function renderExcessView() {
  Object.keys(T).forEach(k => delete T[k]);
  hideUpload();
  const all = !!D.exAll, list = myExcess(D.queue, all), h = ESCALATE[me.role] || 0;
  $('dashBody').innerHTML = `<div class="card"><div class="bar"><b style="font-size:17px">⚠ Excess approvals</b>
      <button class="btn-sec" onclick="D.exAll=false;${stores.length > 1 ? "pickStore('')" : `pickStore('${stores[0] ? stores[0].id : ''}')`}">← Back</button></div>
      <p class="muted" style="margin:4px 0">${h ? `You see excess that is waiting <b>${h} hours or more</b> (escalated to you).` : 'You see all waiting excess of your store(s).'}
      Waiting in total: ${(D.queue || []).length}.</p>
      ${h ? `<label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" style="width:auto" ${all ? 'checked' : ''} onchange="D.exAll=this.checked;renderExcessView()"> Show all waiting excess</label>` : ''}
    </div>` +
    tableCard('exq', `Waiting excess (${list.length})`, ['Store', 'Bin', 'SKU Code', 'Barcode', 'SKU Name', 'System Qty', 'Counted', 'Excess', 'Picker', 'Saved At', 'Waiting'],
      list.map(x => [x[2], x[4], x[5], x[6], x[7], x[14] ? nf(x[8]) : 'not in this bin', nf(x[9]), nf(x[10]), x[11], dt(x[12]), waitLabel(x[13])]),
      { action: ACT_ROLES.includes(me.role) ? i => exButtons(list[i][0]) : null, note: 'Approve = counts as excess. Reject = the extra scans are removed. Correct = set the right qty (note needed).' });
  drawAllT();
}

/* =====================================================================
   USERS & STORES (Head, City Manager, Store Manager)
   ===================================================================== */
const RL = { picker: 'Picker', store_manager: 'Store Manager', city_manager: 'City Manager', head: 'Head', store_head: 'Store Manager' };
const storeCode = id => { const s = (D.adm.stores || []).find(x => x.id === id); return s ? s.code : '#' + id; };
function renderAdmin() {
  Object.keys(T).forEach(k => delete T[k]);
  hideUpload();
  const a = D.adm, m = a.me;
  const users = a.users.filter(u => u.id !== m.id || true);
  $('dashBody').innerHTML = `<div class="card"><div class="bar"><b style="font-size:17px">👥 Users &amp; Stores</b>
      <button class="btn-sec" onclick="${stores.length > 1 ? "pickStore('')" : `pickStore('${stores[0] ? stores[0].id : ''}')`}">← Back</button></div>
      <p class="muted" style="margin:4px 0">You are <b>${RL[m.role]}</b>. ${m.role === 'head' ? 'You can manage all stores and all people.' : m.role === 'city_manager' ? 'You can manage your stores, their Store Managers and pickers.' : 'You can manage the pickers of your store.'}
      Nothing is deleted: people and stores are deactivated, so history stays. PINs are stored hashed: nobody can read them back.</p>
      <div class="row" style="flex-wrap:wrap">
        ${m.add_roles.length ? '<button class="btn-pri" style="width:auto" onclick="userForm()">+ Add user</button>' : ''}
        ${m.can_add_store ? '<button class="btn-sec" onclick="storeForm()">+ Add store</button>' : ''}
      </div></div>
    <div id="admForm"></div>` +
    tableCard('users', `People (${users.length})`, ['Name', 'User ID', 'Role', 'Stores', 'Status', 'Created'],
      users.map(u => [u.name, u.login, RL[u.role] || u.role, (u.stores || []).map(storeCode).join(', ') || (u.role === 'head' ? 'All' : ''), u.active ? 'Active' : 'Deactivated', dt(u.created_at)]),
      { action: i => users[i].id === m.id || users[i].role === 'head' ? '<span class="muted">—</span>'
          : `<button class="btn-sec btn-sm" onclick="userForm('${users[i].id}')">✎ Edit</button> <button class="btn-sec btn-sm" onclick="setPin('${users[i].id}')">🔑 PIN</button>` }) +
    tableCard('stores', `Stores (${a.stores.length})`, ['Code', 'Name', 'Bin Code', 'Status'],
      a.stores.map(s => [s.code, s.name, (s.bin_prefixes || []).join(', ') || '(none)', s.active ? 'Active' : 'Deactivated']),
      { action: m.can_edit_store ? i => `<button class="btn-sec btn-sm" onclick="storeForm(${a.stores[i].id})">✎ Edit</button>` : null }) +
    tableCard('alog', 'Change log (who, when, what)', ['When', 'By', 'Action', 'Store', 'What changed'],
      (D.admLog || []).map(l => [dt(l[0]), l[1] || '', actLabel(l[2]), l[3] || '', logText(l[2], l[4])]));
  drawAllT();
}
function randomPin() { return String(Math.floor(100000 + Math.random() * 900000)); }
function userForm(id) {
  const a = D.adm, u = id ? a.users.find(x => x.id === id) : null;
  const roles = a.me.add_roles.slice();
  if (u && !roles.includes(u.role)) roles.push(u.role);
  const active = a.stores.filter(s => s.active || (u && (u.stores || []).includes(s.id)));
  $('admForm').innerHTML = `<div class="card" style="border:2px solid #2563eb">
    <b style="font-size:16px">${u ? '✎ Edit ' + esc(u.name) : '+ Add user'}</b>
    <div class="dtop" style="margin-top:8px">
      <div style="flex:1"><label>Name</label><input id="fName" value="${esc(u ? u.name : '')}" placeholder="Full name"></div>
      <div style="flex:1"><label>User ID ${u ? '' : '(login)'}</label><input id="fLogin" value="${esc(u ? u.login : '')}" ${u ? 'disabled' : ''} placeholder="e.g. chunni.vsk" autocapitalize="none"></div>
      <div style="flex:1"><label>Role</label><select id="fRole" onchange="drawStorePick()">${roles.map(r => `<option value="${r}"${u && u.role === r ? ' selected' : ''}>${RL[r]}</option>`).join('')}</select></div>
      ${u ? `<div><label>Status</label><select id="fActive"><option value="1"${u.active ? ' selected' : ''}>Active</option><option value="0"${u.active ? '' : ' selected'}>Deactivated</option></select></div>`
          : `<div><label>PIN (6–12 digits)</label><div class="row"><input id="fPin" inputmode="numeric" value="${randomPin()}" style="width:130px"><button class="btn-sec" type="button" onclick="$('fPin').value=randomPin()">🎲</button></div></div>`}
    </div>
    <label>Store(s)</label><div id="fStores" style="max-height:220px;overflow:auto;border:1px solid #e5e7eb;border-radius:8px;padding:8px"></div>
    <div class="row" style="margin-top:12px"><button class="btn-pri" style="width:auto" onclick="saveUser(${u ? `'${u.id}'` : 'null'})">💾 Save</button>
      <button class="btn-sec" onclick="$('admForm').innerHTML=''">Cancel</button></div></div>`;
  D.formStores = active; D.formSel = u ? (u.stores || []).slice() : (active.length === 1 ? [active[0].id] : []);
  drawStorePick();
  $('admForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function drawStorePick() {
  const one = $('fRole').value === 'picker';
  $('fStores').innerHTML = D.formStores.map(s => `<label style="display:flex;gap:8px;align-items:center;font-weight:500;margin:4px 0">
    <input type="${one ? 'radio' : 'checkbox'}" name="fst" value="${s.id}" style="width:auto" ${D.formSel.includes(s.id) ? 'checked' : ''}> ${esc(s.code)} – ${esc(s.name)}${s.active ? '' : ' (deactivated)'}</label>`).join('') || '<span class="muted">No store.</span>';
}
async function saveUser(id) {
  const sel = [...document.querySelectorAll('#fStores input:checked')].map(x => Number(x.value));
  const role = $('fRole').value, name = $('fName').value.trim();
  let r;
  if (id) r = await sb.rpc('admin_save_user', { p_id: id, p_name: name, p_role: role, p_stores: sel, p_active: $('fActive').value === '1' });
  else r = await sb.rpc('admin_create_user', { p_login: $('fLogin').value.trim().toLowerCase(), p_name: name, p_role: role, p_stores: sel, p_pin: $('fPin').value.trim() });
  if (r.error) return showMsg('❌ Not saved: ' + r.error.message, 'err');
  const pin = id ? '' : $('fPin').value.trim(), login = id ? '' : r.data.login;
  await dashReload();
  showMsg(id ? '✅ Saved.' : `✅ Login made.\nUser ID: ${login}\nPIN: ${pin}\n\nGive these to the person now. The PIN cannot be shown again (it is stored hashed).`, 'ok');
}
async function setPin(id) {
  const u = D.adm.users.find(x => x.id === id), suggest = randomPin();
  const pin = prompt(`New PIN for ${u.name} (${u.login}).\n6 to 12 digits:`, suggest);
  if (pin == null) return;
  const { error } = await sb.rpc('admin_set_pin', { p_id: id, p_pin: pin.trim() });
  if (error) return showMsg('❌ PIN not changed: ' + error.message, 'err');
  await dashReload();
  showMsg(`✅ New PIN for ${u.login}: ${pin.trim()}\nGive it to the person now. It cannot be shown again.`, 'ok');
}
function storeForm(id) {
  const a = D.adm, s = id ? a.stores.find(x => x.id === id) : null, head = a.me.role === 'head';
  $('admForm').innerHTML = `<div class="card" style="border:2px solid #2563eb">
    <b style="font-size:16px">${s ? '✎ Edit store ' + esc(s.code) : '+ Add store'}</b>
    <div class="dtop" style="margin-top:8px">
      <div style="flex:1"><label>Store code</label><input id="sCode" value="${esc(s ? s.code : '')}" ${head ? '' : 'disabled'} placeholder="QK DEL DSVK"></div>
      <div style="flex:2"><label>Store name</label><input id="sName" value="${esc(s ? s.name : '')}" placeholder="Nykaa Now Vasant Kunj"></div>
      <div style="flex:1"><label>Bin code (comma for more)</label><input id="sPre" value="${esc(s ? (s.bin_prefixes || []).join(', ') : '')}" placeholder="VSK"></div>
      ${head ? `<div><label>Status</label><select id="sActive"><option value="1"${!s || s.active ? ' selected' : ''}>Active</option><option value="0"${s && !s.active ? ' selected' : ''}>Deactivated</option></select></div>` : ''}
    </div>
    <p class="muted">Only bins that start with the bin code are counted (example: VSK counts VSK-A-R1-L1-B1).</p>
    <div class="row"><button class="btn-pri" style="width:auto" onclick="saveStore(${s ? s.id : 'null'})">💾 Save</button>
      <button class="btn-sec" onclick="$('admForm').innerHTML=''">Cancel</button></div></div>`;
  $('admForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function saveStore(id) {
  const s = id ? D.adm.stores.find(x => x.id === id) : null;
  const act = $('sActive') ? $('sActive').value === '1' : (s ? s.active : true);
  if (s && s.active && !act && !confirm(`Deactivate ${s.code}?\n\nIt disappears from dashboards and its pickers cannot count. History stays. You can activate it again later.`)) return;
  const { error } = await sb.rpc('admin_save_store', { p_id: id, p_code: $('sCode').value.trim(), p_name: $('sName').value.trim(),
    p_prefixes: $('sPre').value.split(',').map(x => x.trim()).filter(Boolean), p_active: act });
  if (error) return showMsg('❌ Not saved: ' + error.message, 'err');
  const { data: st } = await sb.from('stores').select('id,code,name,bin_prefixes').order('code');
  if (st) { stores = st; findStore($('dFind') ? $('dFind').value : ''); }
  await dashReload();
  showMsg('✅ Store saved.', 'ok');
}

/* ---------- Change log text ---------- */
const ACTS = { user_create: 'User added', user_update: 'User changed', user_deactivate: 'User deactivated', user_activate: 'User activated', user_pin: 'PIN changed',
  store_create: 'Store added', store_update: 'Store changed', store_deactivate: 'Store deactivated', store_activate: 'Store activated',
  excess_approve: 'Excess approved', excess_reject: 'Excess rejected', excess_correct: 'Excess corrected', move_done: 'Item moved', move_cancelled: 'Move cancelled',
  recount: 'Recount by picker', issue_approve: 'Short/Dmg/Sold approved', issue_correct: 'Short/Dmg/Sold corrected',
  undo_count: 'Count undone', clear_store_data: 'Store data cleared', delete_count: 'Count deleted (old)' };
function actLabel(a) { return ACTS[a] || a; }
function logText(a, d) {
  d = d || {};
  const diff = (b, f) => Object.keys(f || {}).filter(k => JSON.stringify((b || {})[k]) !== JSON.stringify(f[k])).map(k => `${k}: ${fmtv(b[k])} → ${fmtv(f[k])}`).join(' · ');
  const fmtv = v => Array.isArray(v) ? v.join(', ') : v === true ? 'yes' : v === false ? 'no' : v == null || v === '' ? '–' : String(v);
  if (a === 'user_create') return `${d.login} (${d.name}) as ${RL[d.role] || d.role} · ${d.stores || ''}`;
  if (/^user_(update|activate|deactivate)$/.test(a)) return `${d.login}: ${diff(d.before, d.after) || 'no change'}`;
  if (a === 'user_pin') return `New PIN for ${d.login} (${d.name})`;
  if (a === 'store_create') return `${d.code} – ${d.name} · bin code ${fmtv(d.bin_code)}`;
  if (/^store_/.test(a)) return `${(d.before || {}).code}: ${diff(d.before, d.after) || 'no change'}`;
  if (/^excess_/.test(a)) return `Bin ${d.bin} · ${d.sku} ${d.name || ''}: excess ${d.excess_before} → ${d.excess_after}${d.note ? ' · ' + d.note : ''}`;
  if (a === 'recount') { const f = o => `good ${o.good} · damage ${o.damage} · short ${o.short} · excess ${o.excess}`;
    return `Bin ${d.bin} · ${d.sku} ${d.name || ''}: first ${f(d.first)}${d.first.by ? ' (' + d.first.by + ')' : ''} → recount ${f(d.recount)}`; }
  if (/^issue_/.test(a)) { const f = o => o ? `good ${o.good} · damage ${o.damage} · short ${o.short} · sold ${o.sold}` : '';
    return `Bin ${d.bin} · ${d.sku} ${d.name || ''}: ${d.after ? f(d.before) + ' → ' + f(d.after) : 'approved (' + f(d.before) + ')'}${d.note ? ' · ' + d.note : ''}`; }
  if (/^move_/.test(a)) return `${d.sku} ${d.name || ''} · ${d.qty} from ${d.from_bin} to ${d.to_bins || '?'}`;
  if (a === 'undo_count') return `Bin ${d.bin} (counted ${dd(d.count_date)} by ${d.picker}, ${d.skus} SKUs) · reason: ${d.reason}`;
  if (a === 'clear_store_data') return `${d.store}: ${d.counts} counts deleted${d.keep_stock ? ', stock file kept' : ', stock file deleted'}`;
  return JSON.stringify(d);
}
