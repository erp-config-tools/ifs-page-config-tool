// =====================================================================================
// auth.js - OpenID Connect sign-in with Authorization Code + PKCE (S256), public client.
// Tokens live in memory only. The one-time PKCE verifier/state survive the redirect in
// sessionStorage and are removed as soon as the user is back.
// All calls go through the local relay (/api/*, /ifs/*), so no CORS setup is needed.
// =====================================================================================
const Auth = (() => {
  'use strict';
  const KEY = 'pcr.pkce';
  // must equal PROTOCOL in server.js; the server tells pages from another version to refresh
  const PCR = '2';
  const pcrHeaders = () => ({ 'X-PCR': PCR, ...(session ? { 'X-PCR-Origin': session.origin } : {}) });
  let session = null;        // { origin, clientId, scope, discovery, user }
  let tokens = null;         // { access, refresh, idToken, expiresAt }
  let refreshing = null;

  const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  const redirectUri = () => location.origin + '/';

  async function postJson(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...pcrHeaders() }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }
  const discover = url => postJson('/api/discover', { url });

  async function login(url, clientId, scope) {
    const d = await discover(url);
    const verifier = random(48), state = random(16), nonce = random(16);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    sessionStorage.setItem(KEY, JSON.stringify({ verifier, state, url: d.origin, clientId, scope }));
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri(), scope,
      state, nonce, code_challenge: challenge, code_challenge_method: 'S256' });
    location.assign(`${d.authorization_endpoint}?${q}`);
  }

  // Returns true when this page load completed a sign-in.
  async function handleRedirect() {
    const p = new URLSearchParams(location.search);
    if (!p.has('code') && !p.has('error')) return false;
    const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    sessionStorage.removeItem(KEY);
    history.replaceState(null, '', location.pathname);
    if (p.has('error')) throw new Error(p.get('error_description') || p.get('error'));
    if (!saved || saved.state !== p.get('state')) throw new Error('Sign-in could not be verified (state mismatch). Please sign in again.');
    const d = await discover(saved.url);
    session = { origin: d.origin, clientId: saved.clientId, scope: saved.scope, discovery: d, user: null };
    await tokenRequest({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(),
      client_id: saved.clientId, code_verifier: saved.verifier });
    return true;
  }

  async function tokenRequest(params) {
    const r = await fetch('/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...pcrHeaders() },
      body: new URLSearchParams(params) });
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

  // GET through the read-only relay. path is relative to /main/ifsapplications/projection/v1/
  async function get(path, accept = 'application/json') {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch('/ifs/' + path, { headers: { Authorization: 'Bearer ' + await accessToken(attempt > 0), Accept: accept, ...pcrHeaders() } });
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

  function logout() {
    const d = session && session.discovery, id = tokens && tokens.idToken, clientId = session && session.clientId;
    session = null; tokens = null;
    if (d && d.end_session_endpoint) {
      const q = new URLSearchParams({ client_id: clientId, post_logout_redirect_uri: redirectUri() });
      if (id) q.set('id_token_hint', id);
      location.assign(`${d.end_session_endpoint}?${q}`);
    } else location.reload();
  }

  return { login, handleRedirect, get, logout, session: () => session, redirectUri };
})();
