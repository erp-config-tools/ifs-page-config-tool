#!/usr/bin/env node
// Tests for element order (moves) and overrides in merge.js.  node test/merge-moves.test.js
'use strict';
const assert = require('assert');
const M = require('../public/merge.js');
const f = name => ({ elementType: 'field', field: { name } });
const doc = (...names) => JSON.stringify({ content: names.map(n => typeof n === 'string' ? f(n) : n) });
const order = text => JSON.parse(text).content.map(e => e.field ? e.field.name : e[e.elementType]);
const kinds = r => r.changes.map(c => c.kind);
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };

test('core moved a field, config did not reorder: core order applied, config-only field stays by its neighbour', () => {
  const base = doc('A', 'B', 'C', 'D'), core = doc('C', 'A', 'B', 'D'), cfg = doc('A', 'B', 'X', 'C', 'D');
  const r = M.rebase(base, core, cfg);
  assert.deepStrictEqual(kinds(r), ['core-moved']);
  assert.deepStrictEqual(r.changes[0].moved, ['field:C']);
  assert.deepStrictEqual(order(r.content), ['C', 'A', 'B', 'X', 'D']);
});

test('config moved a field, core changed something else in the list: config order kept and listed', () => {
  const base = doc('A', 'B', 'C'), core = doc('A', 'B', 'C', 'N'), cfg = doc('C', 'A', 'B');
  const r = M.rebase(base, core, cfg);
  assert.deepStrictEqual(kinds(r).sort(), ['config-moved', 'core-added']);
  assert.deepStrictEqual(order(r.content), ['C', 'N', 'A', 'B']);      // a core-added field follows its core neighbour (C)
});

test('both moved differently: decision, default keeps config order, Take core applies core order', () => {
  const base = doc('A', 'B', 'C'), core = doc('B', 'A', 'C'), cfg = doc('A', 'C', 'B');
  const r = M.rebase(base, core, cfg);
  const c = r.changes.find(x => x.kind === 'conflict-moved');
  assert.ok(c && !c.auto);
  assert.deepStrictEqual(order(r.content), ['A', 'C', 'B']);
  const r2 = M.rebase(base, core, cfg, { [c.id]: 'core' });
  assert.deepStrictEqual(order(r2.content), ['B', 'A', 'C']);
});

test('both made the same move: nothing to report', () => {
  const base = doc('A', 'B', 'C'), core = doc('B', 'A', 'C'), cfg = doc('B', 'A', 'C');
  assert.deepStrictEqual(kinds(M.rebase(base, core, cfg)), []);
});

test('core moved one field and added another: both applied', () => {
  const base = doc('A', 'B', 'C'), core = doc('B', 'C', 'A', 'N'), cfg = doc('A', 'B', 'C');
  const r = M.rebase(base, core, cfg);
  assert.deepStrictEqual(kinds(r).sort(), ['core-added', 'core-moved']);
  assert.deepStrictEqual(order(r.content), ['B', 'C', 'A', 'N']);
});

test('core removed a field and moved another: removal and move', () => {
  const base = doc('A', 'B', 'C', 'D'), core = doc('D', 'A', 'C'), cfg = doc('A', 'B', 'C', 'D');
  const r = M.rebase(base, core, cfg);
  assert.deepStrictEqual(kinds(r).sort(), ['core-moved', 'core-removed']);
  assert.deepStrictEqual(order(r.content), ['D', 'A', 'C']);
});

test('overrides: a configuration that only reorders shows as moved', () => {
  const o = M.overrides(doc('A', 'B', 'C'), doc('C', 'A', 'B'));
  assert.deepStrictEqual(o.map(x => x.kind), ['moved']);
  assert.deepStrictEqual(o[0].moved, ['field:C']);
});

test('overrides: hidden, removed, moved and changed together, in that order', () => {
  const base = doc({ elementType: 'field', field: { name: 'A' } }, 'B', 'C', { elementType: 'command', command: 'Go' });
  const cfg = doc({ elementType: 'field', field: { name: 'A', visible: false } }, 'C', { elementType: 'field', field: { name: 'B', maxlength: 5 } });
  assert.deepStrictEqual(M.overrides(base, cfg).map(x => x.kind), ['hidden', 'removed', 'moved', 'replaced']);
});

test('unmatched list (no names, different lengths) is still one decision', () => {
  const s = arr => JSON.stringify({ sort: arr });
  const r = M.rebase(s([{ a: 1, d: 'x' }]), s([{ a: 1, d: 'x' }, { a: 2, d: 'y' }]), s([{ a: 3, d: 'z' }]));
  assert.deepStrictEqual(kinds(r), ['conflict-unmatched']);
});

test('canon ignores key order', () => {
  assert.strictEqual(M.canon({ a: 1, b: 2 }), M.canon({ b: 2, a: 1 }));
});


