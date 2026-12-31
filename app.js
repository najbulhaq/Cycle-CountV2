/* =====================================================================
   CYCLE COUNT – HHD app (Supabase + PWA). Plain JavaScript, no build step.
   Picker : login → bin → blind count → saved on the phone → sent to Supabase (works offline)
   Manager: upload stock file (dashboard comes in the next step)
   ===================================================================== */
const APP_VERSION = '2.6.0';
const XLSX_URL  = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
const DRAFT_V = 3;                     // drafts of older app versions are not used

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').trim().toLowerCase();
const strip0 = s => norm(s).replace(/^0+/, '');
const normBin = s => String(s ?? '').toUpperCase().replace(/\s+/g, '');
const keyOf = i => norm(i.code) + '|' + norm(i.barcode);
const num = v => Number(v) || 0;
const sortN = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

/* ---------- Small store on the phone (IndexedDB): survives reload, offline, app close ---------- */
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('cyclecount', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode), req = fn(t.objectStore('kv'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  };
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)) };
})();

/* ---------- State ---------- */
let me = null;              // { id, name, login, role, store_id, store_code, store_name, today }
let data = null;            // picker_download() + at
let bins = {};              // bin -> { bin, rack, status, newS, up, by, date }
let binOrder = [];
let skus = {};              // bin -> [{ code, barcode, name, tag, sys }]
let items = new Map();      // code / barcode (lower) -> { code, barcode, name }
let queue = [], failed = [], done = {}, drafts = {}, sent = [];
let cur = null;             // the open bin
let hit = -1, filter = 'all';
const K = n => n + ':' + (me ? me.id : '');
const save = n => DB.set(K(n), { queue, failed, done, drafts, sent }[n]);

/* ---------- Messages, sound ---------- */
function showMsg(t, type) { const m = $('msg'); m.textContent = t; m.className = 'msg ' + type; window.scrollTo(0, 0); }
function clearMsg() { $('msg').className = 'msg'; }
function setStatus(t, ok) { $('status').innerHTML = t; $('status').style.color = ok ? '#166534' : '#b91c1c'; }
let actx;
function beep(ok) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = ok ? 1300 : 280; g.gain.value = 0.08;
    o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + (ok ? 0.07 : 0.3));
  } catch (e) {}
  if (navigator.vibrate) navigator.vibrate(ok ? 50 : [90, 60, 90]);
}
function errText(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  return /failed to fetch|network|load failed/i.test(m) ? 'No network. Try again.' : m;
}
function timeAgo(t) {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago';
}
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
function deviceId() {
  let d = localStorage.getItem('cc_device');
  if (!d) { d = uuid(); localStorage.setItem('cc_device', d); }
  return d;
}
function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}
const ROLE = { picker: 'Picker', store_head: 'Store Manager', store_manager: 'Store Manager', city_manager: 'City Manager', head: 'Head' };

/* =====================================================================
   START + LOGIN
   ===================================================================== */
async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem('cc_me')); } catch (e) {}
  const { data: s } = await sb.auth.getSession();
  if (!s || !s.session) { localStorage.removeItem('cc_me'); return showLogin(); }
  me = cached && cached.id === s.session.user.id ? cached : null;
  if (navigator.onLine || !me) {
    try { await loadMe(); }
    catch (e) { if (!me) { showLogin(); $('lerr').textContent = errText(e); return; } }
  }
  enter();
}
function showLogin() {
  $('loginBox').classList.remove('hide');
  $('sub').textContent = 'Version ' + APP_VERSION;
  setTimeout(() => $('lu').focus(), 50);
}
async function loadMe() {
  const { data: m, error } = await sb.rpc('me');
  if (error) throw error;
  if (!m) throw new Error('Your login has no role yet. Ask your manager.');
  me = m;
  localStorage.setItem('cc_me', JSON.stringify(m));
}
async function doLogin(ev) {
  ev.preventDefault();
  const id = $('lu').value.trim().toLowerCase(), pin = $('lp').value.trim();
  const email = id.includes('@') ? id : id + '@' + EMAIL_DOMAIN;
  $('lerr').textContent = 'Checking…'; $('lbtn').disabled = true;
  try {
    const { error } = await sb.auth.signInWithPassword({ email, password: pin });
    if (error) throw error;
    await loadMe();
    $('lp').value = ''; $('lerr').textContent = '';
    $('loginBox').classList.add('hide');
    enter();
  } catch (e) {
    $('lerr').textContent = /invalid login/i.test(e.message || '') ? 'Wrong User ID or PIN' : errText(e);
    await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  } finally { $('lbtn').disabled = false; }
}
async function logout() {
  if (queue.length && !confirm(queue.length + ' count(s) are not sent yet. They stay on this phone and are sent after you log in again.\n\nLog out?')) return;
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  localStorage.removeItem('cc_me');
  location.reload();
}
function enter() {
  $('who').textContent = '· ' + me.name;
  if (me.role === 'picker') pickerStart(); else managerStart();
}

/* =====================================================================
   PICKER
   ===================================================================== */
async function pickerStart() {
  $('pickTabs').classList.remove('hide');
  $('syncBadge').classList.remove('hide');
  const got = await Promise.all(['queue', 'failed', 'done', 'drafts', 'sent', 'data'].map(n => DB.get(K(n))));
  [queue, failed, done, drafts, sent] = [got[0] || [], got[1] || [], got[2] || {}, got[3] || {}, got[4] || []];
  if (got[5]) useData(got[5]);
  else $('sub').textContent = me.store_code + ' · no list yet';
  showTab('count');
  if (navigator.onLine) { await refreshData(false); loadRecount(false); }
  else if (!data) showMsg('No stock list on this phone yet. Connect to the internet once.', 'warn');
  window.addEventListener('online', () => { drawBadge(); syncNow(); });
  window.addEventListener('offline', drawBadge);
  setInterval(syncNow, 20000);
  syncNow();
  const last = Object.keys(drafts).sort((a, b) => drafts[b].at - drafts[a].at)[0];
  if (last && bins[last]) { openBin(last, true); setStatus('↩️ Your unfinished count was restored.', true); }
}

function useData(d) {
  data = d; bins = {}; skus = {}; items = new Map(); infoIndex = null;
  d.bins.forEach(b => { bins[b[0]] = { bin: b[0], rack: b[1], status: b[2], newS: b[3], up: b[4], by: b[5], date: b[6] }; });
  binOrder = Object.keys(bins).sort(sortN);
  d.skus.forEach(s => (skus[s[0]] = skus[s[0]] || []).push({ code: s[1], barcode: s[2], name: s[3], tag: s[4], sys: Number(s[5]) || 0 }));
  d.items.forEach(i => {
    const it = { code: i[0], barcode: i[1], name: i[2] };
    [i[0], i[1]].forEach(x => {
      const k = norm(x), z = strip0(x);
      if (k && !items.has(k)) items.set(k, it);
      if (z && !items.has('0:' + z)) items.set('0:' + z, it);
    });
  });
  // the server list already knows bins that were sent before this list was made
  Object.keys(done).forEach(b => { if (done[b].syncedAt && done[b].syncedAt < d.at) delete done[b]; });
  save('done');
  $('sub').textContent = `${d.store_code} · ${binOrder.length} bins · list ${timeAgo(d.at)}`;
  renderBins();
}

