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

const { TOURS, TOUR_AREAS, tourById, tourSections, MERGED_TOURS, resolveTour, resolveStep, migrateProgress } = load('lib/tours.ts');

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

test('a sectioned tour has every step in a section, each section in one run', () => {
  for (const t of TOURS) {
    const named = t.steps.filter((s) => s.section);
    if (!named.length) continue;
    assert.equal(named.length, t.steps.length, `${t.id}: some steps have a section and some don't`);
    const sections = tourSections(t);
    const titles = sections.map((s) => s.title);
    assert.equal(new Set(titles).size, titles.length, `${t.id}: a section comes back after another one (${titles.join(', ')})`);
    assert.ok(sections.length >= 2, `${t.id}: one section is no table of contents`);
    let next = 0;
    for (const s of sections) {
      assert.equal(s.step, next, `${t.id}: ${s.title} starts where the last one ended`);
      assert.ok(s.steps >= 1);
      next += s.steps;
    }
    assert.equal(next, t.steps.length);
    for (const name of Object.keys(t.sectionBlurbs ?? {})) assert.ok(titles.includes(name), `${t.id}: blurb for unknown section ${name}`);
    for (const s of sections) assert.ok(s.blurb, `${t.id}: ${s.title} has no blurb`);
  }
});

test('old tutorial ids open the section they became', () => {
  // the Fab tracker tutorials that were merged, with how many steps each had
  const old = { tracker: 6, board: 4, plan: 5, bom: 5, onshape: 5 };
  const fab = tourById('fab-tracker');
  assert.ok(fab);
  let start = 0;
  for (const [id, steps] of Object.entries(old)) {
    assert.equal(tourById(id), undefined, `${id} is still a tutorial of its own`);
    assert.ok(MERGED_TOURS[id], `${id}: no entry in MERGED_TOURS`);
    const r = resolveTour(id);
    assert.ok(r, `${id} doesn't resolve`);
    assert.equal(r.tour, fab);
    assert.equal(r.step, start, `${id} starts at step ${start + 1}`);
    assert.equal(r.steps, steps, `${id}: its section has all its old steps`);
    assert.equal(fab.steps[r.step].section, MERGED_TOURS[id].section);
    // a saved step keeps its place inside the section, and can't run past it
    assert.equal(resolveStep(id, 1).step, start + 1);
    assert.equal(resolveStep(id, 99).step, start + steps - 1);
    start += steps;
  }
  assert.equal(start, fab.steps.length, 'the merged tutorial is exactly the old ones, in order');
  // every merged id points at a real tutorial and section
  for (const [id, m] of Object.entries(MERGED_TOURS)) {
    assert.ok(tourSections(tourById(m.id)).some((s) => s.title === m.section), `${id}: no section ${m.section}`);
  }
  // current ids resolve to themselves, unknown ones to nothing
  assert.equal(resolveTour('basics').tour.id, 'basics');
  assert.equal(resolveTour('basics').step, 0);
  assert.equal(resolveTour('nope'), undefined);
});

test('saved progress under old ids carries over', () => {
  // lib/tours.ts runs in its own vm context, so compare plain copies
  const plain = (o) => JSON.parse(JSON.stringify(o));
  const fab = tourById('fab-tracker');
  const bom = resolveTour('bom');
  // an old tutorial part way: its step inside the merged one
  assert.deepEqual(plain(migrateProgress({ plan: { step: 2, done: false } })), {
    'fab-tracker': { step: resolveTour('plan').step + 2, done: false },
  });
  // a finished old tutorial reached the end of its section, but the long one isn't done
  assert.deepEqual(plain(migrateProgress({ tracker: { step: 5, done: true } })), { 'fab-tracker': { step: 5, done: false } });
  // several old ones: the furthest point
  assert.deepEqual(plain(migrateProgress({ board: { step: 1, done: false }, bom: { step: 4, done: true } })), {
    'fab-tracker': { step: bom.step + 4, done: false },
  });
  // today's ids pass through; unknown ids are dropped
  assert.deepEqual(plain(migrateProgress({ basics: { step: 3, done: true }, gone: { step: 1, done: false } })), {
    basics: { step: 3, done: true },
  });
  assert.deepEqual(plain(migrateProgress({ 'fab-tracker': { step: fab.steps.length - 1, done: true }, board: { step: 0, done: false } })), {
    'fab-tracker': { step: fab.steps.length - 1, done: true },
  });
});
