import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// The tutorials (lib/tours.ts) point at real pages and real elements. These
// checks keep them pointing at things that exist: every step's page is a page,
// and every data-tour hook a step names is still in the components.

function load(file) {
  const mod = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: () => ({}) });
  return mod.exports;
}

const { TOURS, TOUR_AREAS, tourById } = load('lib/tours.ts');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}
const source = [...walk('components'), ...walk('app')].map((f) => fs.readFileSync(f, 'utf8')).join('\n');

/** /tracker/plan -> does app/(group)/tracker/plan/page.tsx exist? */
function pageExists(route) {
  const groups = fs.readdirSync('app', { withFileTypes: true }).filter((e) => e.isDirectory() && /^\(.*\)$/.test(e.name));
  const rel = route === '/' ? '' : route.slice(1);
  const dirs = [path.join('app', rel), ...groups.map((g) => path.join('app', g.name, rel))];
  // a page of its own, or an optional catch-all ([[...section]]) inside that folder
  return dirs.some(
    (d) =>
      fs.existsSync(path.join(d, 'page.tsx')) ||
      (fs.existsSync(d) && fs.readdirSync(d).some((n) => /^\[\[\.\.\..+\]\]$/.test(n) && fs.existsSync(path.join(d, n, 'page.tsx')))),
  );
}

test('every tour has an id, a known area and at least two steps', () => {
  assert.ok(TOURS.length >= TOUR_AREAS.length, 'at least one tour per area');
  const ids = new Set();
  for (const t of TOURS) {
    assert.match(t.id, /^[a-z-]+$/, `${t.id}: id`);
    assert.ok(!ids.has(t.id), `${t.id}: id used twice`);
    ids.add(t.id);
    assert.ok(TOUR_AREAS.includes(t.area), `${t.id}: area ${t.area} isn't in TOUR_AREAS`);
    assert.ok(t.title && t.blurb, `${t.id}: title and blurb`);
    assert.ok(t.steps.length >= 2, `${t.id}: steps`);
    assert.equal(tourById(t.id), t);
  }
  for (const area of TOUR_AREAS) assert.ok(TOURS.some((t) => t.area === area), `${area} has no tour`);
  assert.equal(tourById('nope'), undefined);
});

test('every step is on a real page and has words', () => {
  for (const t of TOURS) {
    for (const [i, s] of t.steps.entries()) {
      const where = `${t.id} step ${i + 1}`;
      assert.ok(pageExists(s.path), `${where}: no page for ${s.path}`);
      assert.ok(s.title.trim() && s.body.trim(), `${where}: title and body`);
      assert.ok(s.body.length < 400, `${where}: body is too long for the card`);
    }
  }
});

test('every data-tour hook a step points at is in the components', () => {
  for (const t of TOURS) {
    for (const [i, s] of t.steps.entries()) {
      for (const sel of s.target ?? []) {
        for (const m of sel.matchAll(/data-tour~?="([^"]+)"/g)) {
          const hook = m[1];
          const found = new RegExp(`data-tour=(?:"|\\{?["'\`])[^"'\`]*\\b${hook}\\b`).test(source);
          assert.ok(found, `${t.id} step ${i + 1}: nothing has data-tour="${hook}"`);
        }
      }
    }
  }
});
