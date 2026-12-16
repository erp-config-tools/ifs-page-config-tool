#!/usr/bin/env node
// Test harness for the Chrome extension, without installing it:
//   node test/serve-extension.js [--port 8082]
// * Serves ../PageConfigRebaseExtension/app/ with a stand-in for the chrome.* APIs the app uses.
//   - PKCE mode: identity sign-in window and permissions are simulated (use with test/mock-ifs.js).
//   - Session mode (?via=...): chrome.tabs.sendMessage is relayed to the window that opened the app
//     (window.opener) with postMessage - i.e. to the IFS tab that runs the panel.
// * /__panel-bridge.js serves content/ifs-panel.js plus a small test bridge, so the panel can be loaded
//   into a real, signed-in IFS tab: it answers the app tab's messages and opens the app on "Open full review".
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const i = process.argv.indexOf('--port'), PORT = +(i > 0 ? process.argv[i + 1] : 8082);
const EXT = path.join(__dirname, '..', '..', 'PageConfigRebaseExtension');
const APP = path.join(EXT, 'app');
const ID = 'hfkbckejdhjjlbimefggndcmimonmkfp';
const SELF = `http://localhost:${PORT}`;
const STUB = `
// --- chrome.* stand-in (harness only) ---
window.__harness = { permissionRequests: [], authUrls: [], sessionRules: [] };
window.chrome = {
  runtime: { id: '${ID}' },
  declarativeNetRequest: { updateSessionRules: async ({ removeRuleIds, addRules }) => { __harness.sessionRules = (__harness.sessionRules || []).filter(r => !(removeRuleIds || []).includes(r.id)).concat(addRules || []); } },
  identity: {
    getRedirectURL: () => 'https://${ID}.chromiumapp.org/',
    // the real Chrome opens a sign-in window and returns the final redirect URL; the mock returns it as JSON
    launchWebAuthFlow: async ({ url }) => { __harness.authUrls.push(url); const r = await fetch(url, { headers: { 'X-Mock-Json': '1' } }); return (await r.json()).location; }
  },
  permissions: {
    contains: async () => false,
    request: async ({ origins }) => { __harness.permissionRequests.push(...origins); return true; }
  },
  // session mode: relay to the IFS tab that opened this window (the real extension uses chrome.tabs.sendMessage)
  tabs: {
    sendMessage: (tabId, msg, cb) => {
      if (!window.opener) return cb(undefined);
      const id = Math.random().toString(36).slice(2);
      const onReply = e => { if (e.data && e.data.__pcrReply === id) { window.removeEventListener('message', onReply); cb(e.data.payload); } };
      window.addEventListener('message', onReply);
      window.opener.postMessage({ __pcrReq: id, msg }, '*');
    }
  }
};`;
// test bridge appended to the panel when it is loaded into a real IFS tab
const BRIDGE = `
;(() => {
  const APP = '${SELF}/';
  window.__pcrOpenApp = origin => window.open(APP + '?via=opener&ifs=' + encodeURIComponent(origin), '_blank');
  window.addEventListener('message', async e => {
    if (e.origin !== '${SELF}' || !e.data || !e.data.__pcrReq) return;
    const { __pcrReq: id, msg } = e.data, p = window.__pcrPanel;
    let payload;
    if (msg.type === 'pcr-hello') payload = p.hello();
    else if (msg.type === 'pcr-get') { try { payload = { ok: true, text: await p.get(msg.path, msg.accept) }; } catch (err) { payload = { ok: false, status: err.status || 0, message: err.message }; } }
    e.source.postMessage({ __pcrReply: id, payload }, '${SELF}');
  });
  window.__pcrPanel && window.__pcrPanel.run();   // re-render so "Open full review" is enabled
})();`;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.sql': 'text/plain; charset=utf-8' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Allow-Headers': '*' };

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  if (u.pathname === '/__chrome-stub.js') { res.writeHead(200, { 'Content-Type': TYPES['.js'] }); return res.end(STUB); }
  if (u.pathname === '/__panel-bridge.js') {
    const panel = fs.readFileSync(path.join(EXT, 'content', 'ifs-panel.js'), 'utf8');
    res.writeHead(200, { ...CORS, 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' }); return res.end(panel + BRIDGE);
  }
  const file = path.normalize(path.join(APP, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname)));
  if (!file.startsWith(APP)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    if (file.endsWith('index.html')) data = Buffer.from(data.toString('utf8').replace('<script src="merge.js">', '<script src="/__chrome-stub.js"></script>\n  <script src="merge.js">'));
    res.writeHead(200, { ...CORS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`extension harness on ${SELF}/ (serving ${APP})`));
