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
const geom = load('lib/geom.ts');
const { nestSheets, placementZones, sameZones, usesUp, zoneToNest } = load('lib/nest.ts', { './geom': geom, './nest-shape': load('lib/nest-shape.ts', { './geom': geom }) });

const IN = 25.4;
const sheet = { pieceId: 'sheet', w: 24 * IN, l: 48 * IN };
const bed = { w: 610, l: 610 };
const square = (id, side) => {
  const s = side * IN;
  const at = [[0, 0], [s, 0], [s, s], [0, s]];
  return { id, name: id, w: s, h: s, loops: [{ segs: at.map((a, i) => ({ a, b: at[(i + 1) % 4], bulge: 0 })) }] };
};
const box = (id, side) => ({ ...square(id, side), loops: null });
const overlap = (a, b) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;

for (const [kind, part] of [['an outline', square], ['a plain box', box]]) {
  test(`filling the machine's bed doesn't use up a sheet twice its size (${kind})`, () => {
    const { sheets } = nestSheets([part('part', 22.5)], [sheet], { gap: 3, margin: 6, bed });
    assert.equal(sheets.length, 1);
    assert.ok(sheets[0].yield < 0.5, String(sheets[0].yield));
    assert.ok(sheets[0].remaining.length > 0);
    assert.equal(usesUp(sheets[0]), false);
    // the same part does use up a sheet its own size
    assert.equal(usesUp(nestSheets([part('part', 23.4)], [{ ...sheet, l: 24 * IN }], { gap: 3, margin: 6, bed }).sheets[0]), true);
  });

  test(`a sheet cut at one end is used at the other when the bed can't reach both (${kind})`, () => {
    const zones = [{ x: 0, y: 0, w: 24 * IN, h: 24 * IN }];
    const { sheets, tooBig } = nestSheets([part('a', 10), part('b', 10)], [{ ...sheet, zones }], { gap: 3, margin: 6, bed });
    assert.equal(tooBig.length, 0);
    assert.equal(sheets.length, 1);
    assert.deepEqual([sheets[0].w, sheets[0].l, sheets[0].zones], [sheet.w, sheet.l, zones]);
    const placed = sheets[0].placements;
    assert.equal(placed.length, 2);
    assert.equal(overlap(placed[0], placed[1]), false);
    for (const p of placed) {
      assert.equal(overlap(p, zones[0]), false);
      assert.ok(p.x >= 6 - 1e-6 && p.x + p.w <= sheet.w - 6 + 1e-6 && p.y + p.h <= sheet.l - 6 + 1e-6);
    }
    // everything planned together is within one bed
    assert.ok(Math.max(...placed.map((p) => p.y + p.h)) - Math.min(...placed.map((p) => p.y)) <= bed.l);
  });
}

test('the bed goes where the most parts fit, not to the first spot that takes one', () => {
  // room for a single part in the corner, a clean half past it
  const zones = [{ x: 0, y: 12 * IN, w: 24 * IN, h: 12 * IN }];
  const parts = ['a', 'b', 'c', 'd'].map((id) => box(id, 10));
  const { sheets, tooBig } = nestSheets(parts, [{ ...sheet, zones }], { gap: 3, margin: 6, bed });
  assert.equal(tooBig.length, 0);
  assert.equal(sheets[0].placements.length, 4);
  for (const p of sheets[0].placements) assert.equal(overlap(p, zones[0]), false);
});

test('a sheet cut since the plan was made is noticed', () => {
  const rack = [{ x: 10, y: 20, w: 30, h: 40 }];
  assert.equal(sameZones(rack.map(zoneToNest), rack.map(zoneToNest)), true);
  assert.equal(sameZones([], undefined), true);
  const cut = [...rack, ...placementZones([{ id: 'p', name: 'p', x: 100, y: 100, w: 50, h: 50, rotated: false }], 3)];
  assert.equal(sameZones(cut.map(zoneToNest), rack.map(zoneToNest)), false);
  assert.equal(sameZones(cut.map(zoneToNest), undefined), false);
});
