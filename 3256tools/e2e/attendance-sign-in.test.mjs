// Attendance app sign-in: an admin makes someone an attendance lead on People & access, and
// app/attendance/sign-in/route.ts then sends that person back with a token saying so.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";
import { e2eEnv, localDb, testUserCookies, TEST_USER } from "./helpers.mjs";
import { readAttendanceToken } from "../lib/attendance-sign-in.ts";

const STATE = "e2e_state_0123456789abcdef";
const RETURN = "http://attend.e2e.invalid/auth/tools";

async function signIn({ cookies = true } = {}) {
  const url = new URL("/attendance/sign-in", e2eEnv().baseUrl);
  url.searchParams.set("return", RETURN);
  url.searchParams.set("state", STATE);
  const headers = {};
  if (cookies) headers.Cookie = (await testUserCookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  return fetch(url, { headers, redirect: "manual" });
}

async function setAccess(values) {
  const { error } = await localDb().from("work_access").update(values).eq("email", TEST_USER.email);
  assert.equal(error, null);
}

after(() => setAccess({ role: "member", attendance_lead: null }));

test("signed out, attendance sign-in goes through the 3256 Tools login first", async () => {
  const res = await signIn({ cookies: false });
  assert.equal(res.status, 307);
  const to = new URL(res.headers.get("location"), e2eEnv().baseUrl);
  assert.equal(to.pathname, "/login");
  assert.match(to.searchParams.get("next"), /^\/attendance\/sign-in\?/);
});

test("someone who isn't an attendance lead goes back without a token", async () => {
  await setAccess({ attendance_lead: null });
  const to = new URL((await signIn()).headers.get("location"));
  assert.equal(to.searchParams.get("error"), "access");
  assert.equal(to.searchParams.get("token"), null);
});

test("an admin assigns an attendance lead, who then gets a token for that roster", async () => {
  await setAccess({ role: "admin" });
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  try {
    fs.mkdirSync(".verify/e2e", { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1210, height: 916 } });
    await context.addCookies(await testUserCookies());
    const page = await context.newPage();
    await page.goto(`${e2eEnv().baseUrl}/admin`);
    const select = page.getByLabel(`Attendance lead: ${TEST_USER.email}`);
    await select.selectOption("Fab");
    await page.getByText("1 attendance lead", { exact: false }).waitFor();
    await page.screenshot({ path: ".verify/e2e/admin-attendance-lead.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: ".verify/e2e/admin-attendance-lead-phone.png" });
    await page.reload();
    assert.equal(await select.inputValue(), "Fab");
  } finally {
    await browser.close();
  }
  const res = await signIn();
  assert.equal(res.status, 303);
  const to = new URL(res.headers.get("location"));
  assert.equal(`${to.origin}${to.pathname}`, RETURN);
  const claim = readAttendanceToken(process.env.ATTENDANCE_SIGN_IN_SECRET, to.searchParams.get("token"));
  assert.equal(claim?.lead, "Fab");
  assert.equal(claim.state, STATE);
});
