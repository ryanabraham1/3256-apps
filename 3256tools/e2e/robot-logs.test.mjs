// Robot logs with a full-size match, end to end on the local app and database (npm run test:e2e):
// a 152 s, 481-signal, 50 Hz synthetic match (~3.9M samples, over the 2 million the site used to refuse)
// opens and is analyzed; uploading it saves the team's shared analysis; a teammate's fresh browser then
// opens it from that analysis without downloading the log; "Load full log" downloads it; and reopening
// it reads this browser's saved copy, downloading nothing. Screenshots: .verify/e2e/robot-logs-*.png.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { e2eEnv, shotPath, testUserCookies } from "./helpers.mjs";
import { matchLog } from "../tests/match-log.mjs";

const TIMEOUT = 60_000;
let browser, base, file, hash;

before(async () => {
  base = e2eEnv().baseUrl;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined });
  const log = matchLog(152, 481);
  const bytes = new Uint8Array(log.buffer);
  hash = createHash("sha256").update(bytes).digest("hex");
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "robot-logs-e2e-")), "match.wpilog");
  fs.writeFileSync(file, bytes);
});
after(async () => {
  await browser?.close();
  if (file) fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

/** A signed-in browser of its own (its own IndexedDB, like another teammate's), logging API calls. */
async function teammate() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  await context.addCookies(await testUserCookies());
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const errors = [],
    calls = [];
  page.on("pageerror", (e) => errors.push(String(e.message ?? e)));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith("/api/robot-logs/")) calls.push(`${r.method()} ${url.pathname}`);
  });
  return { page, errors, calls, close: () => context.close() };
}
const fileCalls = (calls) => calls.filter((c) => c === `GET /api/robot-logs/${hash}/file`);
const analysisCalls = (calls, method) => calls.filter((c) => c === `${method} /api/robot-logs/${hash}/analysis`);