// command groups as in ShopFloorWorkbench: most named, single-command groups unnamed
const cmd = n => ({ type: 'command', name: n });
const grp = (name, cmds) => Object.assign({ type: 'commandgroup' }, name ? { name } : {}, { commands: cmds, content: cmds.map(cmd) });
const cg = (...g) => JSON.stringify({ name: 'List', commandgroups: g });
test('command groups with unnamed single-command groups match element by element (not the whole list)', () => {
  const core = cg(grp(null, ['OperationDetails']), grp('ClockTime', ['Start', 'Stop']), grp(null, ['ReportToolUsage']), grp(null, ['CPrintSupplyList']));
  const cfg = cg(grp(null, ['OperationDetails']), grp('ClockTime', ['Start', 'Stop']), grp(null, ['ReportToolUsage']),
    grp('CPEGEN_CommandGroup', ['CPEGEN_Report']), { type: 'commandgroup', name: 'BalesGroup', commands: [], content: [grp('Bales Preparation', ['CPEGEN_SetBales'])] });
  const o = M.overrides(core, cfg);
  assert.deepStrictEqual(o.map(x => x.kind + ' ' + x.path), ['removed $.commandgroups[commandgroup:CPrintSupplyList]']);
  // core adds a command to ClockTime and a new unnamed group; config untouched there -> automatic, element level
  const core2 = cg(grp(null, ['OperationDetails']), grp('ClockTime', ['Start', 'Pause', 'Stop']), grp(null, ['ReportToolUsage']), grp(null, ['CPrintSupplyList']), grp(null, ['NewCore']));
  const r = M.rebase(core, core2, cfg);
  assert.ok(r.changes.every(c => c.auto), 'no decisions: ' + r.changes.map(c => c.kind + ' ' + c.path).join(', '));
  assert.ok(r.changes.some(c => c.kind === 'core-added' && c.path === '$.commandgroups[commandgroup:NewCore]'));
  assert.ok(r.changes.some(c => c.path === '$.commandgroups[commandgroup:ClockTime].commands["Pause"]'));
});
test('an unnamed element without commands in a named list gets a content key', () => {
  const base = JSON.stringify({ c: [{ name: 'A', x: 1 }, { k: 1, j: 2 }] }), cfg = JSON.stringify({ c: [{ name: 'A', x: 1 }, { k: 1, j: 2 }, { name: 'B' }] });
  assert.deepStrictEqual(M.overrides(base, cfg).map(x => x.kind), []);     // only an addition
  assert.deepStrictEqual(M.overrides(cfg, base).map(x => x.kind), ['removed']);
});

// restore: put back only the chosen overrides
test('restore puts back only the chosen overrides, the rest stays as configured', () => {
  const base = doc({ elementType: 'field', field: { name: 'A' } }, 'B', 'C', { elementType: 'command', command: 'Go' });
  const cfg = doc({ elementType: 'field', field: { name: 'A', visible: false } }, 'C', { elementType: 'field', field: { name: 'B', maxlength: 5 } }, 'X');
  const o = M.overrides(base, cfg), id = k => o.find(x => x.kind === k).id;
  const fields = text => JSON.parse(text).content.map(e => e.field ? e.field.name + (e.field.visible === false ? '(hidden)' : '') + (e.field.maxlength ? '(' + e.field.maxlength + ')' : '') : e[e.elementType]);
  assert.deepStrictEqual(fields(M.restore(base, cfg, [id('hidden')])), ['A', 'C', 'B(5)', 'X']);
  assert.deepStrictEqual(fields(M.restore(base, cfg, [id('removed')])).includes('Go'), true);
  assert.deepStrictEqual(fields(M.restore(base, cfg, [id('replaced')])), ['A(hidden)', 'C', 'B', 'X']);
  assert.deepStrictEqual(fields(M.restore(base, cfg, [id('moved')])), ['A(hidden)', 'B(5)', 'X', 'C']);   // X followed B, so it moves with B
  // everything restored: only the configuration's own addition (X) is left on top of the base
  const all = M.restore(base, cfg, o.map(x => x.id));
  assert.deepStrictEqual(M.overrides(base, all), []);
  assert.ok(fields(all).includes('X'));
  // nothing chosen: the configuration text is returned unchanged
  assert.strictEqual(M.restore(base, cfg, []), cfg);
});

test('a translated text copied by the configuration with the same words is "sametext", a real rename is "replaced"', () => {
  const core = '[#[translatesys:Data Field:P.list.L.field.A:A:WEB:Backflush]#]';
  const same = '[#[translatesys:Data Field:[production].P.list.L.field.A:A:CONFIGCLIENT:Backflush]#]';
  const other = '[#[translatesys:Data Field:[production].P.list.L.field.A:A:CONFIGCLIENT:Back flush]#]';
  const d = (lbl, msg) => JSON.stringify({ content: [{ elementType: 'field', field: { name: 'A', label: lbl, msg } }] });
  const o = M.overrides(d(core, core), d(same, other.replace('Back flush', 'Other')));
  assert.deepStrictEqual(o.map(x => x.kind + ' ' + x.path.split('.').pop()), ['replaced msg', 'sametext label']);
  assert.strictEqual(JSON.parse(M.restore(d(core, core), d(same, core), [o.find(x => x.kind === 'sametext').id])).content[0].field.label, core);
});

console.log(`${n} tests passed`);
