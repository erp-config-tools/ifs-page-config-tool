// =====================================================================================
// auth.js (Chrome extension version) - same interface as PageConfigRebase/public/auth.js
//   login(url, clientId, scope) -> true when signed in (sign-in window, PKCE S256, public client)
//   handleRedirect()            -> false (no page redirect in the extension)
//   get(path, accept)           -> read-only GET to <origin>/main/ifsapplications/projection/v1/<path>
//   logout(), session(), redirectUri()
// Differences from the web version: sign-in uses chrome.identity.launchWebAuthFlow with the redirect
// URI https://<extension-id>.chromiumapp.org/, and IFS is called directly (host permission for the
// entered IFS address is requested at sign-in) instead of through the local relay server.
// Tokens live in memory only. The allow-list below is the same as server.js: GET only, and only
// QuickReports.svc, SqlQuickReports.svc/QuickReportSet and <Projection>.svc/$metadata.
// =====================================================================================
const Auth = (() => {
  'use strict';
  const API = '/main/ifsapplications/projection/v1/';
  const ALLOWED = [/^QuickReports\.svc\//, /^SqlQuickReports\.svc\/QuickReportSet(\?|$)/, /^[A-Za-z0-9_]+\.svc\/\$metadata$/];
  let session = null;        // { origin, clientId, scope, discovery, user, mode: 'pkce' | 'session' }
  let tokens = null;         // { access, refresh, idToken, expiresAt }
  let refreshing = null;
  // Session mode: the app tab was opened from the panel inside an IFS tab (?via=<tabId>). Every read-only
  // call is then made by that IFS tab with the user's own IFS session - no sign-in here at all.
  const params = new URLSearchParams(location.search);
  const viaTab = params.has('via') ? Number(params.get('via')) : null;
  const viaGone = () => new Error('The IFS tab this review was opened from was closed or reloaded. Go back to IFS, click the ' +
    'extension icon and choose Open full review again - or sign in here instead.');
  const askTab = msg => new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(viaTab, msg, r => { if (chrome.runtime.lastError || !r) reject(viaGone()); else resolve(r); });
  });

  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const redirectUri = () => chrome.identity.getRedirectURL();          // https://<extension-id>.chromiumapp.org/

  function normalizeOrigin(url) {
    const u = new URL(String(url || '').trim());
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname)))
      throw new Error('IFS URL must use https');
    return u.origin;
  }
  async function requestAccess(origin) {
    const origins = [origin + '/*'];
    if (await chrome.permissions.contains({ origins })) return;
    if (!await chrome.permissions.request({ origins }))
      throw new Error(`Access to ${new URL(origin).host} was not allowed. The extension needs it to read page configurations.`);
  }
  // Keycloak rejects the token request with "Invalid origin" because the browser adds
  // Origin: chrome-extension://<id>, and IFS's IAM client screen has no Web Origins setting.
  // Remove the Origin header from this extension's own requests to the signed-in IFS host only
  // (session rule: gone when the browser closes). Requests from IFS's own pages are not affected.
  async function dropOriginHeader(origin) {
    if (!chrome.declarativeNetRequest) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1],
      addRules: [{
        id: 1, priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
        condition: { requestDomains: [new URL(origin).hostname], initiatorDomains: [chrome.runtime.id], resourceTypes: ['xmlhttprequest'] }
      }]
    });
  }

  async function discover(origin) {
    const r = await fetch(origin + '/.well-known/openid-configuration', { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`Discovery failed (HTTP ${r.status}) at ${origin}/.well-known/openid-configuration`);
    const d = await r.json();
    if (new URL(d.token_endpoint).origin !== origin || new URL(d.authorization_endpoint).origin !== origin)
      throw new Error('Discovery points to a different host');
    return { ...d, origin };
  }

  async function login(url, clientId, scope) {
    const origin = normalizeOrigin(url);
    await requestAccess(origin);                                         // first: needs the click's user gesture
    await dropOriginHeader(origin);
    const d = await discover(origin);
    const verifier = random(48), state = random(16), nonce = random(16);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri(), scope,
      state, nonce, code_challenge: challenge, code_challenge_method: 'S256' });
    let back;
    try { back = await chrome.identity.launchWebAuthFlow({ url: `${d.authorization_endpoint}?${q}`, interactive: true }); }
    catch (e) { throw new Error('Sign-in was cancelled or failed: ' + (e && e.message || e)); }
    const p = new URL(back).searchParams;
    if (p.has('error')) throw new Error(p.get('error_description') || p.get('error'));
    if (p.get('state') !== state) throw new Error('Sign-in could not be verified (state mismatch). Please sign in again.');
    session = { origin, clientId, scope, discovery: d, user: null };
    await tokenRequest({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(),
      client_id: clientId, code_verifier: verifier });
    return true;
  }
  // true = already signed in (session mode); the app then goes straight to the quick report check
  async function handleRedirect() {
    if (viaTab === null) return false;
    const hello = await askTab({ type: 'pcr-hello' });
    session = { origin: hello.origin, user: hello.user, mode: 'session' };
    return true;
  }

  async function tokenRequest(params) {
    const r = await fetch(session.discovery.token_endpoint, { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(params) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || `Token request failed (HTTP ${r.status})`);
    tokens = { access: j.access_token, refresh: j.refresh_token || (tokens && tokens.refresh), idToken: j.id_token || (tokens && tokens.idToken),
      expiresAt: Date.now() + (j.expires_in || 300) * 1000 };
    const claims = decode(tokens.idToken) || decode(tokens.access) || {};
    session.user = claims.preferred_username || claims.upn || claims.sub || 'signed in';
  }
  function decode(jwt) {
    try { return JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return null; }
  }
  async function accessToken(force) {
    if (!tokens) throw new Error('Not signed in');
    if (!force && Date.now() < tokens.expiresAt - 60000) return tokens.access;
    if (!tokens.refresh) throw new Error('Session expired - please sign in again');
    refreshing = refreshing || tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh, client_id: session.clientId })
      .finally(() => { refreshing = null; });
    await refreshing;
    return tokens.access;
  }

  // read-only GET; path is relative to /main/ifsapplications/projection/v1/
  async function get(path, accept = 'application/json') {
    if (!session) throw new Error('Not signed in');
    // normalise first (resolves "..", "%2e%2e" etc.), then check exactly what will be requested
    const target = new URL(API + path, session.origin);
    if (target.origin !== session.origin || !target.pathname.startsWith(API)) throw new Error('Not allowed by this tool (read-only): ' + path);
    const rel = decodeURIComponent(target.pathname.slice(API.length)) + decodeURIComponent(target.search);
    if (!ALLOWED.some(rx => rx.test(rel))) throw new Error('Not allowed by this tool (read-only): ' + rel.split('?')[0]);
    if (session.mode === 'session') {                                    // through the IFS tab (it re-checks the allow-list)
      const r = await askTab({ type: 'pcr-get', path, accept });
      if (!r.ok) { const err = new Error(r.message); err.status = r.status; throw err; }
      return accept.includes('json') ? JSON.parse(r.text) : r.text;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(target.href, { headers: { Authorization: 'Bearer ' + await accessToken(attempt > 0), Accept: accept } });
      if (r.status === 401 && attempt === 0) continue;
      const text = await r.text();
      if (!r.ok) {
        let msg = text;
        try { const j = JSON.parse(text); msg = (j.error && (j.error.message || j.error)) || msg; } catch (e) { /* not json */ }
        const err = new Error(`HTTP ${r.status}: ${String(msg).slice(0, 400)}`); err.status = r.status; throw err;
      }
      return accept.includes('json') ? JSON.parse(text) : text;
    }
  }

  async function logout() {
    if (session && session.mode === 'session') { location.href = location.pathname; return; }   // leave session mode -> sign-in screen
    const d = session && session.discovery, id = tokens && tokens.idToken, clientId = session && session.clientId;
    session = null; tokens = null;
    if (d && d.end_session_endpoint) {
      const q = new URLSearchParams({ client_id: clientId, post_logout_redirect_uri: redirectUri() });
      if (id) q.set('id_token_hint', id);
      try { await chrome.identity.launchWebAuthFlow({ url: `${d.end_session_endpoint}?${q}`, interactive: false }); } catch (e) { /* ends the IFS session if allowed; ignore otherwise */ }
    }
    location.reload();
  }

  return { login, handleRedirect, get, logout, session: () => session, redirectUri };
})();
