/* SDF Studio engine: plan -> model -> checks -> DV360 SDF v11 files, plus import, diff and partial export.
   Pure logic, no DOM. Built from Google's public SDF v11 documentation only. */
(function (root) {
  'use strict';
  const SDF_VERSION = '11';

  // ---------- small helpers ----------
  const s = v => (v == null ? '' : String(v)).trim();
  const norm = v => s(v).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const pad = n => String(n).padStart(2, '0');

  function parseNum(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const t = s(v).replace(/[$£€,\s]/g, '');
    if (!t) return null;
    const n = Number(t);
    return isFinite(n) ? n : null;
  }

  // Dates are kept as ISO yyyy-mm-dd strings internally.
  function parseDate(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + pad(v.getMonth() + 1) + '-' + pad(v.getDate());
    if (typeof v === 'number' && v > 20000 && v < 80000) { // Excel serial
      const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
      return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
    }
    const t = s(v).split(' ')[0];
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return valid(+m[1], +m[2], +m[3]);
    m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (m) { let y = +m[3]; if (y < 100) y += 2000; return valid(y, +m[1], +m[2]); }
    return null;
    function valid(y, mo, d) {
      const dt = new Date(Date.UTC(y, mo - 1, d));
      if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
      return y + '-' + pad(mo) + '-' + pad(d);
    }
  }
  const toMDY = iso => iso ? iso.slice(5, 7) + '/' + iso.slice(8, 10) + '/' + iso.slice(0, 4) : '';
  const shortDate = iso => iso ? +iso.slice(5, 7) + '/' + +iso.slice(8, 10) : '';
  function addDays(iso, n) {
    const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  const money = n => n == null ? '' : '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const fmtNum = n => n == null ? '' : String(Math.round(n * 100) / 100);

  function splitIds(v) {
    return s(v).replace(/[()]/g, '').split(/[;,\n]/).map(x => x.trim()).filter(Boolean);
  }
  // One place for SDF list formatting, so it is a one-line change if a format needs adjusting.
  const fmtList = ids => ids.length ? ids.join(';') + ';' : '';
  const sortNumeric = ids => ids.slice().sort((a, b) => (parseFloat(a) - parseFloat(b)) || a.localeCompare(b));

  // Frequency: "3 per 7 days", "3/week", "2 per day", "none"
  const PERIODS = { minute: 'Minutes', hour: 'Hours', day: 'Days', week: 'Weeks', month: 'Months' };
  function parseFreq(v) {
    const t = s(v).toLowerCase();
    if (!t || /^(none|off|no|-|n\/a)$/.test(t)) return { enabled: false };
    const m = t.match(/^(\d+)\s*(?:x|per|\/|every|in)?\s*(\d+)?\s*(minute|hour|day|week|month)s?$/);
    if (!m) return { enabled: false, error: true, raw: s(v) };
    return { enabled: true, exposures: +m[1], amount: m[2] ? +m[2] : 1, period: PERIODS[m[3]] };
  }
  function freqText(f) {
    if (!f || !f.enabled) return 'None';
    const unit = f.period.toLowerCase().replace(/s$/, '');
    return f.exposures + ' per ' + (f.amount === 1 ? unit : f.amount + ' ' + unit + 's');
  }
  function freqDays(f) {
    const per = { Minutes: 1 / 1440, Hours: 1 / 24, Days: 1, Weeks: 7, Months: 30 }[f.period] || 0;
    return per * f.amount;
  }

  // ---------- CSV ----------
  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    text = String(text).replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    const clean = rows.filter(r => r.some(x => x.trim() !== ''));
    if (!clean.length) return { header: [], rows: [] };
    const header = clean[0].map(h => h.trim());
    return { header, rows: clean.slice(1).map(r => { const o = {}; header.forEach((h, i) => { o[h] = r[i] == null ? '' : r[i]; }); return o; }) };
  }
  const csvCell = v => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const toCsv = (header, rows) => [header.map(csvCell).join(',')].concat(rows.map(r => header.map(h => csvCell(r[h])).join(','))).join('\r\n') + '\r\n';

  // ---------- targeting (v11 column names from Google's public SDF pages) ----------
  // [key, plan header, aliases, SDF column, kind, partial-upload group, level, short label]
  const TARGETS = [
    ['audiences', 'Audience IDs', ['audience ids', 'audiences', 'audience'], 'Audience Targeting - Include', 'aud', null, 'li', 'Audiences'],
    ['audEx', 'Audience Exclude IDs', ['audience exclude ids', 'audience exclusions', 'audience exclude'], 'Audience Targeting - Exclude', 'aud', null, 'li', 'Audience excl.'],
    ['affinity', 'Affinity & In-Market IDs', ['affinity & in-market ids', 'affinity ids', 'in-market ids', 'affinity'], 'Affinity & In Market Targeting - Include', 'ids', null, 'li', 'Affinity / in-market'],
    ['geoEx', 'Geo Exclude IDs', ['geo exclude ids', 'geo exclusions', 'geo exclude'], 'Geography Targeting - Exclude', 'ids', 'Geography Region Targeting', 'li', 'Geo excl.'],
    ['proximity', 'Proximity', ['proximity', 'proximity targeting', 'radius'], 'Proximity Targeting', 'text', 'Proximity Targeting', 'li', 'Proximity'],
    ['lang', 'Language IDs', ['language ids', 'language', 'languages'], 'Language Targeting - Include', 'ids', null, 'li', 'Language'],
    ['device', 'Device IDs', ['device ids', 'device', 'devices'], 'Device Targeting - Include', 'ids', null, 'li', 'Device'],
    ['deviceEx', 'Device Exclude IDs', ['device exclude ids', 'device exclusions'], 'Device Targeting - Exclude', 'ids', null, 'li', 'Device excl.'],
    ['browser', 'Browser IDs', ['browser ids', 'browser', 'browsers'], 'Browser Targeting - Include', 'ids', null, 'li', 'Browser'],
    ['chanInc', 'Channel IDs', ['channel ids', 'channel targeting', 'channels'], 'Channel Targeting - Include', 'ids', null, 'li', 'Channels'],
    ['chanEx', 'Channel Exclude IDs', ['channel exclude ids', 'channel exclusions'], 'Channel Targeting - Exclude', 'ids', null, 'li', 'Channel excl.'],
    ['siteInc', 'Site Include URLs', ['site include urls', 'sites', 'site list', 'allowlist'], 'Site Targeting - Include', 'urls', null, 'li', 'Sites'],
    ['siteEx', 'Site Exclude URLs', ['site exclude urls', 'site exclusions', 'blocklist'], 'Site Targeting - Exclude', 'urls', null, 'li', 'Site excl.'],
    ['appInc', 'App Include IDs', ['app include ids', 'apps', 'app list'], 'App Targeting - Include', 'list', null, 'li', 'Apps'],
    ['appEx', 'App Exclude IDs', ['app exclude ids', 'app exclusions'], 'App Targeting - Exclude', 'list', null, 'li', 'App excl.'],
    ['labelsEx', 'Content Labels Exclude', ['content labels exclude', 'content label exclusions', 'digital content labels'], 'Digital Content Labels - Exclude', 'list', null, 'li', 'Content labels excl.'],
    ['vendor', 'Verification Vendor', ['verification vendor', 'brand safety vendor', 'third party verification'], 'Third Party Verification Services', 'text', null, 'li', 'Verification'],
    ['vendorLabels', 'Verification Labels', ['verification labels', 'brand safety labels'], 'Third Party Verification Labels', 'list', null, 'li', 'Verification labels'],
    ['invEx', 'Inventory Exclude IDs', ['inventory exclude ids', 'inventory exclusions'], 'Inventory Source Targeting - Exclude', 'list', null, 'li', 'Inventory excl.'],
    ['ytKw', 'YouTube Keywords', ['youtube keywords', 'keywords'], 'Keyword Targeting - Include', 'kw', null, 'ag', 'YT keywords'],
    ['ytKwEx', 'YouTube Negative Keywords', ['youtube negative keywords', 'negative keywords'], 'Keyword Targeting - Exclude', 'kw', null, 'ag', 'YT negative keywords'],
    ['ytCh', 'YouTube Channel Placements', ['youtube channel placements', 'youtube channels'], 'Placement Targeting - YouTube Channels - Include', 'list', null, 'ag', 'YT channels'],
    ['ytChEx', 'YouTube Channel Exclusions', ['youtube channel exclusions'], 'Placement Targeting - YouTube Channels - Exclude', 'list', null, 'ag', 'YT channel excl.'],
    ['ytUrlEx', 'YouTube URL Exclusions', ['youtube url exclusions'], 'Placement Targeting - URLs - Exclude', 'urls', null, 'ag', 'YT URL excl.']
  ];
  const T = Object.fromEntries(TARGETS.map(d => [d[0], { key: d[0], header: d[1], col: d[3], kind: d[4], group: d[5], level: d[6], label: d[7] }]));
  const VENDORS = ['None', 'Integral Ad Science', 'DoubleVerify', 'Adloox'];
  function parseTarget(d, v) {
    if (d.kind === 'text') return s(v);
    if (d.kind === 'aud') { const out = []; const t = s(v); const re = /\(\s*([^;)\s]+)/g; let mm; if (/\(/.test(t)) { while ((mm = re.exec(t))) out.push(mm[1]); return out; } return splitIds(t); }
    return splitIds(v);
  }
  function fmtTarget(d, v) {
    if (d.kind === 'text') return s(v);
    if (!v || !v.length) return '';
    if (d.kind === 'aud') return sortNumeric(v).map(a => '(' + a + ';);').join('');
    if (d.kind === 'ids') return fmtList(sortNumeric(v));
    if (d.kind === 'kw' || d.kind === 'urls') return fmtList(v.slice().sort((a, b) => a.localeCompare(b)));
    return fmtList(v);
  }
  const targetText = (d, v) => d.kind === 'text' ? s(v) : (v || []).join('; ');
  const sameTarget = (d, a, b) => d.kind === 'text' ? s(a) === s(b) : (a || []).slice().sort().join('|') === (b || []).slice().sort().join('|');

  // ---------- plan template ----------
  const PLAN_FIELDS = [
    ['campaign', 'Campaign', ['campaign', 'campaign name']],
    ['goal', 'Campaign Goal', ['campaign goal', 'goal']],
    ['io', 'Insertion Order', ['insertion order', 'io', 'io name', 'insertion order name']],
    ['ioKpi', 'IO KPI', ['io kpi', 'kpi', 'kpi type']],
    ['ioKpiValue', 'IO KPI Value', ['io kpi value', 'kpi value']],
    ['ioBudget', 'IO Budget', ['io budget']],
    ['ioStart', 'IO Start', ['io start', 'io start date']],
    ['ioEnd', 'IO End', ['io end', 'io end date']],
    ['name', 'Line Item', ['line item', 'line item name', 'li name', 'li']],
    ['channel', 'Channel', ['channel', 'media type']],
    ['ytFormat', 'YouTube Format', ['youtube format', 'format', 'video ad format']],
    ['start', 'Start', ['start', 'start date', 'li start']],
    ['end', 'End', ['end', 'end date', 'li end']],
    ['budget', 'Budget', ['budget', 'line item budget', 'li budget']],
    ['bidStrategy', 'Bid Strategy', ['bid strategy']],
    ['bid', 'Bid', ['bid', 'bid value', 'cpm', 'max bid']],
    ['freq', 'Frequency', ['frequency', 'frequency cap', 'freq cap']],
    ['geo', 'Geo IDs', ['geo ids', 'geo', 'geography', 'geography ids']],
    ['inventory', 'Inventory Source IDs', ['inventory source ids', 'inventory', 'inventory sources']],
    ['videoId', 'Video ID', ['video id', 'youtube video id']],
    ['adName', 'Ad Name', ['ad name']],
    ['headline', 'Headline', ['headline']],
    ['cta', 'Call to Action', ['call to action', 'cta']],
    ['displayUrl', 'Display URL', ['display url']],
    ['landingUrl', 'Landing Page URL', ['landing page url', 'landing page', 'landing url', 'click url']],
    ['businessName', 'Business Name', ['business name']],
    ['logoId', 'Logo Asset ID', ['logo asset id', 'logo asset ids', 'logo id']],
    ['dvId', 'DV360 Line Item Id', ['dv360 line item id', 'line item id', 'dv360 id']],
    ['status', 'Status', ['status']]
  ].concat(TARGETS.map(d => [d[0], d[1], d[2]]));
  const PLAN_HEADER = PLAN_FIELDS.map(f => f[1]);

  function mapPlanRows(rawRows) {
    if (!rawRows.length) return { rows: [], unmapped: [] };
    const keys = Object.keys(rawRows[0]);
    const map = {}; const used = new Set();
    PLAN_FIELDS.forEach(([field, , aliases]) => {
      const k = keys.find(k => !used.has(k) && aliases.includes(s(k).toLowerCase()));
      if (k) { map[field] = k; used.add(k); }
    });
    // "SDF: <column>" passes straight into the Line Item file, "SDF AG: <column>" into the Ad Group file.
    const pass = keys.filter(k => !used.has(k) && /^SDF( AG)?:/i.test(s(k)));
    pass.forEach(k => used.add(k));
    const rows = rawRows.map(r => {
      const o = {}; PLAN_FIELDS.forEach(([f]) => { o[f] = map[f] ? r[map[f]] : ''; });
      const ex = {}, ag = {};
      pass.forEach(k => { const v = s(r[k]); if (!v) return; const m2 = s(k).match(/^SDF( AG)?:\s*(.+)$/i); (m2[1] ? ag : ex)[m2[2].trim()] = v; });
      o.extra = ex; o.agExtra = ag; return o;
    }).filter(o => PLAN_FIELDS.some(([f]) => s(o[f])));
    return { rows, unmapped: keys.filter(k => !used.has(k) && s(k)), passThrough: pass };
  }

  const GOALS = [
    ['Raise awareness of my brand or product', ['awareness', 'brand', 'raise awareness', 'reach']],
    ['Drive online action or visits', ['action', 'online action', 'visits', 'traffic', 'conversions', 'consideration']],
    ['Drive offline or in-store sales', ['offline', 'in-store', 'store sales', 'store visits']],
    ['Drive app installs or engagements', ['app', 'app installs', 'installs']]
  ];
  function normGoal(v) {
    const t = s(v).toLowerCase();
    if (!t) return GOALS[0][0];
    for (const [label, al] of GOALS) if (t === label.toLowerCase() || al.includes(t)) return label;
    return null;
  }
  const CHANNELS = { display: 'Display', video: 'Video', olv: 'Video', 'online video': 'Video', ctv: 'CTV', ott: 'CTV', 'connected tv': 'CTV', youtube: 'YouTube', trueview: 'YouTube', yt: 'YouTube' };
  const YT_FORMATS = { 'in-stream': 'In-stream', instream: 'In-stream', 'skippable in-stream': 'In-stream', bumper: 'Bumper', 'non skippable': 'Non skippable', 'non-skippable': 'Non skippable', responsive: 'Responsive' };
  const YT_SUBTYPE = { 'In-stream': 'View', Responsive: 'View', Bumper: 'Reach', 'Non skippable': 'Non Skippable' };
  const TV_BID_TYPES = ['Manual CPV', 'Manual CPM', 'Target CPM', 'Target CPA', 'Target ROAS', 'Maximize Conversions', 'Maximize Conversion Value', 'Maximize Clicks'];
  const DV_BID_TYPES = ['Fixed', 'Maximize', 'Minimize', 'Beat', 'Optimize vCPM'];

  // ---------- model ----------
  function buildModel(rows, settings) {
    const m = { campaigns: [], ios: [], lineItems: [], settings: settings || {}, seq: 0 };
    rows.forEach(r => addRow(m, r, true));
    refresh(m);
    return m;
  }
  function getIo(m, r) {
    const cName = s(r.campaign), ioName = s(r.io);
    let c = m.campaigns.find(x => x.name === cName);
    if (!c) { c = { key: 'C' + (m.campaigns.length + 1), name: cName, goalRaw: s(r.goal), goal: normGoal(r.goal), ioKeys: [] }; m.campaigns.push(c); }
    else if (!c.goalRaw && s(r.goal)) { c.goalRaw = s(r.goal); c.goal = normGoal(r.goal); }
    let io = m.ios.find(x => x.campaignKey === c.key && x.name === ioName);
    if (!io) {
      io = { key: 'IO' + (m.ios.length + 1), campaignKey: c.key, name: ioName, kpi: s(r.ioKpi) || 'CPM', kpiValue: s(r.ioKpiValue),
        budgetRaw: s(r.ioBudget), budget: parseNum(r.ioBudget), start: parseDate(r.ioStart), end: parseDate(r.ioEnd) };
      m.ios.push(io); c.ioKeys.push(io.key);
    } else {
      if (io.budget == null && parseNum(r.ioBudget) != null) { io.budget = parseNum(r.ioBudget); io.budgetRaw = s(r.ioBudget); }
      if (!io.start && parseDate(r.ioStart)) io.start = parseDate(r.ioStart);
      if (!io.end && parseDate(r.ioEnd)) io.end = parseDate(r.ioEnd);
      if (!s(io.kpiValue) && s(r.ioKpiValue)) io.kpiValue = s(r.ioKpiValue);
    }
    return { c, io };
  }
  function makeLine(m, r) {
    const { c, io } = getIo(m, r);
    const chRaw = s(r.channel), ch = CHANNELS[chRaw.toLowerCase()] || null;
    const ytRaw = s(r.ytFormat), yt = ch === 'YouTube' ? (YT_FORMATS[ytRaw.toLowerCase()] || (ytRaw ? null : 'In-stream')) : '';
    const t = {}, tRaw = {};
    TARGETS.forEach(([k]) => { tRaw[k] = s(r[k]); t[k] = parseTarget(T[k], r[k]); });
    return {
      ioKey: io.key, campaignKey: c.key,
      name: s(r.name), channelRaw: chRaw, channel: ch, ytFormatRaw: ytRaw, ytFormat: yt,
      startRaw: s(r.start), start: parseDate(r.start), endRaw: s(r.end), end: parseDate(r.end),
      budgetRaw: s(r.budget), budget: parseNum(r.budget),
      bidStrategyRaw: s(r.bidStrategy), bidStrategy: s(r.bidStrategy) || (ch === 'YouTube' ? 'Target CPM' : 'Fixed'),
      bidRaw: s(r.bid), bid: parseNum(r.bid),
      freqRaw: s(r.freq), freq: parseFreq(r.freq),
      geo: splitIds(r.geo), inventory: splitIds(r.inventory), t, tRaw,
      statusRaw: s(r.status), status: normStatus(r.status) || m.settings.defaultStatus || 'Draft',
      geoRaw: s(r.geo), inventoryRaw: s(r.inventory),
      dvId: s(r.dvId), extra: Object.assign({}, r.extra || {}), agExtra: Object.assign({}, r.agExtra || {}),
      ad: ch === 'YouTube' ? { name: s(r.adName) || (s(r.name) + ' - Ad'), videoId: s(r.videoId), headline: s(r.headline), cta: s(r.cta),
        displayUrl: s(r.displayUrl), landingUrl: s(r.landingUrl), businessName: s(r.businessName), logoIds: splitIds(r.logoId) } : null
    };
  }
  // Add a line item from a plan-shaped row (upload, the form, or a duplicate).
  function addRow(m, r, skipRefresh) {
    const l = makeLine(m, r); l.key = 'LI' + (++m.seq); l.row = m.seq + 1; m.lineItems.push(l);
    if (!skipRefresh) refresh(m);
    return l;
  }
  function updateLine(m, key, r) {
    const i = m.lineItems.findIndex(l => l.key === key); if (i < 0) return null;
    const old = m.lineItems[i]; const l = makeLine(m, r);
    l.key = old.key; l.row = old.row; if (old.inherited) l.inherited = true;
    m.lineItems[i] = l; refresh(m); return l;
  }
  function removeLine(m, key) { m.lineItems = m.lineItems.filter(l => l.key !== key); refresh(m); }
  function duplicateLine(m, key) {
    const l = m.lineItems.find(x => x.key === key); if (!l) return null;
    const r = lineToRow(m, l); r.name = uniqueName(m, l.name + ' copy'); r.dvId = ''; if (r.adName) r.adName = r.adName + ' copy';
    const i = m.lineItems.indexOf(l); const n = addRow(m, r); m.lineItems.splice(m.lineItems.indexOf(n), 1); m.lineItems.splice(i + 1, 0, n);
    return n;
  }
  function uniqueName(m, base) { let n = base, i = 2; while (m.lineItems.some(l => l.name === n)) n = base + ' ' + i++; return n; }
  // Back to a plan-shaped row, for the form, duplicates and "save plan".
  function lineToRow(m, l) {
    const io = m.ios.find(i => i.key === l.ioKey) || {}, c = m.campaigns.find(x => x.key === l.campaignKey) || {};
    const r = { campaign: c.name || '', goal: c.goal || c.goalRaw || '', io: io.name || '', ioKpi: io.kpi || '', ioKpiValue: io.kpiValue || '',
      ioBudget: io.budget != null ? fmtNum(io.budget) : '', ioStart: toMDY(io.start), ioEnd: toMDY(io.end),
      name: l.name, channel: l.channel || l.channelRaw, ytFormat: l.ytFormat || l.ytFormatRaw,
      start: l.start ? toMDY(l.start) : l.startRaw, end: l.end ? toMDY(l.end) : l.endRaw, budget: l.budget != null ? fmtNum(l.budget) : l.budgetRaw,
      bidStrategy: l.bidStrategy, bid: l.bid != null ? fmtNum(l.bid) : l.bidRaw, freq: l.freq.error ? l.freqRaw : (l.freq.enabled ? freqText(l.freq) : 'None'),
      geo: l.geo.join('; '), inventory: l.inventory.join('; '), dvId: l.dvId, status: l.status,
      videoId: '', adName: '', headline: '', cta: '', displayUrl: '', landingUrl: '', businessName: '', logoId: '',
      extra: Object.assign({}, l.extra), agExtra: Object.assign({}, l.agExtra) };
    TARGETS.forEach(([k]) => { r[k] = targetText(T[k], l.t[k]); });
    if (l.ad) Object.assign(r, { videoId: l.ad.videoId, adName: l.ad.name, headline: l.ad.headline, cta: l.ad.cta, displayUrl: l.ad.displayUrl,
      landingUrl: l.ad.landingUrl, businessName: l.ad.businessName, logoId: l.ad.logoIds.join('; ') });
    return r;
  }
  function planCsv(m) {
    const extras = [...new Set(m.lineItems.flatMap(l => Object.keys(l.extra || {})))], agx = [...new Set(m.lineItems.flatMap(l => Object.keys(l.agExtra || {})))];
    const header = PLAN_HEADER.concat(extras.map(e => 'SDF: ' + e), agx.map(e => 'SDF AG: ' + e));
    return toCsv(header, m.lineItems.map(l => {
      const r = lineToRow(m, l); const o = {};
      PLAN_FIELDS.forEach(([f, h]) => { o[h] = r[f]; });
      extras.forEach(e => { o['SDF: ' + e] = r.extra[e] || ''; }); agx.forEach(e => { o['SDF AG: ' + e] = r.agExtra[e] || ''; });
      return o;
    }));
  }
  function normStatus(v) {
    const t = s(v).toLowerCase();
    return { active: 'Active', paused: 'Paused', draft: 'Draft', archived: 'Archived' }[t] || null;
  }
  function rollupIo(m, io) {
    const lis = m.lineItems.filter(l => l.ioKey === io.key);
    io.liBudget = lis.reduce((a, l) => a + (l.budget || 0), 0);
    io.flightStart = io.start || lis.map(l => l.start).filter(Boolean).sort()[0] || null;
    io.flightEnd = io.end || lis.map(l => l.end).filter(Boolean).sort().slice(-1)[0] || null;
    io.totalBudget = io.budget != null ? io.budget : io.liBudget;
    io.hasCtvOnly = lis.length > 0 && lis.every(l => l.channel === 'CTV');
  }
  function refresh(m) { m.ios.forEach(rollupIo.bind(null, m)); return m; }

  // ---------- checks ----------
  const POLICY = [
    [/[A-Z]{5,}/, 'Lots of capitals. Google limits excessive capitalisation in ad text.'],
    [/[!?.]{2,}/, 'Repeated punctuation like "!!" is usually disapproved.'],
    [/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/, 'Phone numbers in ad text are usually disapproved. Use a call extension instead.'],
    [/(#1|\bno\.?\s?1\b|\bbest\b|\bcheapest\b|\bguaranteed\b)/i, 'Superlatives like "#1" or "best" need proof on the landing page.']
  ];
  function isHttps(u) { return /^https:\/\/[^\s/$.?#].[^\s]*$/i.test(s(u)); }

  function check(m, opts) {
    opts = opts || {};
    const today = opts.today || null;
    const out = [];
    const add = (level, scope, key, field, msg) => out.push({ level, scope, key, field, msg });
    const liName = l => l.name || ('Row ' + l.row);

    m.campaigns.forEach(c => {
      if (!c.name) add('error', 'campaign', c.key, 'campaign', 'A row has no Campaign name. Add one so the line item has a home.');
      if (!c.goal) add('error', 'campaign', c.key, 'goal', `Campaign goal "${c.goalRaw}" isn't one of Google's four. Use awareness, online action, offline sales or app installs.`);
    });
    m.ios.forEach(io => {
      if (!io.name) add('error', 'io', io.key, 'io', 'A row has no Insertion Order name. Add one.');
      if (io.budgetRaw && io.budget == null) add('error', 'io', io.key, 'ioBudget', `IO "${io.name}" budget "${io.budgetRaw}" isn't a number.`);
      if (io.budget != null) {
        if (io.liBudget > io.budget + 0.005) add('error', 'io', io.key, 'budget', `Line items in "${io.name}" total ${money(io.liBudget)} but the IO is ${money(io.budget)}. Cut ${money(io.liBudget - io.budget)} or raise the IO budget.`);
        else if (io.liBudget < io.budget * 0.9) add('warn', 'io', io.key, 'budget', `Line items in "${io.name}" only use ${money(io.liBudget)} of ${money(io.budget)} (${Math.round(io.liBudget / io.budget * 100)}%). Add line items or lower the IO budget.`);
      }
      if (io.start && io.end && io.start > io.end) add('error', 'io', io.key, 'ioStart', `IO "${io.name}" starts after it ends. Swap the IO dates.`);
    });
    const seen = {};
    m.lineItems.forEach(l => {
      const n = liName(l);
      const io = m.ios.find(i => i.key === l.ioKey);
      if (!l.name) add('error', 'li', l.key, 'name', `Row ${l.row} has no Line Item name. Add one.`);
      else if (seen[l.name.toLowerCase()]) add('error', 'li', l.key, 'name', `Two line items are called "${l.name}". Rename one.`);
      seen[n.toLowerCase()] = 1;
      if (!l.channel) add('error', 'li', l.key, 'channel', `${n}: channel "${l.channelRaw}" isn't recognised. Use Display, Video, CTV or YouTube.`);
      if (l.channel === 'YouTube' && !l.ytFormat) add('error', 'li', l.key, 'ytFormat', `${n}: YouTube format "${l.ytFormatRaw}" isn't supported. Use In-stream, Bumper, Non skippable or Responsive.`);
      if (!l.startRaw) add('error', 'li', l.key, 'start', `${n} has no Start date. Add one as MM/DD/YYYY.`);
      else if (!l.start) add('error', 'li', l.key, 'start', `${n}: Start "${l.startRaw}" isn't a date. Use MM/DD/YYYY.`);
      if (!l.endRaw) add('error', 'li', l.key, 'end', `${n} has no End date. Add one as MM/DD/YYYY.`);
      else if (!l.end) add('error', 'li', l.key, 'end', `${n}: End "${l.endRaw}" isn't a date. Use MM/DD/YYYY.`);
      if (l.start && l.end && l.start > l.end) add('error', 'li', l.key, 'start', `${n}: Start ${toMDY(l.start)} is after End ${toMDY(l.end)}. Swap them.`);
      if (io && io.start && l.start && l.start < io.start) add('error', 'li', l.key, 'start', `${n} starts ${toMDY(l.start)}, before its IO starts ${toMDY(io.start)}. Move the start or the IO.`);
      if (io && io.end && l.end && l.end > io.end) add('error', 'li', l.key, 'end', `${n} ends ${toMDY(l.end)}, after its IO ends ${toMDY(io.end)}. Extend the IO or end the line on ${toMDY(io.end)}.`);
      if (today && !l.inherited && l.start && l.start < today && l.status !== 'Paused') add('warn', 'li', l.key, 'start', `${n} starts ${toMDY(l.start)}, which is in the past. DV360 will start it straight away.`);
      if (l.budget == null) add('error', 'li', l.key, 'budget', l.budgetRaw ? `${n}: budget "${l.budgetRaw}" isn't a number.` : `${n} has no Budget. Add an amount.`);
      else if (l.budget <= 0) add('error', 'li', l.key, 'budget', `${n}: budget must be more than zero.`);
      const isYT = l.channel === 'YouTube';
      const bidOk = isYT ? TV_BID_TYPES.includes(l.bidStrategy) : DV_BID_TYPES.includes(l.bidStrategy);
      if (!bidOk) add('error', 'li', l.key, 'bidStrategy', `${n}: bid strategy "${l.bidStrategy}" doesn't fit ${isYT ? 'YouTube. Use ' + TV_BID_TYPES.slice(0, 4).join(', ') : 'Display and Video. Use ' + DV_BID_TYPES.join(', ')}.`);
      const needsBid = isYT ? /^(Manual|Target)/.test(l.bidStrategy) : ['Fixed', 'Beat'].includes(l.bidStrategy);
      if (needsBid && (l.bid == null || l.bid <= 0)) add('error', 'li', l.key, 'bid', `${n}: ${l.bidStrategy} needs a bid above zero.`);
      if (l.freq.error) add('error', 'li', l.key, 'freq', `${n}: can't read frequency "${l.freq.raw}". Write it like "3 per 7 days" or "None".`);
      else if (l.freq.enabled) {
        if (freqDays(l.freq) > 30) add('error', 'li', l.key, 'freq', `${n}: ${freqText(l.freq)} is longer than DV360's 30-day limit. Use 4 weeks or less.`);
        if (isYT && ['Minutes', 'Hours'].includes(l.freq.period)) add('error', 'li', l.key, 'freq', `${n}: YouTube caps run in days, weeks or months only.`);
      }
      if (!isYT && l.channel && !l.inventory.length) add('error', 'li', l.key, 'inventory', `${n}: add at least one Inventory Source ID (for example e:1). v11 requires it for Display and Video.`);
      l.inventory.forEach(id => { if (!/^[dpes]:\d+$/.test(id)) add('error', 'li', l.key, 'inventory', `${n}: inventory "${id}" should look like e:1 (exchange), d:123 (deal), p:123 (package) or s:123 (sub-exchange).`); });
      if (l.geo.some(id => !/^\d+$/.test(id))) add('error', 'li', l.key, 'geo', `${n}: Geo IDs must be DV360 numeric IDs, like 2840 for the United States.`);
      const tg = l.t || {};
      if (tg.vendor && !VENDORS.includes(tg.vendor)) add('error', 'li', l.key, 't:vendor', `${n}: verification vendor "${tg.vendor}" isn't one DV360 lists. Use ${VENDORS.join(', ')}.`);
      if (tg.vendorLabels && tg.vendorLabels.length && (!tg.vendor || tg.vendor === 'None')) add('error', 'li', l.key, 't:vendorLabels', `${n}: verification labels need a vendor. Pick Integral Ad Science, DoubleVerify or Adloox.`);
      ['appInc', 'appEx'].forEach(k => (tg[k] || []).forEach(a => { if (!/^[A-Z_]+:\S+$/.test(a)) add('error', 'li', l.key, 't:' + k, `${n}: app "${a}" should look like APP:com.example.app (platform, colon, app id).`); }));
      ['siteInc', 'siteEx'].forEach(k => (tg[k] || []).forEach(u => { if (/\s/.test(u) || /^https?:/i.test(u)) add('warn', 'li', l.key, 't:' + k, `${n}: site "${u}" should be a bare domain like example.com, without https://.`); }));
      ['geoEx', 'lang', 'device', 'deviceEx', 'browser', 'chanInc', 'chanEx', 'affinity'].forEach(k => { if ((tg[k] || []).some(id => !/^\d+$/.test(id))) add('error', 'li', l.key, 't:' + k, `${n}: ${T[k].header} must be DV360 numeric IDs.`); });
      if (tg.proximity && !/^\(?\s*-?\d+(\.\d+)?\s*;\s*-?\d+(\.\d+)?\s*;\s*\d+(\.\d+)?\s*;\s*(mi|km)\b/i.test(tg.proximity)) add('error', 'li', l.key, 't:proximity', `${n}: write proximity as latitude; longitude; radius; mi or km, like 40.75; -73.99; 5; mi.`);
      if (isYT && ['siteInc', 'siteEx', 'appInc', 'appEx', 'chanInc', 'chanEx', 'labelsEx'].some(k => (tg[k] || []).length)) add('warn', 'li', l.key, 'targeting', `${n}: site, app, channel and content label lists are for Display and Video lines. For YouTube, use the YouTube keyword and placement columns.`);
      if (!isYT && ['ytKw', 'ytKwEx', 'ytCh', 'ytChEx', 'ytUrlEx'].some(k => (tg[k] || []).length)) add('warn', 'li', l.key, 'targeting', `${n}: YouTube keywords and placements only apply to YouTube lines, so they're left out of this one.`);
      if (isYT && l.ad) {
        const a = l.ad;
        if (!a.videoId) add('error', 'li', l.key, 'videoId', `${n}: YouTube ads need a Video ID.`);
        else if (!/^[A-Za-z0-9_-]{6,20}$/.test(a.videoId)) add('error', 'li', l.key, 'videoId', `${n}: Video ID "${a.videoId}" doesn't look like a YouTube ID. Paste just the ID, not the URL.`);
        if (['In-stream', 'Bumper'].includes(l.ytFormat) && !a.displayUrl) add('error', 'li', l.key, 'displayUrl', `${n}: ${l.ytFormat} ads need a Display URL.`);
        if (['In-stream', 'Bumper'].includes(l.ytFormat) && !a.landingUrl) add('error', 'li', l.key, 'landingUrl', `${n}: ${l.ytFormat} ads need a Landing Page URL.`);
        if (a.landingUrl && !isHttps(a.landingUrl)) add('error', 'li', l.key, 'landingUrl', `${n}: landing page "${a.landingUrl}" should be a full https:// address.`);
        if (a.cta.length > 10) add('error', 'li', l.key, 'cta', `${n}: Call to Action "${a.cta}" is ${a.cta.length} characters; the limit is 10. Try "${suggestCta(a.cta)}".`);
        if (a.headline.length > 15) add('error', 'li', l.key, 'headline', `${n}: Headline "${a.headline}" is ${a.headline.length} characters; the limit is 15. Cut it down.`);
        if (a.headline && !a.cta) add('error', 'li', l.key, 'cta', `${n}: a Headline needs a Call to Action too.`);
        if (!a.businessName || !a.logoIds.length) add('warn', 'li', l.key, 'businessName', `${n}: Business Name or Logo Asset ID is blank. From January 2027 Google requires both on YouTube responsive ads unless the advertiser has them, so fill them in now.`);
        [a.headline, a.cta].forEach(txt => POLICY.forEach(([re, why]) => { if (txt && re.test(txt)) add('warn', 'li', l.key, 'policy', `${n}: "${txt}". ${why}`); }));
      }
    });
    return out;
  }
  function suggestCta(t) {
    const w = s(t).split(/\s+/); let out = '';
    for (const x of w) { if ((out + (out ? ' ' : '') + x).length > 10) break; out += (out ? ' ' : '') + x; }
    return out || s(t).slice(0, 10);
  }

  // ---------- SDF v11 columns ----------
  const COLS = {
    campaign: ['Campaign Id', 'Advertiser Id', 'Name', 'Timestamp', 'Status', 'Campaign Goal', 'Campaign Goal KPI', 'Campaign Goal KPI Value', 'Creative Types', 'Campaign Budget', 'Campaign Start Date', 'Campaign End Date', 'Frequency Enabled', 'Frequency Exposures', 'Frequency Period', 'Frequency Amount', 'Campaign Budget Segments'],
    io: ['Io Id', 'Campaign Id', 'Name', 'Timestamp', 'Status', 'Io Type', 'Io Subtype', 'Io Objective', 'Fees', 'Integration Code', 'Details', 'Pacing', 'Pacing Rate', 'Pacing Amount', 'Frequency Enabled', 'Frequency Exposures', 'Frequency Period', 'Frequency Amount', 'Kpi Type', 'Kpi Value', 'Kpi Algorithm Id', 'Budget Type', 'Budget Segments', 'Auto Budget Allocation', 'Insertion Order Optimization', 'Bid Strategy Unit', 'Bid Strategy Do Not Exceed', 'Apply Floor Price For Deals', 'Algorithm Id'],
    li: ['Line Item Id', 'Io Id', 'Io Name', 'Type', 'Subtype', 'Line Item Deal Type', 'Name', 'Timestamp', 'Status', 'Start Date', 'End Date', 'Budget Type', 'Budget Amount', 'Pacing', 'Pacing Rate', 'Pacing Amount', 'Frequency Enabled', 'Frequency Exposures', 'Frequency Period', 'Frequency Amount', 'TrueView View Frequency Enabled', 'TrueView View Frequency Exposures', 'TrueView View Frequency Period', 'Partner Revenue Model', 'Partner Revenue Amount', 'Conversion Counting Type', 'Conversion Counting Pct', 'Conversion Floodlight Activity Ids', 'Primary Attribution Model Id', 'Fees', 'Integration Code', 'Details', 'Bid Strategy Type', 'Bid Strategy Value', 'Bid Strategy Unit', 'Bid Strategy Do Not Exceed', 'Apply Floor Price For Deals', 'Algorithm Id', 'Creative Assignments', 'Contains EU Political Ads', 'Geography Targeting - Include', 'Geography Targeting - Exclude', 'Proximity Targeting', 'Language Targeting - Include', 'Device Targeting - Include', 'Device Targeting - Exclude', 'Browser Targeting - Include', 'Digital Content Labels - Exclude', 'Third Party Verification Services', 'Third Party Verification Labels', 'Channel Targeting - Include', 'Channel Targeting - Exclude', 'Site Targeting - Include', 'Site Targeting - Exclude', 'App Targeting - Include', 'App Targeting - Exclude', 'Audience Targeting - Include', 'Audience Targeting - Exclude', 'Affinity & In Market Targeting - Include', 'Inventory Source Targeting - Authorized Seller Options', 'Inventory Source Targeting - Include', 'Inventory Source Targeting - Exclude', 'Inventory Source Targeting - Target New Exchanges', 'TrueView Bid Strategy Type', 'TrueView Bid Strategy Value'],
    adGroup: ['Ad Group Id', 'Line Item Id', 'Line Item Name', 'Name', 'Status', 'Video Ad Format', 'Trueview Ad Source', 'Trueview Creative Assignments', 'Bid Cost', 'Keyword Targeting - Include', 'Keyword Targeting - Exclude', 'Placement Targeting - YouTube Channels - Include', 'Placement Targeting - YouTube Channels - Exclude', 'Placement Targeting - URLs - Include', 'Placement Targeting - URLs - Exclude'],
    ad: ['Ad Id', 'Ad Group Id', 'Ad Group Name', 'Name', 'Status', 'Ad Type', 'Video Id', 'Display URL', 'Landing Page URL', 'DCM Tracking - Placement Id', 'DCM Tracking - Ad Id', 'DCM Tracking - Creative Id', 'Click Tracker URL', 'Click Tracker URL Parameters', 'Call to Action', 'Headline', 'Display URL Path 1', 'Display URL Path 2', 'In-feed Video Thumbnail', 'In-feed Video Headline', 'Description 1', 'Description 2', 'In-feed Video Landing Page', 'Mobile Landing Page URL', 'Business Name', 'Landing Page URL Suffix', 'Logo Asset IDs', 'Marketing Image Asset IDs', 'Demand Gen Cards', 'Companion Banner Asset IDs', 'Pause Ad Image Asset IDs', 'Parent Creative ID']
  };
  const FILE_NAMES = { campaign: 'SDF-Campaigns.csv', io: 'SDF-InsertionOrders.csv', li: 'SDF-LineItems.csv', adGroup: 'SDF-AdGroups.csv', ad: 'SDF-AdGroupAds.csv' };
  const KPI_FOR_CAMPAIGN = { CPM: 'CPM', CPA: 'CPA', CPC: 'CPC', CTR: 'CTR', '% Viewability': 'Viewable %', CPIAVC: 'CPIAVC' };
  const BID_UNIT = { CPA: 'CPA', CPC: 'CPC' };
  const ext = k => 'ext' + k;

  function liRow(l, m, ioRef) {
    const io = m.ios.find(i => i.key === l.ioKey);
    const yt = l.channel === 'YouTube';
    const r = {
      'Line Item Id': l.dvId || ext(l.key), 'Io Id': ioRef || ext(l.ioKey), 'Io Name': io ? io.name : '',
      Type: yt ? 'TrueView' : (l.channel === 'Display' ? 'Display' : 'Video'),
      Subtype: yt ? YT_SUBTYPE[l.ytFormat] || 'View' : (l.channel === 'CTV' ? 'Over The Top' : 'Simple'),
      Name: l.name, Status: l.status, 'Start Date': toMDY(l.start), 'End Date': toMDY(l.end),
      'Budget Type': 'Amount', 'Budget Amount': fmtNum(l.budget), Pacing: 'Flight', 'Pacing Rate': 'Even', 'Pacing Amount': yt ? '' : fmtNum(l.budget),
      'Frequency Enabled': l.freq.enabled ? 'TRUE' : 'FALSE',
      'Frequency Exposures': l.freq.enabled ? l.freq.exposures : '', 'Frequency Period': l.freq.enabled ? l.freq.period : '',
      'Frequency Amount': l.freq.enabled && !yt ? l.freq.amount : '',
      'TrueView View Frequency Enabled': yt ? 'FALSE' : '',
      'Conversion Counting Type': 'Count all', 'Conversion Counting Pct': '100', 'Contains EU Political Ads': 'No',
      'Geography Targeting - Include': fmtList(sortNumeric(l.geo))
    };
    TARGETS.forEach(([k]) => { const d = T[k]; if (d.level === 'li') r[d.col] = fmtTarget(d, (l.t || {})[k]); });
    if (yt) ['siteInc', 'siteEx', 'appInc', 'appEx', 'chanInc', 'chanEx', 'labelsEx'].forEach(k => { r[T[k].col] = ''; });
    Object.assign(r, l.extra || {});
    if (yt) {
      r['TrueView Bid Strategy Type'] = l.bidStrategy;
      r['TrueView Bid Strategy Value'] = /^Maximize/.test(l.bidStrategy) ? '0' : fmtNum(l.bid);
    } else {
      r['Bid Strategy Type'] = l.bidStrategy;
      r['Bid Strategy Value'] = ['Minimize', 'Maximize', 'Optimize vCPM'].includes(l.bidStrategy) ? '' : fmtNum(l.bid);
      r['Bid Strategy Unit'] = ['Minimize', 'Maximize', 'Beat'].includes(l.bidStrategy) ? (BID_UNIT[io && io.kpi] || 'AV_VIEWED') : '';
      r['Bid Strategy Do Not Exceed'] = ['Minimize', 'Maximize'].includes(l.bidStrategy) && l.bid ? fmtNum(l.bid) : '0';
      r['Apply Floor Price For Deals'] = ['Minimize', 'Maximize'].includes(l.bidStrategy) ? 'FALSE' : '';
      r['Inventory Source Targeting - Authorized Seller Options'] = 'Authorized Direct Sellers And Resellers';
      r['Inventory Source Targeting - Include'] = fmtList(l.inventory);
      r['Inventory Source Targeting - Target New Exchanges'] = 'False';
    }
    return r;
  }

  function generate(m, opts) {
    opts = opts || {};
    const only = opts.only ? new Set(opts.only) : null; // line item keys to include
    const ioRefs = opts.ioRefs || {};                   // ioKey -> live Io Id
    const adv = s(m.settings.advertiserId) || '1234567';
    const lis = m.lineItems.filter(l => !only || only.has(l.key));
    const ioKeys = new Set(lis.map(l => l.ioKey));
    const newIos = m.ios.filter(io => ioKeys.has(io.key) && !ioRefs[io.key]);
    const cKeys = new Set(newIos.map(io => io.campaignKey));
    const camps = m.campaigns.filter(c => cKeys.has(c.key));
    const rows = { campaign: [], io: [], li: [], adGroup: [], ad: [] };
    camps.forEach(c => {
      const ios = m.ios.filter(io => io.campaignKey === c.key);
      const cl = m.lineItems.filter(l => l.campaignKey === c.key);
      const types = [...new Set(cl.map(l => l.channel === 'Display' ? 'Display' : 'Video'))];
      const firstIo = ios[0] || {};
      const starts = ios.map(i => i.flightStart).filter(Boolean).sort(), ends = ios.map(i => i.flightEnd).filter(Boolean).sort();
      rows.campaign.push({ 'Campaign Id': ext(c.key), 'Advertiser Id': adv, Name: c.name, Status: 'Active', 'Campaign Goal': c.goal,
        'Campaign Goal KPI': KPI_FOR_CAMPAIGN[firstIo.kpi] || 'CPM', 'Campaign Goal KPI Value': s(firstIo.kpiValue) || '1',
        'Creative Types': types.join(';'), 'Campaign Budget': fmtNum(ios.reduce((a, i) => a + (i.totalBudget || 0), 0)),
        'Campaign Start Date': starts[0] ? toMDY(starts[0]) + ' 00:00' : '', 'Campaign End Date': ends.length ? toMDY(ends[ends.length - 1]) + ' 23:59' : '',
        'Frequency Enabled': 'FALSE' });
    });
    newIos.forEach(io => {
      rows.io.push({ 'Io Id': ext(io.key), 'Campaign Id': ext(io.campaignKey), Name: io.name, Status: 'Draft', 'Io Type': 'standard',
        'Io Subtype': io.hasCtvOnly ? 'Regular Over The Top' : 'Default', Pacing: 'Flight', 'Pacing Rate': 'Even', 'Pacing Amount': fmtNum(io.totalBudget),
        'Frequency Enabled': 'FALSE', 'Kpi Type': io.kpi, 'Kpi Value': s(io.kpiValue), 'Budget Type': 'Amount',
        'Budget Segments': '(' + [fmtNum(io.totalBudget), toMDY(io.flightStart), toMDY(io.flightEnd), '', io.name + ' flight'].join('; ') + ';)',
        'Auto Budget Allocation': 'FALSE', 'Insertion Order Optimization': 'FALSE' });
    });
    lis.forEach(l => {
      rows.li.push(liRow(l, m, ioRefs[l.ioKey]));
      if (l.channel === 'YouTube' && l.ad) {
        const agId = ext('AG' + l.key.slice(2));
        const ag = { 'Ad Group Id': agId, 'Line Item Id': l.dvId || ext(l.key), 'Line Item Name': l.name, Name: l.name + ' - Ad group', Status: 'Active',
          'Video Ad Format': l.ytFormat, 'Bid Cost': /^Maximize/.test(l.bidStrategy) ? '0' : fmtNum(l.bid) };
        TARGETS.forEach(([k]) => { const d = T[k]; if (d.level === 'ag') ag[d.col] = fmtTarget(d, (l.t || {})[k]); });
        rows.adGroup.push(Object.assign(ag, l.agExtra || {}));
        const a = l.ad;
        rows.ad.push({ 'Ad Group Id': agId, 'Ad Group Name': l.name + ' - Ad group', Name: a.name, Status: 'Active', 'Ad Type': l.ytFormat,
          'Video Id': a.videoId ? '(' + a.videoId + ';)' : '', 'Display URL': a.displayUrl, 'Landing Page URL': a.landingUrl,
          'Call to Action': a.cta, Headline: a.headline, 'Business Name': a.businessName, 'Logo Asset IDs': fmtList(sortNumeric(a.logoIds)) });
      }
    });
    const files = {};
    const withExtra = (base, list) => base.concat([...new Set(list.flatMap(r => Object.keys(r)))].filter(c => !base.includes(c)));
    Object.keys(rows).forEach(k => { if (rows[k].length) files[FILE_NAMES[k]] = toCsv(withExtra(COLS[k], rows[k]), rows[k]); });
    return { files, counts: Object.fromEntries(Object.keys(rows).map(k => [k, rows[k].length])) };
  }

  // ---------- import live SDF exports ----------
  function detectSdf(header) {
    const h = new Set(header);
    if (h.has('Advertiser Id') && h.has('Campaign Goal')) return 'campaign';
    if (h.has('Io Type')) return 'io';
    if (h.has('Line Item Id') && h.has('Io Id') && h.has('Type')) return 'li';
    if (h.has('Video Ad Format') && h.has('Ad Group Id')) return 'adGroup';
    if (h.has('Ad Group Id') && (h.has('Ad Type') || h.has('Video Id'))) return 'ad';
    return null;
  }
  function liveFromRow(r) {
    const yt = r['Type'] === 'TrueView';
    const fe = s(r['Frequency Enabled']).toUpperCase() === 'TRUE';
    return {
      id: s(r['Line Item Id']), ioId: s(r['Io Id']), ioName: s(r['Io Name']), name: s(r['Name']), type: s(r['Type']), subtype: s(r['Subtype']),
      status: s(r['Status']), start: parseDate(r['Start Date']), end: parseDate(r['End Date']), budget: parseNum(r['Budget Amount']),
      bidStrategy: yt ? s(r['TrueView Bid Strategy Type']) : s(r['Bid Strategy Type']),
      bid: parseNum(yt ? r['TrueView Bid Strategy Value'] : r['Bid Strategy Value']),
      freq: fe ? { enabled: true, exposures: +r['Frequency Exposures'], period: s(r['Frequency Period']), amount: +r['Frequency Amount'] || 1 } : { enabled: false },
      geo: splitIds(r['Geography Targeting - Include']), inventory: splitIds(r['Inventory Source Targeting - Include']),
      t: Object.fromEntries(TARGETS.filter(d => d[6] === 'li').map(([k]) => [k, parseTarget(T[k], r[T[k].col])])),
      tCols: TARGETS.filter(d => d[6] === 'li' && d[3] in r).map(d => d[0]),
      channel: yt ? 'YouTube' : r['Type'] === 'Display' ? 'Display' : (/Over The Top/.test(r['Subtype']) ? 'CTV' : 'Video'),
      raw: r
    };
  }
  function importSdf(texts) {
    const live = { header: {}, rows: {}, lineItems: [], unknown: [] };
    texts.forEach(({ name, text }) => {
      const p = parseCsv(text); const kind = detectSdf(p.header);
      if (!kind) { live.unknown.push(name); return; }
      live.header[kind] = p.header; live.rows[kind] = (live.rows[kind] || []).concat(p.rows);
    });
    live.lineItems = (live.rows.li || []).map(liveFromRow);
    return live;
  }

  // ---------- diff ----------
  const GROUPS = {
    Name: ['Name'],
    Status: ['Status'],
    Flight: ['Start Date', 'End Date'],
    'Budget and Pacing': ['Budget Type', 'Budget Amount', 'Pacing', 'Pacing Rate', 'Pacing Amount'],
    'Frequency Cap': ['Frequency Enabled', 'Frequency Exposures', 'Frequency Period', 'Frequency Amount', 'TrueView View Frequency Enabled', 'TrueView View Frequency Exposures', 'TrueView View Frequency Period'],
    'Bid Strategy': ['Bid Strategy Type', 'Bid Strategy Value', 'Bid Strategy Unit', 'Bid Strategy Do Not Exceed', 'Apply Floor Price For Deals', 'Algorithm Id'],
    'TrueView Bid Strategy': ['TrueView Bid Strategy Type', 'TrueView Bid Strategy Value'],
    'Geography Region Targeting': ['Geography Targeting - Include', 'Geography Targeting - Exclude'],
    'Proximity Targeting': ['Proximity Targeting']
  };
  const sameList = (a, b) => sortNumeric(a).join(';') === sortNumeric(b).join(';');
  const sameFreq = (a, b) => (!a.enabled && !b.enabled) || (a.enabled && b.enabled && a.exposures === b.exposures && a.period === b.period && (a.amount || 1) === (b.amount || 1));

  function diff(m, live) {
    const used = new Set(); const items = [];
    const byId = {}, byName = {}, byNorm = {};
    live.lineItems.forEach((v, i) => { byId[v.id] = i; byName[v.name] = byName[v.name] ?? i; byNorm[norm(v.name)] = byNorm[norm(v.name)] ?? i; });
    m.lineItems.forEach(l => {
      let idx = null, how = '';
      if (l.dvId && byId[l.dvId] != null && !used.has(byId[l.dvId])) { idx = byId[l.dvId]; how = 'id'; }
      else if (byName[l.name] != null && !used.has(byName[l.name])) { idx = byName[l.name]; how = 'name'; }
      else if (byNorm[norm(l.name)] != null && !used.has(byNorm[norm(l.name)])) { idx = byNorm[norm(l.name)]; how = 'similar name'; }
      if (idx == null) { items.push({ kind: 'new', key: l.key, li: l, changes: [] }); return; }
      used.add(idx);
      const v = live.lineItems[idx]; const yt = v.type === 'TrueView';
      // Blank plan cells mean "keep what's live".
      if (!l.inherited) {
        l.inherited = true;
        if (!l.statusRaw) l.status = v.status;
        if (!l.bidStrategyRaw) l.bidStrategy = v.bidStrategy;
        if (!l.bidRaw) l.bid = v.bid;
        if (!l.freqRaw) l.freq = Object.assign({}, v.freq);
        if (!l.geoRaw) l.geo = v.geo.slice();
        if (!l.inventoryRaw) l.inventory = v.inventory.slice();
        v.tCols.forEach(k => { if (!l.tRaw[k]) l.t[k] = Array.isArray(v.t[k]) ? v.t[k].slice() : v.t[k]; });
        if (!l.dvId) l.dvId = v.id;
      }
      const ch = [];
      const add = (field, label, group, oldV, newV) => ch.push({ field, label, group, old: oldV, new: newV });
      if (l.name !== v.name) add('name', 'Name', 'Name', v.name, l.name);
      if (l.status !== v.status) add('status', 'Status', 'Status', v.status, l.status);
      if (l.start !== v.start) add('start', 'Start', 'Flight', toMDY(v.start), toMDY(l.start));
      if (l.end !== v.end) add('end', 'End', 'Flight', toMDY(v.end), toMDY(l.end));
      if (l.budget !== v.budget) add('budget', 'Budget', 'Budget and Pacing', money(v.budget), money(l.budget));
      if (l.bidStrategy !== v.bidStrategy) add('bidStrategy', 'Bid strategy', yt ? 'TrueView Bid Strategy' : 'Bid Strategy', v.bidStrategy, l.bidStrategy);
      if ((l.bid ?? null) !== (v.bid ?? null) && !(l.bid == null && v.bid === 0)) add('bid', 'Bid', yt ? 'TrueView Bid Strategy' : 'Bid Strategy', fmtNum(v.bid), fmtNum(l.bid));
      if (!sameFreq(l.freq, v.freq)) add('freq', 'Frequency', 'Frequency Cap', freqText(v.freq), freqText(l.freq));
      if (!sameList(l.geo, v.geo)) add('geo', 'Geo', 'Geography Region Targeting', v.geo.join('; '), l.geo.join('; '));
      if (!yt && !sameList(l.inventory, v.inventory)) add('inventory', 'Inventory', null, v.inventory.join('; '), l.inventory.join('; '));
      if (l.channel && l.channel !== v.channel) add('channel', 'Channel', null, v.channel, l.channel);
      v.tCols.forEach(k => { const d = T[k]; if (!sameTarget(d, l.t[k], v.t[k])) add('t:' + k, d.label, d.group, targetText(d, v.t[k]), targetText(d, l.t[k])); });
      items.push({ kind: ch.length ? 'changed' : 'same', key: l.key, li: l, live: v, liveIndex: idx, match: how, changes: ch });
    });
    live.lineItems.forEach((v, i) => { if (!used.has(i)) items.push({ kind: 'live', key: 'LIVE' + v.id, live: v, liveIndex: i, changes: [] }); });
    return items;
  }

  // Apply plan values onto a live row, only for the fields that changed.
  function applyChanges(raw, item, m) {
    const r = Object.assign({}, raw); const l = item.li; const gen = liRow(l, m, raw['Io Id']);
    item.changes.forEach(c => {
      const g = { name: ['Name'], status: ['Status'], start: ['Start Date'], end: ['End Date'], budget: ['Budget Amount', 'Pacing Amount'],
        bidStrategy: l.channel === 'YouTube' ? ['TrueView Bid Strategy Type'] : ['Bid Strategy Type', 'Bid Strategy Unit'],
        bid: l.channel === 'YouTube' ? ['TrueView Bid Strategy Value'] : ['Bid Strategy Value'],
        freq: ['Frequency Enabled', 'Frequency Exposures', 'Frequency Period', 'Frequency Amount'],
        geo: ['Geography Targeting - Include'], inventory: ['Inventory Source Targeting - Include'] }[c.field] || (c.field.startsWith('t:') ? [T[c.field.slice(2)].col] : []);
      g.forEach(col => { if (col === 'Pacing Amount' && !s(raw['Pacing Amount'])) return; r[col] = gen[col] == null ? '' : gen[col]; });
    });
    return r;
  }

  function exportChanges(m, live, items, actions) {
    actions = actions || {};
    const files = {}; const notes = [];
    const header = live.header.li || COLS.li;
    // 1) new items -> full create files, attached to live IOs when the IO name matches
    const liveIoByName = {};
    (live.rows.io || []).forEach(r => { liveIoByName[norm(r['Name'])] = s(r['Io Id']); });
    live.lineItems.forEach(v => { if (v.ioName && !liveIoByName[norm(v.ioName)]) liveIoByName[norm(v.ioName)] = v.ioId; });
    const ioRefs = {}; m.ios.forEach(io => { const id = liveIoByName[norm(io.name)]; if (id) ioRefs[io.key] = id; });
    const newKeys = items.filter(i => i.kind === 'new').map(i => i.key);
    if (newKeys.length) {
      const g = generate(m, { only: newKeys, ioRefs });
      Object.entries(g.files).forEach(([n, t]) => { files['new/' + n] = t; });
      const attached = m.ios.filter(io => ioRefs[io.key] && m.lineItems.some(l => newKeys.includes(l.key) && l.ioKey === io.key));
      if (attached.length) notes.push('New line items in ' + attached.map(i => '"' + i.name + '"').join(', ') + ' attach to the live IO, so no new IO is created for them.');
    }
    // 2) changed + paused live-only -> full-row update and partial file
    const upd = [];
    items.filter(i => i.kind === 'changed').forEach(i => upd.push({ row: applyChanges(i.live.raw, i, m), groups: i.changes.map(c => c.group), fields: i.changes.map(c => c.field) }));
    items.filter(i => i.kind === 'live' && actions[i.key] === 'pause').forEach(i => upd.push({ row: Object.assign({}, i.live.raw, { Status: 'Paused' }), groups: ['Status'], fields: ['status'] }));
    if (upd.length) {
      files['update/SDF-LineItems-Update.csv'] = toCsv(header, upd.map(u => u.row));
      const needFull = upd.filter(u => u.groups.some(g => g === null));
      const groups = [...new Set(upd.filter(u => !u.groups.some(g => g === null)).flatMap(u => u.groups))].sort((a, b) => Object.keys(GROUPS).indexOf(a) - Object.keys(GROUPS).indexOf(b));
      const cols = ['Line Item Id']; const missing = [];
      groups.forEach(g => GROUPS[g].forEach(c => { if (header.includes(c)) cols.push(c); else missing.push(c); }));
      const partialRows = upd.filter(u => !u.groups.some(g => g === null)).map(u => u.row);
      if (partialRows.length) files['update/SDF-LineItems-Partial.csv'] = toCsv(cols, partialRows);
      if (missing.length) notes.push('Your export has no ' + missing.join(', ') + ' column, so the partial file leaves them out. Add a full v11 export to include them.');
      if (needFull.length) notes.push(needFull.length + ' line item(s) change targeting that Partial SDF can\'t update (like inventory, audiences, language or sites). Use the full update file for those.');
      notes.push('Partial file groups: ' + (groups.join(', ') || 'none') + '. Columns not in these groups stay as they are in DV360.');
    }
    return { files, notes, counts: { created: newKeys.length, updated: upd.length } };
  }

  root.SDF = { SDF_VERSION, PLAN_FIELDS, PLAN_HEADER, COLS, FILE_NAMES, GROUPS, TV_BID_TYPES, DV_BID_TYPES,
    parseCsv, toCsv, parseDate, parseNum, parseFreq, freqText, toMDY, shortDate, addDays, money, fmtNum, splitIds,
    TARGETS: T, TARGET_KEYS: TARGETS.map(d => d[0]), VENDORS, targetText,
    mapPlanRows, buildModel, refresh, addRow, updateLine, removeLine, duplicateLine, lineToRow, planCsv, uniqueName, check, generate, importSdf, diff, exportChanges, normStatus };
})(typeof window !== 'undefined' ? window : globalThis);