test("a full match log opens, is analyzed, and uploading it shares its analysis", { timeout: 4 * TIMEOUT }, async () => {
  const { page, errors, calls, close } = await teammate();
  try {
    await page.goto(`${base}/logs`);
    await page.getByRole("heading", { name: "Recordings" }).waitFor();
    await page.locator('input[type="file"][accept=".wpilog"]').first().setInputFiles(file);
    await page.getByRole("heading", { name: "match.wpilog" }).waitFor({ timeout: 2 * TIMEOUT });
    const body = await page.locator("body").innerText();
    assert.doesNotMatch(body, /sample limit|No partial analysis/);
    assert.match(body, /152\.0 s · \d+ signals/);
    await page.getByRole("tab", { name: "Power" }).click();
    await page.locator(".rl-stats").getByText("Lowest battery").waitFor();
    assert.match(await page.locator(".rl-stats").innerText(), /6\.80\s*V/);
    await page.getByRole("tab", { name: /^Health/ }).click();
    await page.getByText(/^Log coverage/).click();
    await page.getByText(/^Large recording:/).waitFor();
    await page.screenshot({ path: shotPath("robot-logs-1-full-match"), fullPage: true });

    // Can this session start an upload? Probed with and without the Origin header a browser POST carries, so a
    // refusal says whether it is the same-origin check or the sign-in.
    const probe = async (headers) => {
      const r = await page.request.post(`${base}/api/robot-logs`, { headers: { "content-type": "application/json", ...headers }, data: { sha256: "x" } });
      return `${r.status()} ${(await r.json().catch(() => ({}))).error ?? ""}`;
    };
    const probes = {
      withOrigin: await probe({ origin: base }),
      withoutOrigin: await probe({}),
      list: String((await page.request.get(`${base}/api/robot-logs`)).status()),
    };
    assert.match(probes.withOrigin, /^400 /, `upload start refused: ${JSON.stringify(probes)}`);
    const shared = page.waitForResponse((r) => r.url().endsWith(`/api/robot-logs/${hash}/analysis`) && r.request().method() === "POST", { timeout: 2 * TIMEOUT });
    await page.getByRole("button", { name: "Upload to team" }).click();
    await page.getByText("Uploaded. Teammates can open it from the library.").waitFor({ timeout: 2 * TIMEOUT });
    assert.equal((await shared).status(), 200, "the analysis was saved for the team");
    assert.equal(analysisCalls(calls, "POST").length, 1);
    await page.screenshot({ path: shotPath("robot-logs-2-uploaded"), fullPage: true });
    assert.deepEqual(errors, []);
  } catch (e) {
    await page.screenshot({ path: shotPath("robot-logs-failed-upload"), fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await close();
  }
});

test("a teammate opens the shared analysis without downloading the log, then loads the full log on demand", { timeout: 4 * TIMEOUT }, async () => {
  const { page, errors, calls, close } = await teammate();
  try {
    // A fresh browser knows nothing about the log; its library row shows the team's verdict (152 s, its flags).
    await page.goto(`${base}/logs`);
    const row = page.locator(".rl-log").filter({ hasText: "match" }).first();
    await row.getByText(/· 152 s/).waitFor();
    await page.screenshot({ path: shotPath("robot-logs-3a-library-verdict"), fullPage: true });
    await row.getByRole("button").first().click();
    await page.getByText(/Team's saved analysis/).waitFor();
    assert.deepEqual(fileCalls(calls), [], "the log itself was not downloaded");
    assert.equal(analysisCalls(calls, "GET").length, 1);
    assert.match(await page.locator("body").innerText(), /152\.0 s · \d+ signals/);
    assert.match(page.url(), new RegExp(`log=${hash}`));
    await page.screenshot({ path: shotPath("robot-logs-3-shared-health"), fullPage: true });

    await page.getByRole("tab", { name: "Power" }).click();
    assert.match(await page.locator(".rl-stats").innerText(), /6\.80\s*V/);
    assert.match(await page.locator(".rl-stats").innerText(), /180\s*A/);
    // The battery graph is drawn from the shared, reduced copy.
    await page.locator(".rl-section svg").first().waitFor();
    await page.getByText("Changing which signals are battery voltage and current needs the full log.").waitFor();
    await page.screenshot({ path: shotPath("robot-logs-4-shared-power"), fullPage: true });

    // Health and Power only: graphs of any signal and the field are Studio's, a link beside the tabs.
    assert.deepEqual(await page.getByRole("tablist", { name: "Report sections" }).getByRole("tab").allInnerTexts(), [await page.getByRole("tab", { name: /^Health/ }).innerText(), "Power"]);
    assert.equal(await page.getByRole("link", { name: "Signals and field in Studio" }).getAttribute("href"), `/logs/studio?log=${hash}`);
    assert.equal(await page.getByRole("button", { name: /Play recording/ }).count(), 0, "no pose playback");
    assert.deepEqual(fileCalls(calls), []);

    await page.locator(".rl-full-log").getByRole("button", { name: /^Load full log/ }).click();
    await page.getByText("Agent / custom signal mapping").waitFor({ timeout: 2 * TIMEOUT });
    assert.equal(fileCalls(calls).length, 1, "the log was downloaded once, on request");
    assert.equal(await page.getByText(/Team's saved analysis/).count(), 0);
    await page.screenshot({ path: shotPath("robot-logs-6-full-log-loaded"), fullPage: true });

    // Reopening reads this browser's saved copy: no shared analysis, no download.
    const before = calls.length;
    await page.goto(`${base}/logs?log=${hash}`);
    await page.getByRole("heading", { name: "match.wpilog" }).waitFor({ timeout: 2 * TIMEOUT });
    const again = calls.slice(before);
    assert.deepEqual(fileCalls(again), []);
    assert.deepEqual(analysisCalls(again, "GET"), []);
    assert.equal(await page.getByText(/Team's saved analysis/).count(), 0, "the full parse came back");
    await page.screenshot({ path: shotPath("robot-logs-7-reopened-from-cache"), fullPage: true });
    assert.deepEqual(errors, []);
  } catch (e) {
    await page.screenshot({ path: shotPath("robot-logs-failed-teammate"), fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await close();
  }
});
