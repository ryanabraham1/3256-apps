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
const { carriedOver } = load('lib/onshape.ts');

const source = (version, partId, extra = {}) => ({ did: 'linked', wvm: 'v', wvmid: version, eid: 'studio', partId, configuration: 'size=large', ...extra });
const key = (s) => `${s.did}/${s.wvm}/${s.wvmid}/${s.eid}/${s.configuration ?? ''}:${s.partId}`;
const incoming = (...sources) => new Map(sources.map((s) => [key(s), s]));
const row = (s, extra = {}) => ({ onshape_key: key(s), source: s, missing: false, ...extra });
const carried = (parts, rows) => [...carriedOver(incoming(...parts), rows)].map((pair) => [...pair]);

const v1 = source('v1', 'A');
const v2 = source('v2', 'A');

test("a part's row follows it to a new version of its document", () => {
  assert.deepEqual(carried([v2], [row(v1)]), [[key(v2), key(v1)]]);
  // each part to its own row
  assert.deepEqual(carried([v2, source('v2', 'B')], [row(source('v1', 'B')), row(v1)]), [[key(v2), key(v1)], [key(source('v2', 'B')), key(source('v1', 'B'))]]);
});

test('any doubt about which part it is, and the part comes in as new', () => {
  const none = (parts, rows, why) => assert.deepEqual(carried(parts, rows), [], why);
  none([v1], [row(v1)], 'the key still matches');
  none([v1, v2], [row(v1)], 'the old version is still used too');
  none([v2, source('v3', 'A')], [row(v1)], 'two versions came in for one row');
  none([v2], [row(v1), row(source('v0', 'A'))], 'two rows for one part');
  none([v2], [row(v1), row(source('v0', 'A'), { missing: true })], 'two rows, one already gone');
  none([v2], [row(v1, { missing: true })], 'the row had already left the design');
  for (const other of [{ did: 'other' }, { eid: 'other' }, { partId: 'B' }, { configuration: 'size=small' }, { configuration: undefined }])
    none([source('v2', 'A', other)], [row(v1)], JSON.stringify(other));
  none([v2], [{ onshape_key: null, source: null, missing: false }], 'added by hand');
});
