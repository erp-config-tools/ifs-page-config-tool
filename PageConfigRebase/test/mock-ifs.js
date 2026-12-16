#!/usr/bin/env node
// Mock IFS Cloud for testing the app without touching a real environment.
//   node test/mock-ifs.js [--port 8099] [--report ok|missing|outdated|noselect]
// Serves OIDC discovery, a PKCE-checking authorize/token endpoint, SqlQuickReports,
// QuickReports (computed like the real SQL) and projection $metadata, from fixtures/pages.json.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const PORT = +arg('port', 8099);
let REPORT_MODE = arg('report', 'ok');
const ORIGIN = `http://localhost:${PORT}`;
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'pages.json'), 'utf8'));
const goodSql = () => fs.readFileSync(path.join(__dirname, '..', 'public', 'report.sql'), 'utf8');
const sha1 = s => s == null ? null : crypto.createHash('sha1').update(s, 'utf8').digest('hex').toUpperCase();
const b64url = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const codes = new Map(), tokens = new Set();

function jwt(claims) { return b64url(JSON.stringify({ alg: 'none' })) + '.' + b64url(JSON.stringify(claims)) + '.'; }
function issue() {
  const access = 'mock-' + crypto.randomBytes(12).toString('hex'); tokens.add(access);
  return { access_token: access, refresh_token: 'r-' + crypto.randomBytes(12).toString('hex'), expires_in: 300, token_type: 'Bearer',
    id_token: jwt({ preferred_username: 'MOCKUSER', iss: ORIGIN + '/auth/realms/mock' }) };
}

