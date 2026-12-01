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
const { planLeft, cutButInProgress, cutDoneStatus, TAKES_STOCK } = load('lib/parts.ts', { './units': load('lib/units.ts') });

const part = (status, extra = {}) => ({ status, quantity: 2, spare_qty: 1, cut_qty: 0, done_qty: 0, ...extra });

test('an In Progress part stays on the cut plan until every copy is marked cut', () => {
  // from the plan's "Mark in progress" or a board move: nothing cut yet
  assert.equal(planLeft(part('in_progress')), 3);
  assert.equal(planLeft(part('in_progress', { cut_qty: 1 })), 2);
  assert.equal(planLeft(part('in_progress', { cut_qty: 3 })), 0);
  // design copies count
  assert.equal(planLeft(part('in_progress', { cut_qty: 3 }), 2), 2);
  // the progress slider doesn't take parts off the plan; cutting does
  assert.equal(planLeft(part('in_progress', { done_qty: 3 })), 3);
});

test('In Progress parts already counted as cut are listed to be marked done, not laid out', () => {
  assert.equal(cutButInProgress(part('in_progress', { cut_qty: 3 })), true);
  assert.equal(cutButInProgress(part('in_progress', { cut_qty: 2 })), false);
  assert.equal(cutButInProgress(part('in_progress', { cut_qty: 3 }), 2), false);
  assert.equal(cutButInProgress(part('have_cam', { cut_qty: 3 })), false);
  assert.equal(cutButInProgress(part('finished', { cut_qty: 3 })), false);
});

test('Mark cut finishes parts; only finishing on the board takes stock, not In Progress', () => {
  assert.equal(cutDoneStatus('in_progress'), 'finished');
  assert.equal(cutDoneStatus('have_cam'), 'finished');
  assert.equal(cutDoneStatus('not_started'), 'finished');
  assert.equal(cutDoneStatus('spares_needed'), 'spares_finished');
  assert.equal(TAKES_STOCK.includes('in_progress'), false);
  assert.deepEqual([...TAKES_STOCK].sort(), ['finished', 'needs_deburring', 'spares_finished']);
});

test('parts waiting on stock show what is still uncut; later statuses are off the plan', () => {
  assert.equal(planLeft(part('not_started')), 3);
  assert.equal(planLeft(part('have_cam', { cut_qty: 1 })), 2);
  assert.equal(planLeft(part('spares_needed', { cut_qty: 3 })), 0);
  assert.equal(planLeft(part('needs_deburring')), 0);
  assert.equal(planLeft(part('finished')), 0);
});
