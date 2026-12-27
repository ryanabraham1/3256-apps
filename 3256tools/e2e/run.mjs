#!/usr/bin/env node
// npm run test:e2e: end-to-end tests on a local copy of the app, signed in as a
// fake test user. Nothing here touches the hosted Supabase project or the live site.
//
//   1. Starts a local Supabase in Docker (Supabase CLI, config in e2e/supabase/)
//      and resets it: every migration in ../supabase/migrations, then
//      e2e/supabase/seed.sql (the test user and test parts).
//   2. Builds the app and starts it on http://127.0.0.1:3100 against that database.
//   3. Runs e2e/*.test.mjs in a real Chromium (app.test.mjs last). Screenshots go to
//      .verify/e2e/, tutorial videos to .verify/e2e/videos/.
//
// Needs Docker running, the Supabase CLI (`supabase` on PATH, or set SUPABASE_BIN)
// and Playwright's Chromium (`npx playwright install chromium`, or BROWSER_CHECK_CHROMIUM).
//
//   npm run test:e2e                 # everything
//   npm run test:e2e -- --no-build   # reuse the last build (only after a build from this script)
//   npm run test:e2e -- --stop       # stop the local Supabase afterwards
//   npm run test:e2e -- --demos      # record the walkthroughs in e2e/demos/ (videos in .verify/e2e-videos/)

import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isLocal } from "./helpers.mjs";

const appDir = path.resolve(import.meta.dirname, "..");
const e2eDir = path.join(appDir, "e2e");
const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const supabaseBin = process.env.SUPABASE_BIN ?? "supabase";

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd: appDir, stdio: opts.capture ? ["ignore", "pipe", "inherit"] : "inherit", encoding: "utf8", env: opts.env ?? process.env });
  if (r.error) throw r.error;
  if (r.status !== 0 && !opts.allowFail) {
    console.error(`\n${cmd} ${cmdArgs.join(" ")} failed (exit ${r.status}).`);
    process.exit(r.status ?? 1);
  }
  return r;
}
const supabase = (cmdArgs, opts) => run(supabaseBin, [...cmdArgs, "--workdir", e2eDir], opts);

// ---- 1. local Supabase --------------------------------------------------------
if (spawnSync(supabaseBin, ["--version"], { stdio: "ignore" }).error) {
  console.error("The Supabase CLI isn't installed. See https://supabase.com/docs/guides/local-development/cli/getting-started, or set SUPABASE_BIN.");
  process.exit(2);
}
// the local database gets exactly the app's migrations
const migrations = path.join(e2eDir, "supabase", "migrations");
fs.rmSync(migrations, { recursive: true, force: true });
fs.cpSync(path.join(appDir, "supabase", "migrations"), migrations, { recursive: true });

const running = supabase(["status"], { capture: true, allowFail: true }).status === 0;
if (running) {
  console.log("Local Supabase is running; resetting it to the migrations + seed.");
  supabase(["db", "reset"]);
} else {
  console.log("Starting local Supabase (first run pulls Docker images; that takes a few minutes).");
  supabase(["start"]); // applies migrations + seed on a fresh database
}

const status = supabase(["status", "-o", "env"], { capture: true }).stdout;
const vars = Object.fromEntries(
  [...status.matchAll(/^([A-Z_]+)="?([^"\n]*)"?$/gm)].map((m) => [m[1], m[2]]),
);
const supabaseUrl = vars.API_URL;
const anonKey = vars.ANON_KEY ?? vars.PUBLISHABLE_KEY;
const serviceKey = vars.SERVICE_ROLE_KEY ?? vars.SECRET_KEY;
if (!supabaseUrl || !anonKey || !serviceKey) {
  console.error("Couldn't read the local Supabase URL and keys from `supabase status -o env`.");
  process.exit(1);
}
if (!isLocal(supabaseUrl)) {
  console.error(`Refusing to run: Supabase URL ${supabaseUrl} isn't on this computer.`);
  process.exit(1);
}

