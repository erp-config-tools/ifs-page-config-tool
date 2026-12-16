// =====================================================================================
// merge.js - 3-way rebase of an IFS Aurena page configuration artifact.
// Shared by the browser app and the CLI (cli/pageconfig-rebase.js).
//
//   rebase(oldBaseText, newBaseText, configText, decisions) -> {
//      content,        // merged configuration JSON text (compact, @[DIFF]PACKED rebuilt)
//      changes: [ {id, kind, path, base, core, config, result, auto, choice} ]
//   }
//
// kind:
//   core-added        element/key added by core                      (auto)
//   core-removed      element/key removed by core, config untouched  (auto)
//   core-updated      value changed by core, config untouched        (auto)
//   conflict-value    core and config changed the same value         (decision)
//   conflict-removed-core    core removed it, config changed it      (decision)
//   conflict-removed-config  config removed it, core changed it      (decision)
//   conflict-unmatched       array elements cannot be matched        (decision)
//   core-moved        core changed the order, config did not          (auto: core's order is applied)
//   config-moved      config changed the order, core did not          (auto: config's order is kept; listed so it is visible)
//   conflict-moved    core and config changed the order differently   (decision: keep config order / take core order)
//   move changes carry base/core/config = the order of the elements on each side (labels) and moved = the labels that moved
// decisions: { [change.id]: 'config' | 'core' }   default 'config' (keep configuration)
//
//   overrides(baseText, configText) -> [ {kind: 'hidden'|'removed'|'replaced', path, core, config} ]
//   what a published configuration hides or changes compared with what it is based on
//   restore(baseText, configText, ids) -> configuration text with only the chosen overrides put back
// =====================================================================================
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PageConfigMerge = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const PACK = '@[DIFF]PACKED', PID = '@[DIFF]ID', META = Symbol('packed');
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const clone = v => v === undefined ? v : JSON.parse(JSON.stringify(v));
  // Translation keys of labels added by configuration carry the configuration context, e.g.
  // "Data Field:[production].Page.list…" vs "Data Field:[global].Page.list…". The same label added
  // in two contexts is the same change, so the context is ignored when comparing.
  const ctxFree = s => s.replace(/(\[#\[translatesys:[^:\]]*:)\[[^\]]*\]\./g, '$1');
  const norm = v => Array.isArray(v) ? v.map(norm) : isObj(v)
    ? Object.fromEntries(Object.keys(v).filter(k => k !== '@type' && k !== PACK).sort().map(k => [k, norm(v[k])]))
    : typeof v === 'string' ? ctxFree(v) : v;
  const eq = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

  // ---- identity of array elements ----
  function identity(e) {
    if (e === null || typeof e !== 'object') return 'v:' + JSON.stringify(e);
    if (Array.isArray(e)) return null;
    const t = e.elementType;
    if (t && e[t] !== undefined) {
      const inner = e[t];
      if (typeof inner === 'string') return t + ':' + inner;
      if (isObj(inner) && (inner.name || inner.id)) return t + ':' + (inner.name || inner.id);
    }
    if (e.id !== undefined) return 'id:' + e.id;
    if (e.name !== undefined) return 'n:' + (e.type || '') + ':' + e.name;
    // unnamed command groups (IFS often leaves single-command groups unnamed): known by their first command
    if (Array.isArray(e.commands) && typeof e.commands[0] === 'string') return 'g:' + (e.type || '') + ':' + e.commands[0];
    const ks = Object.keys(e).filter(k => k !== '@type');
    if (ks.length === 1) return 'k:' + ks[0];
    return null;
  }
  // short stable hash, for items that have no name at all
  const hash = s => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36).slice(0, 5); };
  // Identities for every element of an array. A name that occurs more than once (core lists can
  // show the same field twice) gets its occurrence number: field:X, field:X#2, field:X#3 ...
  // so the n-th occurrence on one side is matched with the n-th occurrence on the other.
  const occurrences = arr => {
    const seen = {};
    return arr.map(e => { const id = identity(e); if (id === null) return null; seen[id] = (seen[id] || 0) + 1; return seen[id] > 1 ? `${id}#${seen[id]}` : id; });
  };
  // Every element needs a key to match lists element by element. Elements without a name get a key from
  // their content ("x:<type>~<hash>"), so one unnamed element no longer makes the whole list unmatchable;
  // a changed unnamed element then shows as removed + added. Lists where no element has a name stay unmatched.
  const keyed = arr => {
    const ids = occurrences(arr);
    if (ids.every(x => x !== null)) return ids;
    if (!ids.some(x => x !== null)) return null;
    const seen = {};
    return ids.map((id, i) => {
      if (id !== null) return id;
      const e = arr[i], k = 'x:' + ((e && typeof e === 'object' && !Array.isArray(e) && e.type) || 'element') + '~' + hash(JSON.stringify(norm(e)));
      seen[k] = (seen[k] || 0) + 1; return seen[k] > 1 ? `${k}#${seen[k]}` : k;
    });
  };
  // readable label of an identity, for paths shown to users
  const label = id => id.replace(/^(v|k|n|id|g|x):/, '').replace(/^:/, '');

  // ---- @[DIFF]PACKED handling ----
  const setMeta = (el, sub) => Object.defineProperty(el, META, { value: sub, writable: true, configurable: true, enumerable: false });
  function attach(node, pk) {
    if (!pk || !isObj(pk)) return;
    if (Array.isArray(node)) {
      for (const [i, sub] of Object.entries(pk)) {
        const el = node[+i];
        if (el && typeof el === 'object') { setMeta(el, sub); attachInner(el, sub); }
      }
    } else if (isObj(node)) attachInner(node, pk);
  }
  function attachInner(node, pk) { for (const [k, sub] of Object.entries(pk)) if (k !== PID && node[k] !== undefined) attach(node[k], sub); }
  function build(node) {
    if (Array.isArray(node)) {
      const out = {};
      node.forEach((el, i) => { const b = buildElem(el); if (b) out[i] = b; });
      return Object.keys(out).length ? out : undefined;
    }
    if (isObj(node)) {
      const out = {};
      for (const [k, v] of Object.entries(node)) { if (k === PACK) continue; const b = build(v); if (b) out[k] = b; }
      return Object.keys(out).length ? out : undefined;
    }
  }
  function buildElem(el) {
    if (!el || typeof el !== 'object') return undefined;
    const inner = build(el) || {};
    const own = el[META] && el[META][PID];
    if (own) inner[PID] = own;
    return Object.keys(inner).length ? inner : undefined;
  }
  const carry = (from, to) => { if (from && to && typeof to === 'object' && from[META]) setMeta(to, from[META]); return to; };

  // ---- element order ----
  const sameSeq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  // elements that moved between two orders: everything outside their longest common subsequence
  function movedBetween(a, b) {
    const n = a.length, m = b.length, L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const keep = new Set();
    for (let i = 0, j = 0; i < n && j < m;) { if (a[i] === b[j]) { keep.add(a[i]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++; }
    return a.filter(x => !keep.has(x));
  }

  // ---- merge ----
  // opts.only: a Set of change ids - automatic changes are then applied only when their id is in it
  // (used by restore(): put back only the overrides the user chose)
  function rebase(oldBaseText, newBaseText, configText, decisions, opts) {
    decisions = decisions || {};
    const only = opts && opts.only;
    const applies = c => !only || only.has(c.id);
    const changes = [];
    const note = (kind, path, base, core, config, auto, moved) => {
      const c = { id: kind + '|' + path, kind, path, base: clone(base), core: clone(core), config: clone(config), auto };
      if (moved) c.moved = moved;
      c.choice = auto ? null : (decisions[c.id] || 'config');
      changes.push(c);
      return c;
    };
    const take = c => c.choice === 'core';

    function merge(base, theirs, ours, path) {
      if (eq(theirs, base)) return ours;
      if (eq(ours, theirs)) return ours;
      if (Array.isArray(ours) && Array.isArray(theirs) && Array.isArray(base)) return mergeArr(base, theirs, ours, path);
      if (isObj(ours) && isObj(theirs) && isObj(base)) return mergeObj(base, theirs, ours, path);
      if (isObj(ours) && isObj(theirs) && base === undefined) return mergeObj({}, theirs, ours, path);
      if (eq(ours, base)) { const c = note('core-updated', path, base, theirs, ours, true); return applies(c) ? carry(ours, clone(theirs)) : ours; }
      const c = note('conflict-value', path, base, theirs, ours, false);
      return take(c) ? carry(ours, clone(theirs)) : ours;
    }
    function mergeObj(base, theirs, ours, path) {
      const out = {};
      const keys = [...Object.keys(ours).filter(k => k !== PACK), ...Object.keys(theirs).filter(k => !(k in ours) && k !== PACK)];
      for (const k of keys) {
        const b = base[k], t = theirs[k], o = ours[k], p = path + '.' + k;
        const inB = k in base, inT = k in theirs, inO = k in ours;
        if (inO && inT) out[k] = merge(b, t, o, p);
        else if (inO && !inT) {
          if (!inB) out[k] = o;
          else if (eq(o, b)) { if (!applies(note('core-removed', p, b, undefined, o, true))) out[k] = o; }
          else { const c = note('conflict-removed-core', p, b, undefined, o, false); if (!take(c)) out[k] = o; }
        } else if (!inO && inT) {
          if (!inB) { if (applies(note('core-added', p, undefined, t, undefined, true))) out[k] = clone(t); }
          else if (!eq(t, b)) { const c = note('conflict-removed-config', p, b, t, undefined, false); if (take(c)) out[k] = clone(t); }
        }
      }
      return carry(ours, out);
    }
    function mergeArr(base, theirs, ours, path) {
      const kb = keyed(base), kt = keyed(theirs), ko = keyed(ours);
      if (!kb || !kt || !ko) {
        if (base.length === theirs.length && theirs.length === ours.length)
          return carry(ours, ours.map((o, i) => merge(base[i], theirs[i], o, `${path}[${i}]`)));
        const c = note('conflict-unmatched', path, base, theirs, ours, false);
        return take(c) ? carry(ours, clone(theirs)) : ours;
      }
      const B = new Map(kb.map((k, i) => [k, base[i]])), T = new Map(kt.map((k, i) => [k, theirs[i]]));
      const result = [];
      ours.forEach((o, i) => {
        const id = ko[i], p = `${path}[${label(id)}]`;
        if (T.has(id)) result.push([id, carry(o, merge(B.get(id), T.get(id), o, p))]);
        else if (B.has(id)) {
          if (eq(o, B.get(id))) { if (!applies(note('core-removed', p, B.get(id), undefined, o, true))) result.push([id, o]); }
          else { const c = note('conflict-removed-core', p, B.get(id), undefined, o, false); if (!take(c)) result.push([id, o]); }
        } else result.push([id, o]);
      });
      const present = new Set(result.map(r => r[0]));
      kt.forEach((id, i) => {
        if (present.has(id)) return;
        const p = `${path}[${label(id)}]`;
        if (B.has(id)) {
          if (ko.includes(id)) return;                               // handled above (kept or dropped)
          if (eq(T.get(id), B.get(id))) return;                      // config removed it, core untouched
          const c = note('conflict-removed-config', p, B.get(id), T.get(id), undefined, false);
          if (!take(c)) return;
        } else if (!applies(note('core-added', p, undefined, theirs[i], undefined, true))) return;
        let pos = 0;
        for (let j = i - 1; j >= 0; j--) { const at = result.findIndex(r => r[0] === kt[j]); if (at >= 0) { pos = at + 1; break; } }
        result.splice(pos, 0, [id, clone(theirs[i])]);
      });
      // order: elements on all three sides keep the configuration's order unless core moved them
      const inRes = new Set(result.map(r => r[0]));
      const common = kb.filter(id => kt.includes(id) && ko.includes(id) && inRes.has(id));
      const seqB = common, seqT = kt.filter(id => common.includes(id)), seqO = ko.filter(id => common.includes(id));
      const coreMoved = !sameSeq(seqB, seqT), cfgMoved = !sameSeq(seqB, seqO);
      const L = a => a.map(label);
      const moveNote = (kind, auto, a, b) => note(kind, path, L(seqB), L(seqT), L(seqO), auto, L(movedBetween(a, b)));
      let applyCore = false;
      if (coreMoved && !cfgMoved) applyCore = applies(moveNote('core-moved', true, seqB, seqT));
      else if (cfgMoved && !coreMoved) moveNote('config-moved', true, seqB, seqO);
      else if (coreMoved && cfgMoved && !sameSeq(seqT, seqO)) {
        const c = moveNote('conflict-moved', false, seqO, seqT);
        applyCore = take(c);
      }
      if (applyCore) {
        // common elements in core's order; every other element (added by config or core) stays right after
        // the element it followed before, so it moves together with its neighbour
        const byId = new Map(result.map(r => [r[0], r]));
        const out = seqT.map(id => byId.get(id));
        result.forEach((r, i) => {
          if (common.includes(r[0])) return;
          const anchor = i > 0 ? result[i - 1][0] : null;
          const at = anchor === null ? -1 : out.findIndex(x => x[0] === anchor);
          out.splice(at + 1, 0, r);
        });
        result.length = 0; result.push(...out);
      }
      return carry(ours, result.map(r => r[1]));
    }

    const ours = JSON.parse(configText), base = JSON.parse(oldBaseText), theirs = JSON.parse(newBaseText);
    attach(ours, ours[PACK]);
    const merged = merge(base, theirs, ours, '$');
    const result = Object.assign({}, merged); delete result[PACK];
    const pk = build(result); if (pk) result[PACK] = pk;
    const content = JSON.stringify(result);
    JSON.parse(content);
    changes.forEach(c => { c.result = c.auto ? (c.kind === 'core-removed' ? undefined : c.kind === 'config-moved' ? c.config : c.core) : (c.choice === 'core' ? c.core : c.config); });
    return { content, changes };
  }

  // Elements of the top-level "content" array, for the layout view.
  function layoutItems(text) {
    try {
      const j = typeof text === 'string' ? JSON.parse(text) : text;
      if (!j || !Array.isArray(j.content)) return null;
      const ids = occurrences(j.content);
      return j.content.map((e, i) => {
        const id = ids[i];
        const t = e && e.elementType, inner = t && isObj(e[t]) ? e[t] : (isObj(e) ? e : {});
        const raw = inner.label || '';
        const m = /:WEB:([^\]]*)\]#\]$|:CONFIGCLIENT:([^\]]*)\]#\]$/.exec(raw);
        return { id: id || JSON.stringify(e).slice(0, 40), name: inner.name || (typeof e[t] === 'string' ? e[t] : id),
                 type: inner.control || t || '', label: m ? (m[1] || m[2]) : raw, attribute: inner.attribute, entity: inner.entity };
      });
    } catch (e) { return null; }
  }

  // Where a configuration overrides what it is based on (core/cust, or global for other contexts).
  //   overrides(baseText, configText) -> [ {kind, path, core, config} ]
  //   kind: hidden   - the configuration sets "visible": false on something the base shows
  //         removed  - the base has an element (field, command, group...) the configuration does not
  //         moved    - the configuration shows elements in a different order (moved = the elements that moved)
  //         replaced - the configuration has a different value than the base
  //         sametext - a translated text (label, title, msg, ...) the configuration has its own copy of, with the same
  //                    display text: it no longer follows the base's translations or later renames
  // Elements only the configuration adds are not overrides and are not listed.
  // Works by rebasing the configuration onto the base as if the configuration were the old base:
  // every resulting change is a place where the base and the configuration differ.
  // "[#[translatesys:Data Field:Page.list.X:X:WEB:Backflush]#]" -> "Backflush"
  const shownText = v => { const r = typeof v === 'string' && /^\[#\[translatesys:.*:([^:\]]*)\]#\]$/.exec(v); return r ? r[1] : null; };
  const sameText = (a, b) => { const x = shownText(a), y = shownText(b); return x !== null && y !== null && x === y; };
  function overrides(baseText, configText) {
    const out = [];
    for (const c of rebase(configText, baseText, configText).changes) {
      const isVisible = /\.visible$/.test(c.path), elem = /\]$/.test(c.path);
      if (c.kind === 'core-moved') { out.push({ id: c.id, kind: 'moved', path: c.path, core: c.core, config: c.config, moved: c.moved }); continue; }
      if (c.kind === 'core-removed') {                                   // only the configuration has it
        if (isVisible && c.config === false) out.push({ id: c.id, kind: 'hidden', path: c.path, core: undefined, config: false });
        else if (!elem) out.push({ id: c.id, kind: 'replaced', path: c.path, core: undefined, config: c.config });   // a setting the base leaves at its default
        // a whole element only the configuration has is an addition, not an override
      } else if (c.kind === 'core-added') {                              // only the base has it
        out.push({ id: c.id, kind: elem ? 'removed' : 'replaced', path: c.path, core: c.core, config: undefined });
      } else if (isVisible && c.config === false && c.core !== false) {
        out.push({ id: c.id, kind: 'hidden', path: c.path, core: c.core, config: false });
      } else if (sameText(c.core, c.config)) {
        out.push({ id: c.id, kind: 'sametext', path: c.path, core: c.core, config: c.config });
      } else out.push({ id: c.id, kind: 'replaced', path: c.path, core: c.core, config: c.config });
    }
    const order = { hidden: 0, removed: 1, moved: 2, replaced: 3, sametext: 4 };
    return out.sort((a, b) => order[a.kind] - order[b.kind]);
  }

  // Put chosen overrides back to the base's version (core/cust, or global for other contexts).
  //   restore(baseText, configText, ids) -> configuration JSON text; ids = override ids from overrides()
  // Everything not chosen stays exactly as the configuration has it.
  function restore(baseText, configText, ids) {
    if (!ids || !ids.length) return configText;
    return rebase(configText, baseText, configText, {}, { only: new Set(ids) }).content;
  }

  // canonical text of a value (key order and translation context ignored), for comparing list items by content
  const canon = v => JSON.stringify(norm(v));
  return { rebase, overrides, restore, layoutItems, identity, occurrences, eq, canon };
});
