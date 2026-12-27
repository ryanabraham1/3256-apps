import { test } from "node:test";
import assert from "node:assert/strict";
import { isSignInState, signInReturnUrl, SIGN_IN_TOKEN_TTL_S } from "../lib/app-sign-in.ts";
import { readScoutingToken, signScoutingToken } from "../lib/scouting-sign-in.ts";

const secret = "s".repeat(40);
const origins = "https://scout.example.com, http://localhost:5173";

test("returns only to /auth/tools on an allowed scouting origin", () => {
  assert.equal(signInReturnUrl("https://scout.example.com/auth/tools", origins)?.href, "https://scout.example.com/auth/tools");
  assert.equal(signInReturnUrl("http://localhost:5173/auth/tools?x=1#y", origins)?.href, "http://localhost:5173/auth/tools");
  assert.equal(signInReturnUrl("https://evil.example.com/auth/tools", origins), null);
  assert.equal(signInReturnUrl("https://scout.example.com/other", origins), null);
  assert.equal(signInReturnUrl("https://scout.example.com.evil.com/auth/tools", origins), null);
  assert.equal(signInReturnUrl("https://a:b@scout.example.com/auth/tools", origins), null);
  assert.equal(signInReturnUrl("/auth/tools", origins), null);
  assert.equal(signInReturnUrl(null, origins), null);
  assert.equal(signInReturnUrl("https://scout.example.com/auth/tools", ""), null);
});

test("state must be a bounded URL-safe value", () => {
  assert.ok(isSignInState("abcdefghijklmnop_-12"));
  assert.ok(!isSignInState("short"));
  assert.ok(!isSignInState("has spaces in it ok?"));
  assert.ok(!isSignInState(null));
});

test("tokens carry the claim, expire, and reject tampering", () => {
  const now = 1_800_000_000;
  const token = signScoutingToken(secret, { name: "Ada", email: "ada@example.com", lead: true, state: "s".repeat(20) }, now);
  const claim = readScoutingToken(secret, token, now);
  assert.equal(claim.name, "Ada");
  assert.equal(claim.lead, true);
  assert.equal(claim.exp, now + SIGN_IN_TOKEN_TTL_S);
  assert.equal(readScoutingToken(secret, token, now + SIGN_IN_TOKEN_TTL_S + 1), null);
  assert.equal(readScoutingToken("x".repeat(40), token, now), null);
  const [payload, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...claim, lead: true, name: "Eve" })).toString("base64url");
  assert.equal(readScoutingToken(secret, `${forged}.${mac}`, now), null);
  assert.notEqual(signScoutingToken(secret, { name: "Ada", email: "a@b.c", lead: false, state: "s".repeat(20) }, now).split(".")[0], payload);
});
