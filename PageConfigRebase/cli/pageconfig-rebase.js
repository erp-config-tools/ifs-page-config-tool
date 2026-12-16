#!/usr/bin/env node
// CLI version of the rebase, using the same engine as the browser app (../public/merge.js).
// usage: node pageconfig-rebase.js --xml <exported.xml> --report <quickreport.json> --out <rebased.xml>
//        [--take-core <change id>]...   (default for every conflict: keep configuration)
// The report JSON is the OData body of QuickReports.svc/QuickReport_<id>(MODEL_ID=...,ONLY_ISSUES='N').
// Exit: 0 written, no conflicts | 2 written with conflicts (configuration kept) | 1 error.
'use strict';
const fs = require('fs'), crypto = require('crypto'), path = require('path');
const { rebase } = require(path.join(__dirname, '..', 'public', 'merge.js'));

const args = { 'take-core': [] };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i]; if (!a.startsWith('--')) continue;
  const k = a.slice(2), v = process.argv[i + 1];
  if (k === 'take-core') { args[k].push(v); i++; } else if (v === undefined || v.startsWith('--')) args[k] = true; else { args[k] = v; i++; }
}
const die = m => { console.error('ERROR: ' + m); process.exit(1); };
if (!args.xml || !args.report || !args.out) die('usage: --xml <in.xml> --report <report.json> --out <out.xml>');

const sha1 = s => crypto.createHash('sha1').update(s, 'utf8').digest('hex').toUpperCase();
const xmlUnesc = s => s.replace(/&(quot|apos|lt|gt|amp|#(\d+)|#x([0-9a-fA-F]+));/g, (m, n, d, h) =>
  d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ({ quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' })[n]);
const xmlEsc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (row, name) => { const k = Object.keys(row).find(k => k.replace(/^C\d+_/, '') === name); return k ? row[k] : undefined; };

const xml = fs.readFileSync(args.xml, 'utf8');
const rows = JSON.parse(fs.readFileSync(args.report, 'utf8')).value || [];
const decisions = Object.fromEntries(args['take-core'].map(id => [id, 'core']));
let out = xml, conflicts = 0, changed = 0;
for (const m of xml.matchAll(/<DATA_ROW>[\s\S]*?<\/DATA_ROW>/g)) {
  const block = m[0];
  const tag = t => { const r = block.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return r ? xmlUnesc(r[1]) : null; };
  const scope = tag('SCOPE_ID'), dataId = tag('DATA_ID'), label = `${scope} / ${dataId}`;
  const row = rows.find(r => col(r, 'SCOPE_ID') === scope && col(r, 'DATA_ID') === dataId);
  if (!row) { console.log(`- ${label}: not in report, unchanged`); continue; }
  const newBase = col(row, 'BASELINE_CONTENT'), newHash = col(row, 'BASELINE_HASH');
  if (!newBase) { console.log(`- ${label}: CORE_REMOVED (no baseline) - unchanged, review manually`); conflicts++; continue; }
  if (sha1(newBase) !== newHash) die(`${label}: baseline text does not hash to ${newHash}`);
  const config = tag('CONTENT'), oldBase = tag('BASED_ON_CONTENT') || '';
  if (sha1(oldBase) === newHash) { console.log(`- ${label}: already up to date`); continue; }
  if (!oldBase) { console.log(`- ${label}: no BASED_ON_CONTENT, cannot merge - unchanged`); conflicts++; continue; }
  const r = rebase(oldBase, newBase, config, decisions);
  console.log(`- ${label}: rebased ${sha1(oldBase).slice(0, 8)} -> ${newHash.slice(0, 8)}`);
  for (const c of r.changes) console.log(`    ${c.auto ? ' ' : '!'} ${c.kind.padEnd(24)} ${c.path}${c.auto ? '' : '   -> ' + c.choice + '   [id: ' + c.id + ']'}`);
  conflicts += r.changes.filter(c => !c.auto && c.choice === 'config').length; changed++;
  let nb = block.replace(/<CONTENT>[\s\S]*?<\/CONTENT>/, () => `<CONTENT>${xmlEsc(r.content)}</CONTENT>`);
  nb = /<BASED_ON_CONTENT>[\s\S]*?<\/BASED_ON_CONTENT>|<BASED_ON_CONTENT\/>/.test(nb)
    ? nb.replace(/<BASED_ON_CONTENT>[\s\S]*?<\/BASED_ON_CONTENT>|<BASED_ON_CONTENT\/>/, () => `<BASED_ON_CONTENT>${xmlEsc(newBase)}</BASED_ON_CONTENT>`)
    : nb.replace(/<\/CONTENT>/, () => `</CONTENT>\n        <BASED_ON_CONTENT>${xmlEsc(newBase)}</BASED_ON_CONTENT>`);
  const chk = t => xmlUnesc(nb.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))[1]);
  if (sha1(chk('BASED_ON_CONTENT')) !== newHash || chk('CONTENT') !== r.content) die(`${label}: self-check failed`);
  out = out.replace(block, () => nb);
}
fs.writeFileSync(args.out, out, 'utf8');
console.log(`\nWrote ${args.out}: ${changed} rebased, ${conflicts} conflict(s) kept as configuration.`);
process.exit(conflicts ? 2 : 0);
