#!/usr/bin/env node
// Browser check: open an app's pages in a real browser and fail on anything a
// user would see as broken. This is the same script every session, so agents
// don't write a new throwaway Playwright script each time.
//
// Run it from an app folder (it reads ./browser-check.json):
//   npm run check:browser                    # every page in browser-check.json
//   npm run check:browser -- /dashboard /sync  # just these paths
//   npm run check:browser -- --url https://example.vercel.app   # a deployed copy
//
// Without --url it starts the app's own dev server, checks, and stops it.
// For each page, at desktop and phone size, it:
//   - fails on console errors, uncaught page errors, and same-origin requests
//     that fail or return 4xx/5xx
//   - fails if the page's "expect" text from browser-check.json never shows
//   - saves a full-page screenshot to .verify/browser/ (gitignored)
// and writes .verify/browser/report.md. Exit code 1 means something failed.
//
// An app with "fakeAnonymousSignUp": true in browser-check.json gets a made-up
// answer to Supabase's anonymous sign-up, so a run adds no users to the real
// project and can't hit its sign-up rate limit.
//
// Set BROWSER_CHECK_CHROMIUM to a Chromium binary to use it instead of
// Playwright's own (`npx playwright install chromium`).

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const appDir = process.cwd();
const configPath = path.join(appDir, "browser-check.json");
if (!fs.existsSync(configPath)) {
  console.error(`No browser-check.json in ${appDir}. Run this from an app folder.`);
  process.exit(2);
}
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));

// ---- args -----------------------------------------------------------------
const args = process.argv.slice(2);
let baseUrl = null;
const paths = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--url") baseUrl = args[++i];
  else if (args[i] === "--help" || args[i] === "-h") {
    console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 25).join("\n"));
    process.exit(0);
  } else paths.push(args[i]);
}
if (baseUrl) baseUrl = baseUrl.replace(/\/$/, "");

const routes = config.routes ?? [];
const targets = paths.length
  ? paths.map((p) => routes.find((r) => r.path === p) ?? { path: p, name: p })
  : routes;
if (!targets.length) {
  console.error("Nothing to check: browser-check.json has no routes and no paths were given.");
  process.exit(2);
}

const ignoreConsole = (config.ignoreConsole ?? []).map((s) => new RegExp(s));
const viewports = config.viewports ?? [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
];

// ---- playwright (resolved from the app's own node_modules) -----------------
const requireFromApp = createRequire(path.join(appDir, "package.json"));
let chromium;
try {
  ({ chromium } = requireFromApp("playwright"));
} catch {
  console.error("Playwright isn't installed in this app. Run `npm install` first.");
  process.exit(2);
}

// ---- dev server -------------------------------------------------------------
let server = null;
async function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (server && server.exitCode !== null) throw new Error(`Dev server exited with code ${server.exitCode}.`);
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Dev server didn't answer at ${url} within ${timeoutMs / 1000}s.`);
}

function stopServer() {
  if (!server || server.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
    else process.kill(-server.pid, "SIGTERM");
  } catch {
    // already gone
  }
}
process.on("exit", stopServer);
process.on("SIGINT", () => process.exit(130));

