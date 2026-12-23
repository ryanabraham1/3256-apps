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
  vm.runInNewContext(js, { module: mod, exports: mod.exports, FormData, require: (n) => imports[n] });
  return mod.exports;
}
const units = load('lib/units.ts');
const { changedFields, matchMaterial, moreNeeded, planLeft, sizesFromText, typedThickness, typedWall } = load('lib/parts.ts', { './units': units });
const { summarize } = load('lib/fab.ts', { './units': units });

const IN = 25.4;
const tubeStock = (id, wall) => ({ id, material: '6061 Al', shape: 'box_tube', dim_a_mm: 2 * IN, dim_b_mm: IN, wall_mm: wall * IN, archived: false });
const tube = { kind: 'tube', material_text: 'Aluminum Punched Box Tube 2x1', size_l_mm: 500, size_w_mm: 2 * IN, size_t_mm: IN };
const thin = tubeStock('thin', 1 / 16);
const thick = tubeStock('thick', 1 / 8);

test("a tube's typed wall picks its stock, whatever order the rack is in", () => {
  for (const rack of [[thin, thick], [thick, thin]]) {
    assert.equal(matchMaterial({ ...tube, stock_dims: '1/8" wall' }, rack)?.id, 'thick');
    assert.equal(matchMaterial({ ...tube, stock_dims: '1/16" wall' }, rack)?.id, 'thin');
    // nothing typed: the same one every time
    assert.equal(matchMaterial({ ...tube, stock_dims: '' }, rack)?.id, 'thin');
  }
  // cut from the wrong wall is worse than no match
  assert.equal(matchMaterial({ ...tube, stock_dims: '1/8" wall' }, [thin]), null);
  // the site writes 1/16" in by itself when it has no stock to go by
  assert.equal(matchMaterial({ ...tube, stock_dims: '1/16" wall' }, [thick])?.id, 'thick');
});

test('sizes typed in Stock / dims are read in their own units', () => {
  assert.equal(typedThickness('3mm thick'), 3);
  assert.equal(typedThickness('3 MM thick'), 3);
  assert.ok(Math.abs(typedThickness('15/16" thick') - (15 / 16) * IN) < 1e-3);
  assert.equal(typedWall('1/8" wall'), 3.175);
  assert.equal(typedWall('2x1 1/8 wall'), 3.175);
  assert.equal(typedWall('20x20 x 1.5mm wall'), 1.5);
  assert.equal(typedWall('2" diam round tube'), null);
  const birch = [{ id: 'birch', material: 'Birch plywood', shape: 'sheet', wall_mm: 3, archived: false }];
  assert.equal(matchMaterial({ kind: 'plate', material_text: 'Birch', stock_dims: '3mm thick', size_l_mm: 100, size_w_mm: 100, size_t_mm: null }, birch)?.id, 'birch');
});

test('stock sizes read with the curly inch mark a phone types', () => {
  assert.equal(typedThickness('1/8” thick'), 3.175);
  assert.equal(typedWall('1/8” wall'), 3.175);
  assert.equal(sizesFromText('Rod', '1/2” diam shaft', '').w, 12.7);
});

test('a finished part that needs more copies goes back for just the extra ones', () => {
  const part = { kind: 'plate', status: 'finished', quantity: 2, spare_qty: 0, cut_qty: 2 };
  const more = moreNeeded(part, 2, 4);
  assert.equal(more.status, 'spares_needed');
  assert.equal(planLeft({ ...part, ...more }, 2), 2);
  // finished by hand, never counted as cut: what was made still counts
  assert.equal(moreNeeded({ ...part, cut_qty: 0 }, 2, 4).cut_qty, 2);
  for (const [p, before, now] of [[part, 2, 2], [part, 2, 1], [{ ...part, cut_qty: 4 }, 2, 4], [{ ...part, status: 'in_progress' }, 2, 4], [{ ...part, kind: 'cots' }, 2, 4]])
    assert.equal(moreNeeded(p, before, now), null);
});

test('an edit form only sends what was changed in it', () => {
  const form = (fields) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries({ id: 'part', by: 'Sam', status: 'not_started', cut_qty: '0', notes: '', kind: 'plate', material: 'Aluminum Sheet', stock_dims: '1/4" thick', size_t_mm: '6.35', ...fields })) fd.set(k, v);
    return fd;
  };
  const sent = (fields) => Object.fromEntries(changedFields(form({}), form(fields)));
  // marked cut by someone else meanwhile: a note doesn't undo that
  assert.deepEqual(sent({ notes: 'Deburr' }), { id: 'part', by: 'Sam', notes: 'Deburr' });
  assert.deepEqual(sent({}), { id: 'part', by: 'Sam' });
  assert.deepEqual(sent({ status: 'finished' }), { id: 'part', by: 'Sam', status: 'finished' });
  // the kind and sizes shown next to a material go with it
  assert.deepEqual(sent({ stock_dims: '1/8" thick' }), { id: 'part', by: 'Sam', kind: 'plate', material: 'Aluminum Sheet', stock_dims: '1/8" thick', size_t_mm: '6.35' });
});

test('stock on the shopping list is not on order until it is ordered', () => {
  const m = { ...thin, min_amount: 1000 };
  const of = (...statuses) => summarize([m], [], statuses.map((status) => ({ material_id: 'thin', status })))[0];
  assert.deepEqual([of('needed').onOrder, of('needed').openOrders], [false, 1]);
  assert.deepEqual([of('needed', 'ordered').onOrder, of('needed', 'ordered').openOrders], [true, 2]);
  assert.deepEqual([of('received').onOrder, of('received').openOrders], [false, 0]);
});
