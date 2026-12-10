/* SDF Studio UI */
{
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();

  const S = { planRows: [], planName: '', unmapped: [], model: null, live: null, liveNames: [], items: [], issues: [],
    actions: {}, history: [], filter: 'all', selected: new Set(), demo: false, flash: null };
  let DL = null;
  // Outside claude.ai (for example on maxjaffe.ai) the browser saves files itself.
  const nativeSave = { save: async ({ filename, data }) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: /\.zip$/.test(filename) ? 'application/zip' : 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); return { status: 'saved' };
  } };
  const inClaude = !!(window.claude && window.claude.use);
  if (!inClaude) DL = nativeSave;
  const TOUR = { visitedExport: false, startCount: 0 };

  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }

  // ---------- state ----------
  function rebuild() {
    S.model = SDF.buildModel(S.planRows, { advertiserId: $('advId').value });
    S.history = []; S.selected.clear();
    recompute();
  }
  function recompute() {
    if (!S.model) return;
    S.model.settings.advertiserId = $('advId').value;
    SDF.refresh(S.model);
    S.items = S.live ? SDF.diff(S.model, S.live) : S.model.lineItems.map(l => ({ kind: 'new', key: l.key, li: l, changes: [] }));
    S.issues = SDF.check(S.model, { today });
    render();
  }
  function snapshot() { S.history.push(JSON.stringify({ model: S.model, actions: S.actions })); if (S.history.length > 50) S.history.shift(); }
  function undo() {
    const h = S.history.pop(); if (!h) return;
    const o = JSON.parse(h); S.model = o.model; S.actions = o.actions; recompute(); toast('Undone');
  }
  const liByKey = k => S.model.lineItems.find(l => l.key === k);

  function setField(key, field, value) {
    const l = liByKey(key); if (!l) return;
    snapshot();
    const v = String(value).trim();
    if (field === 'name') l.name = v;
    else if (field === 'status') { l.status = SDF.normStatus(v) || l.status; l.statusRaw = l.status; }
    else if (field === 'start' || field === 'end') { l[field + 'Raw'] = v; l[field] = SDF.parseDate(v); }
    else if (field === 'budget' || field === 'bid') { l[field + 'Raw'] = v; l[field] = SDF.parseNum(v); }
    else if (field === 'bidStrategy') { l.bidStrategy = v; l.bidStrategyRaw = v; }
    else if (field === 'freq') { l.freqRaw = v; l.freq = SDF.parseFreq(v); }
    else if ((field === 'cta' || field === 'headline') && l.ad) l.ad[field] = v;
    else return;
    S.flash = key; recompute();
  }
  function setIoBudget(key, value) {
    const io = S.model.ios.find(i => i.key === key); if (!io) return;
    snapshot(); io.budgetRaw = String(value).trim(); io.budget = SDF.parseNum(value); recompute();
  }

  // ---------- loading ----------
  function loadPlanRows(raw, name) {
    const mp = SDF.mapPlanRows(raw);
    if (!mp.rows.length) { toast('No rows found in ' + name + '.'); return false; }
    S.planRows = mp.rows; S.unmapped = mp.unmapped; S.planName = name; return true;
  }
  function loadDemo() {
    S.demo = true; S.actions = {};
    loadPlanRows(SDF.parseCsv(DEMO.planCsv).rows, 'Northwind spring plan (demo)');
    S.live = SDF.importSdf(DEMO.liveFiles); S.liveNames = DEMO.liveFiles.map(f => f.name);
    $('advId').value = DEMO.settings.advertiserId;
    TOUR.startCount = S.planRows.length; TOUR.visitedExport = false; rebuild();
  }
  async function readPlanFile(file) {
    try {
      let rows;
      if (/\.csv$/i.test(file.name)) rows = SDF.parseCsv(await file.text()).rows;
      else {
        if (!window.XLSX) { toast('The Excel reader is still loading. Try again in a second.'); return; }
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false, dateNF: 'mm/dd/yyyy' });
      }
      if (loadPlanRows(rows, file.name)) { S.demo = false; S.actions = {}; rebuild(); toast('Loaded ' + S.planRows.length + ' rows from ' + file.name); }
    } catch (e) { toast("Couldn't read " + file.name + '. Save it as .xlsx or .csv and try again.'); }
  }
  async function readLiveFiles(files) {
    const texts = []; for (const f of files) texts.push({ name: f.name, text: await f.text() });
    const live = SDF.importSdf(texts);
    if (!live.lineItems.length) { toast(live.unknown.length ? "Those don't look like DV360 Line Item exports." : 'No line items found.'); return; }
    S.live = live; S.liveNames = texts.map(t => t.name); S.demo = false; S.actions = {};
    if (live.unknown.length) toast('Skipped ' + live.unknown.join(', ') + ' (not an SDF file).');
    rebuild(); location.hash = '#grid';
  }

  // ---------- render ----------
  const TABS = ['grid', 'tree', 'checks', 'export'];
  const tab = () => TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'grid';
  const errs = () => S.issues.filter(i => i.level === 'error');
  const warns = () => S.issues.filter(i => i.level === 'warn');
  const issuesFor = key => S.issues.filter(i => i.key === key);

  function render() {
    const m = S.model; if (!m) return;
    const cnt = k => S.items.filter(i => i.kind === k).length;
    $('src').innerHTML = (S.demo ? '<b>Demo:</b> Northwind Outdoor Co. is a made-up brand. ' : '') +
      'Plan: <b>' + esc(S.planName) + '</b>' + (S.live ? ' · DV360 exports: <b>' + esc(S.liveNames.join(', ')) + '</b>' : ' · No DV360 exports loaded, so everything is new') +
      (S.unmapped.length ? ' · Ignored columns: ' + esc(S.unmapped.join(', ')) : '') + ' · SDF v' + SDF.SDF_VERSION;
    $('clearLive').hidden = !S.live;
    renderTour();
    const total = m.lineItems.reduce((a, l) => a + (l.budget || 0), 0);
    const figs = [
      ['', m.lineItems.length, 'line items in ' + m.ios.length + ' IOs'],
      ['', SDF.money(total), 'planned budget'],
      [errs().length ? 'bad' : 'good', errs().length, errs().length === 1 ? 'error to fix' : 'errors to fix'],
      [warns().length ? 'warn' : '', warns().length, 'warnings'],
      ['good', cnt('new'), 'new'],
      [cnt('changed') || cnt('live') ? 'warn' : '', S.live ? cnt('changed') + ' · ' + cnt('live') : '—', S.live ? 'changed · DV360 only' : 'no live setup loaded']
    ];
    $('figs').innerHTML = figs.map(([c, b, t]) => `<div class="fig ${c}"><b>${esc(b)}</b><span>${esc(t)}</span></div>`).join('');
    const cur = tab();
    $('tabs').querySelectorAll('a').forEach(a => {
      const k = a.getAttribute('href').slice(1);
      if (k === cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      if (k === 'checks') a.innerHTML = 'Checks' + (errs().length ? '<span class="n">' + errs().length + '</span>' : '');
    });
    ({ grid: renderGrid, tree: renderTree, checks: renderChecks, export: renderExport })[cur]();
  }

  function renderTour() {
    const el = $('tour'); if (!el) return;
    if (!S.demo) { el.hidden = true; return; }
    if (tab() === 'export' && !errs().length) TOUR.visitedExport = true;
    const steps = [
      [!errs().length, 'Fix the 2 errors', '#checks'],
      [S.model.lineItems.length > TOUR.startCount, 'Add or copy a line item', '#grid'],
      [TOUR.visitedExport, 'Export only what changed', '#export']
    ];
    const next = steps.findIndex(x => !x[0]);
    el.hidden = false;
    el.innerHTML = '<b>Try the demo</b>' + steps.map(([done, label, href], i) => `<a href="${href}" class="step ${done ? 'done' : i === next ? 'next' : ''}"><i>${done ? '✓' : i + 1}</i>${label}</a>`).join('') +
      (next < 0 ? '<span class="tdone">That\'s the whole loop: plan in, checks, diff, changes out.</span>' : '');
  }

  // ----- grid -----
  const KIND_LABEL = { new: 'New', changed: 'Changed', same: 'No change', live: 'DV360 only' };
  function renderGrid() {
    const m = S.model;
    const f = S.filter;
    const list = S.items.filter(i => f === 'all' || (f === 'issues' ? issuesFor(i.key).length : i.kind === f));
    const cnt = k => S.items.filter(i => i.kind === k).length;
    const chips = [['all', 'All ' + S.items.length], ['new', 'New ' + cnt('new')]].concat(S.live ? [['changed', 'Changed ' + cnt('changed')], ['same', 'No change ' + cnt('same')], ['live', 'DV360 only ' + cnt('live')]] : [])
      .concat([['issues', 'Needs a fix ' + new Set(S.issues.map(i => i.key)).size]]);
    const sel = S.selected.size;
    let h = `<div class="bar chips" role="group" aria-label="Filter">${chips.map(([k, t]) => `<button data-filter="${k}" aria-pressed="${f === k}">${esc(t)}</button>`).join('')}
      <span style="flex:1"></span><button class="btn small" id="addLi">+ Add line item</button><button class="btn small plain" id="undo" ${S.history.length ? '' : 'disabled'}>Undo</button></div>`;
    h += `<div class="bulk"><b>${sel ? sel + ' selected' : 'Bulk edit'}</b>
      <label>Status <select id="bStatus"><option value="">—</option><option>Active</option><option>Paused</option><option>Draft</option></select></label>
      <label>Shift dates <input id="bShift" type="number" inputmode="numeric" placeholder="days"></label>
      <label>Budget <input id="bScale" type="number" inputmode="decimal" placeholder="%"> %</label>
      <button class="btn small" id="bApply" ${sel ? '' : 'disabled'}>Apply to selected</button>
      <span class="muted" style="font-size:13px">${sel ? '' : 'Tick rows to edit them together.'}</span></div>`;
    if (!list.length) { $('main').innerHTML = h + '<div class="empty">Nothing matches this filter.</div>'; bindGrid(); return; }
    const head = ['', 'Diff', 'Line item', 'Channel', 'Status', 'Start', 'End', 'Budget', 'Bid strategy', 'Bid', 'Frequency', 'Targeting', 'CTA', 'Headline', 'Checks', ''];
    h += `<div class="scroll"><table><thead><tr>${head.map((x, i) => i === 0 ? `<th><input type="checkbox" id="selAll" aria-label="Select all"></th>` : `<th>${x}</th>`).join('')}</tr></thead><tbody>`;
    list.forEach(it => {
      if (it.kind === 'live') {
        const v = it.live; const act = S.actions[it.key] || 'keep';
        h += `<tr class="k-live" id="row-${esc(it.key)}"><td></td><td><span class="tag live">DV360 only</span></td>
          <td class="name"><span class="ro">${esc(v.name)}</span><span class="was">Not in the plan · id ${esc(v.id)}</span></td>
          <td><span class="tag ch">${esc(v.channel)}</span></td>
          <td><select data-act="${esc(it.key)}" aria-label="What to do"><option value="keep" ${act === 'keep' ? 'selected' : ''}>Keep running</option><option value="pause" ${act === 'pause' ? 'selected' : ''}>Pause it</option></select></td>
          <td class="date"><span class="ro">${SDF.toMDY(v.start)}</span></td><td class="date"><span class="ro">${SDF.toMDY(v.end)}</span></td>
          <td class="num"><span class="ro" style="text-align:right">${SDF.money(v.budget)}</span></td><td><span class="ro">${esc(v.bidStrategy)}</span></td>
          <td class="num"><span class="ro">${SDF.fmtNum(v.bid)}</span></td><td><span class="ro">${esc(SDF.freqText(v.freq))}</span></td><td><span class="ro muted">${esc(tSummary(v.t))}</span></td><td></td><td></td>
          <td class="muted" style="font-size:12.5px">${act === 'pause' ? 'Will be paused' : 'Left alone'}</td><td></td></tr>`;
        return;
      }
      const l = it.li; const iss = issuesFor(l.key);
      const chg = {}; it.changes.forEach(c => { chg[c.field] = c; });
      const bad = {}; iss.filter(i => i.level === 'error').forEach(i => { bad[i.field] = 1; });
      const cell = (field, val, cls, opts) => {
        const c = chg[field]; const klass = [cls, c ? 'chg' : '', bad[field] ? 'err' : ''].join(' ');
        const input = opts ? `<select data-k="${l.key}" data-f="${field}" aria-label="${field}">${opts.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('')}${opts.includes(val) ? '' : `<option selected>${esc(val)}</option>`}</select>`
          : `<input data-k="${l.key}" data-f="${field}" value="${esc(val)}" aria-label="${field}">`;
        return `<td class="${klass}">${input}${c ? `<span class="was">was ${esc(c.old || 'blank')}</span>` : ''}</td>`;
      };
      const yt = l.channel === 'YouTube';
      const nErr = iss.filter(i => i.level === 'error').length, nW = iss.length - nErr;
      h += `<tr class="k-${it.kind}${S.flash === l.key ? ' flash' : ''}" id="row-${l.key}">
        <td><input type="checkbox" data-sel="${l.key}" ${S.selected.has(l.key) ? 'checked' : ''} aria-label="Select ${esc(l.name)}"></td>
        <td><span class="tag ${it.kind}">${KIND_LABEL[it.kind]}</span>${it.match === 'similar name' ? '<span class="was" style="color:var(--mute)">matched by similar name</span>' : ''}</td>
        ${cell('name', l.name, 'name')}
        <td><span class="tag ch">${esc(l.channel || l.channelRaw || '?')}${yt ? ' · ' + esc(l.ytFormat) : ''}</span></td>
        ${cell('status', l.status, '', ['Active', 'Paused', 'Draft'])}
        ${cell('start', l.start ? SDF.toMDY(l.start) : l.startRaw, 'date')}
        ${cell('end', l.end ? SDF.toMDY(l.end) : l.endRaw, 'date')}
        ${cell('budget', l.budget != null ? SDF.fmtNum(l.budget) : l.budgetRaw, 'num')}
        ${cell('bidStrategy', l.bidStrategy, '', yt ? SDF.TV_BID_TYPES : SDF.DV_BID_TYPES)}
        ${cell('bid', l.bid != null ? SDF.fmtNum(l.bid) : l.bidRaw, 'num')}
        ${cell('freq', l.freq.error ? l.freqRaw : SDF.freqText(l.freq), '')}
        ${(() => { const tc = it.changes.filter(c => c.field.startsWith('t:') || c.field === 'geo' || c.field === 'inventory'); const tb = iss.some(i => i.level === 'error' && (i.field.startsWith('t:') || ['geo', 'inventory'].includes(i.field)));
          return `<td class="${tc.length ? 'chg' : ''} ${tb ? 'err' : ''}"><button class="tlink" data-edit="${l.key}" data-sec="targeting">${esc(tSummary(Object.assign({ geo: l.geo, inventory: l.inventory }, l.t)) || 'Add targeting')}</button>${tc.length ? `<span class="was">${tc.length} targeting change${tc.length > 1 ? 's' : ''}: ${esc(tc.map(c => c.label).join(', '))}</span>` : ''}</td>`; })()}
        ${yt ? cell('cta', l.ad.cta, '') : '<td></td>'}
        ${yt ? cell('headline', l.ad.headline, '') : '<td></td>'}
        <td>${nErr ? `<button class="iss" data-goto="${l.key}">${nErr} to fix</button>` : ''}${nW ? `<button class="iss w" data-goto="${l.key}">${nW} warning${nW > 1 ? 's' : ''}</button>` : ''}${!iss.length ? '<span class="muted" style="font-size:12.5px">OK</span>' : ''}</td>
        <td class="acts"><button data-edit="${l.key}" title="Edit all fields" aria-label="Edit ${esc(l.name)}">Edit</button><button data-dup="${l.key}" aria-label="Duplicate ${esc(l.name)}">Copy</button><button data-del="${l.key}" aria-label="Delete ${esc(l.name)}">Delete</button></td></tr>`;
    });
    h += '</tbody></table></div>';
    h += `<p class="legend muted" style="margin-top:10px"><span class="tag new">New</span> not in DV360 yet <span class="tag changed">Changed</span> plan differs from DV360, old value shown under the cell <span class="tag live">DV360 only</span> running but not in the plan</p>`;
    $('main').innerHTML = h; bindGrid();
    if (S.flash) { S.flash = null; }
  }
  function bindGrid() {
    const main = $('main');
    main.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { S.filter = b.dataset.filter; render(); });
    if ($('undo')) $('undo').onclick = undo;
    main.querySelectorAll('[data-k]').forEach(el => el.onchange = () => setField(el.dataset.k, el.dataset.f, el.value));
    main.querySelectorAll('[data-act]').forEach(el => el.onchange = () => { snapshot(); S.actions[el.dataset.act] = el.value; render(); });
    main.querySelectorAll('[data-sel]').forEach(el => el.onchange = () => { el.checked ? S.selected.add(el.dataset.sel) : S.selected.delete(el.dataset.sel); render(); });
    main.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => { location.hash = '#checks'; });
    const all = $('selAll'); if (all) {
      const keys = [...main.querySelectorAll('[data-sel]')].map(e => e.dataset.sel);
      all.checked = keys.length && keys.every(k => S.selected.has(k));
      all.onchange = () => { keys.forEach(k => all.checked ? S.selected.add(k) : S.selected.delete(k)); render(); };
    }
    if ($('bApply')) $('bApply').onclick = applyBulk;
    if ($('addLi')) $('addLi').onclick = () => openEditor(null);
    main.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openEditor(b.dataset.edit, b.dataset.sec));
    main.querySelectorAll('[data-dup]').forEach(b => b.onclick = () => { snapshot(); const n = SDF.duplicateLine(S.model, b.dataset.dup); S.flash = n.key; recompute(); toast('Copied as ' + n.name); });
    main.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
      if (b.dataset.armed) { snapshot(); const l = liByKey(b.dataset.del); SDF.removeLine(S.model, b.dataset.del); S.selected.delete(b.dataset.del); recompute(); toast('Deleted ' + (l ? l.name : 'line item') + '. Undo brings it back.'); }
      else { b.dataset.armed = '1'; b.textContent = 'Sure?'; b.classList.add('armed'); setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = 'Delete'; b.classList.remove('armed'); } }, 3000); }
    });
  }
  function applyBulk() {
    const st = $('bStatus').value, shift = parseInt($('bShift').value, 10), scale = parseFloat($('bScale').value);
    if (!st && !shift && !scale) { toast('Pick a status, a day shift or a budget %.'); return; }
    snapshot();
    S.selected.forEach(k => {
      const l = liByKey(k); if (!l) return;
      if (st) { l.status = st; l.statusRaw = st; }
      if (shift) { if (l.start) { l.start = SDF.addDays(l.start, shift); l.startRaw = SDF.toMDY(l.start); } if (l.end) { l.end = SDF.addDays(l.end, shift); l.endRaw = SDF.toMDY(l.end); } }
      if (scale && l.budget != null) { l.budget = Math.round(l.budget * scale) / 100; l.budgetRaw = String(l.budget); }
    });
    toast('Updated ' + S.selected.size + ' line items');
    recompute();
  }

  function tSummary(t) {
    if (!t) return '';
    const parts = [];
    if (t.geo && t.geo.length) parts.push('Geo ' + t.geo.length);
    if (t.inventory && t.inventory.length) parts.push('Inv ' + t.inventory.length);
    SDF.TARGET_KEYS.forEach(k => { const v = t[k]; if (v && (Array.isArray(v) ? v.length : String(v).trim())) parts.push(SDF.TARGETS[k].label + (Array.isArray(v) ? ' ' + v.length : '')); });
    return parts.length > 3 ? parts.slice(0, 3).join(' · ') + ' · +' + (parts.length - 3) : parts.join(' · ');
  }

  // ----- line item editor (add, edit) -----
  const GOAL_OPTS = ['Raise awareness of my brand or product', 'Drive online action or visits', 'Drive offline or in-store sales', 'Drive app installs or engagements'];
  const FORM = [
    ['Basics', null, [
      ['campaign', 'Campaign', 'list:campaign'], ['goal', 'Campaign goal (used for a new campaign)', 'select:goal'], ['io', 'Insertion order', 'list:io', 'A new name creates a new IO. Set its budget on the Tree tab.'],
      ['name', 'Line item name'], ['channel', 'Channel', 'select:Display,Video,CTV,YouTube'], ['ytFormat', 'YouTube format', 'select:In-stream,Bumper,Non skippable,Responsive', '', 'yt'],
      ['status', 'Status', 'select:Draft,Active,Paused']]],
    ['Delivery', null, [
      ['start', 'Start', 'date'], ['end', 'End', 'date'], ['budget', 'Budget', 'num'], ['bidStrategy', 'Bid strategy', 'select:bid'], ['bid', 'Bid (CPM, or CPV for Manual CPV)', 'num'],
      ['freq', 'Frequency cap', '', 'Like "3 per 7 days" or "None"']]],
    ['Targeting', 'targeting', [
      ['geo', 'Geo IDs', '', 'DV360 geo IDs, semicolons between. 2840 is the United States.'], ['geoEx', 'Geo exclude IDs'], ['proximity', 'Proximity', '', 'Latitude; longitude; radius; mi or km'],
      ['lang', 'Language IDs'], ['audiences', 'Audience IDs'], ['audEx', 'Audience exclude IDs'], ['affinity', 'Affinity & in-market IDs'],
      ['device', 'Device IDs'], ['deviceEx', 'Device exclude IDs'], ['browser', 'Browser IDs'],
      ['inventory', 'Inventory source IDs', '', 'e:1 for an exchange, d: deal, p: package, s: sub-exchange', 'dv'], ['invEx', 'Inventory exclude IDs', '', '', 'dv'],
      ['chanInc', 'Channel IDs', '', '', 'dv'], ['chanEx', 'Channel exclude IDs', '', '', 'dv'], ['siteInc', 'Site include', '', 'Bare domains, like example.com', 'dv'], ['siteEx', 'Site exclude', '', '', 'dv'],
      ['appInc', 'App include', '', 'Like APP:com.example.app', 'dv'], ['appEx', 'App exclude', '', '', 'dv'], ['labelsEx', 'Content labels exclude', '', 'Like MA; T', 'dv'],
      ['vendor', 'Verification vendor', 'select:vendor'], ['vendorLabels', 'Verification labels']]],
    ['YouTube ad and placements', 'yt', [
      ['videoId', 'Video ID', '', 'Just the ID, not the URL', 'yt'], ['adName', 'Ad name', '', '', 'yt'], ['headline', 'Headline (15 characters max)', 'max:15', '', 'yt'], ['cta', 'Call to action (10 max)', 'max:10', '', 'yt'],
      ['displayUrl', 'Display URL', '', '', 'yt'], ['landingUrl', 'Landing page URL', '', '', 'yt'], ['businessName', 'Business name', '', '', 'yt'], ['logoId', 'Logo asset ID', '', '', 'yt'],
      ['ytKw', 'Keywords', '', '', 'yt'], ['ytKwEx', 'Negative keywords', '', '', 'yt'], ['ytCh', 'Channel placements', '', 'YouTube channel IDs', 'yt'], ['ytChEx', 'Channel exclusions', '', '', 'yt'], ['ytUrlEx', 'URL exclusions', '', '', 'yt']]],
    ['Advanced', null, [['dvId', 'DV360 line item id', '', 'Only to pair this row with a live line item']]]
  ];
  function openEditor(key, focusSec) {
    const m = S.model; const l = key ? liByKey(key) : null;
    let r;
    if (l) r = SDF.lineToRow(m, l);
    else {
      const last = m.lineItems[m.lineItems.length - 1]; const base = last ? SDF.lineToRow(m, last) : {};
      r = { campaign: base.campaign || '', goal: base.goal || GOAL_OPTS[0], io: base.io || '', name: SDF.uniqueName(m, 'New line item'), channel: 'Display', ytFormat: 'In-stream', status: 'Draft',
        start: base.start || '', end: base.end || '', budget: '', bidStrategy: 'Fixed', bid: '', freq: 'None', geo: base.geo || '', inventory: 'e:1' };
    }
    const ov = document.createElement('div'); ov.className = 'ov'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', l ? 'Edit line item' : 'Add line item');
    const camps = [...new Set(m.campaigns.map(c => c.name).filter(Boolean))], ios = [...new Set(m.ios.map(i => i.name).filter(Boolean))];
    const field = ([k, label, type, hint, only]) => {
      type = type || ''; const v = r[k] == null ? '' : String(r[k]); const id = 'f-' + k;
      let input;
      if (type.startsWith('select:')) {
        const src = type.slice(7);
        const opts = src === 'goal' ? GOAL_OPTS : src === 'vendor' ? [''].concat(SDF.VENDORS) : src === 'bid' ? (r.channel === 'YouTube' ? SDF.TV_BID_TYPES : SDF.DV_BID_TYPES) : src.split(',');
        input = `<select id="${id}" data-f="${k}">${opts.map(o => `<option ${o === v ? 'selected' : ''} value="${esc(o)}">${esc(o || '—')}</option>`).join('')}${v && !opts.includes(v) ? `<option selected>${esc(v)}</option>` : ''}</select>`;
      } else if (type === 'date') input = `<input id="${id}" data-f="${k}" type="date" value="${esc(SDF.parseDate(v) || '')}">`;
      else if (type.startsWith('list:')) input = `<input id="${id}" data-f="${k}" value="${esc(v)}" list="dl-${k}" autocomplete="off"><datalist id="dl-${k}">${(type.endsWith('campaign') ? camps : ios).map(o => `<option value="${esc(o)}">`).join('')}</datalist>`;
      else input = `<input id="${id}" data-f="${k}" value="${esc(v)}" ${type === 'num' ? 'inputmode="decimal"' : ''} ${type.startsWith('max:') ? `data-max="${type.slice(4)}"` : ''}>`;
      return `<label class="fld" data-only="${only || ''}"><span>${esc(label)}${type.startsWith('max:') ? ` <em class="cnt" data-cnt="${k}"></em>` : ''}</span>${input}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
    };
    ov.innerHTML = `<form class="sheet" novalidate><header><h2>${l ? 'Edit line item' : 'Add a line item'}</h2><button type="button" class="btn small plain" data-close>Close</button></header>
      <div class="sheet-body">${FORM.map(([title, sec, fields]) => `<fieldset data-sec="${sec || ''}"><legend>${title}</legend><div class="fgrid">${fields.map(field).join('')}</div></fieldset>`).join('')}
      ${Object.keys(r.extra || {}).length ? `<p class="muted" style="font-size:13px">Also carries ${Object.keys(r.extra).length} pass-through SDF column(s) from your plan.</p>` : ''}</div>
      <footer><button type="button" class="btn plain" data-close>Cancel</button><button type="submit" class="btn">${l ? 'Save changes' : 'Add line item'}</button></footer></form>`;
    document.body.appendChild(ov); document.body.style.overflow = 'hidden';
    const form = ov.querySelector('form');
    const sync = () => {
      const ch = form.querySelector('[data-f=channel]').value, yt = ch === 'YouTube';
      form.querySelectorAll('[data-only=yt]').forEach(e => { e.hidden = !yt; }); form.querySelectorAll('[data-only=dv]').forEach(e => { e.hidden = yt; });
      form.querySelector('fieldset[data-sec=yt]').hidden = !yt;
      const bs = form.querySelector('[data-f=bidStrategy]'), cur = bs.value, opts = yt ? SDF.TV_BID_TYPES : SDF.DV_BID_TYPES;
      bs.innerHTML = opts.map(o => `<option ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('');
      form.querySelectorAll('[data-max]').forEach(i => { const c = form.querySelector(`[data-cnt="${i.dataset.f}"]`); const n = i.value.length; c.textContent = n + '/' + i.dataset.max; c.className = 'cnt' + (n > +i.dataset.max ? ' over' : ''); });
    };
    form.addEventListener('input', sync); form.querySelector('[data-f=channel]').addEventListener('change', sync); sync();
    const close = () => { ov.remove(); document.body.style.overflow = ''; };
    ov.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
    ov.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    form.onsubmit = e => {
      e.preventDefault();
      const nr = Object.assign({}, r); form.querySelectorAll('[data-f]').forEach(i => { nr[i.dataset.f] = i.value; });
      if (!String(nr.name).trim()) { toast('Give the line item a name.'); form.querySelector('[data-f=name]').focus(); return; }
      if (m.lineItems.some(x => x.name === String(nr.name).trim() && (!l || x.key !== l.key))) { toast('Another line item already has that name.'); form.querySelector('[data-f=name]').focus(); return; }
      snapshot();
      const saved = l ? SDF.updateLine(m, l.key, nr) : SDF.addRow(m, nr);
      close(); S.flash = saved.key; if (!l) S.filter = 'all'; recompute();
      const n = S.issues.filter(i => i.key === saved.key && i.level === 'error').length;
      toast((l ? 'Saved ' : 'Added ') + saved.name + (n ? ' · ' + n + ' to fix' : ''));
      setTimeout(() => { const row = $('row-' + saved.key); if (row) row.scrollIntoView({ block: 'center' }); }, 30);
    };
    setTimeout(() => {
      const target = focusSec ? form.querySelector(`fieldset[data-sec="${focusSec}"]`) : null;
      if (target) { target.scrollIntoView({ block: 'start' }); const f = target.querySelector('input:not([hidden]),select'); if (f) f.focus(); }
      else form.querySelector('[data-f=' + (l ? 'name' : 'name') + ']').focus();
    }, 20);
  }

  // ----- tree -----
  function renderTree() {
    const m = S.model; const kindOf = {}; S.items.forEach(i => { kindOf[i.key] = i.kind; });
    let h = '<div class="grid2"><div class="panel tree"><ul>';
    m.campaigns.forEach(c => {
      h += `<li><div class="node c"><span class="t">${esc(c.name || '(no campaign name)')}</span><span class="muted">${esc(c.goal || c.goalRaw)}</span></div><ul>`;
      m.ios.filter(io => io.campaignKey === c.key).forEach(io => {
        const pct = io.totalBudget ? Math.min(100, io.liBudget / io.totalBudget * 100) : 0, over = io.budget != null && io.liBudget > io.budget + 0.005;
        h += `<li><div class="node io"><span class="t">${esc(io.name || '(no IO name)')}</span><span class="muted">${SDF.toMDY(io.flightStart)} – ${SDF.toMDY(io.flightEnd)} · ${esc(io.kpi)} ${esc(io.kpiValue)}</span>
          <span class="meter" title="Line items ${SDF.money(io.liBudget)}"><i class="${over ? 'over' : ''}" style="width:${pct}%"></i></span>
          <span>${SDF.money(io.liBudget)} of</span><label class="muted">IO budget <input data-io="${io.key}" value="${esc(io.budget != null ? SDF.fmtNum(io.budget) : io.budgetRaw)}" inputmode="decimal"></label></div><ul>`;
        m.lineItems.filter(l => l.ioKey === io.key).forEach(l => {
          const iss = issuesFor(l.key), k = kindOf[l.key] || 'new';
          h += `<li><div class="node"><span class="tag ${k}">${KIND_LABEL[k]}</span><span class="t">${esc(l.name)}</span><span class="tag ch">${esc(l.channel || '?')}${l.ytFormat ? ' · ' + esc(l.ytFormat) : ''}</span>
            <span class="muted">${SDF.shortDate(l.start)}–${SDF.shortDate(l.end)} · ${SDF.money(l.budget)}</span>${iss.length ? `<span class="iss${iss.some(i => i.level === 'error') ? '' : ' w'}">${iss.length} check${iss.length > 1 ? 's' : ''}</span>` : ''}</div>`;
          if (l.channel === 'YouTube' && l.ad) h += `<ul><li><div class="node"><span class="muted">Ad group</span><span>${esc(l.ytFormat)} · bid ${SDF.fmtNum(l.bid) || '0'}</span></div><ul><li><div class="node"><span class="muted">Ad</span><span class="t">${esc(l.ad.name)}</span><span class="muted">video ${esc(l.ad.videoId || '—')} · CTA "${esc(l.ad.cta)}"</span></div></li></ul></li></ul>`;
          h += '</li>';
        });
        h += '</ul></li>';
      });
      h += '</ul></li>';
    });
    h += '</ul></div><div class="panel"><h3>How this maps to DV360</h3><p class="muted">Each plan row becomes one line item. Rows that share a Campaign and Insertion Order name are grouped. YouTube rows also get an ad group and an ad.</p>';
    const t = SDF.generate(m).counts;
    h += `<table><tbody>${[['Campaigns', t.campaign], ['Insertion orders', t.io], ['Line items', t.li], ['YouTube ad groups', t.adGroup], ['YouTube ads', t.ad]].map(([a, b]) => `<tr><td>${a}</td><td style="text-align:right"><b>${b}</b></td></tr>`).join('')}</tbody></table>`;
    h += '<p class="muted" style="font-size:13px">Change an IO budget here and the checks update straight away.</p></div></div>';
    $('main').innerHTML = h;
    $('main').querySelectorAll('[data-io]').forEach(el => el.onchange = () => setIoBudget(el.dataset.io, el.value));
  }

  // ----- checks -----
  function renderChecks() {
    const list = errs().concat(warns());
    let h = '<div class="grid2"><div class="panel">';
    h += `<h2 style="font-size:24px">${errs().length ? errs().length + ' to fix before export' : 'Ready to export'}</h2><p class="muted">${warns().length} warning${warns().length === 1 ? '' : 's'} won't block the export.</p>`;
    if (!list.length) h += '<p>No problems found.</p>';
    list.forEach(i => {
      const l = i.scope === 'li' ? liByKey(i.key) : null;
      h += `<div class="check"><span class="dot ${i.level === 'warn' ? 'w' : ''}"></span><div>${esc(i.msg)}</div>${l ? `<button class="btn small plain" data-jump="${l.key}">Edit</button>` : i.scope === 'io' ? '<button class="btn small plain" data-tree="1">Edit</button>' : ''}</div>`;
    });
    h += `</div><div class="panel"><h3>What gets checked</h3><ul class="muted" style="padding-left:18px">
      <li>Required fields, real dates, start before end, line items inside their IO flight</li>
      <li>Line item budgets against the IO budget</li><li>Bid strategy fits the channel and has a bid when it needs one</li>
      <li>Frequency caps of 30 days or less</li><li>Inventory sources on Display and Video lines</li>
      <li>YouTube: Video ID, URLs, Call to Action ≤ 10 and Headline ≤ 15 characters, Business Name and logo for the January 2027 rule</li>
      <li>Ad copy flags: shouting caps, "!!", phone numbers, unproven superlatives</li></ul>
      <p class="muted" style="font-size:13px">Limits come from Google's public SDF v11 docs. The copy flags are a light first pass, not Google's policy review.</p></div></div>`;
    $('main').innerHTML = h;
    $('main').querySelectorAll('[data-jump]').forEach(b => b.onclick = () => { S.filter = 'all'; S.flash = b.dataset.jump; location.hash = '#grid'; setTimeout(() => { const r = $('row-' + b.dataset.jump); if (r) r.scrollIntoView({ block: 'center' }); }, 30); });
    $('main').querySelectorAll('[data-tree]').forEach(b => b.onclick = () => { location.hash = '#tree'; });
  }

  // ----- export -----
  function buildOutput() {
    if (S.live) {
      const ex = SDF.exportChanges(S.model, S.live, S.items, S.actions);
      return { files: ex.files, notes: ex.notes, label: `${ex.counts.created} new · ${ex.counts.updated} to update`, zip: 'SDF-Studio-changes.zip' };
    }
    const g = SDF.generate(S.model);
    return { files: g.files, notes: ['All entities use custom ext ids, so line items attach to the campaign and IOs created in the same upload.'], label: `${g.counts.li} line items, ${g.counts.io} IOs, ${g.counts.campaign} campaign${g.counts.campaign === 1 ? '' : 's'}`, zip: 'SDF-Studio-build.zip' };
  }
  function renderExport() {
    const blocked = errs().length;
    const out = buildOutput(); const names = Object.keys(out.files);
    let h = `<div class="bar"><h2 style="font-size:24px;margin-right:auto">${S.live ? 'Export only what changed' : 'Export the build'}</h2>
      <button class="btn plain" id="savePlan">Save plan CSV</button><button class="btn" id="zip" ${blocked || !names.length || !DL ? 'disabled' : ''}>Download zip</button></div>`;
    if (blocked) h += `<div class="note block">Fix ${blocked} error${blocked > 1 ? 's' : ''} first. <a href="#checks">See the checks</a>. The previews below show what would be exported.</div>`;
    if (!DL) h += '<div class="note">File downloads aren\'t available in this view. Use Copy on each file, or open the page in claude.ai.</div>';
    h += `<p class="muted">${esc(out.label)} · SDF v${SDF.SDF_VERSION} · Advertiser ${esc($('advId').value)}</p>`;
    out.notes.forEach(n => { h += `<div class="note">${esc(n)}</div>`; });
    if (!names.length) h += '<div class="empty">Nothing to export: the plan matches what is live.</div>';
    h += '<div class="files">';
    names.forEach((n, i) => {
      const t = out.files[n]; const lines = t.trim().split(/\r?\n/);
      const what = n.startsWith('new/') ? 'Creates new items' : /Partial/.test(n) ? 'Partial SDF: only the changed column groups' : /Update/.test(n) ? 'Full rows for changed items, with live Timestamps' : 'Upload in DV360 > Settings > Bulk upload';
      h += `<div class="file"><header><b>${esc(n)}</b><span class="muted">${lines.length - 1} row${lines.length === 2 ? '' : 's'} · ${what}</span><span style="flex:1"></span>
        <button class="btn small plain" data-copy="${i}">Copy</button><button class="btn small plain" data-save="${i}" ${blocked || !DL ? 'disabled' : ''}>Download</button></header>
        <pre>${esc(lines.slice(0, 7).join('\n'))}${lines.length > 7 ? '\n…' : ''}</pre></div>`;
    });
    h += '</div>';
    h += `<details style="margin-top:16px"><summary>Before a live upload</summary><ul class="muted" style="padding-left:18px">
      <li>Upload new files in order: campaigns, insertion orders, line items, ad groups, ads (one zip upload handles this).</li>
      <li>The partial file needs DV360's Partial SDF upload and only touches the listed column groups.</li>
      <li>Download a fresh v11 template from your partner once and compare headers: SDF Studio writes the columns it fills plus the ones Google marks as required.</li></ul></details>`;
    $('main').innerHTML = h;
    const files = names.map(n => [n, out.files[n]]);
    $('main').querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
      try { await navigator.clipboard.writeText(files[b.dataset.copy][1]); toast('Copied ' + files[b.dataset.copy][0]); } catch (e) { toast("Copy didn't work here. Select the text instead."); }
    });
    $('main').querySelectorAll('[data-save]').forEach(b => b.onclick = () => save(files[b.dataset.save][0].split('/').pop(), files[b.dataset.save][1]));
    $('savePlan').onclick = () => { const csv = SDF.planCsv(S.model); if (DL) save('SDF-Studio-plan.csv', csv); else navigator.clipboard.writeText(csv).then(() => toast('Plan CSV copied'), () => toast("Copy didn't work here.")); };
    if ($('zip')) $('zip').onclick = async () => {
      if (!window.JSZip) { toast('The zip library did not load. Download files one by one.'); return; }
      const z = new JSZip(); files.forEach(([n, t]) => z.file(n, t));
      save(out.zip, await z.generateAsync({ type: 'blob' }));
    };
  }
  async function save(filename, data) {
    if (!DL) { toast("Downloads aren't available here. Use Copy."); return; }
    try { await DL.save({ filename, data }); toast('Saved ' + filename); }
    catch (e) { toast(e && e.code === 'declined' ? 'Download cancelled.' : e && e.code === 'rate_limited' ? 'One download at a time. Try again in a moment.' : "Couldn't save " + filename + '.'); }
  }

  // ---------- wire up ----------
  $('demo').onclick = () => { loadDemo(); location.hash = '#grid'; toast('Demo loaded: 2 errors to fix, then export'); };
  $('planFile').onchange = e => { const f = e.target.files[0]; if (f) readPlanFile(f); e.target.value = ''; };
  $('liveFile').onchange = e => { const f = [...e.target.files]; if (f.length) readLiveFiles(f); e.target.value = ''; };
  $('advId').onchange = () => recompute();
  $('clearLive').onclick = () => { S.live = null; S.liveNames = []; S.actions = {}; S.demo = false; rebuild(); toast('Plan only: everything exports as new'); };
  $('tpl').onclick = () => {
    const csv = SDF.toCsv(SDF.PLAN_HEADER, []);
    if (DL) save('SDF-Studio-plan-template.csv', csv);
    else navigator.clipboard.writeText(csv).then(() => toast('Template header copied. Paste it into row 1 of a sheet.'), () => toast(SDF.PLAN_HEADER.join(', ')));
  };
  window.addEventListener('hashchange', render);
  loadDemo();
  if (inClaude) (async () => { try { DL = await claude.use('downloads'); if (DL) render(); } catch (e) { DL = null; } })();
}