let refreshing = false;
async function refreshData(manual) {
  if (refreshing) return;
  if (!navigator.onLine) { if (manual) showMsg('No internet. The list on this phone is used.', 'warn'); return; }
  refreshing = true;
  const at = Date.now();
  if (manual) $('sub').textContent = 'Updating list…';
  try {
    const { data: d, error } = await sb.rpc('picker_download');
    if (error) throw error;
    d.at = at;
    await DB.set(K('data'), d);
    useData(d);
    if (manual) showMsg('✅ Bin list updated.', 'ok');
  } catch (e) {
    showMsg('Bin list not updated: ' + errText(e), 'err');
    if (data) useData(data);
  } finally { refreshing = false; }
}

/* ---------- Bin list ---------- */
function binState(b) {
  if (done[b]) return 'done';
  const s = bins[b] && bins[b].status;
  return s === 'Partial' ? 'recount' : s === 'Complete' ? 'done' : 'pending';
}
function setFilter(f) { filter = f; $('binSearch').value = ''; renderBins(); }
function renderBins() {
  const q = normBin($('binSearch').value);
  const n = { all: binOrder.length, pending: 0, recount: 0, done: 0 };
  binOrder.forEach(b => n[binState(b)]++);
  $('binFilter').innerHTML = [['all', 'All'], ['pending', 'Pending'], ['recount', 'Recount'], ['done', 'Counted']].map(f =>
    `<button type="button" class="${filter === f[0] ? 'on' : ''}" onclick="setFilter('${f[0]}')">${f[1]}<b>${n[f[0]]}</b></button>`).join('');
  const list = binOrder.filter(b => (filter === 'all' || binState(b) === filter) && (!q || normBin(b).includes(q)));
  const lab = { pending: '', recount: '  ⚠ recount', done: '  ✓ counted' };
  $('binSel').innerHTML = `<option value="">— Select bin (${list.length}) —</option>` + list.map(b =>
    `<option value="${esc(b)}">${esc(b)}${lab[binState(b)]}${done[b] && !done[b].syncedAt ? ' ⏳' : ''}${drafts[b] ? ' ✎' : ''}</option>`).join('');
  if (cur) $('binSel').value = cur.bin;
}
function findBin(text, exactOnly) {
  const t = normBin(text);
  if (!t) return '';
  if (bins[t]) return t;
  const exact = binOrder.find(b => normBin(b) === t);
  if (exact || exactOnly) return exact || '';
  const part = binOrder.filter(b => normBin(b).includes(t));
  return part.length === 1 ? part[0] : '';
}
function binEnter(text) {
  if (!String(text || '').trim()) return;
  const b = findBin(text);
  if (!b) {
    $('binStatus').innerHTML = '⚠️ <b>' + esc(text) + '</b>: bin not found. Pick it from the list, or press ⟳ Update list.';
    beep(false); renderBins(); return;
  }
  openBin(b);
}

/* ---------- Open a bin ---------- */
// One card per SKU. good / damage come ONLY from scans. short / sold are typed (Not Available reasons).
const blank = s => Object.assign({}, s, { good: 0, damage: 0, short: 0, sold: 0, remarks: '', open: false, excessOk: false });
const total = i => i.good + i.damage + i.short + i.sold;
const pendingOf = i => i.extra ? 0 : Math.max(i.sys - total(i), 0);
const excessOf = i => i.extra ? i.good + i.damage : Math.max(i.good + i.damage - (i.sys - i.sold), 0);
const touched = i => i.good || i.damage || i.short || i.sold || !!i.remarks;

