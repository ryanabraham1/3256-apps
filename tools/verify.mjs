#!/usr/bin/env node
// Run each changed app's `npm run verify` (lint, typecheck, tests, build) and
// print one pass/fail line per app. Work isn't done until this passes.
//
//   node tools/verify.mjs              # apps changed vs origin/main, plus uncommitted changes
//   node tools/verify.mjs scouting     # just these apps
//   node tools/verify.mjs --all        # every app
//   node tools/verify.mjs --install    # run `npm ci` in each app first (CI does this)
//
// A change under tools/ or .github/ counts as a change to every app, since
// the shared lint rules and scripts live there.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APPS = ["attend", "scouting", "3256tools"];
const SHARED = ["tools/", ".github/"];

const args = process.argv.slice(2);
const install = args.includes("--install");
const all = args.includes("--all");
const named = args.filter((a) => !a.startsWith("--"));
const baseArg = args.find((a) => a.startsWith("--base="));
const base = baseArg ? baseArg.slice("--base=".length) : "origin/main";

for (const name of named) {
  if (!APPS.includes(name)) {
    console.error(`Unknown app "${name}". Apps: ${APPS.join(", ")}`);
    process.exit(2);
  }
}

function git(...gitArgs) {
  return execFileSync("git", gitArgs, { cwd: root, encoding: "utf8" }).trim();
}

function changedFiles() {
  const files = new Set();
  try {
    const mergeBase = git("merge-base", base, "HEAD");
    for (const f of git("diff", "--name-only", mergeBase, "HEAD").split("\n")) if (f) files.add(f);
  } catch {
    console.warn(`Couldn't compare with ${base} (run \`git fetch origin main\`?). Checking uncommitted changes only.`);
  }
  for (const f of git("diff", "--name-only", "HEAD").split("\n")) if (f) files.add(f);
  for (const f of git("ls-files", "--others", "--exclude-standard").split("\n")) if (f) files.add(f);
  return [...files];
}

let apps;
if (all) apps = APPS;
else if (named.length) apps = named;
else {
  const files = changedFiles();
  apps = files.some((f) => SHARED.some((s) => f.startsWith(s)))
    ? APPS
    : APPS.filter((app) => files.some((f) => f.startsWith(app + "/")));
  if (!apps.length) {
    console.log("No app changed, so there is nothing to verify. Use --all to check everything anyway.");
    process.exit(0);
  }
}

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const results = [];
for (const app of apps) {
  const cwd = path.join(root, app);
  console.log(`\n=== ${app}: npm run verify ===`);
  const started = Date.now();
  let ok = true;
  let step = "verify";
  if (install) {
    step = "npm ci";
    ok = spawnSync(npm, ["ci", "--no-audit", "--no-fund"], { cwd, stdio: "inherit", shell: process.platform === "win32" }).status === 0;
  } else if (!fs.existsSync(path.join(cwd, "node_modules"))) {
    console.error(`${app}/node_modules is missing. Run \`npm ci\` in ${app}/ (or pass --install).`);
    ok = false;
    step = "npm ci";
  }
  if (ok) {
    step = "verify";
    ok = spawnSync(npm, ["run", "verify"], { cwd, stdio: "inherit", shell: process.platform === "win32" }).status === 0;
  }
  results.push({ app, ok, step, seconds: Math.round((Date.now() - started) / 1000) });
}

console.log("\n=== verify summary ===");
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.app.padEnd(10)} ${r.ok ? "" : `(${r.step} failed) `}${r.seconds}s`);
}
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.log("\nNot done: fix the failures above and run verify again.");
  process.exit(1);
}
console.log("\nAll checks passed.");
