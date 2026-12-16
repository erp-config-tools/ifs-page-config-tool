#!/usr/bin/env node
// Builds the Chrome Web Store / Edge Add-ons upload zip. No dependencies:  node build-store.js
//   1. runs sync.js (fresh app/ from ../PageConfigRebase/public + src/auth.js)
//   2. copies only the files the extension needs at runtime into dist/store/
//   3. removes "key" from manifest.json (the stores refuse it; they sign the extension with their own key)
//   4. writes dist/PageConfigRebase-<version>.zip with manifest.json at the root of the zip
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');
const ROOT = __dirname, DIST = path.join(ROOT, 'dist'), OUT = path.join(DIST, 'store');
const RUNTIME = ['manifest.json', 'background.js', 'app', 'content', 'icons'];

execFileSync(process.execPath, [path.join(ROOT, 'sync.js')], { stdio: 'inherit' });
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const f of RUNTIME) fs.cpSync(path.join(ROOT, f), path.join(OUT, f), { recursive: true });
fs.rmSync(path.join(OUT, 'app', 'GENERATED.txt'), { force: true });

const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
delete manifest.key;
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// every file under dist/store, '/'-separated, sorted (stable zip)
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else files.push(path.relative(OUT, p).split(path.sep).join('/'));
  }
})(OUT);
for (const f of files) if (/\.pem$|(^|\/)\./.test(f)) throw new Error('refusing to package ' + f);

// minimal zip writer (deflate), enough for the stores
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = b => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const local = [], central = []; let offset = 0;
const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;           // fixed date: same input -> same zip
for (const name of files) {
  const data = fs.readFileSync(path.join(OUT, name)), comp = zlib.deflateRawSync(data, { level: 9 }), n = Buffer.from(name, 'utf8');
  const crc = crc32(data);
  const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
  h.writeUInt16LE(DOS_TIME, 10); h.writeUInt16LE(DOS_DATE, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22);
  h.writeUInt16LE(n.length, 26); h.writeUInt16LE(0, 28);
  const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
  c.writeUInt16LE(DOS_TIME, 12); c.writeUInt16LE(DOS_DATE, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24);
  c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
  local.push(h, n, comp); central.push(c, n); offset += h.length + n.length + comp.length;
}
const cd = Buffer.concat(central), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
const zipPath = path.join(DIST, `PageConfigRebase-${manifest.version}.zip`);
fs.writeFileSync(zipPath, Buffer.concat([...local, cd, end]));
console.log(`${files.length} files -> ${path.relative(ROOT, zipPath)} (manifest "key" removed). Upload this zip to the store.`);
