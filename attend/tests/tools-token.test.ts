import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { leadSession, readToolsToken } from "../src/lib/tools-token";

const secret = "k".repeat(40);
const state = "s".repeat(32);
const now = 1_800_000_000;
const claim = { lead: "Fab", state, v: 1, aud: "attendance", jti: "abcdefghijklmnopqrstuv", iat: now, exp: now + 120 };

// Same construction as signToken in 3256tools/lib/app-sign-in.ts.
function sign(value: unknown, key = secret) {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
}

test("a token 3256 Tools signed gives the roster it names", () => {
  assert.deepEqual(readToolsToken(secret, sign(claim), state, now), { role: "subteam", group: "Fab" });
  assert.deepEqual(readToolsToken(secret, sign({ ...claim, lead: "all" }), state, now), { role: "admin", group: null });
});

test("expired, re-signed, tampered or malformed tokens are refused", () => {
  assert.equal(readToolsToken(secret, sign(claim), state, now + 121), null);
  assert.equal(readToolsToken(secret, sign(claim, "x".repeat(40)), state, now), null);
  const forged = Buffer.from(JSON.stringify({ ...claim, lead: "all" })).toString("base64url");
  assert.equal(readToolsToken(secret, `${forged}.${sign(claim).split(".")[1]}`, state, now), null);
  for (const bad of ["", "nope", "a.b", "a.b.c", sign(null), sign("text")]) assert.equal(readToolsToken(secret, bad, state, now), null);
});

test("tokens for another app, another sign-in or no known roster are refused", () => {
  for (const change of [{ aud: "scouting" }, { v: 2 }, { state: "t".repeat(32) }, { exp: undefined }, { lead: true }, { lead: "Unassigned" }, { lead: null }]) {
    assert.equal(readToolsToken(secret, sign({ ...claim, ...change }), state, now), null);
  }
  assert.equal(leadSession(undefined), null);
});
