#!/usr/bin/env node
// =====================================================================================
// PageConfig Rebase - local relay server. No dependencies:  node server.js  [--port 8080]
//
//  * serves ./public on http://localhost:<port>  (bound to 127.0.0.1 only)
//  * POST /api/discover {url}   reads <url>/.well-known/openid-configuration
//  * POST /api/token            relays the PKCE token request (authorization_code / refresh_token)
//                               to the token endpoint found by discovery. No client secret involved.
//  * GET  /ifs/<path>           relays read-only calls to <origin>/main/ifsapplications/projection/v1/<path>
//  /api/token and /ifs/ name their IFS environment in X-PCR-Origin, so several environments can be used at once.
//  Every /api and /ifs call carries X-PCR: <PROTOCOL>; a page from an older version is told to refresh.
//                               with the caller's bearer token. Allowed: QuickReports.svc,
//                               SqlQuickReports.svc and <Projection>.svc/$metadata.
// The relay keeps no tokens and logs no request bodies. It exists so the browser only talks
// to localhost (no CORS configuration needed in IFS / IAM).
// =====================================================================================
'use strict';
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path');

const portArg = process.argv.indexOf('--port');
const PORT = +(portArg > 0 ? process.argv[portArg + 1] : process.env.PORT || 8080);
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const ALLOWED = [/^QuickReports\.svc\//, /^SqlQuickReports\.svc\/QuickReportSet(\?|$)/, /^[A-Za-z0-9_]+\.svc\/\$metadata$/];

// The app's pages send X-PCR: <PROTOCOL>. Change it whenever the app <-> server contract changes, so a tab
// left open from an older version is told to refresh instead of failing with confusing errors.
const PROTOCOL = '2';
const STALE = 'This page is out of date (the tool was updated). Refresh the page (F5) and sign in again.';
// IFS environments discovered so far: origin -> discovery document. Each request names its environment
// (X-PCR-Origin), so tabs signed in to different environments work side by side, and a server restart
// only means discovering again (done on demand).
const environments = new Map();

function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
// outbound HTTPS request; resolves { status, headers, body(Buffer) }
function call(urlStr, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, { method, headers, timeout: 120000 }, r => {
      const chunks = []; r.on('data', c => chunks.push(c));
      r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('upstream timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
function normalizeOrigin(url) {
  const u = new URL(String(url || '').trim());
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname)))
    throw new Error('IFS URL must use https');
  return u.origin;
}

// Only this app's own pages may use /api and /ifs. A web page open in another tab can send simple
// cross-site requests to localhost; without these checks it could repoint the relay (POST /api/discover)
// and receive the user's bearer token. The custom header forces a CORS preflight, which this server never
// approves, and the Host check stops DNS rebinding.
const LOCAL_HOSTS = () => new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
// 'ok' | 'foreign' (another site) | 'stale' (this app, but a page from an older version)
function caller(req) {
  const origin = req.headers.origin;
  if (origin && !LOCAL_HOSTS().has(origin.replace(/^http:\/\//, '').toLowerCase())) return 'foreign';
  return req.headers['x-pcr'] === PROTOCOL ? 'ok' : 'stale';
}
// discovery document of an IFS environment (cached); its endpoints must be on the same host
async function discover(url) {
  const origin = normalizeOrigin(url);
  if (environments.has(origin)) return environments.get(origin);
  const r = await call(origin + '/.well-known/openid-configuration', { headers: { Accept: 'application/json' } });
  if (r.status !== 200) throw Object.assign(new Error(`discovery failed (HTTP ${r.status}) at ${origin}/.well-known/openid-configuration`), { status: 502 });
  const d = JSON.parse(r.body.toString('utf8'));
  if (new URL(d.token_endpoint).origin !== origin || new URL(d.authorization_endpoint).origin !== origin)
    throw Object.assign(new Error('discovery points to a different host'), { status: 502 });
  const env = { origin, issuer: d.issuer, authorization_endpoint: d.authorization_endpoint,
    token_endpoint: d.token_endpoint, end_session_endpoint: d.end_session_endpoint || null };
  environments.set(origin, env);
  return env;
}
// the environment a token or /ifs/ request is for
async function environmentOf(req) {
  const named = req.headers['x-pcr-origin'];
  if (!named) throw Object.assign(new Error(STALE), { status: 409 });
  try { return await discover(named); }
  catch (e) { if (!e.status) e.status = 400; throw e; }
}

async function handle(req, res) {
  const u = new URL(req.url, 'http://localhost');
  if (!LOCAL_HOSTS().has(String(req.headers.host || '').toLowerCase())) return send(res, 421, { error: 'unexpected Host header' });
  if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/ifs/')) {
    const who = caller(req);
    if (who === 'foreign') return send(res, 403, { error: 'request not from this app' });
    if (who === 'stale') return send(res, 409, { error: STALE, error_description: STALE });
  }

  // ---- discovery ----
  if (u.pathname === '/api/discover' && req.method === 'POST') {
    let url;
    try { ({ url } = JSON.parse(await readBody(req) || '{}')); } catch (e) { return send(res, 400, { error: 'invalid JSON body' }); }
    try { environments.delete(normalizeOrigin(url)); } catch (e) { return send(res, 400, { error: e.message }); }   // sign-in: always read it fresh
    try { return send(res, 200, await discover(url)); } catch (e) { return send(res, e.status || 502, { error: e.message }); }
  }

  // ---- token relay (PKCE public client: no secret) ----
  if (u.pathname === '/api/token' && req.method === 'POST') {
    let env;
    try { env = await environmentOf(req); } catch (e) { return send(res, e.status, { error: e.message, error_description: e.message }); }
    const body = await readBody(req);
    const p = new URLSearchParams(body);
    if (!['authorization_code', 'refresh_token'].includes(p.get('grant_type'))) return send(res, 400, { error: 'grant_type not allowed' });
    if (p.has('client_secret')) return send(res, 400, { error: 'client_secret not allowed' });
    const r = await call(env.token_endpoint, { method: 'POST', body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'Content-Length': Buffer.byteLength(body) } });
    return send(res, r.status, r.body, r.headers['content-type']);
  }

  // ---- read-only IFS relay ----
  if (u.pathname.startsWith('/ifs/')) {
    if (req.method !== 'GET') return send(res, 405, { error: 'only GET is relayed' });
    let env;
    try { env = await environmentOf(req); } catch (e) { return send(res, e.status, { error: e.message }); }
    // the allow-list is checked on the decoded path; refuse anything that would decode into a different
    // path upstream (escaped slash or backslash, dot segments), so the checked path is the requested one
    const raw = u.pathname.slice(5);
    let relPath;
    try { relPath = decodeURIComponent(raw); } catch (e) { return send(res, 400, { error: 'bad path' }); }
    if (/%2f|%5c/i.test(raw) || /\\|(^|\/)\.\.?(\/|$)/.test(relPath) || !ALLOWED.some(rx => rx.test(relPath + u.search)))
      return send(res, 403, { error: 'path not allowed: ' + relPath });
    const rel = raw + u.search;
    const auth = req.headers.authorization;
    if (!auth || !/^Bearer /.test(auth)) return send(res, 401, { error: 'missing bearer token' });
    const r = await call(`${env.origin}/main/ifsapplications/projection/v1/${rel}`,
      { headers: { Authorization: auth, Accept: req.headers.accept || 'application/json' } });
    return send(res, r.status, r.body, r.headers['content-type']);
  }

  // ---- static files ----
  if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)));
  if (!file.startsWith(PUBLIC)) return send(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

http.createServer((req, res) => {
  handle(req, res).catch(e => { if (!res.headersSent) send(res, 502, { error: e.message }); else res.end(); });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`PageConfig Rebase running at http://localhost:${PORT}/`);
  console.log(`Register this redirect URI on the IAM client: http://localhost:${PORT}/`);
});