// rows computed like PAGECONFIG_REBASE_HEALTH
function reportRows(modelLike, onlyIssues) {
  const like = (v, p) => new RegExp('^' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$').test(v);
  const rows = [];
  for (const m of data.models) {
    if (!like(m.model_id, modelLike || '%')) continue;
    for (const it of m.items) {
      const pu = it.published, dr = it.draft, bl = it.core;
      const blHash = sha1(bl), drB = dr && sha1(dr.based_on), puB = pu && sha1(pu.based_on);
      const iss = [], hasBase = !!((dr || pu).based_on || '').length;
      if (!bl && hasBase) iss.push('CORE_REMOVED');
      if (bl && (drB || puB || '#') !== blHash) iss.push('BEHIND');
      if (dr && pu && (puB || '#') !== (drB || '#')) iss.push('PUBLISHED_BEHIND');
      if (dr && dr.visibility === 'Draft' && pu) iss.push('PARTLY');
      if (dr && !pu && dr.visibility !== 'Reverted') iss.push('NOT_PUBLISHED');
      if (bl && !hasBase && (!dr || dr.visibility !== 'Reverted')) iss.push('NO_BASED_ON');
      const row = {
        MODEL_ID: m.model_id, PAGE_NAME: m.name, PROFILED: m.profiled, PAGE_TYPE: m.page_type || 'Standard', SCOPE_ID: it.scope_id, DATA_ID: it.data_id, ARTIFACT: it.artifact,
        PUBLISH_STATUS: !dr ? 'Published' : !pu ? 'Draft' : dr.visibility === 'Public' ? 'Published' : 'Partly',
        BASELINE_STATUS: !bl && !hasBase ? 'ConfigAdded' : !bl ? 'NoBaseline' : ((drB || puB) === blHash && (!pu || !dr || puB === drB)) ? 'UpToDate' : 'Behind',
        ISSUE: iss.join(',') || null, DRAFT_VISIBILITY: dr ? dr.visibility : null, VALIDATION_INFO: null, BASELINE_LAYER: bl ? (it.baseline_layer || 1) : null,
        BASELINE_HASH: blHash, DRAFT_BASED_ON_HASH: drB, PUBLISHED_BASED_ON_HASH: puB,
        DRAFT_HASH: dr && sha1(dr.content), PUBLISHED_HASH: pu && sha1(pu.content), CORE_HASH: blHash,
        BASELINE_LEN: bl && bl.length, BASE_LEN: dr && dr.based_on.length, DRAFT_LEN: dr && dr.content.length, PUBLISHED_LEN: pu && pu.content.length,
        MODEL_DESCRIPTION: m.description, MODEL_ARTIFACT: m.artifact, MODEL_KIND: m.kind, MODEL_REFERENCE: m.reference, MODEL_VERSION: m.version,
        PUBLISHED_OBJKEY: pu ? pu.objkey : null, PUBLISHED_NAME: pu ? it.name : null, PUBLISHED_LINE_NO: pu ? it.line_no : null,
        PUBLISHED_VISIBILITY: pu ? pu.visibility : null, PUBLISHED_REFERENCE: null, PUBLISHED_DEPENDENCIES: null,
        BASE_CONTENT: (dr || pu).based_on, BASELINE_CONTENT: bl || null, DRAFT_CONTENT: (dr || pu).content,
        PUBLISHED_CONTENT: pu ? pu.content : null, PUBLISHED_BASE_CONTENT: pu ? pu.based_on : null
      };
      if (onlyIssues && !row.ISSUE) continue;
      rows.push(Object.fromEntries(Object.entries(row).map(([k, v], i) => [`C${i + 1}_${k}`, v])));
    }
  }
  return rows;
}
function metadata(projection) {
  const props = projection === 'SalesRegionsDemoHandling'
    ? ['RegionCode', 'Description', 'Objstate', 'CDummy']                    // Cf_Is_Using missing on purpose
    : ['RegionCode', 'Description', 'Objstate', 'CDummy', 'Cf_Is_Using'];
  return `<?xml version="1.0" encoding="UTF-8"?><edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx"><edmx:DataServices>` +
    `<Schema xmlns="http://docs.oasis-open.org/odata/ns/edm" Namespace="IfsApp.${projection}"><EntityType Name="SalesRegion"><Key><PropertyRef Name="RegionCode"/></Key>` +
    props.map(p => `<Property Name="${p}" Type="Edm.String"/>`).join('') + `</EntityType></Schema></edmx:DataServices></edmx:Edmx>`;
}

const json = (res, s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
http.createServer((req, res) => {
  // test-only CORS, so the extension harness page (a normal page, unlike the real extension) can call the mock directly
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, X-Mock-Json');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const u = new URL(req.url, ORIGIN);
  let body = ''; req.on('data', c => body += c); req.on('end', () => {
    const p = decodeURIComponent(u.pathname);
    if (p === '/mock/report') { REPORT_MODE = u.searchParams.get('mode') || 'ok'; return json(res, 200, { mode: REPORT_MODE }); }
    const fx = /^\/mock\/fixture\/([A-Za-z0-9_.-]+)$/.exec(p);              // any fixture file, for upload tests
    if (fx) {
      const f = path.join(__dirname, 'fixtures', fx[1]);
      if (!fs.existsSync(f)) return json(res, 404, { error: 'no such fixture' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end(fs.readFileSync(f));
    }
    if (p === '/mock/export/SalesRegions') {   // the real IFS export of SalesRegions (fixture), for upload tests
      res.writeHead(200, { 'Content-Type': 'application/xml', 'Access-Control-Allow-Origin': '*' });
      return res.end(fs.readFileSync(path.join(__dirname, 'fixtures', 'SalesRegions_ifs_export.xml')));
    }
    // any other test page: an export built like IFS writes it (published rows only), for upload/download tests
    const ex = /^\/mock\/export\/([A-Za-z0-9_]+)$/.exec(p);
    if (ex) {
      const m = data.models.find(x => x.name === ex[1]);
      if (!m) return json(res, 404, { error: 'no such page' });
      const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const tag = (t, v, ind) => `${ind}<${t}${v === null || v === undefined || v === '' ? '/>' : `>${esc(v)}</${t}>`}`;
      const rows = m.items.filter(i => i.published).map(i => ['      <DATA_ROW>', ...[['OBJKEY', i.published.objkey], ['SCOPE_ID', i.scope_id], ['DATA_ID', i.data_id],
        ['ARTIFACT', i.artifact], ['NAME', i.name], ['LINE_NO', i.line_no], ['LAYER_NO', 2], ['VISIBILITY', i.published.visibility], ['REFERENCE', null], ['DEPENDENCIES', null],
        ['CONTENT', i.published.content], ['BASED_ON_CONTENT', i.published.based_on]].map(([t, v]) => tag(t, v, '        ')), '      </DATA_ROW>'].join('\r\n'));
      const xml = ['<?xml version="1.0"?>', '<CUSTOM_OBJECT>', tag('NAME', m.model_id, '  '), tag('TYPE', 'AURENA_PAGE_GROUP', '  '), tag('DESCRIPTION', 'DESCRIPTION value', '  '),
        '  <WEB_PAGE_BUNDLE>', ...[['MODEL_ID', m.model_id], ['DESCRIPTION', m.description], ['ARTIFACT', m.artifact], ['NAME', m.name], ['KIND', m.kind],
          ['REFERENCE', m.reference], ['PROFILED', m.profiled], ['VERSION', m.version]].map(([t, v]) => tag(t, v, '    ')),
        '    <DATA>', ...rows, '    </DATA>', '  </WEB_PAGE_BUNDLE>', '</CUSTOM_OBJECT>', ''].join('\r\n');
      res.writeHead(200, { 'Content-Type': 'application/xml', 'Access-Control-Allow-Origin': '*' });
      return res.end(xml);
    }
    if (p === '/.well-known/openid-configuration') return json(res, 200, { issuer: ORIGIN + '/auth/realms/mock',
      authorization_endpoint: ORIGIN + '/auth/authorize', token_endpoint: ORIGIN + '/auth/token', end_session_endpoint: ORIGIN + '/auth/logout' });
    if (p === '/auth/authorize') {
      const q = u.searchParams;
      if (q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return json(res, 400, { error: 'PKCE S256 required' });
      const code = crypto.randomBytes(8).toString('hex');
      codes.set(code, { challenge: q.get('code_challenge'), client: q.get('client_id'), redirect: q.get('redirect_uri') });
      const location = `${q.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(q.get('state'))}`;
      if (req.headers['x-mock-json']) return json(res, 200, { location });   // harness stand-in for chrome.identity
      res.writeHead(302, { Location: location }); return res.end();
    }
    if (p === '/auth/logout') { res.writeHead(302, { Location: u.searchParams.get('post_logout_redirect_uri') || '/' }); return res.end(); }
    if (p === '/auth/token' && req.method === 'POST') {
      const f = new URLSearchParams(body);
      if (f.get('grant_type') === 'authorization_code') {
        const c = codes.get(f.get('code')); codes.delete(f.get('code'));
        if (!c) return json(res, 400, { error: 'invalid_grant', error_description: 'unknown code' });
        const ok = b64url(crypto.createHash('sha256').update(f.get('code_verifier') || '').digest()) === c.challenge;
        if (!ok || c.redirect !== f.get('redirect_uri') || c.client !== f.get('client_id'))
          return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' });
        return json(res, 200, issue());
      }
      if (f.get('grant_type') === 'refresh_token') return json(res, 200, issue());
      return json(res, 400, { error: 'unsupported_grant_type' });
    }
    if (p.startsWith('/main/ifsapplications/projection/v1/')) {
      const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (!tokens.has(auth)) return json(res, 401, { error: { message: 'Unauthorized' } });
      const rel = p.slice('/main/ifsapplications/projection/v1/'.length);
      if (rel === 'SqlQuickReports.svc/QuickReportSet') {
        if (REPORT_MODE === 'missing') return json(res, 200, { value: [] });
        const sql = REPORT_MODE === 'outdated' ? goodSql().replace(/,\s*pu\.based_on_content\s+AS published_base_content/i, '') : goodSql();
        return json(res, 200, { value: [{ QuickReportId: 413310, Description: 'PAGECONFIG_REBASE_HEALTH', SqlExpression: sql }] });
      }
      const m = /^QuickReports\.svc\/QuickReport_413310\(MODEL_ID='((?:[^']|'')*)',SCOPE_ID='[^']*',DATA_ID='[^']*',ONLY_ISSUES='([YN])'\)$/.exec(rel);
      if (m) {
        let rows = reportRows(m[1].replace(/''/g, "'"), m[2] === 'Y');
        const top = u.searchParams.get('$top'), sel = u.searchParams.get('$select');
        // /mock/report?mode=noselect: behave like an IFS that does not accept $select on quick reports
        if (sel && REPORT_MODE === 'noselect') return json(res, 400, { error: { message: 'mock: $select not supported' } });
        if (top) rows = rows.slice(0, +top);
        if (sel) { const keep = new Set(sel.split(',')); rows = rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => keep.has(k)))); }
        return json(res, 200, { value: rows });
      }
      const md = /^([A-Za-z0-9_]+)\.svc\/\$metadata$/.exec(rel);
      if (md) { res.writeHead(200, { 'Content-Type': 'application/xml' }); return res.end(metadata(md[1])); }
      return json(res, 404, { error: { message: 'mock: unknown ' + rel } });
    }
    json(res, 404, { error: 'not found' });
  });
}).listen(PORT, '127.0.0.1', () => console.log(`mock IFS on ${ORIGIN} (report: ${REPORT_MODE})`));