function openBin(b, silent) {
  hideExcess();
  const base = (skus[b] || []).map(blank), d = drafts[b];
  if (d && d.v === DRAFT_V) {
    cur = JSON.parse(JSON.stringify(d));
    const have = new Set(cur.items.map(keyOf)), now = new Map(base.map(s => [keyOf(s), s]));
    cur.items.forEach(i => {
      const n = now.get(keyOf(i));
      if (!i.extra && n) { i.tag = n.tag; i.sys = n.sys; }                    // the system qty may have changed
      else if (!i.extra) { i.extra = true; i.tag = ''; i.sys = 0; i.short = 0; i.sold = 0; i.excessOk = true; }
    });
    base.forEach(s => { if (!have.has(keyOf(s))) cur.items.push(s); });   // SKUs that came after the draft
  } else {
    cur = { v: DRAFT_V, bin: b, id: uuid(), openedAt: Date.now(), mode: 'good', items: base };
  }
  cur.mode = 'good';
  hit = -1;
  $('binSearch').value = ''; $('binStatus').textContent = '';
  $('countCard').classList.remove('hide');
  $('binTitle').textContent = 'Bin: ' + b;
  const info = bins[b] || {}, st = binState(b);
  $('binNote').textContent =
    st === 'recount' ? `⚠️ Recount needed: ${[info.newS ? info.newS + ' new SKU' : '', info.up ? info.up + ' qty changed' : ''].filter(Boolean).join(', ')}. Count EVERY SKU again.`
    : st === 'done' ? `ℹ️ Already counted${info.by ? ' by ' + info.by : ''}${info.date ? ' on ' + info.date : ''}${done[b] ? ' on this phone' : ''}. Count again only if needed.` : '';
  setStatus('', true);
  $('pendBox').className = 'msg';
  drawMode(); renderBins(); render();
  if (!silent) beep(true);
  $('countCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  focusScan();
}
function closeBin() {
  if (!cur) return;
  saveDraft();
  if (cur.items.some(touched)) showMsg(`Bin ${cur.bin} is NOT submitted. Your counts are kept on this phone (✎ in the list).`, 'warn');
  cur = null; hit = -1; hideExcess();
  $('countCard').classList.add('hide');
  renderBins();
  $('binSearch').focus();
}
function saveDraft() {
  if (!cur) return;
  if (cur.items.some(touched)) drafts[cur.bin] = Object.assign({}, cur, { at: Date.now() });
  else delete drafts[cur.bin];
  save('drafts');
}

/* ---------- Good / Damage scan mode ---------- */
function setMode(m) { if (!cur) return; cur.mode = m; drawMode(); focusScan(); }
function drawMode() {
  const dmg = cur && cur.mode === 'damage';
  $('mGood').className = dmg ? 'btn-sec' : 'btn-pri';
  $('mDmg').className = dmg ? 'btn-red' : 'btn-sec';
  $('modeNote').textContent = dmg ? '⚠️ DAMAGE MODE: every scan is counted as Damage / Non-saleable. Press ✅ Good when done.' : '';
  $('scan').style.borderColor = dmg ? '#dc2626' : '';
}

/* ---------- Scanning inside a bin ---------- */
function matchItem(t) {
  let i = cur.items.findIndex(it => norm(it.barcode) === t || norm(it.code) === t);
  if (i < 0) { const z = strip0(t); if (z) i = cur.items.findIndex(it => strip0(it.barcode) === z && it.barcode); }
  return i;
}
function itemEnter(text) {
  const t = norm(text);
  if (!t || !cur || exPending) return;
  const field = cur.mode === 'damage' ? 'damage' : 'good';
  let i = matchItem(t);
  if (i < 0) {
    const asBin = findBin(text, true);                       // a bin label was scanned
    if (asBin) {
      if (asBin === cur.bin) { setStatus('This is the bin you are counting. Scan the items.', true); return; }
      if (confirm(`${asBin} is a bin.\n\nLeave ${cur.bin} (counts stay saved) and open ${asBin}?`)) { saveDraft(); openBin(asBin); }
      return;
    }
    const it = items.get(t) || items.get('0:' + strip0(t));
    return askExcess(it
      ? { kind: 'other', item: it, field, text: `<b>${esc(it.name)}</b><br>Code ${esc(it.code)} · Barcode ${esc(it.barcode)}<br><br>This item is <b>NOT in bin ${esc(cur.bin)}</b> as per system.` }
      : { kind: 'unknown', item: { code: '', barcode: String(text).trim(), name: 'Unknown item' }, field, text: `Barcode <b>${esc(String(text).trim())}</b> is <b>not in the stock file</b>.` });
  }
  const it = cur.items[i];
  if (it.extra || total(it) < it.sys) { it[field]++; return scanned(i, field); }
  if (it.short > 0) { it.short--; it[field]++; scanned(i, field); return setStatus(`✅ <b>${esc(it.name)}</b>: 1 short piece was found. Short is now ${it.short}.`, true); }
  if (it.excessOk) { it[field]++; return scanned(i, field, true); }
  askExcess({ kind: 'more', i, field, text: `<b>${esc(it.name)}</b><br>System qty is <b>${it.sys}</b>, you already have <b>${total(it)}</b>.<br><br>This scan is <b>MORE than the system qty</b>.` });
}
function scanned(i, field, excess) {
  if (i > 0) { cur.items.unshift(cur.items.splice(i, 1)[0]); i = 0; }   // the scanned SKU moves to the top of the list
  const it = cur.items[i];
  hit = i; render(); saveDraft();
  if (excess) beep(false); else beep(true);
  setStatus(`${field === 'damage' ? '⚠️ Damage' : '✅'} <b>${esc(it.name)}</b> → ${it.extra || excess ? 'EXCESS ' + excessOf(it) : 'pending ' + pendingOf(it)}`, !excess);
  const el = $('sku' + hit), box = $('scan').closest('.card') || $('skuList');
  if (hit > 0 && el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });      // a SKU with damage etc. stays in the bottom group
  else if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });            // scan box + top card in view
  focusScan();
}

/* ---------- Excess popup: red, beep, vibrate. Confirm excess or remove the scan ---------- */
let exPending = null;
function askExcess(x) {
  exPending = x;
  $('exText').innerHTML = x.text + `<br><br>Check it again. Is it really here?`;
  $('exBox').classList.remove('hide');
  $('scan').blur();
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); [0, .35, .7].forEach(d => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 260; g.gain.value = .12; o.connect(g); g.connect(actx.destination); o.start(actx.currentTime + d); o.stop(actx.currentTime + d + .25); }); } catch (e) {}
  if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 300]);
}
function hideExcess() { exPending = null; $('exBox').classList.add('hide'); }
function exDecide(yes) {
  const x = exPending;
  hideExcess();
  if (!x || !cur) return;
  if (!yes) { setStatus('Scan removed. Nothing was added.', true); beep(true); return focusScan(); }
  if (x.kind === 'more') { const it = cur.items[x.i]; it.excessOk = true; it[x.field]++; return scanned(x.i, x.field, true); }
  cur.items.unshift(Object.assign(blank(x.item), { tag: '', extra: true, excessOk: true, sys: 0, [x.field]: 1 }));
  scanned(0, x.field, true);
}

