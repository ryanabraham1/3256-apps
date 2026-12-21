import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './fake-db.mjs';

test('every page gets the basic security headers, and Connect Mayhem keeps its stricter ones', async () => {
  const rules = await loadApp('next.config.ts').default.headers();
  // As Next does it: every rule that matches applies, and the last one wins.
  const headers = (path) => Object.fromEntries(rules
    .filter((r) => new RegExp(`^${r.source.replace(/\/:path\*$/, '(/.*)?').replace(/:\w+/g, '[^/]+')}$`).test(path))
    .flatMap((r) => r.headers.map((h) => [h.key, h.value])));
  for (const path of ['/', '/battery', '/studio/index.html', '/api/robot-logs']) {
    const h = headers(path);
    assert.equal(h['X-Content-Type-Options'], 'nosniff', path);
    assert.equal(h['Referrer-Policy'], 'strict-origin-when-cross-origin', path);
    assert.equal(h['Content-Security-Policy'], "frame-ancestors 'self'", path);
  }
  const connect = headers('/connect/mayhem');
  assert.equal(connect['X-Content-Type-Options'], 'nosniff');
  assert.equal(connect['X-Frame-Options'], 'DENY');
  assert.equal(connect['Referrer-Policy'], 'no-referrer');
  assert.equal(connect['Content-Security-Policy'], "frame-ancestors 'none'");
  assert.match(headers('/studio/assets/a.js')['Cache-Control'], /immutable/);
});
