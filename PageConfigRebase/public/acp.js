// =====================================================================================
// acp.js - read an IFS App Configuration Package export (.zip) in the browser, no libraries.
//   Acp.isZip(arrayBuffer)                 -> true for a zip file
//   Acp.findLayout(arrayBuffer, modelId)   -> { hit: { entry, model, text } | null, pages: [modelIds], isPackage }
// A package export contains a package list (<APPLICATION_CONFIGURATION> with ITEMS_ROW: NAME, TYPE, FILENAME)
// and the item files (e.g. Items/AurenaPageGroup-ClientMetadata.client.SalesRegions.xml). Page configuration
// items have TYPE AURENA_PAGE_GROUP and the same <CUSTOM_OBJECT> layout XML as a single page export.
// =====================================================================================
const Acp = (() => {
  'use strict';
  const isZip = buf => { const u = new Uint8Array(buf, 0, Math.min(4, buf.byteLength)); return u[0] === 0x50 && u[1] === 0x4b && u[2] === 3 && u[3] === 4; };
  const unesc = s => s.replace(/&(quot|apos|lt|gt|amp|#(\d+)|#x([0-9a-fA-F]+));/g, (m, n, d, h) =>
    d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ({ quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' })[n]);

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack zip files. Upload the layout XML from inside the package instead.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // minimal zip reader: central directory -> local headers; stored (0) and deflate (8)
  function readZip(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('The file is not a valid zip file.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = [];
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('The zip file is damaged (bad directory).');
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
      const name = new TextDecoder('utf-8').decode(u8.subarray(p + 46, p + 46 + nlen)).replace(/\\/g, '/');
      if (!name.endsWith('/')) entries.push({ name, method, csize, lho });
      p += 46 + nlen + xlen + clen;
    }
    async function read(e) {
      if (dv.getUint32(e.lho, true) !== 0x04034b50) throw new Error('The zip file is damaged (bad entry).');
      const start = e.lho + 30 + dv.getUint16(e.lho + 26, true) + dv.getUint16(e.lho + 28, true);
      const data = u8.subarray(start, start + e.csize);
      const bytes = e.method === 0 ? data : e.method === 8 ? await inflateRaw(data) : null;
      if (!bytes) throw new Error(`Unsupported compression in the zip file (${e.name}).`);
      return new TextDecoder('utf-8').decode(bytes);
    }
    return { entries, read };
  }

  async function findLayout(buf, modelId) {
    const z = readZip(buf);
    const xmls = z.entries.filter(e => /\.xml$/i.test(e.name));
    const cache = new Map();
    const text = async e => { if (!cache.has(e.name)) cache.set(e.name, await z.read(e)); return cache.get(e.name); };

    // 1. the package list names the page configuration item files
    const listed = [];
    for (const e of xmls) {
      const t = await text(e);
      if (!/<APPLICATION_CONFIGURATION[\s>]/.test(t)) continue;
      for (const row of t.match(/<ITEMS_ROW>[\s\S]*?<\/ITEMS_ROW>/g) || []) {
        const tag = n => { const m = new RegExp(`<${n}>([^<]*)</${n}>`).exec(row); return m ? unesc(m[1]) : ''; };
        if (tag('TYPE') === 'AURENA_PAGE_GROUP' && tag('FILENAME')) listed.push(tag('FILENAME'));
      }
    }
    // 2. read those files (or, without a package list, every XML) and pick the one for this page
    const pool = listed.length ? xmls.filter(e => listed.includes(e.name.split('/').pop())) : xmls;
    const pages = [];
    for (const e of pool) {
      const t = await text(e);
      const m = /<WEB_PAGE_BUNDLE>[\s\S]*?<MODEL_ID>([^<]*)<\/MODEL_ID>/.exec(t);
      if (/<CUSTOM_OBJECT[\s>]/.test(t) && m) pages.push({ entry: e.name, model: unesc(m[1]), text: t });
    }
    return { hit: pages.find(x => x.model === modelId) || null, pages: pages.map(x => x.model), isPackage: listed.length > 0 };
  }

  return { isZip, findLayout };
})();