// Process env beats .env.local in Next.js, so these point the app at the local
// database even if .env.local has the real project. Optional integrations are
// blanked so nothing posts anywhere from a test run.
// A throwaway Discord app key for this run: the app checks requests against the public
// half, and e2e/discord.test.mjs signs fake Discord requests with the private half.
const discordKey = generateKeyPairSync("ed25519");
const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  // Discord posts go to a catcher e2e/discord.test.mjs runs on this port, never to Discord.
  E2E_WEBHOOK_PORT: String(PORT + 1),
  DISCORD_WEBHOOK_URL: `http://127.0.0.1:${PORT + 1}/updates`,
  DISCORD_TASKS_WEBHOOK_URL: `http://127.0.0.1:${PORT + 1}/tasks`,
  DISCORD_PIT_WEBHOOK_URL: `http://127.0.0.1:${PORT + 1}/pit`,
  // Discord's API and CDN: edited replies and attachment downloads go to the same catcher.
  DISCORD_API_URL: `http://127.0.0.1:${PORT + 1}/api`,
  VERCEL_PROJECT_PRODUCTION_URL: "",
  DISCORD_PUBLIC_KEY: Buffer.from(discordKey.publicKey.export({ format: "jwk" }).x, "base64url").toString("hex"),
  E2E_DISCORD_PRIVATE_KEY: discordKey.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  // Scouting app sign-in (app/scouting/sign-in): a throwaway secret for this run.
  SCOUTING_SIGN_IN_SECRET: randomBytes(32).toString("hex"),
  SCOUTING_APP_URL: "http://scout.e2e.invalid",
  // Attendance app sign-in (app/attendance/sign-in), likewise.
  ATTENDANCE_SIGN_IN_SECRET: randomBytes(32).toString("hex"),
  ATTENDANCE_APP_URL: "http://attend.e2e.invalid",
  ROBOT_LOG_UPLOAD_TOKEN: "",
  ONSHAPE_BASE_URL: "",
  NEXT_TELEMETRY_DISABLED: "1",
  E2E_BASE_URL: BASE_URL,
};

// ---- 2. the app -------------------------------------------------------------------
const nextBin = path.join(appDir, "node_modules", ".bin", process.platform === "win32" ? "next.cmd" : "next");
if (!fs.existsSync(nextBin)) {
  console.error("Run `npm install` in 3256tools first.");
  process.exit(2);
}
if (!args.has("--no-build")) run(nextBin, ["build"], { env });

console.log(`Starting the app on ${BASE_URL}`);
const server = spawn(nextBin, ["start", "-H", "127.0.0.1", "-p", String(PORT)], {
  cwd: appDir,
  env,
  detached: process.platform !== "win32",
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
function stopServer() {
  if (server.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
    else process.kill(-server.pid, "SIGTERM");
  } catch {
    // already gone
  }
}
process.on("exit", stopServer);
process.on("SIGINT", () => process.exit(130));

const deadline = Date.now() + 90_000;
for (;;) {
  if (server.exitCode !== null) {
    console.error(`The app exited (code ${server.exitCode}).\n${serverLog}`);
    process.exit(1);
  }
  try {
    const res = await fetch(`${BASE_URL}/login`, { redirect: "manual" });
    if (res.status < 500) break;
  } catch {
    // not up yet
  }
  if (Date.now() > deadline) {
    console.error(`The app didn't answer at ${BASE_URL} within 90s.\n${serverLog}`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 1000));
}

// ---- 3. the tests -------------------------------------------------------------------
// --demos runs the recorded walkthroughs in e2e/demos/ instead of the tests
const demos = args.has("--demos");
fs.rmSync(path.join(appDir, ".verify", demos ? "e2e-videos" : "e2e"), { recursive: true, force: true });
const testDir = demos ? path.join(e2eDir, "demos") : e2eDir;
const suffix = demos ? ".demo.mjs" : ".test.mjs";
// Each file on its own, app.test.mjs last: its last test changes data (Mark cut)
// that the others look at, and node --test sorts the files it's given.
const files = fs.readdirSync(testDir).filter((f) => f.endsWith(suffix));
const ordered = [...files.filter((f) => f !== "app.test.mjs").sort(), ...files.filter((f) => f === "app.test.mjs")];
let failed = 0;
for (const f of ordered) {
  const rel = path.relative(appDir, path.join(testDir, f));
  console.log(`\n── ${rel}`);
  const r = run(process.execPath, ["--test", "--test-concurrency=1", rel], { env, allowFail: true });
  if (r.status !== 0) failed = r.status ?? 1;
}
const result = { status: failed };

stopServer();
if (result.status !== 0) {
  console.error("\nApp log (last 60 lines):\n" + serverLog.split("\n").slice(-60).join("\n"));
}
if (args.has("--stop")) supabase(["stop"], { allowFail: true });
else console.log(`\nLocal Supabase is still running. Stop it with: supabase stop --workdir e2e`);
console.log(demos ? "Videos: .verify/e2e-videos/" : "Screenshots: .verify/e2e/  Tutorial videos: .verify/e2e/videos/");
process.exit(result.status ?? 1);
