import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, imports = {}) {
  const mod = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: (n) => imports[n] });
  return mod.exports;
}
const { pickRows, pickAll, count } = load('lib/pick.ts');
const { takesStockOnMove } = load('lib/parts.ts', { './units': load('lib/units.ts') });

const order = ['a', 'b', 'c', 'd', 'e'];
const ids = (s) => [...s].sort();

test('a plain click flips one row', () => {
  assert.deepEqual(ids(pickRows(new Set(), order, null, 'c', false)), ['c']);
  assert.deepEqual(ids(pickRows(new Set(['c']), order, 'c', 'c', false)), []);
  // shift held but nothing clicked yet: just that row
  assert.deepEqual(ids(pickRows(new Set(), order, null, 'd', true)), ['d']);
});

test('shift-click picks the run from the last row clicked, either direction', () => {
  assert.deepEqual(ids(pickRows(new Set(['b']), order, 'b', 'd', true)), ['b', 'c', 'd']);
  assert.deepEqual(ids(pickRows(new Set(['d']), order, 'd', 'a', true)), ['a', 'b', 'c', 'd']);
  // rows picked outside the run stay picked
  assert.deepEqual(ids(pickRows(new Set(['a', 'd']), order, 'd', 'e', true)), ['a', 'd', 'e']);
});

test('shift-click on a picked row unpicks the run', () => {
  assert.deepEqual(ids(pickRows(new Set(order), order, 'b', 'd', true)), ['a', 'e']);
});

test('a last-clicked row the filters now hide falls back to a plain click', () => {
  assert.deepEqual(ids(pickRows(new Set(['x']), order, 'x', 'c', true)), ['c', 'x']);
});

test('pick all shown keeps what is picked elsewhere', () => {
  assert.deepEqual(ids(pickAll(new Set(['x']), ['a', 'b'], true)), ['a', 'b', 'x']);
  assert.deepEqual(ids(pickAll(new Set(['a', 'b', 'x']), ['a', 'b'], false)), ['x']);
});

test('counts read naturally', () => {
  assert.equal(count(1, 'part'), '1 part');
  assert.equal(count(3, 'part'), '3 parts');
  assert.equal(count(0, 'line'), '0 lines');
});

test('only stock parts still on the cut plan take stock when moved to a made status', () => {
  const p = (kind, status) => ({ kind, status });
  // the bulk bar asks first for exactly the moves the server takes stock for
  assert.equal(takesStockOnMove(p('plate', 'have_cam'), 'finished'), true);
  assert.equal(takesStockOnMove(p('tube', 'in_progress'), 'needs_deburring'), true);
  assert.equal(takesStockOnMove(p('plate', 'spares_needed'), 'spares_finished'), true);
  // already made, not a stock part, or not a made status: nothing taken
  assert.equal(takesStockOnMove(p('plate', 'finished'), 'spares_finished'), false);
  assert.equal(takesStockOnMove(p('print', 'not_started'), 'finished'), false);
  assert.equal(takesStockOnMove(p('plate', 'not_started'), 'in_progress'), false);
  assert.equal(takesStockOnMove(p('plate', 'not_started'), 'outsourced'), false);
});

test('bulk status and edits go through the single-part paths, one part at a time', () => {
  const src = fs.readFileSync('app/parts-actions.ts', 'utf8');
  const body = (name) => {
    const i = src.indexOf(`function ${name}(`);
    assert.ok(i >= 0, `${name} exists`);
    return src.slice(i, src.indexOf('\n}\n', i));
  };
  // single and bulk status changes share changeStatus, which takes stock via stockForStatus
  assert.match(body('setPartStatus'), /changeStatus\(/);
  assert.match(body('setPartsStatus'), /eachPart\([^)]*\), \(id\) => changeStatus\(/);
  assert.match(body('changeStatus'), /stockForStatus\(part, status\)/);
  assert.match(body('stockForStatus'), /takesStockOnMove\(part, to\)/);
  // single and bulk edits share editPart; status can't sneak through the edit path in bulk
  assert.match(body('updatePart'), /editPart\(fd\)/);
  assert.match(body('updateParts'), /editPart\(perPart\(fd, id\)\)/);
  assert.match(body('updateParts'), /fd\.has\("status"\)\) throw/);
  // one at a time: a loop with await, no Promise.all
  const each = body('eachPart');
  assert.match(each, /for \(const id of ids\)[\s\S]*await fn\(id\)/);
  assert.doesNotMatch(each, /Promise\.all/);
});
