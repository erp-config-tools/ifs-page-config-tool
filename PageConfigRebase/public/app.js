// =====================================================================================
// app.js - Page Configuration Rebase UI
//   connect (PKCE) -> verify quick report SQL -> list pages with issues -> review one page
//   (layout lanes + change table + conflict decisions) -> download import XML -> recheck
// =====================================================================================
(() => {
  'use strict';
  const REPORT_TITLE = 'PAGECONFIG_REBASE_HEALTH';   // the quick report's title (stored in its Description field)
  const Merge = window.PageConfigMerge;
  const $ = id => document.getElementById(id);
  const state = { reportId: null, expectedSql: null, pages: [], page: null, cols: undefined, noSelect: false, scanId: 0, toneFilter: null,
    expert: localStorage.getItem('pcr.expert') !== '0' };       // expert mode: on by default; off = simple, step-by-step mode

  // ---------- small helpers ----------
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : String(k));
    return e;
  }
  const show = id => ['view-connect', 'view-report', 'view-work'].forEach(v => { $(v).hidden = v !== id; });
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200); }
  async function copy(text) { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); }
  const busy = text => h('p', null, h('span', { class: 'spinner' }), text);
  async function sha1(text) {
    const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
    return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  const strip = row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/^C\d+_/, ''), v]));
  const issues = r => (r.ISSUE || '').split(',').filter(Boolean);

  // the quick report SQL must match the tool's report.sql exactly; only line endings (IFS stores CRLF)
  // and spaces at the end of a line or of the whole text are ignored
  const exactSql = sql => String(sql || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();

  // ---------- 1. connect ----------
  function showConnect(error) {
    show('view-connect');
    $('who').hidden = true;
    // ?ifs=<origin> pre-fills the URL (the Chrome extension passes the IFS tab the user was on)
    $('in-url').value = new URLSearchParams(location.search).get('ifs') || localStorage.getItem('pcr.url') || '';
    $('in-client').value = localStorage.getItem('pcr.client') || '';
    $('in-scope').value = localStorage.getItem('pcr.scope') || 'openid microprofile-jwt';
    $('redirect-uri').textContent = Auth.redirectUri();
    $('connect-error').hidden = !error;
    $('connect-error').textContent = error || '';
  }
  $('connect-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const url = $('in-url').value.trim(), client = $('in-client').value.trim(), scope = $('in-scope').value.trim() || 'openid';
    localStorage.setItem('pcr.url', url); localStorage.setItem('pcr.client', client); localStorage.setItem('pcr.scope', scope);
    // Web version: login() navigates to the IFS sign-in page and the flow continues on return (handleRedirect).
    // Chrome extension: login() completes in a sign-in window and returns true - continue right here.
    try { if (await Auth.login(url, client, scope)) await afterLogin(); } catch (e) { showConnect(e.message); }
  });
  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-copy-from]');
    if (b) copy($(b.dataset.copyFrom).textContent);
  });
  $('btn-logout').addEventListener('click', () => Auth.logout());

  // ---------- 2. quick report check ----------
  async function checkReport() {
    show('view-report');
    const card = $('report-card');
    card.replaceChildren(h('h1', { text: 'Checking the quick report' }), busy(`Looking for the SQL quick report titled "${REPORT_TITLE}"…`));
    try {
      state.expectedSql = state.expectedSql || await (await fetch('report.sql', { cache: 'no-store' })).text();
      const filter = encodeURIComponent(`Description eq '${REPORT_TITLE}'`);
      const res = await Auth.get(`SqlQuickReports.svc/QuickReportSet?$filter=${filter}&$select=QuickReportId,Description,SqlExpression`);
      const found = res.value || [];
      if (found.length === 0) return reportPanel('missing');
      if (found.length > 1) return reportPanel('duplicate', found);
      const qr = found[0];
      if (exactSql(qr.SqlExpression) !== exactSql(state.expectedSql)) return reportPanel('outdated', [qr]);
      state.reportId = qr.QuickReportId;
      await loadIssues();
    } catch (e) {
      card.replaceChildren(h('h1', { text: 'Could not read quick reports' }),
        h('div', { class: 'alert error', text: e.message }),
        h('p', { class: 'muted', text: 'Your user needs access to the SqlQuickReports and QuickReports projections.' }),
        h('button', { class: 'btn', onclick: checkReport, text: 'Try again' }));
    }
  }
  function reportPanel(kind, found) {
    const card = $('report-card');
    const sqlBox = h('pre', { class: 'sql', id: 'expected-sql', text: state.expectedSql });
    const text = {
      missing: [`Quick report not found`, `Create a SQL quick report in IFS with the title below and paste this SQL as its statement. Then check again.`],
      duplicate: [`More than one quick report found`, `Keep only one SQL quick report with this title (found IDs: ${(found || []).map(q => q.QuickReportId).join(', ')}).`],
      outdated: [`Quick report SQL needs updating`, `Quick report ${found && found[0].QuickReportId} has a different SQL from the one this version of the tool needs. Replace its SQL statement with the one below and save, then check again.`]
    }[kind];
    card.replaceChildren(
      h('h1', { text: text[0] }),
      h('div', { class: 'alert ' + (kind === 'outdated' ? 'warn' : 'info'), text: text[1] }),
      h('p', null, 'Title: ', h('code', { id: 'qr-desc', text: REPORT_TITLE }), ' ',
        h('button', { class: 'btn ghost small', type: 'button', 'data-copy-from': 'qr-desc', text: 'Copy' })),
      sqlBox,
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => copy(state.expectedSql), text: 'Copy SQL' }),
        h('button', { class: 'btn', type: 'button', onclick: checkReport, text: 'Check again' })));
  }

  // ---------- quick report runner ----------
  const reportPath = (model, onlyIssues) => {
    const q = v => encodeURIComponent(String(v).replace(/'/g, "''"));
    return `QuickReports.svc/QuickReport_${state.reportId}(MODEL_ID='${q(model)}',SCOPE_ID='${q('%')}',DATA_ID='${q('%')}',ONLY_ISSUES='${onlyIssues ? 'Y' : 'N'}')`;
  };
  // The report's column names carry a position prefix (C1_MODEL_ID...). One row is read once to learn them,
  // so later calls can ask for only some columns ($select) - the page list does not need the layout contents.
  async function learnColumns() {
    if (state.cols !== undefined) return;
    try {
      const r = ((await Auth.get(reportPath('%', false) + '?$top=1')).value || [])[0];
      state.cols = r ? Object.fromEntries(Object.keys(r).map(k => [k.replace(/^C\d+_/, ''), k])) : null;
    } catch (e) { state.cols = null; }
  }
  // cols: optional list of columns (names without prefix); if IFS does not accept $select, everything is read
  async function runReport(model, onlyIssues, cols) {
    if (cols && state.cols && !state.noSelect) {
      try { return await readReport(reportPath(model, onlyIssues) + '?$select=' + cols.map(c => state.cols[c]).filter(Boolean).join(',')); }
      catch (e) { if (![400, 404, 500, 501].includes(e.status)) throw e; state.noSelect = true; }
    }
    return readReport(reportPath(model, onlyIssues));
  }
  async function readReport(path) {
    const rows = [];
    while (path) {
      let res;
      try { res = await Auth.get(path); }
      catch (e) {
        if (e.status === 400 || e.status === 404) e.message += ' - if the quick report SQL was just changed, open it once in IFS (or refresh it) so the new columns are published.';
        throw e;
      }
      rows.push(...(res.value || []).map(strip));
      const next = res['@odata.nextLink'];
      path = next ? next.slice(next.indexOf('/projection/v1/') + 15) : null;
    }
    return rows;
  }

  // ---------- 3. page list: every configured page ----------
  //  red    = needs attention (Behind, not published, ...)
  //  yellow = healthy, but the configuration hides core/cust elements (or global's, for other contexts)
  //  green  = healthy, nothing hidden
  // The list loads only small columns; the layouts are then checked page by page in the background.
  const LIST_COLS = ['MODEL_ID', 'PAGE_NAME', 'PAGE_TYPE', 'SCOPE_ID', 'DATA_ID', 'ISSUE'];
  const SCAN_COLS = ['MODEL_ID', 'SCOPE_ID', 'DATA_ID', 'PUBLISHED_BASE_CONTENT', 'PUBLISHED_CONTENT'];
  async function loadIssues() {
    show('view-work');
    const scan = ++state.scanId;
    $('page-list').replaceChildren(h('li', null, busy('Running quick report…')));
    $('list-summary').replaceChildren();
    let rows;
    try {
      await learnColumns();
      rows = state.cols === null ? [] : await runReport('%', false, LIST_COLS);
    } catch (e) {
      $('page-list').replaceChildren(h('li', null, h('div', { class: 'alert error', text: e.message })));
      return;
    }
    const byModel = new Map();
    for (const r of rows) {
      if (!byModel.has(r.MODEL_ID)) byModel.set(r.MODEL_ID, { model: r.MODEL_ID, name: r.PAGE_NAME || r.MODEL_ID, items: 0, issues: new Set(), custom: false, over: null });
      const p = byModel.get(r.MODEL_ID); p.items++; issues(r).forEach(i => p.issues.add(i));
      if (r.PAGE_TYPE === 'Custom') p.custom = true;
    }
    state.pages = [...byModel.values()];
    // IFS did not accept $select: the rows already hold the layouts, so check them right away
    if (rows.length && rows[0].PUBLISHED_CONTENT !== undefined) state.pages.forEach(p => { p.over = summarise(rows.filter(r => r.MODEL_ID === p.model)); });
    // by default only the pages that need attention are shown (when there are any); the chips switch the view
    const attention = state.pages.filter(p => p.issues.size && !p.custom);
    state.toneFilter = attention.length ? 'red' : null;
    // the open page starts again from scratch (no decisions, no upload); simple mode only keeps a page that needs attention
    const keep = state.page && byModel.get(state.page.model);
    const reopen = keep && (state.expert || attention.includes(keep));
    if (!reopen) state.page = null;
    renderPageList();
    if (reopen) openPage(keep.model);
    else $('detail').replaceChildren(emptyState(attention.length));
    if (state.expert) scanOverrides(scan);           // simple mode never shows overrides, so it skips the background scan
  }
  function emptyState(attention) {
    if (!state.pages.length) return h('div', { class: 'empty-state' }, h('div', { class: 'alert ok', text: 'No page configurations found.' }));
    if (!state.expert) return h('div', { class: 'empty-state' }, attention
      ? h('p', { text: 'Select a page on the left. It is fixed step by step.' })
      : h('div', { class: 'alert ok' }, b('Nothing needs attention. '), 'Every page configuration is published and up to date. ' +
        'Switch on Expert mode to see all page configurations, including overridden ones.'));
    return h('div', { class: 'empty-state' }, attention
      ? h('p', { text: 'Select a page on the left to review its configuration.' })
      : h('div', { class: 'alert ok', text: 'No page needs attention. Pages marked yellow are overridden: their configuration hides or changes core/cust. Select one to see what.' }));
  }
  // what the published configurations of one page hide or replace, counted over its items
  function summarise(rows) {
    const s = { items: 0, hidden: 0, removed: 0, moved: 0, replaced: 0, sametext: 0, fromGlobal: false, failed: 0 };
    for (const r of rows) {
      if (!r.PUBLISHED_CONTENT || !r.PUBLISHED_BASE_CONTENT) continue;
      try {
        const o = Merge.overrides(r.PUBLISHED_BASE_CONTENT, r.PUBLISHED_CONTENT);
        o.forEach(x => { s[x.kind]++; });
        if (o.length) s.items++;                                          // configured items with any override
        if (r.SCOPE_ID !== 'global' && o.length) s.fromGlobal = true;
      } catch (e) { s.failed++; }
    }
    return s;
  }
  async function scanOverrides(scan) {
    const todo = state.pages.filter(p => !p.over && !p.custom)
      .sort((a, b) => (a.issues.size ? 1 : 0) - (b.issues.size ? 1 : 0));   // healthy pages first: they decide yellow or green
    let next = 0;
    const worker = async () => {
      while (next < todo.length && scan === state.scanId) {
        const p = todo[next++];
        try { p.over = summarise(await runReport(p.model, false, SCAN_COLS)); }
        catch (e) { p.over = { items: 0, hidden: 0, removed: 0, moved: 0, replaced: 0, sametext: 0, failed: 1 }; }
        if (scan === state.scanId) renderPageList();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }
  // yellow = overridden: at least one configured item hides, removes or changes something of core/cust
  const overridden = p => p.over ? p.over.items : 0;
  // custom pages are not supported: always grey, listed last under their own label, no status badges
  const tone = p => p.custom ? 'grey' : p.issues.size ? 'red' : !p.over ? 'pending' : overridden(p) ? 'yellow' : 'green';
  const TONE_ORDER = { red: 0, yellow: 1, pending: 2, green: 3, grey: 4 };
  function overTip(p) {
    const o = p.over, parts = [];
    if (o.hidden) parts.push(`${o.hidden} hidden`);
    if (o.removed) parts.push(`${o.removed} removed`);
    if (o.moved) parts.push(`${o.moved} moved`);
    if (o.replaced) parts.push(`${o.replaced} changed`);
    if (o.sametext) parts.push(`${o.sametext} same text, own translation`);
    return [`${o.items} of ${p.items} configured item${p.items === 1 ? '' : 's'} on this page override core/cust:`, ...parts.map(x => '  • ' + x),
      o.fromGlobal ? 'For contexts other than global, this is compared with the global configuration they are based on.' : null,
      p.issues.size ? null : 'No action needed.', 'Open the page to see what is overridden.'].filter(x => x !== null).join('\n');
  }
  function renderPageList() {
    if (!state.expert) return renderSimpleList();
    const f = $('filter').value.trim().toLowerCase();
    const counts = { red: 0, yellow: 0, green: 0, pending: 0, grey: 0 };
    state.pages.forEach(p => counts[tone(p)]++);
    const pick = t => { state.toneFilter = state.toneFilter === t ? null : t; renderPageList(); };
    const chip = (t, n, text, tip) => n ? h('button', { type: 'button', class: 'tchip ' + t + (state.toneFilter === t ? ' on' : ''), title: tip, onclick: () => pick(t) },
      h('i'), `${n} ${text}`) : null;
    $('list-summary').replaceChildren(...[
      h('button', { type: 'button', class: 'tchip all' + (!state.toneFilter ? ' on' : ''), title: 'Show every configured page', onclick: () => { state.toneFilter = null; renderPageList(); } }, `All ${state.pages.length}`),
      chip('red', counts.red, counts.red === 1 ? 'needs attention' : 'need attention', 'Behind, not published or another problem. Shown by default. Click to show only these.'),
      chip('yellow', counts.yellow, 'overridden', 'Healthy, but the configuration hides, removes or changes core/cust. Click to show only these.'),
      chip('green', counts.green, 'up to date', 'Healthy and nothing overridden. Click to show only these.'),
      chip('grey', counts.grey, counts.grey === 1 ? 'custom page' : 'custom pages', 'Custom pages are not supported by this tool. Click to show only these.'),
      counts.pending ? h('span', { class: 'muted small' }, h('span', { class: 'spinner' }), `checking ${counts.pending}…`) : null].filter(Boolean));
    const list = state.pages
      .filter(p => (!f || p.name.toLowerCase().includes(f) || p.model.toLowerCase().includes(f)) && (!state.toneFilter || tone(p) === state.toneFilter))
      .sort((a, b) => TONE_ORDER[tone(a)] - TONE_ORDER[tone(b)] || a.name.localeCompare(b.name));
    const customLabel = h('li', { class: 'list-label', title: 'Pages created in IFS (custom pages) are listed for information only. This tool does not check or rebase them.', text: 'Custom pages - not supported' });
    $('page-list').replaceChildren(...(list.length ? list.flatMap((p, i) => { const t = tone(p); const label = t === 'grey' && (i === 0 || tone(list[i - 1]) !== 'grey') ? customLabel : null; return [label, h('li', null,
      h('button', { type: 'button', class: 'tone-' + t, 'aria-current': state.page && state.page.model === p.model ? 'true' : 'false', onclick: () => openPage(p.model) },
        h('strong', { text: p.name }), h('span', { class: 'model', text: p.model }),
        h('span', { class: 'badges' }, p.custom ? h('span', { class: 'badge', text: 'CUSTOM PAGE · NOT SUPPORTED' }) : null,
          p.custom ? null : [...p.issues].map(i => h('span', { class: 'badge ' + issueTone(i), text: i })),
          !p.custom && overridden(p) ? h('span', { class: 'badge warn', title: overTip(p), text: `OVERRIDDEN ${overridden(p)}/${p.items}` }) : null,
          t === 'green' ? h('span', { class: 'badge ok', text: 'UP TO DATE' }) : null,
          t === 'pending' ? h('span', { class: 'badge', text: 'CHECKING…' }) : null)))].filter(Boolean); }) :
      [h('li', { class: 'muted', text: state.pages.length ? 'No match.' : 'No page configurations found.' })]));
  }
  // simple mode: only the pages that need attention (plus the open one, so it stays visible once fixed); no chips, no overrides
  function renderSimpleList() {
    const f = $('filter').value.trim().toLowerCase();
    const open = state.page && state.page.model;
    const attention = state.pages.filter(p => p.issues.size && !p.custom);
    $('list-summary').replaceChildren(h('span', { class: 'simple-count' + (attention.length ? ' red' : ' green') },
      attention.length ? `${attention.length} page${attention.length === 1 ? ' needs' : 's need'} attention` : 'Nothing needs attention'));
    const list = state.pages.filter(p => !p.custom && (p.issues.size || p.model === open) && (!f || p.name.toLowerCase().includes(f) || p.model.toLowerCase().includes(f)))
      .sort((a, b) => a.name.localeCompare(b.name));
    $('page-list').replaceChildren(...(list.length ? list.map(p => h('li', null,
      h('button', { type: 'button', class: 'tone-' + (p.issues.size ? 'red' : 'green'), 'aria-current': p.model === open ? 'true' : 'false', onclick: () => openPage(p.model) },
        h('strong', { text: p.name }), h('span', { class: 'model', text: p.model }),
        h('span', { class: 'badges' }, p.issues.size ? null : h('span', { class: 'badge ok', text: 'UP TO DATE' }))))) :
      [h('li', { class: 'muted', text: attention.length ? 'No match.' : 'No page needs attention.' })]));
  }
  $('filter').addEventListener('input', renderPageList);
  $('btn-refresh').addEventListener('click', loadIssues);
  const issueTone = i => ({ BEHIND: 'warn', PUBLISHED_BEHIND: 'warn', PARTLY: 'info', NOT_PUBLISHED: 'info',
    CORE_REMOVED: 'err', VALIDATION_ERROR: 'err', NO_BASED_ON: 'err', PENDING_REVERT: 'info' })[i] || '';

  // ---------- 4. one page ----------
  async function openPage(model, recheckFrom) {
    state.page = { model, rows: [], items: [], meta: null, metaError: null, recheck: recheckFrom || null, backup: null };
    renderPageList();
    $('detail').replaceChildren(busy('Loading page configuration…'));
    try {
      state.page.rows = await runReport(model, false);
    } catch (e) { $('detail').replaceChildren(h('div', { class: 'alert error', text: e.message })); return; }
    // keep the list entry in step with what was just read (e.g. after Recheck)
    const entry = state.pages.find(p => p.model === model);
    if (entry && state.page.model === model) {
      entry.issues = new Set(state.page.rows.flatMap(issues));
      entry.over = summarise(state.page.rows);
      renderPageList();
    }
    const old = recheckFrom ? recheckFrom.decisions : {};
    // a backup stays valid only while the published layout is unchanged
    if (recheckFrom && recheckFrom.backup && recheckFrom.backup.hashes === publishedFingerprint(state.page.rows)) state.page.backup = recheckFrom.backup;
    state.page.items = [];
    for (const r of state.page.rows) state.page.items.push(await analyse(r, old[key(r)] || {}));
    state.page.items.sort((a, b) => (a.row.SCOPE_ID === 'global' ? 0 : 1) - (b.row.SCOPE_ID === 'global' ? 0 : 1) || a.key.localeCompare(b.key));
    renderPage();
    loadMetadata();
  }
  const key = r => r.SCOPE_ID + ' / ' + r.DATA_ID;
  const publishedFingerprint = rows => rows.filter(r => r.PUBLISHED_HASH).map(r => key(r) + '=' + r.PUBLISHED_HASH).sort().join('|');

  // Every note on an item says what happened and what to do: { tone: 'warn' | 'err', what: [...], fix: [...] }
  async function analyse(row, decisions) {
    const it = { row, key: key(row), decisions, notes: [], result: null, mode: 'unchanged' };
    if (row.PAGE_TYPE === 'Custom') { it.mode = 'unsupported'; return it; }
    const iss = issues(row), S = row.SCOPE_ID, A = row.ARTIFACT || 'artifact';
    const note = (tone, what, fix) => it.notes.push({ tone, what, fix });
    const published = !!row.PUBLISHED_CONTENT;
    // Unpublished work blocks the page: IFS exports only the published version and the import replaces all drafts.
    if (!published) {
      it.mode = 'excluded';
      it.unpublished = true;
      if (row.DRAFT_VISIBILITY === 'Reverted')
        note('err', [b('Not published. '), 'A revert of this ', A, ' in the ', mark(S), ' configuration is waiting to be published.'],
          ['in IFS, open the page in the page designer (', mark(S), ' context) and publish the revert, or discard it if you don\'t need it. Then click ', b('Recheck'), '.']);
      else
        note('err', [b('Not published. '), 'This ', mark(S), ` configuration of the ${A} exists only as a draft.`],
          ['in IFS, open the page in the page designer (', mark(S), ' context) and publish it, or discard the draft if you don\'t need it. Then click ', b('Recheck'), '.']);
      return it;
    }
    if (iss.includes('PARTLY') || iss.includes('PENDING_REVERT')) {
      it.unpublished = true;
      note('err', [b('Not published. '), 'This ', mark(S), ` configuration of the ${A} has draft changes that are not published.`],
        ['in IFS, open the page in the page designer (', mark(S), ' context) and publish the draft, or discard it if you don\'t need it. Then click ', b('Recheck'), '.']);
    }
    if (row.VALIDATION_INFO)
      note('warn', ['The last publish failed in IFS: ', row.VALIDATION_INFO],
        ['fix it in the page designer and publish again, then click ', b('Recheck'), '.']);
    if (!row.BASELINE_CONTENT && !row.PUBLISHED_BASE_CONTENT) {
      it.configAdded = true;                       // added by the configuration: nothing in core to rebase onto
      return it;
    }
    if (!row.BASELINE_CONTENT) {
      it.mode = 'core-removed';
      note('warn', [mark('Core/cust'), ` no longer has this ${A}, but the `, mark(S), ' configuration still uses it. It is included in the rebased XML unchanged.'],
        ['after importing and publishing, open the page in the page designer (', mark(S), ` context) and remove this ${A} or rebuild it.`]);
      return it;
    }
    if (await sha1(row.BASELINE_CONTENT) !== row.BASELINE_HASH) {
      it.mode = 'error';
      note('err', ['The quick report returned incomplete content for this ', A, ', so it cannot be rebased safely.'],
        ['click ', b('Refresh'), '. If it happens again, contact your administrator.']);
      return it;
    }
    if (row.PUBLISHED_BASED_ON_HASH === row.BASELINE_HASH) return it;              // up to date
    if (!row.PUBLISHED_BASE_CONTENT) {
      it.mode = 'error';
      note('err', ['This ', mark(S), ` configuration has no record of what it was based on, so the tool cannot merge it.`],
        ['in IFS, open the page in the page designer (', mark(S), ` context), open this ${A}, save and publish it. Then click `, b('Recheck'), ' here and download the rebased XML.']);
      return it;
    }
    it.mode = 'rebase';
    it.result = Merge.rebase(row.PUBLISHED_BASE_CONTENT, row.BASELINE_CONTENT, row.PUBLISHED_CONTENT, decisions);
    return it;
  }
  const openConflicts = it => it.result ? it.result.changes.filter(c => !c.auto && !it.decisions[c.id]) : [];

  function renderPage() {
    const p = state.page, rows = p.rows;
    if (!rows.length) { $('detail').replaceChildren(h('div', { class: 'alert info', text: 'No configuration found for this page any more.' })); return; }
    if (!state.expert) return renderSimplePage();
    const r0 = rows[0];
    const rebase = p.items.filter(i => i.mode === 'rebase');
    const conflicts = rebase.flatMap(i => i.result.changes.filter(c => !c.auto));
    const open = rebase.reduce((n, i) => n + openConflicts(i).length, 0);
    const blocked = p.items.some(i => i.mode === 'error');
    const exportable = p.items.filter(i => i.mode !== 'excluded');

    const head = h('div', { class: 'page-head' },
      h('div', null, h('h1', { text: r0.PAGE_NAME || p.model }),
        h('div', { class: 'meta', text: `${p.model}  ·  ${r0.MODEL_REFERENCE || ''}` })),
      h('div', { class: 'stats' },
        stat(rows.length, 'configured items'), stat(rebase.length, 'to rebase'),
        stat(rebase.reduce((n, i) => n + i.result.changes.filter(c => c.auto).length, 0), 'automatic changes'),
        stat(`${conflicts.length - open}/${conflicts.length}`, 'decisions made'),
        stat(`${p.items.filter(i => itemOverrides(i).length).length}/${rows.length}`, 'overridden items',
          'Configured items whose configuration hides, removes or changes something of core/cust (or of the global configuration, for other contexts). See Overrides on each item.')));

    const custom = rows.some(r => r.PAGE_TYPE === 'Custom');
    const parts = [head];
    if (custom) parts.push(h('div', { class: 'note warn' },
      h('p', null, b('Custom pages are not supported. '), 'IFS exports custom pages with extra custom-page data, and they have no core/cust version ' +
        'to rebase onto, so this tool does not build a rebased XML for them.'),
      toFix(['open the page in the page designer and fix the items marked Behind there.'], 'warn')));
    // Unpublished work anywhere on the page blocks the upload: the IFS export carries only the published
    // version, and importing replaces all drafts of the page.
    const unpublished = custom ? [] : p.items.filter(i => i.unpublished);
    if (unpublished.length) parts.push(h('div', { class: 'note err' },
      h('p', null, b('Not everything on this page is published. '), 'This tool can only fix published page configurations: IFS exports only the ' +
        'published version, and importing replaces all drafts of the page. Unpublished: ',
        unpublished.map((i, n) => [n ? ', ' : '', h('code', { text: i.key }), i.mode === 'excluded' ? ' (draft only)' : ' (unpublished changes)']), '.'),
      toFix(['in IFS, open the page in the page designer and ', b('publish'), ' it, or ', b('discard the draft'), ' if you don\'t need it. Then click ',
        b('Recheck'), ' here.'], 'err')));
    if (!custom) { const eb = exportCheckBanner(); if (eb) parts.push(eb); }
    if (p.recheck) parts.push(recheckBanner());
    if (p.metaError && !custom) parts.push(h('div', { class: 'alert info', text: 'Field check skipped: ' + p.metaError }));
    for (const it of p.items) parts.push(renderItem(it));

    const ready = !(custom || unpublished.length || open || blocked || !exportable.length);
    const dl = h('button', { class: 'btn primary', type: 'button', disabled: !(ready && p.backup), onclick: download, text: '2. Download rebased XML' });
    // bottom bar: the whole page's "To fix" as a numbered checklist next to the buttons it refers to
    let note;
    // a healthy page (now listed too): nothing to import, so no checklist and no upload/download
    const restores = p.items.reduce((n, i) => n + restoredIds(i).length, 0);
    const nothingToFix = !custom && !restores && p.items.every(i => i.mode === 'unchanged' && !i.notes.length && !(i.metaMissing || []).length);
    if (nothingToFix) {
      const hiding = p.items.some(i => itemOverrides(i).length);
      parts.push(h('div', { class: 'actionbar' }, h('div', { class: 'note' }, h('div', { class: 'note-line' }, b('Nothing to fix on this page.'),
        ' Everything is published and up to date.', hiding ? [' Its configuration overrides core/cust - see ', b('Overrides'), ' on the items above.'] : '')),
        h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: recheck, text: 'Recheck' }))));
      $('detail').replaceChildren(...parts);
      return;
    }
    if (custom) note = h('div', { class: 'note-line' }, b('Custom pages are not supported'), ' - no rebased XML is built for this page.');
    else if (blocked) note = h('div', { class: 'note-line err' }, b('Cannot build the rebased XML yet. '),
      'Fix the items with a red note in IFS first (see their "To fix"), then click ', b('Recheck'), '.');
    else {
      const step = (done, n, parts, cls) => h('li', { class: done ? 'done' : (cls || '') }, h('span', { class: 'tick', text: done ? '✓' : n }), h('span', null, parts));
      const steps = [
        step(!unpublished.length, '1', unpublished.length
          ? ['in IFS, publish or discard the unpublished changes in the page designer, then click ', b('Recheck'), ` (${unpublished.length} item${unpublished.length > 1 ? 's' : ''} not published)`]
          : ['everything on this page is published'], unpublished.length ? 'blocking' : ''),
        step(!conflicts.length || !open, '2', [conflicts.length ? ['make the decisions above', open ? ` (${open} open)` : ''] : ['no decisions needed'],
          restores ? ` · ${restores} override${restores === 1 ? '' : 's'} set to restore (optional)` : '']),
        step(!!p.backup, '3', ['in IFS, export this page configuration layout XML (or an App Configuration Package that contains it), then click ', b('1. Upload IFS export (backup)…')]),
        step(!!p.downloaded, '4', ['click ', b('2. Download rebased XML')]),
        step(false, '5', ['in IFS, ', b('import it as a configuration file and publish it'), ', then click ', b('Recheck'), ' here'])];
      // collapsible: folded, the title line shows the next open step, so the bar takes little room
      const next = steps.find(li => !li.classList.contains('done'));
      const openList = localStorage.getItem('pcr.fixOpen') !== '0';
      const toggle = () => { localStorage.setItem('pcr.fixOpen', openList ? '0' : '1'); const y = $('detail').scrollTop; renderPage(); $('detail').scrollTop = y; };
      note = h('div', null,
        h('button', { type: 'button', class: 'checklist-title', 'aria-expanded': String(openList), title: openList ? 'Hide the steps' : 'Show all steps', onclick: toggle },
          h('span', { class: 'chev', text: openList ? '▾' : '▸' }), b('To fix this page'),
          !openList && next ? h('span', { class: 'next' }, ` · step ${next.querySelector('.tick').textContent} of 5: `, next.lastChild.cloneNode(true)) : null,
          !openList && !next ? h('span', { class: 'next', text: ' · all steps done' }) : null),
        openList ? h('ol', { class: 'checklist' }, steps) : null);
    }
    parts.push(h('div', { class: 'actionbar' }, h('div', { class: 'note' }, note),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: recheck, text: 'Recheck' }),
        custom ? null : backupStep(unpublished.length > 0), dl)));
    $('detail').replaceChildren(...parts);
  }

  // ---------- simple mode: one page, fixed step by step ----------
  //  1 published?  2 decisions (all changes; the highlighted rows need a choice)  3 the user's IFS export  4 download  5 import, publish, Recheck
  // A step opens only when the one before it is done. Overrides are not shown (and never restored) in simple mode.
  function renderSimplePage() {
    const p = state.page, rows = p.rows, r0 = rows[0], name = r0.PAGE_NAME || p.model;
    const recheckBtn = (primary, text) => h('button', { class: 'btn' + (primary ? ' primary' : ''), type: 'button', onclick: recheck, text: text || 'Recheck' });
    const head = h('div', { class: 'page-head' },
      h('div', null, h('h1', { text: name }), h('div', { class: 'meta', text: p.model })),
      h('div', { class: 'row' }, recheckBtn(false)));
    const parts = [head];
    const notesOf = it => [...it.notes, ...(it.metaMissing || []).map(m => ({ tone: 'warn',
      what: ['Field ', b(m.attribute), ' no longer exists on ', m.entity, ', so the page may fail to load.'],
      fix: ['open the page in the page designer (', mark(it.row.SCOPE_ID), ' context), remove field ', b(m.attribute), ' or replace it, and publish.'] }))];

    if (rows.some(r => r.PAGE_TYPE === 'Custom')) {
      parts.push(h('div', { class: 'note warn' }, h('p', null, b('Custom pages are not supported. ')),
        toFix(['open the page in the page designer and fix it there, or switch on ', b('Expert mode'), ' to see the details.'], 'warn')));
      return $('detail').replaceChildren(...parts);
    }
    const restores = p.items.reduce((n, i) => n + restoredIds(i).length, 0);
    if (!restores && p.items.every(i => i.mode === 'unchanged' && !notesOf(i).length)) {
      parts.push(h('div', { class: 'alert ok sdone' }, b(`Done: ${name} is up to date. `), 'Nothing to fix on this page.'));
      return $('detail').replaceChildren(...parts);
    }

    const unpublished = p.items.filter(i => i.unpublished);
    const blocked = p.items.filter(i => i.mode === 'error');
    const rebase = p.items.filter(i => i.mode === 'rebase');
    const withChoices = rebase.filter(i => i.result.changes.some(c => !c.auto));
    const open = rebase.reduce((n, i) => n + openConflicts(i).length, 0);
    const needsImport = rebase.length > 0 || restores > 0;
    const after = p.items.flatMap(i => notesOf(i).filter(n => n.tone !== 'err'));
    const done1 = !unpublished.length, done2 = done1 && !blocked.length && !open, done3 = done2 && !!p.backup, done4 = done3 && !!p.downloaded;
    // steps 2-5 fold: the current step is open, a finished step folds to its one-line summary; the user can open or fold any of them.
    // A user's choice holds only while the step keeps the same status, so a step folds by itself once it is finished.
    p.stepOpen = p.stepOpen || {};
    const step = (n, title, status, summary, body) => {
      const canFold = n > 1 && status !== 'locked' && !!body;
      const saved = p.stepOpen[n];
      const isOpen = canFold ? (saved && saved.status === status ? saved.open : status === 'current') : status !== 'locked';
      const toggle = () => { p.stepOpen[n] = { status, open: !isOpen }; const y = $('detail').scrollTop; renderSimplePage(); $('detail').scrollTop = y; };
      const kids = [h('span', { class: 'tick', text: status === 'done' ? '✓' : String(n) }), h('h3', { text: title }),
        summary ? h('span', { class: 'ssum' + (status === 'done' ? ' ok' : '') }, summary) : null,
        canFold ? h('span', { class: 'chev', text: isOpen ? '▾' : '▸' }) : null];
      return h('section', { class: 'sstep ' + status },
        canFold ? h('button', { type: 'button', class: 'shead', 'aria-expanded': String(isOpen), title: isOpen ? 'Hide this step' : 'Show this step', onclick: toggle }, kids)
          : h('header', null, kids),
        isOpen && body ? h('div', { class: 'sbody' }, body) : null);
    };
    const st = (done, prevDone) => done ? 'done' : prevDone ? 'current' : 'locked';

    // 1. published (not foldable: when done it is just its one-line summary)
    parts.push(step(1, 'Everything is published', st(done1, true), done1 ? 'Everything on this page is published.' : null, done1 ? null : [
      h('p', null, 'Not published: ', unpublished.map((i, n) => [n ? ', ' : '', h('code', { text: i.key }), i.mode === 'excluded' ? ' (draft only)' : ' (unpublished changes)']), '.'),
      p.recheck ? h('p', { class: 'muted', text: 'If you have just imported the rebased XML, it still needs to be published.' }) : null,
      toFix(['in IFS, open the page in the page designer and ', b('publish'), ' it, or ', b('discard the draft'), ' if you don\'t need it. Then click ', b('Recheck'), '.'], 'err'),
      h('div', { class: 'row' }, recheckBtn(true))]));

    // 2. decisions: every change of every item (automatic ones included), the highlighted rows need a choice.
    //    Problems the tool cannot get past are shown here too.
    const withChanges = rebase.filter(i => i.result.changes.length);
    const autoN = withChanges.reduce((n, i) => n + i.result.changes.filter(c => c.auto).length, 0);
    const choiceN = withChoices.reduce((n, i) => n + i.result.changes.filter(c => !c.auto).length, 0);
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const s2 = st(done2, done1);
    const s2sum = !done1 || blocked.length ? null : open ? `${open} of ${choiceN} still to choose`
      : cap([autoN ? plural(autoN, 'change') + ' applied automatically' : '', choiceN ? plural(choiceN, 'choice') + ' made' : ''].filter(Boolean).join(', ') || 'nothing to change') + '.';
    const s2body = blocked.length ? [
      ...blocked.flatMap(i => i.notes.filter(n => n.tone === 'err').map(n => h('div', { class: 'sproblem' },
        h('div', { class: 'title' }, itemTitle(i.row)), h('p', null, n.what), toFix(n.fix, 'err')))),
      h('div', { class: 'row' }, recheckBtn(true))]
      : withChanges.length ? [
        h('p', { class: 'muted', text: choiceN
          ? 'Rows marked "automatic" are fixed for you. In the highlighted rows both sides changed the same thing: choose which version to keep.'
          : 'Every change is fixed for you. Nothing to choose.' }),
        ...withChanges.map(i => h('div', { class: 'sgroup' }, h('div', { class: 'title' }, itemTitle(i.row)), renderChanges(i, ctx(i.row))))] : null;
    parts.push(step(2, 'Decisions', s2, s2sum, s2body));

    if (!needsImport && done2) {
      // e.g. only warnings: nothing for the import XML, just things to do in IFS
      parts.push(step(3, 'Nothing to import', 'current', null, [
        after.length ? h('ol', { class: 'sfix' }, after.map(n => h('li', null, n.what, ' ', h('strong', { text: 'To fix: ' }), capFirst(n.fix)))) : null,
        h('div', { class: 'row' }, recheckBtn(true))]));
      return $('detail').replaceChildren(...parts);
    }

    // 3. the user's own IFS export (backup)
    const file = h('input', { type: 'file', accept: '.xml,.zip,application/xml,text/xml,application/zip', hidden: true, onchange: ev => { uploadBackup(ev.target.files[0]); ev.target.value = ''; } });
    const banner = exportCheckBanner();
    parts.push(step(3, 'Your IFS export', st(done3, done2), done3 ? [h('code', { text: p.backup.label }), ' checked.'] : null, [
      done3 ? h('p', null, 'It matches what the tool read from IFS, and it is your backup. To use a different export, choose another file.')
        : h('p', null, 'In IFS, export this page configuration layout XML, or an App Configuration Package that contains it. Then choose that file here. ' +
          'It is your backup, and the tool checks it against what it read from IFS.'),
      banner,
      h('div', { class: 'row' }, h('button', { class: 'btn' + (done3 ? '' : ' primary'), type: 'button', onclick: () => file.click(), text: banner || done3 ? 'Choose another file…' : 'Choose IFS export…' }), file)]));

    // 4. download
    const fileName = name + '_rebased.xml';
    parts.push(step(4, 'Download the rebased XML', st(done4, done3), done4 ? ['Downloaded ', h('code', { text: fileName }), '.'] : null, [
      h('p', null, 'The rebased XML contains the fixed layout changes. It needs to be imported in IFS.'),
      h('div', { class: 'row' }, h('button', { class: 'btn' + (done4 ? '' : ' primary'), type: 'button', onclick: download, text: done4 ? 'Download again' : 'Download rebased XML' }))]));

    // 5. import and publish in IFS, then Recheck
    parts.push(step(5, 'Import and publish in IFS', done4 ? 'current' : 'locked', null, [
      h('ol', { class: 'sfix' },
        h('li', null, 'In IFS, import ', h('code', { text: fileName }), ' as a configuration file and ', b('publish'), ' it.'),
        after.map(n => h('li', { class: 'warn' }, n.what, ' ', h('strong', { text: 'Also: ' }), capFirst(n.fix))),
        h('li', null, 'Click ', b('Recheck'), '.')),
      h('div', { class: 'row' }, recheckBtn(true))]));
    $('detail').replaceChildren(...parts);
  }
  // Step 1: the user's own IFS export of the page is required as the backup before the rebased XML.
  // The tool never generates the backup itself - it must come from IFS. Locked while anything is unpublished.
  function backupStep(locked) {
    const p = state.page;
    if (p.backup) return h('span', { class: 'badge ok', title: p.backup.detail, text: `✓ Backup: ${p.backup.label}` });
    const file = h('input', { type: 'file', accept: '.xml,.zip,application/xml,text/xml,application/zip', hidden: true, onchange: ev => { uploadBackup(ev.target.files[0]); ev.target.value = ''; } });
    return h('span', { class: 'row' },
      h('button', { class: 'btn', type: 'button', disabled: locked, onclick: () => file.click(),
        title: locked
          ? 'Publish or discard the unpublished changes in IFS first, then click Recheck.'
          : 'Export this page configuration layout XML from IFS first (or an App Configuration Package .zip that contains it), then select that file. It is your backup and is checked against the new layout XML.',
        text: '1. Upload IFS export (backup)…' }),
      file);
  }
  // ---------- uploaded IFS export: checks ----------
  //  check 1 (user): same page, every published item present with the current content  -> "export again"
  //  check 2 (admin): XML structure (tag names/order) equals what this tool expects       -> "contact administrator"
  //  check 3 (admin): non-content values equal what this tool reads from the views        -> "contact administrator"
  //  VERSION differences are only noted (any draft save changes it).
  const kids = el => el ? [...el.children].map(c => c.localName) : [];
  const child = (el, n) => el ? [...el.children].find(c => c.localName === n) : undefined;
  const value = (el, n) => { const c = child(el, n); return c ? c.textContent : null; };
  const parseXml = text => { const d = new DOMParser().parseFromString(text, 'application/xml'); return d.getElementsByTagName('parsererror').length ? null : d; };
  const dataRows = root => kids(child(child(root, 'WEB_PAGE_BUNDLE'), 'DATA')).length
    ? [...child(child(root, 'WEB_PAGE_BUNDLE'), 'DATA').children].filter(c => c.localName === 'DATA_ROW') : [];
  const short = v => v === null ? '(missing)' : v === '' ? '(empty)' : v.length > 60 ? v.slice(0, 60) + '…' : v;

  async function checkExport(raw) {
    const p = state.page, user = [], admin = [], notes = [];
    const doc = parseXml(raw);
    if (!doc) return { kind: 'user', lines: ['The file is not valid XML.'] };
    const root = doc.documentElement, wpb = child(root, 'WEB_PAGE_BUNDLE');
    const model = value(wpb, 'MODEL_ID');
    if (root.localName !== 'CUSTOM_OBJECT' || !wpb || !child(wpb, 'DATA'))
      return model || root.localName === 'CUSTOM_OBJECT'
        ? { kind: 'admin', lines: [`Expected CUSTOM_OBJECT / WEB_PAGE_BUNDLE / DATA, found <${root.localName}> with ${kids(root).join(', ') || 'no children'}.`] }
        : { kind: 'user', lines: ['The file is not a page configuration export.'] };
    if (model !== p.model) return { kind: 'user', lines: [`The file is an export of "${model || 'unknown'}", not of ${p.model}.`] };
    const rowsI = dataRows(root);
    for (const r of rowsI) for (const t of ['SCOPE_ID', 'DATA_ID', 'CONTENT', 'BASED_ON_CONTENT'])
      if (!child(r, t)) admin.push(`DATA_ROW has no <${t}> element (tags: ${kids(r).join(', ')}).`);
    if (admin.length) return { kind: 'admin', lines: [...new Set(admin)] };
    const find = (rows, r) => rows.find(e => value(e, 'SCOPE_ID') === r.SCOPE_ID && value(e, 'DATA_ID') === r.DATA_ID);

    // check 1 - is this the current layout?
    const published = p.rows.filter(r => r.PUBLISHED_CONTENT);
    for (const r of published) {
      const x = find(rowsI, r);
      if (!x) user.push(`${key(r)} is missing from the file`);
      else if (await sha1(value(x, 'CONTENT')) !== r.PUBLISHED_HASH) user.push(`${key(r)} differs from the current published layout`);
    }
    rowsI.filter(e => !published.some(r => r.SCOPE_ID === value(e, 'SCOPE_ID') && r.DATA_ID === value(e, 'DATA_ID')))
      .forEach(e => user.push(`${value(e, 'SCOPE_ID')} / ${value(e, 'DATA_ID')} is in the file but not published now`));
    if (user.length) return { kind: 'user', lines: user };

    // checks 2 + 3 - does this tool still understand this IFS version's export?
    const ours = parseXml(await buildCurrentXml()).documentElement, wpbO = child(ours, 'WEB_PAGE_BUNDLE');
    const structure = (label, a, b) => {
      if (a.join() === b.join()) return;
      const extra = a.filter(x => !b.includes(x)), missing = b.filter(x => !a.includes(x));
      admin.push(`${label}: ` + [extra.length && `IFS writes ${extra.join(', ')} which this tool does not`,
        missing.length && `this tool writes ${missing.join(', ')} which IFS does not`,
        !extra.length && !missing.length && `tag order differs (IFS: ${a.join(', ')})`].filter(Boolean).join('; '));
    };
    const values = (label, a, b, tags) => tags.forEach(t => {
      if (!child(a, t) || !child(b, t)) return;                                // reported by the structure check
      const x = value(a, t), y = value(b, t);
      if (x === y) return;
      if (t === 'VERSION') notes.push(`${label} VERSION: export ${x}, now ${y} (the page was saved after the export; fine if nothing was published).`);
      else admin.push(`${label} <${t}>: IFS "${short(x)}", this tool "${short(y)}"`);
    });
    structure('Top level', kids(root), kids(ours));
    values('Top level', root, ours, ['NAME', 'TYPE', 'DESCRIPTION']);
    structure('Page (WEB_PAGE_BUNDLE)', kids(wpb), kids(wpbO));
    values('Page', wpb, wpbO, ['MODEL_ID', 'DESCRIPTION', 'ARTIFACT', 'NAME', 'KIND', 'REFERENCE', 'PROFILED', 'VERSION']);
    const rowsO = dataRows(ours);
    for (const r of published) {
      const a = find(rowsI, r), b = find(rowsO, r);
      structure(`Item ${key(r)}`, kids(a), kids(b));
      values(`Item ${key(r)}`, a, b, ['OBJKEY', 'ARTIFACT', 'NAME', 'LINE_NO', 'LAYER_NO', 'VISIBILITY', 'REFERENCE', 'DEPENDENCIES']);
      if (await sha1(value(a, 'BASED_ON_CONTENT')) !== await sha1(value(b, 'BASED_ON_CONTENT')))
        admin.push(`Item ${key(r)} <BASED_ON_CONTENT> differs from what this tool reads`);
    }
    if (rawRowBlocks(raw).length !== rowsI.length) admin.push('DATA_ROW elements could not be located in the file text.');
    return admin.length ? { kind: 'admin', lines: admin, notes } : { kind: 'ok', lines: [], notes };
  }
  async function uploadBackup(f) {
    if (!f) return;
    const p = state.page;
    if (p.items.some(i => i.unpublished)) { alert('Publish or discard the unpublished changes in IFS first, then click Recheck.'); return; }
    try {
      // either the page's layout XML, or a whole App Configuration Package (.zip) that contains it
      const buf = await f.arrayBuffer();
      let raw, label = f.name;
      if (Acp.isZip(buf)) {
        const found = await Acp.findLayout(buf, p.model);
        if (!found.hit) {
          p.exportCheck = { kind: 'package', file: f.name, pages: found.pages, isPackage: found.isPackage };
          return renderPage();
        }
        raw = found.hit.text;
        label = `${f.name} › ${found.hit.entry.split('/').pop()}`;
      } else raw = new TextDecoder('utf-8').decode(buf);
      const res = await checkExport(raw);
      p.exportCheck = { ...res, file: label };
      if (res.kind === 'ok') {
        p.backup = { label, detail: 'IFS export, verified against the current published layout', hashes: publishedFingerprint(p.rows), raw };
        toast('Backup verified');
      }
      renderPage();
    } catch (e) { alert(e.message); }
  }
  function exportCheckBanner() {
    const c = state.page.exportCheck;
    if (!c) return null;
    if (c.kind === 'package') return h('div', { class: 'note warn' },
      h('p', null, b(`"${c.file}" does not contain this page's configuration. `), c.pages.length
        ? ['It contains page configurations for: ', c.pages.map((m, n) => [n ? ', ' : '', h('code', { text: m })]), '.']
        : (c.isPackage ? 'The package has no page configuration (Aurena page) items.' : 'No page configuration layout XML was found in the zip file.')),
      toFix(['in IFS, add ', h('code', { text: state.page.model }), ' to the App Configuration Package and export it again, ',
        'or export this page configuration layout XML on its own. Then upload the new file.'], 'warn'));
    if (c.kind === 'user') return h('div', { class: 'alert warn' },
      h('strong', { text: `"${c.file}" cannot be used as the backup. ` }),
      'It does not match the current layout of this page. Export the page configuration again in IFS and upload the new file.',
      h('ul', null, c.lines.map(l => h('li', { text: l }))));
    if (c.kind === 'admin') return h('div', { class: 'alert error' },
      h('strong', { text: 'This tool is not up to date with this IFS version. Contact your administrator. ' }),
      `The IFS export "${c.file}" is current, but its format or values differ from what this tool expects, so no rebased XML can be built. Details for the administrator:`,
      h('ul', null, c.lines.map(l => h('li', { text: l }))));
    return c.notes && c.notes.length ? h('div', { class: 'alert info' }, h('ul', null, c.notes.map(l => h('li', { text: l })))) : null;
  }
  const stat = (v, l, tip) => h('div', { class: 'stat', title: tip }, h('b', { text: String(v) }), h('span', { text: l }));

  function renderItem(it) {
    const r = it.row;
    const badges = h('span', { class: 'badges' },
      h('span', { class: 'badge ' + (r.PUBLISH_STATUS === 'Published' ? 'ok' : 'info'), text: r.PUBLISH_STATUS }),
      h('span', { class: 'badge ' + (['UpToDate', 'ConfigAdded'].includes(r.BASELINE_STATUS) ? 'ok' : r.BASELINE_STATUS === 'Behind' ? 'warn' : 'err'), text: r.BASELINE_STATUS }),
      issues(r).map(i => h('span', { class: 'badge ' + issueTone(i), text: i })));
    const head = h('header', null, itemTitle(it.row), badges);
    const body = [];
    const c = ctx(r);
    const notes = [...it.notes, ...(it.metaMissing || []).map(m => ({ tone: 'warn',
      what: ['Field ', b(m.attribute), ' no longer exists on ', m.entity, ' in projection ', m.projection, ', so the page may fail to load.'],
      fix: ['after importing and publishing, open the page in the page designer (', mark(c.scope), ' context) and remove field ', b(m.attribute), ' or replace it.'] }))];
    const noAction = it.configAdded
      ? ['Custom element added by the ', mark(c.scope), ' configuration (no core/cust version). ', b('No action needed'), ' - it is included in the rebased XML unchanged.']
      : ['Up to date. ', b('No action needed'), ' - it is included in the rebased XML unchanged. ', compared(c, true)];
    const ch = it.mode === 'rebase' ? it.result.changes : [];
    // one "To fix" list per item (blocking fixes first, after-import fixes last), then short labelled rows, details folded
    if (it.mode === 'rebase' || notes.length) {
      const fixes = [...notes.filter(n => n.tone === 'err').map(n => n.fix),
        ...(it.mode === 'rebase' ? rebaseSteps(c, ch, openConflicts(it).length) : []),
        ...notes.filter(n => n.tone !== 'err').map(n => n.fix)];
      body.push(h('div', { class: 'fixbox ' + (notes.some(n => n.tone === 'err') ? 'err' : 'warn') },
        h('strong', { text: 'To fix' }), h('ol', null, fixes.map(f => h('li', null, capFirst(f))))));
      const rows = [];
      if (it.mode === 'rebase') {
        const auto = ch.filter(x => x.auto), dec = ch.length - auto.length, open = openConflicts(it).length;
        rows.push(srow('Status', statusLine(c)));
        rows.push(srow('Needs you', dec ? `${dec} row${dec === 1 ? '' : 's'}, highlighted in the table (${open ? open + ' still open' : 'all chosen'})`
          : ch.length ? 'Nothing - all changes are automatic' : 'Nothing - this configuration already includes those changes'));
        if (auto.length) rows.push(srow('Automatic', autoChips(auto)));
      }
      notes.forEach(n => rows.push(srow(n.tone === 'err' ? 'Problem' : 'Warning', n.what, n.tone)));
      body.push(h('div', { class: 'srows' }, rows));
      const more = [it.mode === 'rebase' ? h('p', null, whatHappened(c, ch)) : null, c.layer !== null && it.mode !== 'excluded' ? compared(c) : null].filter(Boolean);
      if (more.length) body.push(h('details', { class: 'more' }, h('summary', { text: 'Details' }), more));
    }

    if (it.mode === 'rebase') {
      if (ch.length) {
        const lanes = renderLanes(it, c);
        if (lanes) body.push(lanes);
        body.push(renderChanges(it, c));
      }
      body.push(renderOverrides(it, c));
    } else if (it.mode === 'unsupported') {
      return h('section', { class: 'item quiet' }, h('header', null, h('div', null, itemTitle(it.row),
        h('div', { class: 'muted', text: 'Custom page item - not supported by this tool (see the note at the top).' })), badges));
    } else if (it.mode === 'unchanged' && !notes.length) {
      const over = renderOverrides(it, c);
      return h('section', { class: 'item quiet' }, h('header', null, h('div', null, itemTitle(it.row),
        h('div', { class: 'muted' }, noAction)), badges), over ? h('div', { class: 'body' }, over) : null);
    } else if (it.mode === 'unchanged') body.push(h('p', { class: 'muted' }, noAction), renderOverrides(it, c));
    return h('section', { class: 'item' }, head, h('div', { class: 'body' }, body));
  }

  // ---- what the configuration overrides compared with what it is based on (read-only) ----
  // rebase items: the planned result against today's core/cust (or global), so a "Keep" choice shows up here at once
  // up-to-date items: the published configuration against what it is based on
  // what the overrides are compared with, and the configuration before any restore
  function overrideSides(it) {
    const r = it.row;
    if (it.mode === 'rebase') return { base: r.BASELINE_CONTENT, cfg: it.result.content };
    if (it.mode === 'unchanged' && r.PUBLISHED_CONTENT && r.PUBLISHED_BASE_CONTENT) return { base: r.PUBLISHED_BASE_CONTENT, cfg: r.PUBLISHED_CONTENT };
    return null;
  }
  function itemOverrides(it) {
    const s = overrideSides(it);
    try { return s ? Merge.overrides(s.base, s.cfg) : []; } catch (e) { return []; }
  }
  // optional "Restore core/cust" choices are kept with the item's decisions as  R|<override id> = 'core'
  const restoredIds = it => { const ids = new Set(itemOverrides(it).map(x => x.id)); return Object.keys(it.decisions).filter(k => k.startsWith('R|') && it.decisions[k] === 'core' && ids.has(k.slice(2))).map(k => k.slice(2)); };
  // the content that goes into the import XML: the merge result (or the published configuration) with the chosen restores applied
  function finalContent(it) {
    const s = overrideSides(it), ids = s ? restoredIds(it) : [];
    if (!s) return it.result ? it.result.content : it.row.PUBLISHED_CONTENT;
    return ids.length ? Merge.restore(s.base, s.cfg, ids) : s.cfg;
  }
  // items whose CONTENT changes in the import XML
  const inImport = it => it.mode === 'rebase' || (it.mode === 'unchanged' && restoredIds(it).length > 0);
  function restoreChoice(it, id, choice) {
    if (choice === 'core') it.decisions['R|' + id] = 'core'; else delete it.decisions['R|' + id];
    const y = $('detail').scrollTop;
    renderPage();
    $('detail').scrollTop = y;
  }
  // "core/cust" for core, "context: global" when an other context is compared with the global configuration
  const baseName = c => c.base === 'global' ? ['context: ', mark('global')] : [mark('core/cust')];
  function renderOverrides(it, c) {
    const list = itemOverrides(it);
    if (!list.length) return null;
    const of = k => list.filter(x => x.kind === k);
    const KIND = { hidden: 'hidden', removed: 'removed', moved: 'moved', replaced: 'changed', sametext: 'same text' };
    const counts = ['hidden', 'removed', 'moved', 'replaced', 'sametext'].filter(k => of(k).length).map(k => `${of(k).length} ${KIND[k]}`).join(', ');
    const B = c.base === 'global' ? 'context global' : 'core/cust', X = `context ${c.scope}`;
    const tip = [`What ${X} ${it.mode === 'rebase' ? 'will override after the import' : 'overrides'}, compared with ${B}.`, '',
      'Hidden: set to not visible.', `Removed: ${B} has it, ${X} does not.`, 'Moved: shown in a different place.', `Changed: ${X} uses a different value.`,
      `Same text: ${X} has its own copy of a translated text, with the same words as ${B}.`, '',
      `Hidden and removed elements are ${B} features users do not see.`].join('\n');
    // same table style as the rebase changes: what, where, the base's value, the configuration's value
    const KIND_LABEL = { hidden: 'Hidden', removed: 'Removed', moved: 'Moved', replaced: 'Changed' };
    // "Label (same text)", "Title (same text)" ... named after the property that holds the text
    const prop = x => { const k = (x.path.match(/\.([A-Za-z_]+)$/) || [])[1] || 'text'; return k[0].toUpperCase() + k.slice(1); };
    const kindCell = x => x.kind === 'sametext'
      ? h('strong', { class: 'term', title: [`Same words, but ${X} has its own copy of this translated text instead of using ${B}'s.`,
          `It no longer follows ${B}'s translations into other languages, or a later rename by ${B}.`,
          `Restore ${B === 'core/cust' ? 'core/cust' : 'global'} puts ${B}'s text (and its translations) back.`].join('\n'), text: `${prop(x)} (same text)` })
      : h('strong', { text: KIND_LABEL[x.kind] });
    const quiet = text => h('span', { class: 'muted', text });
    const bothLists = x => x.kind === 'replaced' && Array.isArray(x.core) && Array.isArray(x.config);   // a list that cannot be matched by name
    const baseCell = x => bothLists(x) ? quiet(`${x.core.length} item${x.core.length === 1 ? '' : 's'}`) : x.kind === 'moved' ? moveCell(x.core, x.moved) : x.kind === 'hidden' && (x.core === undefined || x.core === true) ? quiet('shown')
      : x.core === undefined ? quiet('(default)') : val(x.core);
    const cfgCell = x => bothLists(x) ? listDiff(x.core, x.config) : x.kind === 'moved' ? moveCell(x.config, x.moved) : x.kind === 'hidden' ? h('span', { text: 'hidden' }) : x.kind === 'removed' ? quiet('—') : val(x.config);
    const T = {
      kind: ['Hidden: set to not visible.', 'Removed: an element the base has and this configuration does not.', 'Moved: the element is in a different place.', 'Changed: a different value.',
        '(same text): the configuration has its own copy of a translated text with the same words.'].join('\n'),
      where: 'Where in the layout the override is: the field or element, then the setting inside it.',
      base: `The value in ${B}. "(default)" means ${B} does not set it, so the standard value applies.`,
      cfg: `The value in the published ${X} configuration${it.mode === 'rebase' ? ' after the import' : ''}. "—" means it does not have it.`
    };
    const th = (parts, t2) => h('th', { title: t2 }, parts, tipIcon(t2));
    const restored = new Set(restoredIds(it)), Bshort = c.base === 'global' ? 'global' : 'core/cust';
    T.choice = [`Optional. Keep ${c.scope}: the configuration stays as it is (default).`,
      `Restore ${Bshort}: put this back to the ${B} version in the rebased XML.`,
      'Restored rows are included when you download the rebased XML; nothing is restored unless you choose it.'].join('\n');
    const choice = x => h('div', { class: 'choice', role: 'group', 'aria-label': 'Restore choice' },
      h('button', { type: 'button', 'aria-pressed': String(!restored.has(x.id)), onclick: () => restoreChoice(it, x.id, 'config'), text: `Keep ${c.scope}` }),
      h('button', { type: 'button', 'aria-pressed': String(restored.has(x.id)), onclick: () => restoreChoice(it, x.id, 'core'), text: `Restore ${Bshort}` }));
    const table = h('table', { class: 'changes' },
      h('thead', null, h('tr', null, th('Override', T.kind), th('Where', T.where),
        th(c.base === 'global' ? 'Context: global' : 'Core/cust', T.base), th(`Context: ${c.scope}`, T.cfg), th('Choice', T.choice))),
      h('tbody', null, list.slice(0, 80).map(x => h('tr', { class: 'over-row' + (restored.has(x.id) ? ' restored' : '') },
        h('td', null, kindCell(x)), h('td', { class: 'path', text: prettyPath(x.path) }),
        h('td', { class: 'val' }, baseCell(x)), h('td', { class: 'val' }, cfgCell(x)), h('td', null, choice(x))))));
    // stays open across re-renders (e.g. after Keep / Restore)
    return h('details', { class: 'overrides', open: !!it.overOpen, ontoggle: ev => { it.overOpen = ev.target.open; } },
      h('summary', { title: tip }, b('Overrides '), baseName(c), ` · ${counts}`, it.mode === 'rebase' ? ' (after the import)' : '',
        restored.size ? ` · ${restored.size} to restore` : '', ' ', tipIcon(tip)),
      table, list.length > 80 ? h('p', { class: 'muted', text: `…and ${list.length - 80} more.` }) : null,
      h('p', { class: 'muted' }, `To get the ${B} version back, choose `, b(`Restore ${Bshort}`), ' on the row; it is then included in the rebased XML. ' +
        'Or change it back in the page designer (', mark(c.scope), ' context) and publish.'));
  }
  const b = t => h('strong', { text: t });
  // item heading: which configuration context it belongs to, then the artifact
  const itemTitle = r => h('div', { class: 'title', title: key(r) },
    h('span', { class: 'ctx-label', text: 'Context: ' }), r.SCOPE_ID, h('span', { class: 'sep', text: ' · ' }), r.DATA_ID);
  const toFix = (parts, tone) => h('div', { class: 'tofix ' + (tone || 'warn') }, h('strong', { text: 'To fix: ' }), parts);

  // ---- context wording: what an item is compared with ----
  //  global context          -> compared with core (layer 1)
  //  other context (e.g. production) -> compared with the published global configuration (layer 2..79) if
  //                             global has configured this artifact, otherwise with core (layer 1)
  const mark = t => h('mark', { class: 'ctx', text: t });
  const cap = s => s[0].toUpperCase() + s.slice(1);
  function ctx(r) {
    const layer = r.BASELINE_LAYER === null || r.BASELINE_LAYER === undefined ? null : Number(r.BASELINE_LAYER);
    const scope = r.SCOPE_ID, onGlobal = scope !== 'global' && layer !== null && layer >= 2;
    return { scope, layer, onGlobal, base: onGlobal ? 'global' : 'core/cust', art: r.ARTIFACT || 'artifact' };
  }
  function compared(c, inline) {
    if (c.layer === null) return null;
    // the layer number is only used internally (to tell core/cust from the global configuration); it is not shown
    const what = c.onGlobal ? [mark('global'), ' (the published global configuration)'] : [mark('core/cust'), ' (deployed core and customizations)'];
    return h(inline ? 'span' : 'p', { class: 'compared' }, 'Compared with: ', ...what,
      inline ? null : ['   |   This configuration: ', mark(c.scope), ' (published)']);
  }
  // What happened to a Behind item (first part of the message)
  function whatHappened(c, changes) {
    const B = c.base, S = c.scope, A = c.art;
    const auto = changes.filter(x => x.auto), dec = changes.length - auto.length;
    const intro = c.onGlobal
      ? [b('Behind'), ' - the ', mark('global'), ` configuration of this ${A} was published again after the `, mark(S), ' configuration was saved. ']
      : S === 'global'
        ? [b('Behind'), ' - ', mark('core/cust'), ` (the deployed core and customizations) of this ${A} changed after the `, mark('global'), ' configuration was saved. ']
        : [b('Behind'), ' - ', mark('core/cust'), ` (the deployed core and customizations) of this ${A} changed after the `, mark(S), ' configuration was saved (',
           mark('global'), ` has no configuration for this ${A}, so `, mark(S), ' is compared with ', mark('core/cust'), ' directly). '];
    if (!changes.length) return [...intro, 'The ', mark(S), ' configuration already includes those changes, so nothing in it changes.'];
    const list = auto.slice(0, 4).map(changeText);
    const more = auto.length > 4 ? ` and ${auto.length - 4} more` : '';
    const autoText = auto.length ? ['The tool adds ', dec ? 'the other changes' : 'those changes', ' for you: ', b(list.join(', ') + more), '. '] : [];
    return dec
      ? [...intro, mark(cap(B)), ' and the ', mark(S), ` configuration both changed the same thing (${dec} row${dec === 1 ? '' : 's'} highlighted below). `, ...autoText]
      : [...intro, ...autoText];
  }
  // What to do about a Behind item: entries for the item's numbered "To fix" list
  function rebaseSteps(c, changes, open) {
    const dec = changes.filter(x => !x.auto).length;
    const follow = ['follow steps 3–5 in ', b('To fix this page'), ' (upload the IFS export, download the rebased XML, import and publish it)',
      changes.length ? '' : `. That marks this ${c.art} as up to date; users won't see any difference`];
    return dec ? [['choose ', b(`Keep ${c.scope}`), ' or ', b(`Take ${c.base}`), ` for the ${dec === 1 ? 'highlighted row' : dec + ' highlighted rows'} in the table`,
      open ? ` (${open} still open)` : ' (all chosen)'], ['then ', ...follow]] : [follow];
  }
  // one short sentence for the Status row; the full explanation is under Details
  const statusLine = c => c.onGlobal
    ? [mark('global'), ' was published again after the ', mark(c.scope), ' configuration was saved']
    : [mark('core/cust'), ' changed after the ', mark(c.scope), ' configuration was saved'];
  // one short text per change: "+ Priority", "− RegionCode", "~ Objstate label", "↕ field C"
  const changeText = x => /moved$/.test(x.kind) ? '↕ ' + (x.moved || []).map(elemName).join(', ')
    : (x.kind === 'core-added' ? '+ ' : x.kind === 'core-removed' ? '− ' : '~ ') + changeName(x.path);
  const autoChips = auto => {
    const shown = auto.slice(0, 6), rest = auto.slice(6);
    return h('span', { class: 'achips' }, shown.map(x => h('span', { class: 'achip', title: x.path, text: changeText(x) })),
      rest.length ? h('span', { class: 'achip more', title: rest.map(changeText).join('\n'), text: `+${rest.length} more` }) : null);
  };
  const srow = (label, value, tone) => h('div', { class: 'srow' + (tone ? ' ' + tone : '') }, h('span', { class: 'slabel', text: label }), h('span', null, value));
  // "in IFS, open ..." -> "In IFS, open ..." (the first piece of a fix may be a string or an element)
  const capFirst = parts => typeof parts[0] === 'string' && parts[0] ? [cap(parts[0]), ...parts.slice(1)] : parts;
  // short readable name of a change path: "$.content[field:Description].field.maxlength" -> "Description maxlength"
  const changeName = p => p.replace(/^\$\.?/, '').replace(/^content(?=\[)/, '').replace(/\[(?:[a-z]+:)?([^\]]+)\]/gi, ' $1 ')
    .replace(/\./g, ' ').replace(/\b(field|content)\b/g, ' ').replace(/\s+/g, ' ').trim() || 'whole artifact';

  // layout lanes for artifacts with a top-level content array (lists, groups, cards, selectors...)
  function renderLanes(it, c) {
    const r = it.row;
    const base = Merge.layoutItems(r.PUBLISHED_BASE_CONTENT), core = Merge.layoutItems(r.BASELINE_CONTENT),
      cfg = Merge.layoutItems(r.PUBLISHED_CONTENT), res = Merge.layoutItems(finalContent(it));
    if (!base || !core || !cfg || !res) return null;
    const ids = a => new Set(a.map(x => x.id));
    const B = ids(base), C = ids(core), G = ids(cfg), R = ids(res);
    const conflictIds = new Set(it.result.changes.filter(c => !c.auto).map(c => (/^\$\.content\[([^\]]+)\]/.exec(c.path) || [])[1]).filter(Boolean));
    const chip = (x, cls, title) => h('span', { class: 'chip ' + (cls || ''), title: title || x.name },
      x.label || x.name, x.type ? h('small', { text: x.type }) : null);
    const lab = x => x.id.replace(/^(v|k|n|id):/, '');
    const lane = (title, items, cls, tip) => h('div', { class: 'lane' }, h('h4', { title: tip }, title, tipIcon(tip)), items.map(x => chip(x, cls(x))));
    const Bw = cap(c.base), Bn = c.base, X = c.scope, T = tipText(c);
    return h('div', null,
      h('div', { class: 'lanes' },
        lane([mark(Bw), ' when ', mark(X), ' was saved'], base, x => C.has(x.id) ? '' : 'rm', T.baseThen),
        lane([mark(Bw), ' now'], core, x => B.has(x.id) ? '' : 'core', T.baseNow),
        lane([mark(cap(X)), ' configuration'], cfg, x => conflictIds.has(lab(x)) ? 'cf' : B.has(x.id) ? '' : 'cfg', T.config),
        lane(['Result'], res, x => conflictIds.has(lab(x)) ? 'cf' : !G.has(x.id) ? 'core' : !B.has(x.id) ? 'cfg' : '', T.result)),
      h('div', { class: 'legend' },
        h('span', { title: `Added or changed by ${Bn} since the ${X} configuration was saved. The tool brings it in automatically.` }, h('i', { class: 'core' }), `from ${Bn}`),
        h('span', { title: `Added or changed by the ${X} configuration. Kept as it is.` }, h('i', { class: 'cfg' }), `${X} configuration only`),
        h('span', { title: `${cap(Bn)} removed this since the ${X} configuration was saved. It is also removed from the result, unless the ${X} configuration changed it.` }, h('i', { class: 'rm' }), `removed by ${Bn}`),
        h('span', { title: `${cap(Bn)} and the ${X} configuration both changed this. Choose which version to keep in the table below.` }, h('i', { class: 'cf' }), 'needs a decision')));
  }
  // simple-English explanations for the four layout boxes and the matching table columns
  // B = what the configuration is compared with (core/cust or global), X = the configuration's context
  function tipText(c) {
    const B = c.base, X = c.scope;
    return {
      baseThen: `What ${B} looked like when someone last saved the ${X} configuration. The ${X} configuration was built on top of this version.`,
      baseNow: `What ${B} looks like today. Anything that differs from the first box is a change made in ${B} since then.`,
      config: `The ${X} configuration as it is published now: ${B} at the time it was saved, plus the changes made in the page designer.`,
      result: `What the ${X} configuration will look like after the import: today's ${B}, with the ${X} configuration's own changes kept.`,
      colChange: `What happened to this item: added, changed or removed by ${B}, or changed on both sides (needs your decision).`,
      colWhere: 'Where in the layout the change is: the field or element, then the setting inside it.',
      colBaseThen: `The value in ${B} when the ${X} configuration was last saved. "—" means it did not exist then.`,
      colBaseNow: `The value in ${B} today. "—" means ${B} no longer has it.`,
      colConfig: `The value in the published ${X} configuration. "—" means the ${X} configuration does not have it.`,
      colResult: `"automatic": the tool applies ${B}'s change for you. Buttons: you choose to keep the ${X} configuration's value or take ${B}'s value.`
    };
  }
  const tipIcon = text => h('span', { class: 'tip', 'aria-label': text, role: 'img', text: 'ⓘ' });

  // change labels in the item's own words: B = what it is compared with (core / global), S = its context
  const kindLabel = (kind, B, S) => ({
    'core-added': `Added by ${B}`, 'core-removed': `Removed by ${B}`, 'core-updated': `Changed by ${B}`,
    'conflict-value': `Both ${B} and ${S} changed it`, 'conflict-removed-core': `${cap(B)} removed it, ${S} changed it`,
    'conflict-removed-config': `${cap(S)} removed it, ${B} changed it`, 'conflict-unmatched': 'Cannot match elements',
    'core-moved': `Moved by ${B}`, 'config-moved': `Moved by ${S} (kept)`, 'conflict-moved': `Both ${B} and ${S} changed the order`
  })[kind] || kind;
  // onlyDecisions: simple mode shows just the rows that need a choice
  function renderChanges(it, c, onlyDecisions) {
    const rows = it.result.changes.filter(ch => !onlyDecisions || !ch.auto).map(ch => {
      const open = !ch.auto && !it.decisions[ch.id];
      const isMove = /moved$/.test(ch.kind), order = isMove ? ' order' : '';
      const decision = ch.auto ? h('span', { class: 'badge ok', text: ch.kind === 'config-moved' ? 'kept' : 'automatic' }) : h('div', { class: 'choice', role: 'group', 'aria-label': 'Decision' },
        h('button', { type: 'button', 'aria-pressed': String(it.decisions[ch.id] === 'config'), onclick: () => decide(it, ch.id, 'config'), text: `Keep ${c.scope}${order}` }),
        h('button', { type: 'button', 'aria-pressed': String(it.decisions[ch.id] === 'core'), onclick: () => decide(it, ch.id, 'core'), text: `Take ${c.base}${order}` }));
      // moves: where each moved element sits on each side; unmatched lists: only the items that differ from the old base
      const cells = isMove ? [moveCell(ch.base, ch.moved), moveCell(ch.core, ch.moved), moveCell(ch.config, ch.moved)]
        : ch.kind === 'conflict-unmatched' && [ch.base, ch.core, ch.config].every(Array.isArray)
          ? [h('span', { class: 'muted', text: `${ch.base.length} item${ch.base.length === 1 ? '' : 's'}` }), listDiff(ch.base, ch.core), listDiff(ch.base, ch.config)]
          : [val(ch.base), val(ch.core), val(ch.config)];
      return h('tr', { class: ch.auto ? '' : 'conflict' + (open ? ' open' : '') },
        h('td', null, h('strong', { text: kindLabel(ch.kind, c.base, c.scope) })),
        h('td', { class: 'path', text: prettyPath(ch.path) }),
        cells.map(x => h('td', { class: 'val' }, x)),
        h('td', null, decision));
    });
    const T = tipText(c);
    const th = (parts, tip) => h('th', { title: tip }, parts, tipIcon(tip));
    return h('table', { class: 'changes' },
      h('thead', null, h('tr', null, th('Change', T.colChange), th('Where', T.colWhere),
        th([cap(c.base), ' when ', c.scope, ' was saved'], T.colBaseThen), th([cap(c.base), ' now'], T.colBaseNow),
        th([cap(c.scope), ' configuration'], T.colConfig), th('Result', T.colResult))),
      h('tbody', null, rows));
  }
  // readable element label: "field:Priority" -> "field Priority", "v:\"X\"" -> "X"
  const elemName = l => String(l).replace(/^v:/, '').replace(/^"(.*)"$/, '$1').replace(/^([A-Za-z]+):/, '$1 ').replace(/#(\d+)$/, ' (#$1)');
  // where the moved elements sit in one side's order: "field C: after field B", "field A: first"
  function moveCell(seq, moved) {
    if (!Array.isArray(seq)) return val(seq);
    return h('div', { class: 'moves', title: seq.map(elemName).join(' › ') }, (moved || []).map(m => {
      const i = seq.indexOf(m);
      return h('div', null, h('strong', { text: elemName(m) }), i < 0 ? ' — not here' : i === 0 ? ': first' : [': after ', elemName(seq[i - 1])]);
    }));
  }
  // differences between two lists whose items cannot be matched by name: + only in "to", − only in "from",
  // ~ a removed and an added item at the same position, then how many are the same
  function listDiff(from, to) {
    const key = x => Merge.canon(x);
    const left = from.map((x, i) => ({ x, i, k: key(x) })), right = to.map((x, i) => ({ x, i, k: key(x) }));
    let same = 0;
    for (const r of right) { const j = left.findIndex(l => !l.used && l.k === r.k); if (j >= 0) { left[j].used = true; r.used = true; same++; } }
    const gone = left.filter(l => !l.used), added = right.filter(r => !r.used), lines = [];
    for (const a of added) {
      const g = gone.find(x => !x.paired && x.i === a.i);
      if (g) { g.paired = true; lines.push(h('div', { class: 'ld chg' }, '~ ', val(g.x), ' → ', val(a.x))); }
      else lines.push(h('div', { class: 'ld add' }, '+ ', val(a.x)));
    }
    gone.filter(g => !g.paired).forEach(g => lines.push(h('div', { class: 'ld rm' }, '− ', val(g.x))));
    if (same) lines.push(h('div', { class: 'muted', text: `${same} the same` }));
    return h('div', { class: 'listdiff' }, lines.length ? lines : h('span', { class: 'muted', text: 'same items' }));
  }
  const prettyPath = p => p.replace(/^\$\.?/, '').replace(/\./g, ' › ').replace(/\[/g, ' › ').replace(/\]/g, '') || '(whole artifact)';
  function val(v) {
    if (v === undefined) return h('span', { class: 'muted', text: '—' });
    if (typeof v === 'string') {
      const m = /:(?:WEB|CONFIGCLIENT):([^\]]*)\]#\]$/.exec(v);
      return h('span', { title: v, text: m ? `"${m[1]}"` : JSON.stringify(v) });
    }
    const s = JSON.stringify(v);
    // layout elements (field, command, group...) always read as  ▶ command "ReleaseOrder", expandable to the full JSON
    const inner = v && v.elementType ? v[v.elementType] : null;
    // unnamed command groups are known by their (first) command
    const name = v && (v.name || (v.field && v.field.name) || (typeof inner === 'string' ? inner : inner && (inner.name || inner.id))
      || (Array.isArray(v.commands) && typeof v.commands[0] === 'string' ? v.commands[0] + (v.commands.length > 1 ? ` +${v.commands.length - 1}` : '') : null));
    const type = v && (v.elementType || v.type);
    if (s.length <= 80 && !(type && name)) return h('span', { text: s });
    // element summary: type, name and (when it has one) its label text, e.g.  field "Priority" · Order priority
    const lbl = inner && typeof inner === 'object' && typeof inner.label === 'string' ? (/:(?:WEB|CONFIGCLIENT):([^\]]*)\]#\]$/.exec(inner.label) || [])[1] : null;
    return h('details', null, h('summary', { text: name ? `${type || 'element'} "${name}"${lbl && lbl !== name ? ' · ' + lbl : ''}` : s.slice(0, 60) + '…' }),
      h('pre', { text: JSON.stringify(v, null, 2) }));
  }
  function decide(it, id, choice) {
    it.decisions[id] = choice;
    it.result = Merge.rebase(it.row.PUBLISHED_BASE_CONTENT, it.row.BASELINE_CONTENT, it.row.PUBLISHED_CONTENT, it.decisions);
    const y = $('detail').scrollTop;
    renderPage();
    $('detail').scrollTop = y;
    checkFields(it);
  }

  // ---------- field check against projection metadata ----------
  async function loadMetadata() {
    const p = state.page, ref = (p.rows[0] || {}).MODEL_REFERENCE || '';
    const projection = ref.includes(':') ? ref.slice(ref.indexOf(':') + 1) : '';
    if (!projection) return;
    try {
      const xml = await Auth.get(`${projection}.svc/$metadata`, 'application/xml');
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const entities = new Map();
      for (const et of doc.getElementsByTagName('EntityType')) {
        const props = new Set();
        for (const pr of et.children) if (pr.localName === 'Property' || pr.localName === 'NavigationProperty') props.add(pr.getAttribute('Name'));
        entities.set(et.getAttribute('Name'), props);
      }
      if (state.page !== p) return;
      p.meta = { projection, entities };
      p.items.filter(i => i.mode === 'rebase').forEach(i => checkFields(i, true));
      renderPage();
    } catch (e) {
      if (state.page !== p) return;
      p.metaError = `could not read ${projection} metadata (${e.message.slice(0, 120)})`;
      renderPage();
    }
  }
  function checkFields(it, silent) {
    const meta = state.page && state.page.meta;
    if (!meta || !it.result) return;
    const missing = [], seen = new Set();
    (function walk(n) {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== 'object') return;
      if (typeof n.attribute === 'string' && typeof n.entity === 'string' && meta.entities.has(n.entity)
        && !meta.entities.get(n.entity).has(n.attribute) && !seen.has(n.entity + '.' + n.attribute)) {
        seen.add(n.entity + '.' + n.attribute);
        missing.push({ entity: n.entity, attribute: n.attribute, projection: meta.projection });
      }
      Object.values(n).forEach(walk);
    })(JSON.parse(finalContent(it)));
    it.metaMissing = missing;
    if (!silent) renderPage();
  }

  // ---------- 5. XML ----------
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r/g, '&#13;');   // &#13;: a parser would turn a raw CR into LF and change the content hash
  const tag = (pad, name, v) => (v === null || v === undefined || v === '') ? `${pad}<${name}/>` : `${pad}<${name}>${esc(v)}</${name}>`;
  // What this tool expects the IFS export of the current layout to look like (ACP export format).
  // Used only to compare with the uploaded IFS export (checks 2 + 3) - never downloaded.
  async function buildCurrentXml() {
    const p = state.page, r0 = p.rows[0];
    const items = p.items.filter(i => i.row.PUBLISHED_CONTENT);
    const rows = items.map(it => {
      const r = it.row, content = r.PUBLISHED_CONTENT, based = r.PUBLISHED_BASE_CONTENT;
      const P = '        ';
      return ['      <DATA_ROW>', tag(P, 'OBJKEY', r.PUBLISHED_OBJKEY), tag(P, 'SCOPE_ID', r.SCOPE_ID), tag(P, 'DATA_ID', r.DATA_ID),
        tag(P, 'ARTIFACT', r.ARTIFACT), tag(P, 'NAME', r.PUBLISHED_NAME), tag(P, 'LINE_NO', r.PUBLISHED_LINE_NO), tag(P, 'LAYER_NO', '2'),
        tag(P, 'VISIBILITY', r.PUBLISHED_VISIBILITY), tag(P, 'REFERENCE', r.PUBLISHED_REFERENCE), tag(P, 'DEPENDENCIES', r.PUBLISHED_DEPENDENCIES),
        tag(P, 'CONTENT', content), tag(P, 'BASED_ON_CONTENT', based), '      </DATA_ROW>'].join('\n');
    });
    const xml = ['<?xml version="1.0"?>', '<CUSTOM_OBJECT>', tag('  ', 'NAME', p.model), tag('  ', 'TYPE', 'AURENA_PAGE_GROUP'),
      tag('  ', 'DESCRIPTION', 'DESCRIPTION value'), '  <WEB_PAGE_BUNDLE>', tag('    ', 'MODEL_ID', p.model), tag('    ', 'DESCRIPTION', r0.MODEL_DESCRIPTION),
      tag('    ', 'ARTIFACT', r0.MODEL_ARTIFACT), tag('    ', 'NAME', r0.PAGE_NAME), tag('    ', 'KIND', r0.MODEL_KIND),
      tag('    ', 'REFERENCE', r0.MODEL_REFERENCE), tag('    ', 'PROFILED', r0.PROFILED), tag('    ', 'VERSION', r0.MODEL_VERSION),
      '    <DATA>', ...rows, '    </DATA>', '  </WEB_PAGE_BUNDLE>', '</CUSTOM_OBJECT>', ''].join('\n');
    return xml;
  }

  // DATA_ROW blocks in the raw export text: [{start, end, text, scope, dataId}]
  const xmlUnesc = s => s.replace(/&(quot|apos|lt|gt|amp|#(\d+)|#x([0-9a-fA-F]+));/g, (m, n, d, hx) =>
    d ? String.fromCodePoint(+d) : hx ? String.fromCodePoint(parseInt(hx, 16)) : ({ quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' })[n]);
  function rawRowBlocks(raw) {
    const out = [];
    for (const m of raw.matchAll(/<DATA_ROW(?:\s[^>]*)?>[\s\S]*?<\/DATA_ROW>/g)) {
      const tagText = t => { const x = new RegExp(`<${t}>([\\s\\S]*?)</${t}>`).exec(m[0]); return x ? xmlUnesc(x[1]) : null; };
      out.push({ start: m.index, end: m.index + m[0].length, text: m[0], scope: tagText('SCOPE_ID'), dataId: tagText('DATA_ID') });
    }
    return out;
  }
  const setTag = (block, t, v) => {
    const rx = new RegExp(`<${t}>[\\s\\S]*?</${t}>|<${t}\\s*/>`);
    if (!rx.test(block)) throw new Error(`<${t}> not found in a DATA_ROW of the export`);
    return block.replace(rx, () => v === '' || v == null ? `<${t}/>` : `<${t}>${esc(v)}</${t}>`);
  };

  // The import XML = the uploaded IFS export with only CONTENT and BASED_ON_CONTENT of rebased items replaced.
  // Everything else (header, keys, version, tags IFS may add, line endings) stays exactly as IFS wrote it.
  async function buildImportXml() {
    const p = state.page;
    if (p.rows.some(r => r.PAGE_TYPE === 'Custom')) throw new Error('Custom pages are not supported.');
    if (!p.backup || !p.backup.raw) throw new Error('Upload the IFS export of this page first.');
    const raw = p.backup.raw, blocks = rawRowBlocks(raw);
    let out = '', pos = 0;
    for (const b of blocks) {
      const it = p.items.find(i => i.row.SCOPE_ID === b.scope && i.row.DATA_ID === b.dataId);
      let text = b.text;
      if (it && it.mode === 'rebase') text = setTag(setTag(text, 'CONTENT', finalContent(it)), 'BASED_ON_CONTENT', it.row.BASELINE_CONTENT);
      else if (it && inImport(it)) text = setTag(text, 'CONTENT', finalContent(it));                  // up to date, restores only
      out += raw.slice(pos, b.start) + text; pos = b.end;
    }
    out += raw.slice(pos);

    // self-check: read it back the way the importer will
    const doc = parseXml(out);
    if (!doc) throw new Error('Self-check failed: the rebased XML does not parse');
    const orig = parseXml(raw);
    if (kids(orig.documentElement).join() !== kids(doc.documentElement).join() ||
        kids(child(orig.documentElement, 'WEB_PAGE_BUNDLE')).join() !== kids(child(doc.documentElement, 'WEB_PAGE_BUNDLE')).join())
      throw new Error('Self-check failed: the XML structure changed');
    for (const e of dataRows(doc.documentElement)) {
      const it = p.items.find(i => i.row.SCOPE_ID === value(e, 'SCOPE_ID') && i.row.DATA_ID === value(e, 'DATA_ID'));
      if (!it) throw new Error(`Self-check failed: unknown item ${value(e, 'SCOPE_ID')} / ${value(e, 'DATA_ID')}`);
      const content = value(e, 'CONTENT');
      JSON.parse(content);
      if (it.mode === 'rebase') {
        if (content !== finalContent(it)) throw new Error(`Self-check failed for ${it.key}: content changed in XML`);
        if (await sha1(value(e, 'BASED_ON_CONTENT')) !== it.row.BASELINE_HASH) throw new Error(`Self-check failed for ${it.key}: based-on content does not match the baseline hash`);
      } else if (inImport(it)) {
        if (content !== finalContent(it)) throw new Error(`Self-check failed for ${it.key}: restored content changed in XML`);
        if (await sha1(value(e, 'BASED_ON_CONTENT')) !== it.row.PUBLISHED_BASED_ON_HASH) throw new Error(`Self-check failed for ${it.key}: based-on content changed`);
      } else if (await sha1(content) !== it.row.PUBLISHED_HASH) throw new Error(`Self-check failed for ${it.key}: content does not match the published hash`);
    }
    return out;
  }
  function saveFile(xml, name) {
    const a = h('a', { href: URL.createObjectURL(new Blob([xml], { type: 'application/xml' })), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Downloaded ' + name);
  }
  async function download() {
    try {
      saveFile(await buildImportXml(), (state.page.rows[0].PAGE_NAME || 'page') + '_rebased.xml');
      state.page.downloaded = true;
      renderPage();
    } catch (e) { alert(e.message); }
  }

  // ---------- 6. recheck ----------
  async function recheck() {
    const p = state.page;
    const before = Object.fromEntries(p.rows.map(r => [key(r), r.ISSUE || '']));
    const decisions = Object.fromEntries(p.items.map(i => [i.key, i.decisions]));
    await openPage(p.model, { before, decisions, backup: p.backup });
  }
  function recheckBanner() {
    const p = state.page, before = p.recheck.before;
    const lines = p.rows.map(r => {
      const k = key(r), was = before[k], now = r.ISSUE || '';
      return `${k}: ${was === undefined ? '(new)' : was || 'healthy'} → ${now || 'healthy'}`;
    });
    const healthy = p.rows.every(r => !r.ISSUE);
    return h('div', { class: 'alert ' + (healthy ? 'ok' : 'info') },
      h('strong', { text: healthy ? 'Recheck: every item of this page is healthy.' : 'Recheck results' }),
      h('ul', null, lines.map(l => h('li', { text: l }))),
      !healthy && p.rows.some(r => issues(r).includes('PUBLISHED_BEHIND'))
        ? [h('p', null, 'Imported but not published yet (PARTLY / PUBLISHED_BEHIND).'),
           toFix(['publish the App Configuration Package in IFS, then click ', b('Recheck'), '.'], 'info')] : null);
  }

  // ---------- boot ----------
  async function afterLogin() {
    const s = Auth.session();
    $('who').hidden = false;
    $('who-text').textContent = `${s.user} @ ${new URL(s.origin).host}`;
    // session mode: this tab borrows the IFS tab's login, so there is nothing of its own to sign out of
    const viaIfs = s.mode === 'session';
    $('btn-logout').style.display = viaIfs ? 'none' : '';
    $('who-text').title = viaIfs ? 'Uses your IFS session from the IFS tab. To sign out, sign out in IFS.' : '';
    await checkReport();
  }
  // Expert mode switch: changing it throws away the open page's progress and reloads everything in the other mode
  $('in-expert').checked = state.expert;
  $('in-expert').addEventListener('change', ev => {
    state.expert = ev.target.checked;
    localStorage.setItem('pcr.expert', state.expert ? '1' : '0');
    if (!$('view-work').hidden) loadIssues();
  });
  (async () => {
    try {
      if (await Auth.handleRedirect()) await afterLogin();
      else showConnect();
    } catch (e) { showConnect(e.message); }
  })();
})();
