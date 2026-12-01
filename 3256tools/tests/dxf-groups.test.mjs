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
const { writeDxf, readDxf } = load('lib/geom.ts');

const box = (x, y, w, h) => ({
  segs: [
    { a: [x, y], b: [x + w, y], bulge: 0 },
    { a: [x + w, y], b: [x + w, y + h], bulge: 0 },
    { a: [x + w, y + h], b: [x, y + h], bulge: 0 },
    { a: [x, y + h], b: [x, y], bulge: 0 },
  ],
});
// DXF as [code, value] pairs
const pairs = (text) => {
  const l = text.trimEnd().split('\n');
  const out = [];
  for (let i = 0; i + 1 < l.length; i += 2) out.push([l[i].trim(), l[i + 1].trim()]);
  return out;
};
const count = (text, v) => pairs(text).filter(([c, x]) => c === '0' && x === v).length;
const names = (text, type) => {
  const p = pairs(text);
  const out = [];
  p.forEach(([c, v], i) => {
    if (c === '0' && v === type) out.push(p.slice(i + 1).find(([k]) => k === '2')[1]);
  });
  return out;
};

test('loose layers only: no blocks, and it reads back', () => {
  const text = writeDxf([{ name: 'OUTLINE', loops: [box(0, 0, 10, 5)] }]);
  assert.equal(count(text, 'BLOCK'), 0);
  assert.equal(count(text, 'INSERT'), 0);
  assert.deepEqual(names(text, 'LAYER'), ['OUTLINE']);
  assert.equal(readDxf(text).geometry.loops.length, 1);
});

test('each part is one block, inserted once, so it ungroups as one group', () => {
  const part = (x) => ({
    name: 'Gusset',
    layers: [
      { name: 'OUTSIDE', loops: [box(x, 0, 50, 50)], color: 7 },
      { name: 'INSIDE', loops: [box(x + 10, 10, 5, 5), box(x + 30, 30, 5, 5)], color: 1 },
    ],
  });
  const text = writeDxf([{ name: 'SHEET', loops: [box(0, 0, 500, 500)], color: 8 }], [part(0), part(100), { name: 'Bracket/Left', layers: [{ name: 'OUTSIDE', loops: [box(200, 0, 20, 20)] }] }]);
  // two copies of the same part still get their own block names
  assert.deepEqual(names(text, 'BLOCK'), ['Gusset', 'Gusset_2', 'Bracket_Left']);
  assert.deepEqual(names(text, 'INSERT'), ['Gusset', 'Gusset_2', 'Bracket_Left']);
  // each layer listed once, plus "0" for the inserts
  assert.deepEqual(names(text, 'LAYER'), ['0', 'SHEET', 'OUTSIDE', 'INSIDE']);
  // every loop written: 1 sheet + 2 × (1 contour + 2 holes) + 1
  assert.equal(count(text, 'POLYLINE'), 8);
  // the blocks come before the entities that insert them
  const p = pairs(text).map(([, v]) => v);
  assert.ok(p.indexOf('BLOCKS') < p.indexOf('ENTITIES'));
  assert.equal(count(text, 'BLOCK'), count(text, 'ENDBLK'));
});

test('a group with nothing in it is left out', () => {
  const text = writeDxf([], [{ name: 'Empty', layers: [{ name: 'INSIDE', loops: [] }] }]);
  assert.equal(count(text, 'BLOCK'), 0);
  assert.equal(count(text, 'INSERT'), 0);
});
