import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isScoutingState,
  readScoutingToken,
  scoutingReturnUrl,
  signScoutingToken,
  SCOUTING_TOKEN_TTL_S,
} from "../lib/scouting-sign-in.ts";

const secret = "s".repeat(40);
const origins = "https://scout.example.com, http://localhost:5173";

test("returns only to /auth/tools on an allowed scouting origin", () => {
  assert.equal(scoutingReturnUrl("https://scout.example.com/auth/tools", origins)?.href, "https://scout.example.com/auth/tools");
  assert.equal(scoutingReturnUrl("http://localhost:5173/auth/tools?x=1#y", origins)?.href, "http://localhost:5173/auth/tools");
  assert.equal(scoutingReturnUrl("https://evil.example.com/auth/tools", origins), null);
  assert.equal(scoutingReturnUrl("https://scout.example.com/other", origins), null);
  assert.equal(scoutingReturnUrl("https://scout.example.com.evil.com/auth/tools", origins), null);
  assert.equal(scoutingReturnUrl("https://a:b@scout.example.com/auth/tools", origins), null);
  assert.equal(scoutingReturnUrl("/auth/tools", origins), null);
  assert.equal(scoutingReturnUrl(null, origins), null);
  assert.equal(scoutingReturnUrl("https://scout.example.com/auth/tools", ""), null);
});

test("state must be a bounded URL-safe value", () => {
  assert.ok(isScoutingState("abcdefghijklmnop_-12"));
  assert.ok(!isScoutingState("short"));
  assert.ok(!isScoutingState("has spaces in it ok?"));
  assert.ok(!isScoutingState(null));
});

test("tokens carry the claim, expire, and reject tampering", () => {
  const now = 1_800_000_000;
  const token = signScoutingToken(secret, { name: "Ada", email: "ada@example.com", lead: true, state: "s".repeat(20) }, now);
  const claim = readScoutingToken(secret, token, now);
  assert.equal(claim.name, "Ada");
  assert.equal(claim.lead, true);
  assert.equal(claim.exp, now + SCOUTING_TOKEN_TTL_S);
  assert.equal(readScoutingToken(secret, token, now + SCOUTING_TOKEN_TTL_S + 1), null);
  assert.equal(readScoutingToken("x".repeat(40), token, now), null);
  const [payload, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...claim, lead: true, name: "Eve" })).toString("base64url");
  assert.equal(readScoutingToken(secret, `${forged}.${mac}`, now), null);
  assert.notEqual(signScoutingToken(secret, { name: "Ada", email: "a@b.c", lead: false, state: "s".repeat(20) }, now).split(".")[0], payload);
});
