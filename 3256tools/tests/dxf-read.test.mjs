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
const { readDxf, loopArea, loopPoints } = load('lib/geom.ts');

const dxf = (...entities) => ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...entities.flat().map(String), '0', 'ENDSEC', '0', 'EOF'].join('\n');
const line = (x1, y1, x2, y2) => [0, 'LINE', 10, x1, 20, y1, 11, x2, 21, y2];
const spline = ({ ctrl, knots, degree = 3, flags = 0, weights = [], fit = [] }) => [
  0, 'SPLINE', 70, flags, 71, degree, 72, knots.length, 73, ctrl.length, 74, fit.length,
  ...knots.flatMap((k) => [40, k]), ...weights.flatMap((w) => [41, w]),
  ...ctrl.flatMap(([x, y]) => [10, x, 20, y, 30, 0]), ...fit.flatMap(([x, y]) => [11, x, 21, y, 31, 0]),
];
// a quarter circle as one cubic Bézier: control points well outside it
const k = 0.5522847498;
const quarter = { ctrl: [[50, 0], [50, 50 * k], [50 * k, 50], [0, 50]], knots: [0, 0, 0, 0, 1, 1, 1, 1] };
const offCircle = (points, r) => Math.max(...points.map(([x, y]) => Math.abs(Math.hypot(x, y) - r)));

test('a spline is read as its curve, not the control points that pull on it', () => {
  const read = readDxf(dxf(line(0, 0, 50, 0), spline(quarter), line(0, 50, 0, 0)));
  assert.equal(read.openChains, 0);
  assert.equal(read.geometry.loops.length, 1);
  assert.ok(Math.abs(Math.abs(loopArea(read.geometry.loops[0])) - (Math.PI * 2500) / 4) < 2, String(loopArea(read.geometry.loops[0])));
  const arc = loopPoints(read.geometry.loops[0]).filter(([x, y]) => x > 0.1 && y > 0.1);
  assert.ok(arc.length > 8 && offCircle(arc, 50) < 0.05, String(offCircle(arc, 50)));
  assert.equal(read.approx, true);
  assert.equal(readDxf(dxf(line(0, 0, 50, 0))).approx, false);
});

test('a weighted spline circle is a circle, and small curves stay round', () => {
  // the standard nine-point rational circle, Ø10
  const h = Math.SQRT1_2;
  const ctrl = [[5, 0], [5, 5], [0, 5], [-5, 5], [-5, 0], [-5, -5], [0, -5], [5, -5], [5, 0]];
  const read = readDxf(dxf(spline({ ctrl, weights: [1, h, 1, h, 1, h, 1, h, 1], knots: [0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4], degree: 2, flags: 1 })));
  assert.equal(read.geometry.loops.length, 1);
  assert.ok(offCircle(loopPoints(read.geometry.loops[0]), 5) < 1e-6);
  assert.ok(Math.abs(Math.abs(loopArea(read.geometry.loops[0])) - Math.PI * 25) < 0.1);
});

test('a spline that crosses the middle of its own chord still bends', () => {
  const read = readDxf(dxf(spline({ ctrl: [[0, 0], [30, 40], [60, -40], [90, 0]], knots: [0, 0, 0, 0, 1, 1, 1, 1] }), line(90, 0, 90, -50), line(90, -50, 0, -50), line(0, -50, 0, 0)));
  const ys = loopPoints(read.geometry.loops[0]).filter(([x]) => x > 1 && x < 89).map(([, y]) => y);
  assert.ok(Math.max(...ys) > 11, String(Math.max(...ys)));
});

test('a spline with no usable knots falls back to the points it was drawn through', () => {
  const fit = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const read = readDxf(dxf(spline({ ctrl: [], knots: [], flags: 1, fit })));
  assert.equal(Math.abs(loopArea(read.geometry.loops[0])), 100);
});

test('shapes drawn from behind (extrusion 0,0,-1) land where they belong', () => {
  const verts = [[10, 0], [20, 0], [20, 5], [10, 5]];
  const behind = [210, 0, 220, 0, 230, -1];
  const lw = [0, 'LWPOLYLINE', 90, 4, 70, 1, ...verts.flatMap(([x, y], i) => [10, x, 20, y, ...(i === 1 ? [42, 1] : [])]), ...behind];
  const old = [0, 'POLYLINE', 66, 1, 70, 1, ...behind, ...verts.flatMap(([x, y], i) => [0, 'VERTEX', 10, x, 20, y, ...(i === 1 ? [42, 1] : [])]), 0, 'SEQEND'];
  for (const entity of [lw, old]) {
    const pts = loopPoints(readDxf(dxf(entity)).geometry.loops[0], 0.01);
    const xs = pts.map(([x]) => x);
    // the bulge on the far side still bows outward
    assert.ok(Math.abs(Math.min(...xs) + 22.5) < 0.05 && Math.abs(Math.max(...xs) + 10) < 0.05, `${Math.min(...xs)}..${Math.max(...xs)}`);
  }
});
