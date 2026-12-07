// Scouting app sign-in (app/scouting/sign-in/route.ts): a signed-in team member is sent
// back to the scouting app with a token naming them and their scouting-lead flag.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { e2eEnv, localDb, testUserCookies, TEST_USER } from "./helpers.mjs";
import { readScoutingToken } from "../lib/scouting-sign-in.ts";

const STATE = "e2e_state_0123456789abcdef";
const RETURN = "http://scout.e2e.invalid/auth/tools";

async function signIn({ cookies = true, returnTo = RETURN } = {}) {
  const url = new URL("/scouting/sign-in", e2eEnv().baseUrl);
  url.searchParams.set("return", returnTo);
  url.searchParams.set("state", STATE);
  const headers = {};
  if (cookies) headers.Cookie = (await testUserCookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  return fetch(url, { headers, redirect: "manual" });
}

async function setLead(lead) {
  const { error } = await localDb().from("work_access").update({ scouting_lead: lead }).eq("email", TEST_USER.email);
  assert.equal(error, null);
}

after(() => setLead(false));

test("signed out, scouting sign-in goes through the 3256 Tools login first", async () => {
  const res = await signIn({ cookies: false });
  assert.equal(res.status, 307);
  const to = new URL(res.headers.get("location"), e2eEnv().baseUrl);
  assert.equal(to.pathname, "/login");
  assert.match(to.searchParams.get("next"), /^\/scouting\/sign-in\?/);
});

test("a team member goes back to scouting with a signed token", async () => {
  await setLead(false);
  const res = await signIn();
  assert.equal(res.status, 303);
  const to = new URL(res.headers.get("location"));
  assert.equal(`${to.origin}${to.pathname}`, RETURN);
  const params = new URLSearchParams(to.hash.slice(1));
  assert.equal(params.get("state"), STATE);
  const claim = readScoutingToken(process.env.SCOUTING_SIGN_IN_SECRET, params.get("token"));
  assert.ok(claim, "token verifies with the shared secret");
  assert.equal(claim.email, TEST_USER.email);
  assert.equal(claim.lead, false);
  assert.equal(claim.state, STATE);
});

test("the scouting-lead flag rides in the token", async () => {
  await setLead(true);
  const res = await signIn();
  const params = new URLSearchParams(new URL(res.headers.get("location")).hash.slice(1));
  assert.equal(readScoutingToken(process.env.SCOUTING_SIGN_IN_SECRET, params.get("token")).lead, true);
});

test("never hands a token to another site", async () => {
  const res = await signIn({ returnTo: "https://evil.example.com/auth/tools" });
  assert.equal(res.status, 400);
  assert.equal(res.headers.get("location"), null);
});
