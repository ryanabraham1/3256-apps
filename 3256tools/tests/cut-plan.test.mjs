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
const { planLeft } = load('lib/parts.ts', { './units': load('lib/units.ts') });

const part = (status, extra = {}) => ({ status, quantity: 2, spare_qty: 1, cut_qty: 0, done_qty: 0, ...extra });

test('an In Progress part is on the cut plan however it got there', () => {
  // from the plan's "Mark in progress": nothing cut yet
  assert.equal(planLeft(part('in_progress')), 3);
  // moved there on the board, which took its stock and filled the cut count
  assert.equal(planLeft(part('in_progress', { cut_qty: 3 })), 3);
  // the same part after going back to Not Started and to In Progress again
  // (cut count cleared, nothing left on the rack to take) shows the same
  assert.equal(planLeft(part('in_progress', { cut_qty: 0 })), planLeft(part('in_progress', { cut_qty: 3 })));
  // design copies count
  assert.equal(planLeft(part('in_progress', { cut_qty: 5 }), 2), 5);
});

test('an In Progress part leaves the cut plan as copies are marked made', () => {
  assert.equal(planLeft(part('in_progress', { cut_qty: 3, done_qty: 2 })), 1);
  assert.equal(planLeft(part('in_progress', { cut_qty: 3, done_qty: 3 })), 0);
});

test('parts waiting on stock show what is still uncut; later statuses are off the plan', () => {
  assert.equal(planLeft(part('not_started')), 3);
  assert.equal(planLeft(part('have_cam', { cut_qty: 1 })), 2);
  assert.equal(planLeft(part('spares_needed', { cut_qty: 3 })), 0);
  assert.equal(planLeft(part('needs_deburring')), 0);
  assert.equal(planLeft(part('finished')), 0);
});
