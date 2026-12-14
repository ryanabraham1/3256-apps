// "Sign in with 3256 Tools" from Mayhem desktop, end to end: the signed-in test user approves
// on /connect/mayhem, the browser lands on a loopback listener this test runs (standing in for
// Mayhem's), and the code + PKCE verifier are exchanged for a token that reads the log library
// until Mayhem's Sign out revokes it. Run with `npm run test:e2e` (see e2e/README.md).

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { chromium } from "playwright";
import { e2eEnv, localDb, shotPath, testUserCookies } from "./helpers.mjs";

const TIMEOUT = 30_000;
let browser;
let base;

before(async () => {
  base = e2eEnv().baseUrl;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
});
after(async () => {
  await browser?.close();
});

/** Mayhem's one-shot loopback listener: resolves with the callback's query. */
function loopback() {
  let resolve;
  const hit = new Promise((r) => (resolve = r));
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    response.writeHead(200, { "content-type": "text/html" }).end("<h1>Mayhem is signed in</h1>");
    if (url.pathname === "/callback") resolve(url.searchParams);
  });
  return new Promise((ready) =>
    server.listen(0, "127.0.0.1", () => ready({ port: server.address().port, hit, close: () => server.close() })),
  );
}

async function signedInPage() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  await context.addCookies(await testUserCookies());
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  return { page, errors, close: () => context.close() };
}

test("Mayhem signs in through the team site and gets a revocable robot-logs token", { timeout: 4 * TIMEOUT }, async () => {
  const listener = await loopback();
  const { page, errors, close } = await signedInPage();
  try {
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(24).toString("base64url");
    const redirect = `http://127.0.0.1:${listener.port}/callback`;
    const query = new URLSearchParams({
      client: "mayhem",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      redirect_uri: redirect,
      device: "Mayhem on E2E laptop",
    });
    await page.goto(`${base}/connect/mayhem?${query}`, { waitUntil: "domcontentloaded" });
    await page.getByText("wants to read and upload robot logs for team 3256").waitFor();
    assert.equal(await page.getByLabel("Name this computer").inputValue(), "Mayhem on E2E laptop");
    await page.screenshot({ path: shotPath("connect-mayhem"), fullPage: true });
    const [approval] = await Promise.all([
      page.waitForResponse(`${base}/api/robot-logs/authorize`),
      page.getByRole("button", { name: "Approve" }).click(),
    ]);
    assert.equal(approval.status(), 200, "The team site rejected Mayhem approval");
    const back = await Promise.race([
      listener.hit,
      new Promise((_, fail) => setTimeout(() => fail(new Error("Approve never reached the loopback listener")), TIMEOUT).unref()),
    ]);
    assert.equal(back.get("state"), state);
    const code = back.get("code");
    assert.match(code, /^[A-Za-z0-9_-]{43}$/);

    const exchange = () =>
      fetch(`${base}/api/robot-logs/token`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ grantType: "authorization_code", code, codeVerifier: verifier, redirectUri: redirect }),
      });
    const granted = await exchange();
    assert.equal(granted.status, 200);
    const { token, device, account } = await granted.json();
    assert.match(token, /^mhm_/);
    assert.equal(device.name, "Mayhem on E2E laptop");
    assert.equal(account.email, "e2e-member@example.com");
    assert.equal((await exchange()).status, 400, "a code works once");

    const auth = { authorization: `Bearer ${token}` };
    assert.equal((await fetch(`${base}/api/robot-logs`, { headers: auth })).status, 200);
    const session = await (await fetch(`${base}/api/robot-logs/session`, { headers: auth })).json();
    assert.equal(session.device.name, "Mayhem on E2E laptop");
    const { data: row } = await localDb().from("robot_log_devices").select("kind,created_by,last_used_at").eq("id", device.id).single();
    assert.equal(row.kind, "sign-in");
    assert.equal(row.created_by, "e2e-member@example.com");
    assert.ok(row.last_used_at, "last used is recorded");

    // The signed-in computer and the browser see the same private dashboard.
    const dashboards = `${base}/api/robot-logs/dashboards`;
    const write = (body) => fetch(dashboards, {
      method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const layout = { id: "dash-test", name: "Practice", root: null, panes: {} };
    const created = await write({ action: "create", layout });
    assert.equal(created.status, 201);
    const { id, revision } = await created.json();
    const list = await page.request.get(dashboards);
    const saved = (await list.json()).dashboards.find((d) => d.id === id);
    assert.equal(saved.mine, true);
    assert.equal(saved.shared, false);
    assert.equal((await write({ action: "share", id, revision, shared: true })).status, 200);
    assert.equal((await write({ action: "save", id, revision, layout })).status, 409);
    const read = await page.request.post(dashboards, { data: { action: "open", id } });
    assert.deepEqual((await read.json()).layout, layout);
    assert.equal((await write({ action: "delete", id, revision: revision + 1 })).status, 200);

    // Mayhem's Sign out revokes the token on the site.
    assert.equal((await fetch(`${base}/api/robot-logs/session`, { method: "DELETE", headers: auth })).status, 200);
    assert.equal((await fetch(`${base}/api/robot-logs`, { headers: auth })).status, 401);
    assert.equal((await fetch(dashboards, { headers: auth })).status, 401);
    assert.deepEqual(errors, []);
  } finally {
    listener.close();
    await close();
  }
});

test("a sign-in link that would send the code anywhere but this computer is refused", { timeout: 4 * TIMEOUT }, async () => {
  const { page, close } = await signedInPage();
  try {
    const query = new URLSearchParams({
      state: "s".repeat(32),
      code_challenge: "c".repeat(43),
      code_challenge_method: "S256",
      redirect_uri: "https://attacker.example/callback",
    });
    await page.goto(`${base}/connect/mayhem?${query}`, { waitUntil: "domcontentloaded" });
    await page.getByText("This link didn't come from Mayhem").waitFor();
    assert.equal(await page.getByRole("button", { name: "Approve" }).count(), 0);
  } finally {
    await close();
  }
});
