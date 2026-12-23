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
const { fmtExact, lengthIn, lengthInputValue, parseLength, savedLength, typedLength } = load('lib/units.ts');

const reads = (text, inches) => assert.ok(Math.abs(parseLength(text, 'in') / 25.4 - inches) < 1e-4, `${text} read as ${parseLength(text, 'in') / 25.4}`);

test('a fraction with a two-digit top is just the fraction', () => {
  reads('15/16', 0.9375);
  reads('13/16"', 0.8125);
  reads('11/32', 11 / 32);
  reads("2' 15/16", 24.9375);
  // a whole number still needs only a space or a dash
  reads('2 15/16', 2.9375);
  reads('27-1/2"', 27.5);
  reads('27 - 1/2', 27.5);
  reads('1/2', 0.5);
  assert.equal(parseLength('12.5/16', 'in'), null);
});

test('commas are thousands when they can be, and a decimal otherwise', () => {
  assert.equal(parseLength('1,250', 'mm'), 1250);
  assert.equal(parseLength('1,5', 'mm'), 1.5);
  assert.equal(parseLength('0,125', 'mm'), 0.125);
  assert.equal(parseLength('12,50', 'mm'), 12.5);
});

test('a length box keeps the saved length until someone types', () => {
  for (const mm of [2.38125, 2.286, 1.016, 4, 0.1, 699.262, 0]) {
    assert.equal(savedLength(mm, 'in').mm, mm);
    assert.equal(savedLength(mm, 'mm').mm, mm);
  }
  assert.equal(savedLength(null, 'in').mm, null);
  assert.equal(typedLength('1/8', 'in').mm, 3.175);
});

test('a length box never shows a size it is not', () => {
  assert.equal(lengthInputValue(2.38125, 'in'), '3/32');
  assert.equal(lengthInputValue(2.286, 'in'), '.09');
  assert.equal(lengthInputValue(699.262, 'in'), '27.53');
  assert.equal(lengthInputValue(698.5, 'in'), '27 1/2');
  assert.equal(lengthInputValue(2.38125, 'mm'), '2.381');
  // and what it shows reads back as that length
  for (const mm of [2.38125, 2.286, 699.262, 4, 0.2]) assert.ok(Math.abs(parseLength(lengthInputValue(mm, 'in'), 'in') - mm) < 0.03, String(mm));
});

test('a thickness is shown as the size it is', () => {
  assert.deepEqual([2.38125, 1.016, 6.35, null].map((mm) => fmtExact(mm, 'in')), ['3/32"', '.04"', '1/4"', '—']);
  assert.equal(fmtExact(2.38125, 'mm'), '2.381 mm');
});

test('inches read with curly quotes from a phone, or two single quotes', () => {
  reads('24”', 24);
  reads('3 1/2“', 3.5);
  reads('2’ 3”', 27);
  reads("5''", 5);
  reads("2' 3''", 27);
  reads("2'", 24);
});

test('the in / mm switch keeps the length and rewrites the text', () => {
  const box = lengthIn(typedLength('1/8', 'in'), 'mm');
  assert.deepEqual([box.text, box.mm], ['3.175', 3.175]);
  assert.equal(lengthIn(savedLength(2.38125, 'in'), 'mm').mm, 2.38125);
  // nothing to keep in a box that can't be read or is empty
  assert.equal(lengthIn(typedLength('about 3', 'in'), 'mm').text, 'about 3');
  assert.equal(lengthIn(savedLength(null, 'in'), 'mm').mm, null);
});