/* ---------- SKU cards ---------- */
function cardClass(it) { return it.extra || excessOf(it) > 0 ? 'extra' : pendingOf(it) === 0 ? 'done' : ''; }
// SKUs with Short / Sold / Damage go to the bottom of the list, so the picker checks them again before saving
function hasIssue(it) { return it.short > 0 || it.sold > 0 || it.damage > 0; }
function arrange() {
  const keep = hit >= 0 ? cur.items[hit] : null;
  cur.items = cur.items.filter(x => !hasIssue(x)).concat(cur.items.filter(hasIssue));
  hit = keep ? cur.items.indexOf(keep) : -1;
}
function render() {
  if (!cur) return;
  arrange();
  const firstIssue = cur.items.findIndex(hasIssue);
  $('skuList').innerHTML = cur.items.map((it, i) => {
    const pend = pendingOf(it), ex = excessOf(it);
    return (i === firstIssue ? '<div class="issuehead">⚠ Short / Sold / Damage – check these again before you save</div>' : '') + `
  <div class="sku ${cardClass(it)} ${i === hit ? 'hit' : ''} ${it.open ? 'open' : ''}" id="sku${i}">
    ${it.extra ? '<span class="tag extra">EXCESS – not in system for this bin</span>' : ex > 0 ? `<span class="tag extra">EXCESS +${ex}</span>` : ''}${it.tag === 'new' ? '<span class="tag new">🆕 NEW SKU</span>' : ''}${it.tag === 'up' ? '<span class="tag up">🔼 QTY CHANGED</span>' : ''}${it.damage ? '<span class="tag dmg">Damage ' + it.damage + '</span>' : ''}${it.short ? '<span class="tag dmg">Short ' + it.short + '</span>' : ''}${it.sold ? '<span class="tag sold">Sold ' + it.sold + '</span>' : ''}
    <div class="nm">${esc(it.name)}</div>
    <div class="meta">Code: ${esc(it.code || '–')} &nbsp;|&nbsp; Barcode: ${esc(it.barcode || '–')}</div>
    <div class="qgrid">
      <div><span>System</span><b>${it.extra ? 0 : it.sys}</b></div>
      <div><span>Scanned</span><b>${it.good}</b></div>
      <div class="${pend ? 'pend' : 'ok'}"><span>${it.extra ? 'Excess' : 'Pending'}</span><b>${it.extra ? ex : pend}</b></div>
    </div>
    <div class="qtyrow">
      <button type="button" class="btn-sec" style="width:auto;font-size:14px;padding:10px" onclick="unscan(${i},'good')" ${it.good ? '' : 'disabled'}>− Remove 1 scan</button>
      ${it.extra ? '' : `<button type="button" class="${it.short || it.sold || it.damage ? 'btn-red' : 'btn-sec'}" style="width:auto;font-size:14px;padding:10px;margin-left:auto" onclick="toggleMore(${i})">${it.open ? '▲' : '▼'} Not Available</button>`}
    </div>
    <div class="more">
      ${it.extra ? '' : `
      <div><label>Short qty (not found)</label><input type="text" inputmode="numeric" autocomplete="off" value="${it.short || ''}" placeholder="0" oninput="setReason(${i},'short',this)" onchange="render()" onkeydown="if(event.key==='Enter'){event.preventDefault();focusScan();}"></div>
      <div><label>Sold qty (already sold)</label><input type="text" inputmode="numeric" autocomplete="off" value="${it.sold || ''}" placeholder="0" oninput="setReason(${i},'sold',this)" onchange="render()" onkeydown="if(event.key==='Enter'){event.preventDefault();focusScan();}"></div>
      <div class="rm"><label>Damage / Non-saleable: SCAN each piece</label>
        <div class="row"><button type="button" class="btn-red" style="flex:1" onclick="setMode('damage')">⚠ Scan damaged pieces</button>
        <span style="font-weight:700;padding:0 8px">${it.damage}</span>
        <button type="button" class="btn-sec" onclick="unscan(${i},'damage')" ${it.damage ? '' : 'disabled'}>− 1</button></div></div>`}
      <div class="rm"><label>Remarks</label><input value="${esc(it.remarks)}" placeholder="Remarks" oninput="cur.items[${i}].remarks=this.value;saveDraft()"></div>
    </div>
  </div>`; }).join('') || '<p class="muted">The system has no SKU in this bin. Scan what you find here.</p>';
  progress();
}
function progress() {
  const sys = cur.items.filter(i => !i.extra), c = sys.filter(i => pendingOf(i) === 0).length;
  const pend = sys.reduce((t, i) => t + pendingOf(i), 0), ex = cur.items.reduce((t, i) => t + excessOf(i), 0);
  $('progress').innerHTML = `${c}/${sys.length} SKUs done · <b style="color:${pend ? '#b91c1c' : '#166534'}">pending ${pend} pcs</b>${ex ? ` · <b style="color:#7c3aed">excess ${ex}</b>` : ''}`;
}
function unscan(i, field) {
  const it = cur.items[i];
  if (!it[field]) return;
  it[field]--;
  if (!excessOf(it) && !it.extra) it.excessOk = false;
  if (it.extra && !it.good && !it.damage && !it.remarks) cur.items.splice(i, 1);   // an extra item with no scan left goes away
  hit = -1; render(); saveDraft(); focusScan();
}
// Short / Sold are typed. They can never push the SKU over its system qty.
function setReason(i, f, input) {
  const it = cur.items[i], raw = String(input.value).trim();
  if (/[^0-9]/.test(raw) || raw.length > 5) { input.value = it[f] || ''; focusScan(); return itemEnter(raw); }   // letters or a long number = a barcode scanned into the box
  let v = raw === '' ? 0 : Math.floor(Number(raw));
  if (!(v >= 0)) v = 0;
  const max = Math.max(it.sys - (it.good + it.damage + (f === 'short' ? it.sold : it.short)), 0);
  if (v > max) { v = max; input.value = v || ''; setStatus(`Only ${max} can be ${f} for this SKU (system ${it.sys}).`, false); beep(false); }
  it[f] = v;
  const el = $('sku' + i);
  if (el) { el.className = `sku ${cardClass(it)} ${i === hit ? 'hit' : ''} ${it.open ? 'open' : ''}`; const p = el.querySelector('.qgrid div:nth-child(3)'); p.className = pendingOf(it) ? 'pend' : 'ok'; p.querySelector('b').textContent = pendingOf(it); }
  progress(); saveDraft();
}
function toggleMore(i) { cur.items[i].open = !cur.items[i].open; render(); }

/* ---------- HHD scanner focus + keyboard ---------- */
function focusScan() { if (cur && !exPending) setTimeout(() => $('scan').focus(), 30); }
function toggleKeyboard() {
  const on = $('scan').getAttribute('inputmode') === 'none';
  $('scan').setAttribute('inputmode', on ? 'text' : 'none');
  localStorage.setItem('cc_kb', on ? '1' : '0');
  $('kbBtn').style.background = on ? '#2563eb' : '';
  $('scan').blur(); focusScan();
}
// A scanner "types" fast + Enter. If nothing has focus while a bin is open, send the keys to the scan box.
document.addEventListener('keydown', e => {
  const a = document.activeElement, inRecount = !$('tabRecount').classList.contains('hide');
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (inRecount ? !rc : (!cur || exPending)) return;
  if (!a || a === document.body || a.tagName === 'BUTTON' || a.tagName === 'SELECT') {
    if (e.key.length === 1 || e.key === 'Enter') $(inRecount ? 'rcScan' : 'scan').focus();
  }
}, true);