let serverLog = "";
if (!baseUrl) {
  const port = Number(process.env.BROWSER_CHECK_PORT ?? config.port ?? 3000);
  const [cmd, ...cmdArgs] = config.devCommand.map((part) => part.replaceAll("{port}", String(port)));
  console.log(`Starting dev server: ${cmd} ${cmdArgs.join(" ")}`);
  server = spawn(cmd, cmdArgs, {
    cwd: appDir,
    detached: process.platform !== "win32",
    shell: process.platform === "win32",
    env: { ...process.env, BROWSER: "none", PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  baseUrl = `http://localhost:${port}`;
  try {
    await waitForServer(baseUrl, (config.startTimeoutSeconds ?? 120) * 1000);
  } catch (err) {
    console.error(String(err.message ?? err));
    console.error(serverLog.split("\n").slice(-30).join("\n"));
    process.exit(1);
  }
}

// ---- fake anonymous sign-up ---------------------------------------------------
async function fakeAnonymousSignUp(context) {
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "*",
  };
  await context.route("**/auth/v1/signup*", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const now = Math.floor(Date.now() / 1000);
    const user = {
      id: "00000000-0000-4000-8000-000000000000",
      aud: "authenticated",
      role: "authenticated",
      is_anonymous: true,
      app_metadata: {},
      user_metadata: {},
      created_at: new Date().toISOString(),
    };
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { sub: user.id, role: user.role, aud: user.aud, iat: now, exp: now + 3600 };
    return route.fulfill({
      headers: cors,
      json: {
        access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}.browser-check`,
        token_type: "bearer",
        expires_in: 3600,
        expires_at: now + 3600,
        refresh_token: "browser-check",
        user,
      },
    });
  });
}

// ---- check ------------------------------------------------------------------
const outDir = path.join(appDir, ".verify", "browser");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const origin = new URL(baseUrl).origin;

let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_CHECK_CHROMIUM || undefined,
  });
} catch (err) {
  console.error(String(err.message ?? err).split("\n")[0]);
  console.error(
    "Couldn't start Chromium. Run `npx playwright install chromium` in this app, or set BROWSER_CHECK_CHROMIUM to a Chromium/Chrome binary.",
  );
  stopServer();
  process.exit(2);
}
const results = [];

for (const route of targets) {
  for (const vp of viewports) {
    const problems = [];
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      isMobile: vp.isMobile ?? false,
      hasTouch: vp.hasTouch ?? false,
      serviceWorkers: "block",
    });
    if (config.fakeAnonymousSignUp) await fakeAnonymousSignUp(context);
    const page = await context.newPage();
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = msg.text();
      if (ignoreConsole.some((re) => re.test(text))) return;
      problems.push(`console error: ${text.slice(0, 300)}`);
    });
    page.on("pageerror", (err) => problems.push(`uncaught error: ${String(err.message ?? err).slice(0, 300)}`));
    page.on("requestfailed", (req) => {
      if (!req.url().startsWith(origin)) return;
      const why = req.failure()?.errorText ?? "failed";
      if (why.includes("ERR_ABORTED")) return; // navigations and cancelled prefetches
      problems.push(`request failed: ${req.method()} ${req.url().slice(origin.length)} (${why})`);
    });
    page.on("response", (res) => {
      if (!res.url().startsWith(origin) || res.status() < 400) return;
      problems.push(`HTTP ${res.status()}: ${res.request().method()} ${res.url().slice(origin.length)}`);
    });

    const slug = (route.path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home") + `-${vp.name}`;
    const shot = path.join(outDir, `${slug}.png`);
    let finalPath = route.path;
    try {
      await page.goto(baseUrl + route.path, { waitUntil: "load", timeout: 45_000 });
      await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
      if (route.expect) {
        const found = await page
          .getByText(route.expect, { exact: false })
          .first()
          .waitFor({ state: "visible", timeout: 10_000 })
          .then(() => true)
          .catch(() => false);
        if (!found) problems.push(`expected text never showed: "${route.expect}"`);
      }
      await page.waitForTimeout(500);
      const url = new URL(page.url());
      finalPath = url.pathname + url.search;
      if (route.expectPath && url.pathname !== route.expectPath) {
        problems.push(`ended on ${url.pathname}, expected ${route.expectPath}`);
      }
      await page.screenshot({ path: shot, fullPage: true });
    } catch (err) {
      problems.push(`could not load: ${String(err.message ?? err).split("\n")[0]}`);
      await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
    }
    await context.close();
    results.push({ route, vp: vp.name, finalPath, shot: path.relative(appDir, shot), problems });
    const mark = problems.length ? "FAIL" : "ok  ";
    console.log(`${mark} ${route.path} (${vp.name})${finalPath !== route.path ? ` -> ${finalPath}` : ""}`);
    for (const p of problems) console.log(`       ${p}`);
  }
}
await browser.close();
stopServer();

// ---- report -----------------------------------------------------------------
const failed = results.filter((r) => r.problems.length);
const lines = [
  `# Browser check`,
  ``,
  `Checked ${results.length} page views against ${baseUrl}: ${failed.length ? `${failed.length} failed` : "all passed"}.`,
  ``,
  `| Page | Size | Ended on | Result | Screenshot |`,
  `| --- | --- | --- | --- | --- |`,
  ...results.map(
    (r) =>
      `| ${r.route.name ?? r.route.path} (\`${r.route.path}\`) | ${r.vp} | \`${r.finalPath}\` | ${
        r.problems.length ? r.problems.map((p) => p.replaceAll("|", "\\|")).join("<br>") : "ok"
      } | ${path.basename(r.shot)} |`,
  ),
  ``,
  `Look at the screenshots too: this check can't tell if a layout looks wrong.`,
];
fs.writeFileSync(path.join(outDir, "report.md"), lines.join("\n") + "\n");
console.log(`\n${failed.length ? "FAILED" : "PASSED"}: report and screenshots in ${path.relative(appDir, outDir)}/`);
process.exit(failed.length ? 1 : 0);
