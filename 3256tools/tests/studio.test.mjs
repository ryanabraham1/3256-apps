import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const root = 'public/studio';
const html = readFileSync(path.join(root, 'index.html'), 'utf8');
const files = readdirSync(path.join(root, 'assets'));

test('the vendored Studio uses this site\'s log library and records where it came from', () => {
  assert.match(html, /<meta name="mayhem-studio:cloud" content="\/api\/robot-logs"/);
  assert.match(html, /<meta name="mayhem-studio:back" content="\/logs\|Robot logs"/);
  assert.match(html, /<meta name="mayhem-studio:login" content="\/login"/);
  const version = JSON.parse(readFileSync(path.join(root, 'VERSION.json'), 'utf8'));
  assert.match(version.commit, /^[0-9a-f]{40}$/);
  assert.ok(existsSync(path.join(root, 'licenses/AdvantageScope-Assets.txt')));
});

test('every file the page loads exists, with relative paths, and no source maps ship', () => {
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 3);
  for (const ref of refs) {
    assert.ok(ref.startsWith('./'), `${ref} should be relative so /studio/ can serve it`);
    assert.ok(existsSync(path.join(root, ref)), `${ref} is missing`);
  }
  assert.deepEqual(files.filter((f) => f.endsWith('.map')), []);
  for (const f of files.filter((f) => f.endsWith('.js'))) assert.doesNotMatch(readFileSync(path.join(root, 'assets', f), 'utf8'), /sourceMappingURL/);
});

test('the first load stays light: entry script and styles under 300 KB gzipped, 3D only on demand', () => {
  const refs = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  // The entry's static imports load with it.
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!file.endsWith('.js')) return;
    for (const m of readFileSync(path.join(root, file), 'utf8').matchAll(/(?:^|[;\n}])\s*import\s*(?:[^'"()]*?from\s*)?["']\.\/([^"']+\.js)["']/g)) visit(`assets/${m[1]}`);
  };
  refs.forEach(visit);
  const gz = [...seen].reduce((n, f) => n + gzipSync(readFileSync(path.join(root, f))).length, 0);
  assert.ok(gz < 300 * 1024, `first load is ${Math.round(gz / 1024)} KB gzipped`);
  assert.ok(![...seen].some((f) => /Field3D/.test(f)), 'the 3D field must load only when a 3D view is added');
  assert.ok(files.some((f) => /^Field3D-.*\.js$/.test(f)));
});

test('the logs page opens recordings in Studio, and old AdvantageScope links still land there', () => {
  const viewer = readFileSync('components/robot-logs/viewer.tsx', 'utf8');
  assert.match(viewer, /href=\{`\/logs\/studio\?log=\$\{currentHash\}`\}/);
  assert.doesNotMatch(viewer, /advantagescope/i);
  const page = readFileSync('app/(scope)/logs/studio/page.tsx', 'utf8');
  assert.match(page, /isAuthed\(\)/);
  assert.match(page, /\/studio\/index\.html/);
  assert.match(readFileSync('next.config.ts', 'utf8'), /source: "\/logs\/advantagescope", destination: "\/logs\/studio"/);
});