/* ---------- Submit (saved on the phone first, then sent) ---------- */
// Save only when, for every SKU, scanned + reasons = system qty.
async function submitBin() {
  if (!cur || exPending) return;
  const pend = cur.items.filter(i => pendingOf(i) > 0);
  if (pend.length) {
    $('pendBox').className = 'msg err';
    $('pendBox').innerHTML = `<b>❌ Cannot save. ${pend.length} SKU(s) are pending:</b><br>` + pend.slice(0, 30).map(i =>
      `• ${esc(i.code || i.barcode)} – ${esc(i.name)}: <b>pending ${pendingOf(i)}</b>`).join('<br>') + (pend.length > 30 ? '<br>…' : '') +
      '<br><br>Scan the missing pieces, or press ▼ Not Available and enter Short / Sold, or scan them as Damage.';
    beep(false);
    $('pendBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  $('pendBox').className = 'msg';
  const ex = cur.items.reduce((t, i) => t + excessOf(i), 0);
  if (!confirm(`Submit bin ${cur.bin}?` + (ex ? `\n\nIt has ${ex} EXCESS piece(s). A manager will check them.` : ''))) return;
  const p = {
    id: cur.id, bin: cur.bin, device_id: deviceId(),
    started_at: new Date(cur.openedAt).toISOString(), ended_at: new Date().toISOString(),
    lines: cur.items.filter(i => !i.extra || i.good || i.damage).map(i => ({
      sku: i.code || '', barcode: i.barcode || '', name: i.name || '',
      good: i.good, damage: i.damage, short: i.short, sold: i.sold, remarks: i.remarks || '' }))
  };
  const b = cur.bin;
  queue.push({ p, at: Date.now(), tries: 0 });
  done[b] = { at: Date.now() };
  delete drafts[b];
  await Promise.all([save('queue'), save('done'), save('drafts')]);
  cur = null; hit = -1;
  $('countCard').classList.add('hide');
  showMsg(`✅ Bin ${b} saved on this phone.` + (navigator.onLine ? ' Sending…' : ' It will be sent when the network comes back.'), 'ok');
  renderBins(); drawBadge();
  $('binSearch').focus();
  syncNow();
}

/* ---------- Send waiting counts ---------- */
let syncing = false;
function isPermanent(e) {
  const c = String((e && e.code) || '');
  return c === 'P0001' || c.startsWith('22') || c.startsWith('23');   // the server said NO (wrong data), not a network problem
}
async function syncNow() {
  if (!me || me.role !== 'picker') return;
  drawBadge();
  if (syncing || !queue.length || !navigator.onLine) return;
  syncing = true;
  try {
    while (queue.length && navigator.onLine) {
      const job = queue[0];
      const { data: r, error } = await sb.rpc('submit_count', { p: job.p });
      if (error) {
        if (!isPermanent(error)) { job.tries++; job.lastError = errText(error); await save('queue'); break; }   // try again later
        queue.shift();
        failed.push(Object.assign({}, job, { error: error.message, failedAt: Date.now() }));
        if (!queue.some(q => q.p.bin === job.p.bin)) delete done[job.p.bin];
        await Promise.all([save('queue'), save('failed'), save('done')]);
        showMsg(`⚠️ Bin ${job.p.bin} was NOT saved:\n${error.message}\n\nOpen the 👤 Me tab and press "Open again" to fix it.`, 'err');
        beep(false);
        continue;
      }
      queue.shift();
      if (done[job.p.bin] && !queue.some(q => q.p.bin === job.p.bin)) done[job.p.bin].syncedAt = Date.now();
      sent.unshift({ bin: job.p.bin, skus: r.skus, at: Date.now() });
      sent = sent.slice(0, 30);
      await Promise.all([save('queue'), save('done'), save('sent')]);
    }
  } finally {
    syncing = false;
    drawBadge(); renderBins();
    if (!$('tabMe').classList.contains('hide')) renderMe();
  }
  if (!queue.length && !cur && data && Date.now() - data.at > 10 * 60 * 1000) refreshData(false);
}
function drawBadge() {
  const b = $('syncBadge');
  if (!me || me.role !== 'picker') return;
  const off = !navigator.onLine;
  if (failed.length) { b.className = 'bad'; b.textContent = `⚠️ ${failed.length} not saved`; }
  else if (queue.length) { b.className = 'wait'; b.textContent = `${off ? '📴 ' : '⏳ '}${queue.length} waiting`; }
  else { b.className = off ? '' : 'ok'; b.textContent = off ? '📴 Offline' : '✓ All sent'; }
}
function showSyncPanel() { showTab('me'); }

/* ---------- Me tab: waiting / not saved / sent ---------- */
function renderMe() {
  $('meCard').innerHTML = `<b>${esc(me.name)}</b> <span class="muted">(${esc(me.login)})</span><br>
    <span class="muted">${ROLE[me.role]} · ${esc(me.store_code)} – ${esc(me.store_name)}<br>App version ${APP_VERSION} · ${navigator.onLine ? 'Online' : 'Offline'}</span>
    <div class="row" style="margin-top:12px">
      <button class="btn-sec grow" onclick="syncNow()">⇅ Send now</button>
      <button class="btn-sec grow" onclick="refreshData(true)">⟳ Update list</button>
      <button class="btn-red" onclick="logout()">Logout</button></div>`;
  const t = x => new Date(x).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  $('syncCard').innerHTML =
    (failed.length ? `<b style="color:#991b1b">⚠️ Not saved (${failed.length})</b><table>${failed.map((f, i) => `<tr><td><b>${esc(f.p.bin)}</b><br><span class="muted">${esc(f.error)}</span></td>
      <td style="white-space:nowrap"><button class="btn-sec btn-sm" onclick="fixFailed(${i})">Open again</button> <button class="btn-sm btn-red" onclick="dropFailed(${i})">Delete</button></td></tr>`).join('')}</table><br>` : '') +
    `<b>⏳ Waiting to send (${queue.length})</b>` + (queue.length ? `<table>${queue.map(q => `<tr><td>${esc(q.p.bin)}</td><td class="muted">${t(q.at)}${q.lastError ? '<br>' + esc(q.lastError) : ''}</td></tr>`).join('')}</table>` : '<p class="muted">Nothing waiting.</p>') +
    `<br><b>✓ Sent (last ${sent.length})</b>` + (sent.length ? `<table>${sent.map(s => `<tr><td>${esc(s.bin)}</td><td>${esc(s.skus)} SKUs</td><td class="muted">${t(s.at)}</td></tr>`).join('')}</table>` : '<p class="muted">Nothing sent yet.</p>');
}
function fixFailed(i) {
  const f = failed[i];
  if (!bins[f.p.bin]) return showMsg(`Bin ${f.p.bin} is not in the current list any more. You can only delete this count.`, 'err');
  const base = (skus[f.p.bin] || []).map(blank), byKey = new Map(base.map(s => [keyOf(s), s]));
  const extra = [];
  f.p.lines.forEach(l => {
    const k = norm(l.sku) + '|' + norm(l.barcode), s = byKey.get(k);
    const good = l.good != null ? num(l.good) : Math.max(num(l.counted) - num(l.damage), 0);
    const v = { good, damage: num(l.damage), short: num(l.short), sold: num(l.sold), remarks: l.remarks || '' };
    if (s) { Object.assign(s, v); s.short = Math.min(s.short, Math.max(s.sys - s.good - s.damage - s.sold, 0)); s.excessOk = excessOf(s) > 0; }
    else if (good + v.damage > 0) extra.push(Object.assign(blank({ code: l.sku, barcode: l.barcode, name: l.name }), v, { tag: '', extra: true, excessOk: true, sys: 0, short: 0, sold: 0 }));
  });
  drafts[f.p.bin] = { v: DRAFT_V, bin: f.p.bin, id: uuid(), openedAt: Date.parse(f.p.started_at) || Date.now(), mode: 'good', items: extra.concat(base), at: Date.now() };
  failed.splice(i, 1);
  Promise.all([save('drafts'), save('failed')]);
  showTab('count'); openBin(f.p.bin, true);
  showMsg('Fix the count, then press Submit again. Reason it was refused:\n' + f.error, 'warn');
}
function dropFailed(i) {
  if (!confirm(`Delete the count of bin ${failed[i].p.bin}? It will be lost.`)) return;
  failed.splice(i, 1); save('failed'); drawBadge(); renderMe();
}

/* ---------- Tabs ---------- */
function showTab(t) {
  ['count', 'recount', 'info', 'me'].forEach(x => {
    $('tab' + x[0].toUpperCase() + x.slice(1)).classList.toggle('hide', x !== t);
    $('tb' + x[0].toUpperCase() + x.slice(1)).className = x === t ? 'on' : '';
  });
  clearMsg();
  if (t === 'me') renderMe();
  if (t === 'info') setTimeout(() => $('infoQ').focus(), 50);
  if (t === 'count') { if (cur) focusScan(); }
  if (t === 'recount') { if (rc) rcFocus(); else loadRecount(false); }
}

/* =====================================================================
   RECOUNT ISSUE SKU (pickers): Short / Damage / Excess of another picker are scanned again.
   Only after the recount the SKU counts on the dashboard. Needs internet to save.
   ===================================================================== */
let rcRows = [], rc = null;
async function loadRecount(show) {
  if (!navigator.onLine) { $('rcStatus').textContent = '📴 No internet. The recount list needs internet.'; return; }
  if (show) $('rcStatus').textContent = 'Loading…';
  const { data: d, error } = await sb.rpc('recount_list');
  if (error) { $('rcStatus').textContent = '❌ ' + errText(error); return; }
  // [line id, bin, sku, barcode, name, system qty, good, damage, short, excess, sold, counted by, counted by me, date, in system]
  rcRows = d || [];
  const can = rcRows.filter(r => !r[12]).length;
  $('rcBadge').textContent = can ? String(can) : '';
  $('rcStatus').textContent = rcRows.length ? `${can} SKU(s) to recount` + (rcRows.length > can ? ` · ${rcRows.length - can} counted by you (another picker must recount)` : '')
                                            : '✅ Nothing to recount.';
  renderRecount();
}
function issueText(r) {
  const p = [];
  if (+r[8]) p.push(`<span style="color:#b91c1c">Short ${r[8]}</span>`);
  if (+r[7]) p.push(`<span style="color:#7c3aed">Damage ${r[7]}</span>`);
  if (+r[9]) p.push(`<span style="color:#2563eb">Excess ${r[9]}</span>`);
  return p.join(' · ');
}
function renderRecount() {
  $('rcList').innerHTML = rcRows.map((r, i) => `
    <div class="rcitem">
      <div class="bin">📍 ${esc(r[1])}</div>
      <div class="nm">${esc(r[4] || 'Unknown item')}</div>
      <div class="meta">Code: ${esc(r[2] || '–')} &nbsp;|&nbsp; Barcode: ${esc(r[3] || '–')}</div>
      <div class="iss">${issueText(r)}</div>
      <div class="rcgrid"><div><span>System</span><b>${r[14] ? r[5] : 0}</b></div><div><span>Good</span><b>${r[6]}</b></div><div><span>Damage</span><b>${r[7]}</b></div><div><span>Sold</span><b>${r[10]}</b></div></div>
      <div class="muted" style="margin:6px 0">Counted by ${esc(r[11])} · ${esc(r[13] || '')}</div>
      ${r[12] ? '<div class="muted" style="color:#92400e;font-weight:600">You counted this SKU. Another picker must recount it.</div>'
              : `<button class="btn-pri" onclick="rcOpen(${i})">🔁 Recount</button>`}
    </div>`).join('');
}
function rcOpen(i) {
  const r = rcRows[i];
  rc = { line: r[0], bin: r[1], code: r[2], barcode: r[3], name: r[4], sys: r[14] ? Number(r[5]) : 0, sold: Number(r[10]), inSys: r[14], good: 0, damage: 0, mode: 'good', first: r };
  $('rcTitle').textContent = 'Recount · Bin ' + r[1];
  $('rcInfo').innerHTML = `<div class="nm">${esc(r[4] || 'Unknown item')}</div><div class="meta">Code: ${esc(r[2] || '–')} &nbsp;|&nbsp; Barcode: ${esc(r[3] || '–')}</div>
    <div class="muted">First count by ${esc(r[11])}: ${issueText(r)}${+r[10] ? ' · Sold ' + r[10] + ' (stays)' : ''}</div>`;
  $('rcCard').classList.remove('hide'); $('rcList').classList.add('hide'); $('rcHead').classList.add('hide');
  rcMode('good'); rcDraw(); rcFocus(); window.scrollTo(0, 0);
}
function rcClose() {
  if (rc && (rc.good || rc.damage) && !confirm('Close without saving? Your scans for this recount are lost.')) return;
  rc = null; $('rcCard').classList.add('hide'); $('rcList').classList.remove('hide'); $('rcHead').classList.remove('hide');
}
function rcFocus() { setTimeout(() => $('rcScan').focus(), 30); }
function rcMode(m) {
  if (!rc) return; rc.mode = m;
  $('rcGood').className = m === 'good' ? 'btn-pri' : 'btn-sec';
  $('rcDmg').className = m === 'damage' ? 'btn-red' : 'btn-sec';
  $('rcModeNote').textContent = m === 'damage' ? '⚠ DAMAGE MODE: every scan is counted as damaged. Press ✅ Good when done.' : '';
  rcFocus();
}
function rcResult() {
  const need = rc.sys - rc.sold, have = rc.good + rc.damage;
  return { short: Math.max(need - have, 0), excess: Math.max(have - need, 0) };
}
function rcDraw() {
  const x = rcResult();
  $('rcCounts').innerHTML = `<div class="rcgrid">
      <div><span>System</span><b>${rc.sys}</b></div><div><span>Good</span><b>${rc.good}</b></div>
      <div><span>Damage</span><b>${rc.damage}</b></div><div><span>${x.excess ? 'Excess' : 'Short'}</span><b style="color:${x.short || x.excess ? '#b91c1c' : '#15803d'}">${x.excess || x.short}</b></div></div>
    <div class="row" style="margin-top:8px;gap:6px">
      <button class="btn-sec btn-sm" style="flex:1" onclick="rcUnscan('good')">− 1 Good</button>
      <button class="btn-sec btn-sm" style="flex:1" onclick="rcUnscan('damage')">− 1 Damage</button></div>`;
}
function rcUnscan(f) { if (rc && rc[f] > 0) { rc[f]--; rcDraw(); } rcFocus(); }
function rcEnter(v) {
  v = String(v || '').trim(); if (!rc || !v) return;
  const lo = v.toLowerCase();
  if (lo !== String(rc.barcode || '').toLowerCase() && lo !== String(rc.code || '').toLowerCase()) {
    beep(false); $('rcMsg').innerHTML = `<b style="color:#b91c1c">❌ Wrong item (${esc(v)}). Scan only ${esc(rc.code || rc.barcode)}.</b>`; return;
  }
  rc[rc.mode]++; beep(true);
  $('rcMsg').innerHTML = rc.mode === 'damage' ? '⚠ Damage +1' : '✅ Good +1';
  rcDraw(); rcFocus();
}
async function rcSave() {
  if (!rc) return;
  if (!navigator.onLine) return showMsg('📴 No internet. Move to a place with signal and press Save Recount again.', 'warn');
  const x = rcResult();
  const sum = `Good ${rc.good} · Damage ${rc.damage}` + (x.short ? ` → Short ${x.short}` : '') + (x.excess ? ` → Excess ${x.excess}` : '') + (!x.short && !x.excess ? ' → all OK' : '');
  if (!confirm('Save this recount?\n\n' + rc.bin + ' · ' + (rc.code || rc.barcode) + '\n' + sum)) return;
  $('rcSave').disabled = true;
  const { data: d, error } = await sb.rpc('recount_submit', { p_line: rc.line, p_good: rc.good, p_damage: rc.damage });
  $('rcSave').disabled = false;
  if (error) return showMsg('❌ Not saved: ' + errText(error), 'err');
  rc = null; $('rcCard').classList.add('hide'); $('rcList').classList.remove('hide'); $('rcHead').classList.remove('hide');
  showMsg(`✅ Recount saved: bin ${d.bin} · good ${d.good} · damage ${d.damage}` + (d.short ? ` · short ${d.short}` : '') + (d.excess ? ` · excess ${d.excess}` : ''), 'ok');
  loadRecount(false);
}

/* ---------- Product Info: bins + system qty ---------- */
let infoIndex = null;
function localInfo(q) {
  const t = norm(q);
  if (!infoIndex) { infoIndex = new Map(); Object.keys(skus).forEach(b => skus[b].forEach(s => { const k = keyOf(s); (infoIndex.get(k) || infoIndex.set(k, []).get(k)).push({ bin: b, qty: s.sys }); })); }
  let list, exact = true;
  const one = items.get(t) || items.get('0:' + strip0(t));
  if (one) list = data.items.filter(i => norm(i[0]) === norm(one.code) && norm(i[1]) === norm(one.barcode));
  else { exact = false; list = data.items.filter(i => (i[0] + ' ' + i[1] + ' ' + i[2]).toLowerCase().includes(t)); }
  return { exact, more: list.length > 20, local: true, products: list.slice(0, 20).map(i => ({
    code: i[0], barcode: i[1], name: i[2], bins: (infoIndex.get(norm(i[0]) + '|' + norm(i[1])) || []).slice().sort((a, b) => sortN(a.bin, b.bin)) })) };
}
async function lookupInfo(q) {
  q = String(q || '').trim();
  if (!q) return;
  $('infoStatus').textContent = '🔎 Searching…'; $('infoList').innerHTML = '';
  let r = null;
  if (navigator.onLine) {
    const { data: d, error } = await sb.rpc('product_info', { q });
    if (!error) r = d; else if (isPermanent(error)) { $('infoStatus').textContent = '❌ ' + error.message; return; }
  }
  if (!r) { if (!data) { $('infoStatus').textContent = 'No list on this phone yet.'; return; } r = localInfo(q); }
  if (!r.products.length) { $('infoStatus').innerHTML = '⚠️ <b>' + esc(q) + '</b> not found.'; beep(false); return; }
  beep(true);
  $('infoStatus').textContent = (r.exact ? '✅ Product found' : `🔎 ${r.products.length} products match${r.more ? ' (first 20)' : ''}`) + (r.local ? ' · from this phone (offline)' : '');
  const curBin = cur ? cur.bin : '';
  $('infoList').innerHTML = r.products.map(p => `<div class="card list">
    <div style="font-weight:700">${esc(p.name)}</div>
    <div class="muted">Code: ${esc(p.code)} | Barcode: ${esc(p.barcode)}</div>
    <div style="margin-top:4px">Kept in <b>${p.bins.length}</b> bin(s) · total system qty <b>${esc(p.total != null ? p.total : p.bins.reduce((t, b) => t + num(b.qty), 0))}</b></div>
    <table><tr><th>Bin</th><th style="text-align:right">System Qty</th></tr>${p.bins.map(b => `<tr${b.bin === curBin ? ' style="background:#fef3c7;font-weight:700"' : ''}><td>${esc(b.bin)}${b.bin === curBin ? ' ← open bin' : ''}</td><td style="text-align:right">${esc(b.qty)}</td></tr>`).join('')}</table></div>`).join('');
  $('infoQ').select();
}

/* ---------- HHD scanner without Enter ----------
   Some HHD scanners put the barcode in the box but do not press Enter.
   Scan box (keyboard off): anything that arrives is a scan, so it is taken 0.3 s after the last character.
   Other boxes, or keyboard on: taken only if the characters came very fast (a scanner, not a person). Enter still works. */
function autoScan(id, fn, always) {
  const el = $(id);
  if (!el) return;
  let t0 = 0, last = 0, n = 0, prevLen = 0, fast = false, timer = null;
  el.addEventListener('input', () => {
    const now = Date.now(), len = el.value.length;
    if (len <= prevLen || now - last > 400) { t0 = now; n = 0; fast = false; prevLen = 0; }   // a new entry starts
    const jump = len - prevLen;
    n++; last = now; prevLen = len;
    if (jump >= 4 || (n >= 4 && (now - t0) / (n - 1) < 70)) fast = true;
    clearTimeout(timer);
    if (!el.value.trim()) return;
    timer = setTimeout(() => {
      const v = el.value.trim();
      if (v.length < 3 || !(fast || always())) return;
      prevLen = 0; last = 0; fast = false; fn(v);
    }, 300);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(timer); prevLen = 0; last = 0; fast = false; } });
}
document.addEventListener('DOMContentLoaded', () => {
  autoScan('scan', v => { $('scan').value = ''; itemEnter(v); }, () => $('scan').getAttribute('inputmode') === 'none');
  autoScan('binSearch', v => binEnter(v), () => false);
  autoScan('infoQ', v => lookupInfo(v), () => false);
  autoScan('rcScan', v => { $('rcScan').value = ''; rcEnter(v); }, () => true);
});

/* =====================================================================
   MANAGERS: upload stock file (dashboard comes in step 3)
   ===================================================================== */
const COLS = {
  bin: ['bin', 'loccode'], name: ['sku desc', 'sku name', 'description'], sku: ['sku', 'sku code'],
  barcode: ['barcode', 'sku barcode', 'ean'], qty: ['total qty', 'qty'], unit_price: ['unit price', 'unit_price', 'cost price'], mrp: ['mrp']
};
let stores = [], parsed = null;

async function managerStart() {
  $('sub').textContent = ROLE[me.role] + (me.store_code ? ' · ' + me.store_code : '');
  $('mgrBox').classList.remove('hide');
  document.querySelector('main').style.maxWidth = '1400px';
  const { data: st, error } = await sb.from('stores').select('id,code,name,bin_prefixes').order('code');
  if (error) return showMsg(errText(error), 'err');
  stores = st;
  $('upStore').innerHTML = st.map(s => `<option value="${s.id}">${esc(s.code)} – ${esc(s.name)}${s.bin_prefixes.length ? '' : ' (no bin code yet)'}</option>`).join('');
  dashStart();
}
async function loadUploads() {
  const sid = Number($('upStore').value);
  if (!sid) return;
  const { data: u, error } = await sb.from('stock_uploads').select('file_name,finished_at,lines,total_qty,profiles(full_name)')
    .eq('store_id', sid).not('finished_at', 'is', null).order('finished_at', { ascending: false }).limit(5);
  if (error) { $('upHist').innerHTML = '<span class="muted">' + esc(errText(error)) + '</span>'; return; }
  $('upHist').innerHTML = '<b>Last uploads for this store</b>' + (u.length ? '<table><tr><th>When</th><th>File</th><th>Lines</th><th>Qty</th><th>By</th></tr>' + u.map(x =>
    `<tr><td>${new Date(x.finished_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>${esc(x.file_name)}</td><td>${esc(x.lines)}</td><td>${esc(x.total_qty)}</td><td>${esc(x.profiles ? x.profiles.full_name : '–')}</td></tr>`).join('') + '</table>'
    : '<p class="muted">No upload yet.</p>');
  checkScope();
}
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function cellText(v) { return v == null ? '' : typeof v === 'number' ? (Number.isInteger(v) ? v.toFixed(0) : String(v)) : String(v).trim(); }
function toStockRows(table) {
  const head = (table[0] || []).map(h => cellText(h).toLowerCase());
  const ix = {};
  Object.keys(COLS).forEach(k => { ix[k] = -1; for (const n of COLS[k]) { const p = head.indexOf(n); if (p > -1) { ix[k] = p; break; } } });
  if (ix.bin < 0) throw new Error('"Bin" column not found. Row 1 must be the header.');
  if (ix.sku < 0 && ix.barcode < 0) throw new Error('"SKU" or "Barcode" column not found.');
  if (ix.qty < 0) throw new Error('"Total Qty" column not found.');
  const get = (r, k) => ix[k] > -1 ? cellText(r[ix[k]]) : '';
  const money = (r, k) => { const s = get(r, k).replace(/,/g, ''); return s === '' || isNaN(s) ? null : Number(s); };
  const rows = [];
  table.slice(1).forEach(r => {
    const bin = get(r, 'bin').toUpperCase(), sku = get(r, 'sku'), barcode = get(r, 'barcode');
    if (!bin || !(sku || barcode)) return;
    rows.push({ bin, sku, barcode, name: get(r, 'name'), qty: Number(get(r, 'qty').replace(/,/g, '')) || 0, unit_price: money(r, 'unit_price'), mrp: money(r, 'mrp') });
  });
  return { rows, found: Object.keys(ix).filter(k => ix[k] > -1), missing: Object.keys(ix).filter(k => ix[k] < 0) };
}
async function readStockFile(file) {
  parsed = null; $('upBtn').disabled = true; clearMsg();
  if (!file) return;
  $('upInfo').textContent = 'Reading the file…';
  try {
    let table;
    if (/\.csv$/i.test(file.name)) table = parseCSV((await file.text()).replace(/^\ufeff/, ''));
    else {
      await loadScript(XLSX_URL);
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      table = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
    }
    parsed = Object.assign(toStockRows(table), { file: file.name });
    checkScope();
  } catch (e) { $('upInfo').textContent = '❌ ' + e.message; }
}
function checkScope() {
  if (!parsed) return;
  const st = stores.find(s => s.id === Number($('upStore').value)) || { bin_prefixes: [] };
  const inScope = parsed.rows.filter(r => st.bin_prefixes.some(p => r.bin.startsWith(String(p).toUpperCase()))).length;
  const qty = parsed.rows.reduce((t, r) => t + r.qty, 0);
  $('upInfo').textContent = `File: ${parsed.file}\nRows with Bin + SKU: ${parsed.rows.length}  ·  Total qty: ${qty}\n` +
    `Rows in counted bins (${st.bin_prefixes.join(', ') || 'NO BIN CODE SET'}): ${inScope}\n` +
    (parsed.missing.length ? `Columns not found (left empty): ${parsed.missing.join(', ')}` : 'All columns found ✓');
  $('upBtn').disabled = !parsed.rows.length || $('upFile').disabled;
}
async function uploadStock() {
  if (!parsed) return;
  const sid = Number($('upStore').value), st = stores.find(s => s.id === sid);
  if (!confirm(`Replace the stock of ${st.code} – ${st.name} with this file?\n\n${parsed.rows.length} rows.\nCounts already done stay saved.`)) return;
  const btn = $('upBtn'); btn.disabled = true;
  try {
    const { data: up, error: e1 } = await sb.rpc('start_stock_upload', { p_store: sid, p_file: parsed.file });
    if (e1) throw e1;
    const N = 2000;
    for (let i = 0; i < parsed.rows.length; i += N) {
      btn.textContent = `Uploading ${Math.min(i + N, parsed.rows.length)} / ${parsed.rows.length}…`;
      const { error } = await sb.rpc('add_stock_rows', { p_upload: up, p_rows: parsed.rows.slice(i, i + N) });
      if (error) throw error;
    }
    btn.textContent = 'Finishing…';
    const { data: r, error: e2 } = await sb.rpc('finish_stock_upload', { p_upload: up });
    if (e2) throw e2;
    const okText = `✅ Stock uploaded for ${st.code}.\n${r.lines} bin+SKU lines · total qty ${r.total_qty}` + (r.changes ? `\n${r.changes} new SKU / qty increased in already counted bins (they need a recount).` : '');
    $('upFile').value = ''; parsed = null; $('upInfo').textContent = '';
    loadUploads();
    if (typeof dashReload === 'function') await dashReload(true);     // the reload clears messages, so show the result after it
    showMsg(okText, 'ok');
  } catch (e) { showMsg('❌ Upload failed: ' + errText(e) + '\nNothing was changed. Try again.', 'err'); btn.disabled = false; }
  finally { btn.textContent = 'Upload'; }
}

/* ---------- Go ---------- */
if (localStorage.getItem('cc_kb') === '1') { $('scan').setAttribute('inputmode', 'text'); $('kbBtn').style.background = '#2563eb'; }
// wait until every script (also dash.js) is loaded
document.addEventListener('DOMContentLoaded', () => start().catch(e => { showMsg(errText(e), 'err'); showLogin(); }));
