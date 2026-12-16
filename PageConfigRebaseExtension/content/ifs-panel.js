// =====================================================================================
// ifs-panel.js - runs inside an IFS Cloud tab (injected when the toolbar icon is clicked there).
// Uses the user's existing IFS session (the browser's session cookie) - no PKCE, no client ID.
//  * shows a floating "Page config health" panel (shadow DOM, independent of IFS's own layout)
//  * finds the PAGECONFIG_REBASE_HEALTH quick report, checks its SQL, runs it, lists pages with issues
//  * answers read-only requests from the app tab (Open full review) through the same session
// Read-only: GET only, and only QuickReports.svc, SqlQuickReports.svc/QuickReportSet, <Projection>.svc/$metadata.
// =====================================================================================
(() => {
  'use strict';
  // clicking the icon again: show the panel and check again (the quick report may have been changed meanwhile)
  if (window.__pcrPanel) { window.__pcrPanel.toggle(true); window.__pcrPanel.run(); return; }
  // a panel left behind by a previous version of the extension (after an update/reload) - replace it
  document.getElementById('pcr-panel-host')?.remove();

  const TITLE = 'PAGECONFIG_REBASE_HEALTH';
  const API = '/main/ifsapplications/projection/v1/';
  const ALLOWED = [/^QuickReports\.svc\//, /^SqlQuickReports\.svc\/QuickReportSet(\?|$)/, /^[A-Za-z0-9_]+\.svc\/\$metadata$/];
  const origin = location.origin;
  const hasRuntime = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
  // false once the extension was updated/reloaded while this panel stayed on the page
  const extensionAlive = () => { try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; } };
  const STALE = 'The extension was updated or reloaded. Refresh this IFS page, then click the extension icon again.';
  function toExtension(msg, cb) {
    if (!extensionAlive()) { state = { kind: 'error', text: STALE }; render(); return false; }
    try { chrome.runtime.sendMessage(msg, cb); return true; }
    catch (e) { state = { kind: 'error', text: STALE }; render(); return false; }
  }

  // ---------- read-only GET through the user's IFS session ----------
  async function ifsGet(path, accept = 'application/json') {
    const target = new URL(API + path, origin);                        // normalise first ("..", "%2e%2e")
    if (target.origin !== origin || !target.pathname.startsWith(API)) throw new Error('Not allowed by this tool (read-only): ' + path);
    const rel = decodeURIComponent(target.pathname.slice(API.length)) + decodeURIComponent(target.search);
    if (!ALLOWED.some(rx => rx.test(rel))) throw new Error('Not allowed by this tool (read-only): ' + rel.split('?')[0]);
    const r = await fetch(target.href, { method: 'GET', credentials: 'include', headers: { Accept: accept } });
    const type = r.headers.get('content-type') || '';
    if ((r.redirected && /\/auth\/realms\//.test(r.url)) || (!/xml|json/.test(type) && r.ok)) {
      const e = new Error('Your IFS session has expired. Refresh this IFS page, sign in again, then click Refresh.'); e.status = 401; throw e;
    }
    const text = await r.text();
    if (!r.ok) {
      let msg = text; try { const j = JSON.parse(text); msg = (j.error && (j.error.message || j.error)) || msg; } catch (e) { /* not json */ }
      const e = new Error(`HTTP ${r.status}: ${String(msg).slice(0, 300)}`); e.status = r.status; throw e;
    }
    return text;
  }
  const currentUser = () => {
    const u = (localStorage.getItem('ClientContextUser') || '').trim();
    return /^[A-Za-z0-9_.@\\-]{1,80}$/.test(u) ? u : 'IFS session';
  };

  // ---------- bridge for the app tab (Open full review) ----------
  if (hasRuntime) chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || sender.id !== chrome.runtime.id) return;
    if (msg.type === 'pcr-hello') { reply({ origin, user: currentUser() }); return; }
    if (msg.type === 'pcr-get') {
      ifsGet(msg.path, msg.accept).then(text => reply({ ok: true, text }), e => reply({ ok: false, status: e.status || 0, message: e.message }));
      return true;                                                       // async reply
    }
  });

  // ---------- helpers ----------
  // the quick report SQL must match the tool's report.sql exactly; only line endings (IFS stores CRLF)
  // and spaces at the end of a line or of the whole text are ignored
  const exactSql = sql => String(sql || '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
  const expectedSql = () => new Promise(res => {
    if (!hasRuntime) return res(window.__pcrExpectedSql || null);         // test harness can provide it
    if (!toExtension({ type: 'pcr-report-sql' }, r => res(r && r.sql ? r.sql : null))) res(null);
  });
  const strip = row => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/^C\d+_/, ''), v]));

  // ---------- UI (shadow DOM) ----------
  const host = document.createElement('div');
  host.id = 'pcr-panel-host';
  host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Segoe UI", system-ui, sans-serif; }
    .pill { display:flex; align-items:center; gap:8px; background:#3355d1; color:#fff; border:0; border-radius:20px; padding:8px 14px; font-size:13px; font-weight:600; cursor:pointer; box-shadow:0 4px 14px rgba(0,0,0,.25); }
    .pill .count { background:#fff; color:#3355d1; border-radius:10px; padding:0 7px; font-size:12px; }
    .card { width:380px; max-height:70vh; display:flex; flex-direction:column; background:#fff; color:#1d2430; border:1px solid #dfe3e8; border-radius:10px; box-shadow:0 8px 28px rgba(0,0,0,.25); font-size:13px; }
    .head { display:flex; align-items:center; justify-content:space-between; padding:10px 14px; border-bottom:1px solid #dfe3e8; }
    .head b { font-size:14px; } .head .who { color:#5d6878; font-size:12px; }
    .x { border:0; background:none; font-size:18px; line-height:1; cursor:pointer; color:#5d6878; padding:2px 6px; border-radius:4px; }
    .x:hover { background:#eef0f3; color:#1d2430; }
    .hbtns { display:flex; gap:2px; align-items:center; }
    .pillwrap { display:flex; align-items:center; gap:6px; }
    .mark { display:inline-block; width:18px; height:18px; line-height:0; vertical-align:-4px; margin-right:4px; }
    .pill .mark { margin-right:0; }
    .mark svg { display:block; }
    .pillx { width:24px; height:24px; border-radius:50%; border:0; background:#fff; color:#5d6878; font-size:16px; line-height:1; cursor:pointer; box-shadow:0 2px 8px rgba(0,0,0,.25); }
    .pillx:hover { color:#1d2430; }
    .body { padding:12px 14px; overflow:auto; }
    .foot { display:flex; gap:8px; justify-content:flex-end; padding:10px 14px; border-top:1px solid #dfe3e8; }
    .btn { border:1px solid #dfe3e8; background:#fff; color:#1d2430; border-radius:6px; padding:6px 12px; font-size:13px; cursor:pointer; }
    .btn.primary { background:#3355d1; border-color:#3355d1; color:#fff; font-weight:600; }
    .btn:disabled { opacity:.5; cursor:not-allowed; }
    .note { border-left:3px solid #8a5a00; background:#fdf2dc; padding:7px 10px; border-radius:0 6px 6px 0; margin:8px 0; }
    .note.err { border-left-color:#b42318; background:#fde8e6; } .note.ok { border-left-color:#1f7a4d; background:#e5f4ec; }
    .note b:first-child { margin-right:4px; }
    .note.count { font-size:14px; }
    .term { text-decoration: underline dashed; text-underline-offset: 3px; cursor: help; } .note.count .num { font-size:16px; }
    .note.err.count { color:#b42318; } .note.count:not(.err):not(.ok) { color:#8a5a00; }
    ul { list-style:none; margin:8px 0 0; padding:0; }
    li { padding:6px 0; border-top:1px solid #eef0f3; } li:first-child { border-top:0; }
    .name { font-weight:600; } .model { color:#5d6878; font-size:11.5px; word-break:break-all; }
    .badge { display:inline-block; font-size:11px; font-weight:600; padding:0 6px; border-radius:9px; background:#fdf2dc; color:#8a5a00; margin:2px 4px 0 0; }
    .badge.err { background:#fde8e6; color:#b42318; } .badge.info { background:#e7eefb; color:#2c5fb8; } .badge.grey { background:#eef0f3; color:#5d6878; }
    .muted { color:#5d6878; } code { font-family: Consolas, monospace; font-size:12px; }
    .btn.small { padding:3px 10px; font-size:12px; }
    .copyrow { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:8px 0; }
    details { margin:4px 0 0; } summary { cursor:pointer; color:#3355d1; font-size:12px; }
    pre.sql { max-height:180px; overflow:auto; background:#f6f7f9; border:1px solid #dfe3e8; border-radius:6px; padding:8px; font-family:Consolas, monospace; font-size:11px; white-space:pre; margin:6px 0 0; }
    .spin { display:inline-block; width:12px; height:12px; border:2px solid #dfe3e8; border-top-color:#3355d1; border-radius:50%; animation:s .8s linear infinite; margin-right:6px; vertical-align:-1px; }
    @keyframes s { to { transform:rotate(360deg); } }
  </style><div id="wrap"></div>`;
  document.documentElement.appendChild(host);
  const wrap = root.getElementById('wrap');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const tone = i => ({ BEHIND: '', PUBLISHED_BEHIND: '', PARTLY: 'info', NOT_PUBLISHED: 'info', PENDING_REVERT: 'info', CORE_REMOVED: 'err', VALIDATION_ERROR: 'err', NO_BASED_ON: 'err' })[i] ?? 'grey';   // '' = default amber

  let open = true, state = { kind: 'loading' };
  function render() {
    if (!open) {
      const n = state.kind === 'ok' ? ((state.behind + state.attention) || null) : null;
      wrap.innerHTML = `<div class="pillwrap"><button class="pill" id="pill" title="Show the panel"><span class="mark"><svg viewBox="0 0 128 128" width="18" height="18" aria-hidden="true"><rect width="128" height="128" rx="26" fill="#fff"/><path fill="#3B5BDB" fill-rule="evenodd" d="M36 26H70A28 28 0 0 1 70 82H58V102H36Z M58 44V64H69A10 10 0 0 0 69 44Z"/></svg></span> Page config health${n !== null ? ` <span class="count">${n}</span>` : ''}</button>` +
        `<button class="pillx" id="close" title="Close - click the extension icon to show it again" aria-label="Close">×</button></div>`;
      root.getElementById('pill').onclick = () => toggle(true);
      root.getElementById('close').onclick = close;
      return;
    }
    let body = '', canOpen = false;
    if (state.kind === 'loading') body = `<div class="muted"><span class="spin"></span>${esc(state.text)}</div>`;
    else if (state.kind === 'missing') body = `<div class="note"><b>Quick report not found.</b> This environment has no SQL quick report titled <code>${TITLE}</code>.</div>
      <div class="note"><b>To fix:</b> in IFS, create a SQL quick report with the title below and paste the SQL below as its statement. Save it, then click <b>Refresh</b> here.</div>${sqlBlock()}`;
    else if (state.kind === 'duplicate') body = `<div class="note err"><b>More than one quick report titled <code>${TITLE}</code></b> (IDs ${esc(state.ids.join(', '))}).</div><div class="note err"><b>To fix:</b> keep only one, then click <b>Refresh</b>.</div>`;
    else if (state.kind === 'outdated') body = `<div class="note"><b>Quick report SQL needs updating</b> (quick report ${esc(state.id)}).</div>
      <div class="note"><b>To fix:</b> in IFS, open quick report ${esc(state.id)}, replace its SQL statement with the SQL below and save. Then click <b>Refresh</b> here.</div>${sqlBlock()}`;
    else if (state.kind === 'error') body = `<div class="note err"><b>Could not check page configurations.</b> ${esc(state.text)}</div>`;
    else if (state.kind === 'ok') {
      // counts only; the full review shows the pages
      const bh = state.behind, at = state.attention, o = state.overridden;
      const OVER_TIP = 'Overridden: the configuration hides, removes, moves or changes something that core/cust (or, for other contexts, ' +
        'the global configuration) has. That is not an error - the page works - but users do not get the core/cust version of those parts. ' +
        'Open the full review to see them and, if you want, restore them.\n\n' +
        'Available only in Expert mode (on by default). If you switched Expert mode off in the full review, switch it on again to see overridden items.';
      const over = '<span class="term" title="' + esc(OVER_TIP) + '">overridden</span>';
      canOpen = bh > 0 || at > 0 || o > 0;
      body = (bh ? `<div class="note err count"><b class="num">${bh}</b> ${bh === 1 ? 'page is' : 'pages are'} behind</div>` : '') +
        (at ? `<div class="note err count"><b class="num">${at}</b> ${at === 1 ? 'page needs' : 'pages need'} attention (not published or another problem)</div>` : '') +
        (o === null ? '<div class="muted"><span class="spin"></span>Checking for overridden items…</div>'
          : o === 1 ? `<div class="note count"><b class="num">1</b> ${over} item</div>`
          : o > 1 ? `<div class="note count">Multiple ${over} items</div>` : '') +
        (state.overridesSkipped ? '<div class="muted">Overridden items could not be checked here; the full review shows them.</div>' : '') +
        (canOpen || o === null ? '' : '<div class="note ok"><b>All page configurations are healthy</b> and nothing is overridden.</div>');
    }
    wrap.innerHTML = `<div class="card">
      <div class="head"><div><b><span class="mark"><svg viewBox="0 0 128 128" width="18" height="18" aria-hidden="true"><rect width="128" height="128" rx="26" fill="#3B5BDB"/><path fill="#fff" fill-rule="evenodd" d="M36 26H70A28 28 0 0 1 70 82H58V102H36Z M58 44V64H69A10 10 0 0 0 69 44Z"/></svg></span> Page config health</b><div class="who">${esc(currentUser())} @ ${esc(location.host)} · using your IFS session</div></div><div class="hbtns"><button class="x" id="x" title="Minimise" aria-label="Minimise">–</button><button class="x" id="close" title="Close - click the extension icon to show it again" aria-label="Close">×</button></div></div>
      <div class="body">${body}</div>
      <div class="foot"><button class="btn" id="refresh">Refresh</button><button class="btn primary" id="openapp" ${canOpen && (hasRuntime || window.__pcrOpenApp) ? '' : 'disabled'}>Open full review</button></div>
    </div>`;
    root.getElementById('x').onclick = () => toggle(false);
    root.getElementById('close').onclick = close;
    root.getElementById('refresh').onclick = run;
    const ct = root.getElementById('copytitle'), cs = root.getElementById('copysql');
    if (ct) ct.onclick = () => copy(TITLE, ct);
    if (cs) cs.onclick = () => copy(state.sql, cs);
    // in the extension the background opens the app tab; window.__pcrOpenApp is only set by the test harness
    root.getElementById('openapp').onclick = () => hasRuntime ? toExtension({ type: 'pcr-open-app', origin }) : window.__pcrOpenApp(origin);
  }
  function toggle(v) { open = v === undefined ? !open : v; if (open) host.style.display = ''; render(); }
  // Close hides the panel completely; it stays loaded (an open review tab keeps working) and the
  // extension icon shows it again (toggle(true)).
  function close() { host.style.display = 'none'; }
  // title + SQL with Copy buttons, so the quick report can be created without leaving IFS
  function sqlBlock() {
    return `<div class="copyrow"><span>Title: <code>${TITLE}</code></span><button class="btn small" id="copytitle">Copy</button></div>` +
      (state.sql
        ? `<div class="copyrow"><span>SQL statement</span><button class="btn small primary" id="copysql">Copy SQL</button></div>
           <details><summary>Show SQL</summary><pre class="sql">${esc(state.sql)}</pre></details>`
        : `<div class="muted">The SQL is not available here. Click <b>Open full review</b> to copy it.</div>`);
  }
  // 1) clipboard API  2) older execCommand copy  3) select the text so the user can press Ctrl+C
  async function copy(text, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { /* blocked - try the older way */ }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
      root.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
    }
    if (ok) btn.textContent = 'Copied ✓';
    else {
      btn.textContent = 'Press Ctrl+C';
      if (btn.id === 'copysql') {
        const d = root.querySelector('details'), pre = root.querySelector('pre.sql');
        if (d && pre) { d.open = true; const range = document.createRange(); range.selectNodeContents(pre); const sel = root.getSelection ? root.getSelection() : window.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
      }
    }
    setTimeout(() => { btn.textContent = btn.id === 'copysql' ? 'Copy SQL' : 'Copy'; }, 2500);
  }

  async function run() {
    try {
      state = { kind: 'loading', text: `Looking for the quick report titled ${TITLE}…` }; render();
      const filter = encodeURIComponent(`Description eq '${TITLE}'`);
      const found = (JSON.parse(await ifsGet(`SqlQuickReports.svc/QuickReportSet?$filter=${filter}&$select=QuickReportId,Description,SqlExpression`)).value) || [];
      // the tool's own SQL is needed to check (or create) the quick report: never skip the check without it
      const expected = await expectedSql();
      if (!expected) {
        if (state.kind !== 'error') state = { kind: 'error', text: 'The extension could not read its own quick report SQL, so it cannot check the quick report. To fix: reload the extension (edge://extensions or chrome://extensions), refresh this IFS page, then click the extension icon again.' };
        return render();
      }
      if (!found.length) { state = { kind: 'missing', sql: expected }; return render(); }
      if (found.length > 1) { state = { kind: 'duplicate', ids: found.map(q => q.QuickReportId) }; return render(); }
      const qr = found[0];
      if (exactSql(qr.SqlExpression) !== exactSql(expected)) { state = { kind: 'outdated', id: qr.QuickReportId, sql: expected }; return render(); }
      state = { kind: 'loading', text: 'Checking page configurations…' }; render();
      const q = v => encodeURIComponent(String(v).replace(/'/g, "''"));
      const base = `QuickReports.svc/QuickReport_${qr.QuickReportId}(MODEL_ID='${q('%')}',SCOPE_ID='${q('%')}',DATA_ID='${q('%')}',ONLY_ISSUES='N')`;
      const next = res => { const n = res['@odata.nextLink']; return n ? n.slice(n.indexOf('/projection/v1/') + 15) : null; };
      // column names carry a position prefix (C1_MODEL_ID...): learn them from one row, then read only what is needed
      const one = (JSON.parse(await ifsGet(base + '?$top=1')).value || [])[0];
      const cols = names => one ? Object.keys(one).filter(k => names.includes(k.replace(/^C\d+_/, ''))).join(',') : '';
      let noSelect = false;
      const page = async (path, names) => {
        if (!noSelect) {
          try { return JSON.parse(await ifsGet(path + (path.includes('?') ? '&' : '?') + '$select=' + cols(names))); }
          catch (e) { if (![400, 404, 500, 501].includes(e.status)) throw e; noSelect = true; }       // IFS without $select
        }
        return JSON.parse(await ifsGet(path));
      };
      // 1) small columns for every row: which pages are behind / need attention (fast)
      const behind = new Set(), attention = new Set();
      for (let path = one ? base : null; path;) {
        const res = await page(path, ['MODEL_ID', 'PAGE_TYPE', 'ISSUE']);
        for (const r of (res.value || []).map(strip)) {
          if (r.PAGE_TYPE === 'Custom' || !r.ISSUE) continue;                       // custom pages are not supported
          (/(^|,)(PUBLISHED_)?BEHIND(,|$)/.test(r.ISSUE) ? behind : attention).add(r.MODEL_ID);
        }
        path = next(res);
      }
      [...behind].forEach(m => attention.delete(m));
      state = { kind: 'ok', behind: behind.size, attention: attention.size, overridden: null }; render();
      // 2) layouts, only until two overridden items are found ("1 overridden item" / "multiple overridden items")
      const Merge = window.PageConfigMerge;
      let overridden = 0;
      if (Merge) {
        for (let path = one ? base : null; path && overridden < 2;) {
          const res = await page(path, ['PAGE_TYPE', 'PUBLISHED_BASE_CONTENT', 'PUBLISHED_CONTENT']);
          for (const r of (res.value || []).map(strip)) {
            if (r.PAGE_TYPE === 'Custom' || !r.PUBLISHED_CONTENT || !r.PUBLISHED_BASE_CONTENT) continue;
            try { if (Merge.overrides(r.PUBLISHED_BASE_CONTENT, r.PUBLISHED_CONTENT).length && ++overridden >= 2) break; } catch (e) { /* not comparable */ }
          }
          path = next(res);
        }
      }
      state = { kind: 'ok', behind: behind.size, attention: attention.size, overridden, overridesSkipped: !Merge };
    } catch (e) {
      state = { kind: 'error', text: e.message };
    }
    render();
  }

  // (in the extension this lives in the content script's isolated world, invisible to the IFS page)
  window.__pcrPanel = { toggle, run, get: ifsGet, hello: () => ({ origin, user: currentUser() }) };
  render();
  run();
})();
