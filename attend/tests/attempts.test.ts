import assert from "node:assert/strict";
import test from "node:test";
import { attemptLimiter } from "../src/lib/attempts";

test("blocks an address after too many failures, until the window ends", () => {
  let now = 0;
  const limiter = attemptLimiter({ max: 3, windowMs: 1000, now: () => now });
  for (let i = 0; i < 3; i += 1) {
    assert.equal(limiter.blocked("a"), false);
    limiter.fail("a");
  }
  assert.equal(limiter.blocked("a"), true);
  assert.equal(limiter.blocked("b"), false);
  now = 1000;
  assert.equal(limiter.blocked("a"), false);
});
