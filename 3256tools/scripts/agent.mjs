#!/usr/bin/env node
// npm run agent -- <command>: a separate account a coding agent signs in with on a local dev
// server, whose database edits can be undone. See docs/agent.md.
//
//   setup            make the agent account once (a member, with a stand-in Google identity)
//   dev [--port N]   start a dev server (default port 3001) whose writes are logged for undo
//   session [--url]  sign the agent in; prints its session cookies as JSON for a browser
//   changes          list the agent's changes that haven't been undone
//   undo [--dry-run] put back everything the agent changed, newest first, skipping any row
//                    someone else has changed since
//
// Uses NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY
// from .env.local. Needs migration 20261201000000_agent_changes.sql on that project.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

export const AGENT_EMAIL = "agent@3256tools.invalid";
const appDir = path.resolve(import.meta.dirname, "..");
const [command, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(name);
const option = (name, fallback) => {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
};

const envFile = path.join(appDir, ".env.local");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function fail(message) {
  console.error(message);
  process.exit(1);
}
if (!url || !anonKey || !serviceKey)
  fail("Needs NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in .env.local.");

// No x-agent-session header here: these calls set up and undo, and must never be logged.
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const NEEDS_MIGRATION = "Run supabase/migrations/20261201000000_agent_changes.sql on the project first (docs/agent.md).";
const missingFunction = (error) => error && /Could not find the function|does not exist|PGRST202/.test(error.message);

async function agentUser() {
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) fail(`Couldn't list users: ${error.message}`);
    const found = data.users.find((u) => u.email === AGENT_EMAIL);
    if (found || data.users.length < 200) return found ?? null;
  }
}

async function setup() {
  let user = await agentUser();
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({
      email: AGENT_EMAIL,
      email_confirm: true,
      user_metadata: { full_name: "Agent" },
    });
    if (error) fail(`Couldn't create ${AGENT_EMAIL}: ${error.message}`);
    user = data.user;
    console.log(`Made ${AGENT_EMAIL}.`);
  } else console.log(`${AGENT_EMAIL} already exists.`);

  const id = await admin.rpc("agent_add_google_identity", { agent_id: user.id });
  if (missingFunction(id.error)) fail(NEEDS_MIGRATION);
  if (id.error) fail(`Couldn't add the stand-in Google identity: ${id.error.message}`);

  const access = await admin.from("work_access").upsert({ email: AGENT_EMAIL, role: "member", disabled: false }, { onConflict: "email" });
  if (access.error) fail(`Couldn't add workspace access: ${access.error.message}`);
  const claim = await admin.rpc("claim_work_account", { auth_id: user.id });
  if (claim.error) fail(`Couldn't link the account to a member: ${claim.error.message}`);

  await signIn(); // proves it works
  console.log("The agent account is ready: a member named Agent. Start its dev server with `npm run agent -- dev`.");
}

/** Signs the agent in with a one-time link made by the service key (no password, no email sent). */
async function signIn(baseUrl = "http://localhost:3001") {
  const jar = new Map();
  const client = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const c of cookies) {
          if (c.value) jar.set(c.name, c.value);
          else jar.delete(c.name);
        }
      },
    },
  });
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email: AGENT_EMAIL });
  if (link.error) fail(`Couldn't make a sign-in link (run \`npm run agent -- setup\` first?): ${link.error.message}`);
  const { error } = await client.auth.verifyOtp({ type: "magiclink", token_hash: link.data.properties.hashed_token });
  if (error) fail(`Agent sign-in failed: ${error.message}`);
  for (let i = 0; i < 20 && !jar.size; i++) await new Promise((r) => setTimeout(r, 50));
  if (!jar.size) fail("Signed in, but no session cookie was written.");
  return [...jar].map(([name, value]) => ({ name, value, url: baseUrl }));
}

async function dev() {
  const tracked = await admin.rpc("agent_track_tables");
  if (missingFunction(tracked.error)) fail(NEEDS_MIGRATION);
  if (tracked.error) fail(`Couldn't turn on change logging: ${tracked.error.message}`);
  const port = option("--port", "3001");
  console.log(`Logging the agent's changes on ${tracked.data} tables. Dev server: http://localhost:${port}`);
  console.log("Undo them with `npm run agent -- undo`.");
  const child = spawn(path.join(appDir, "node_modules", ".bin", "next"), ["dev", "--port", port], {
    cwd: appDir,
    stdio: "inherit",
    env: { ...process.env, AGENT_SESSION: "1" },
  });
  child.on("exit", (code) => process.exit(code ?? 0));
}

async function changes() {
  const { data, error } = await admin
    .from("agent_changes")
    .select("id, at, table_name, op, pk")
    .is("undone_at", null)
    .order("id", { ascending: false });
  if (error) fail(/agent_changes/.test(error.message) ? NEEDS_MIGRATION : error.message);
  if (!data.length) return console.log("No changes to undo.");
  for (const c of data) console.log(`#${c.id}  ${c.at}  ${c.op.padEnd(6)} ${c.table_name} ${JSON.stringify(c.pk)}`);
  console.log(`\n${data.length} change${data.length === 1 ? "" : "s"}. Undo with \`npm run agent -- undo\`.`);
}

async function undo() {
  const dry = flag("--dry-run");
  const { data, error } = await admin.rpc("agent_undo", { dry_run: dry });
  if (missingFunction(error)) fail(NEEDS_MIGRATION);
  if (error) fail(`Undo failed, nothing was changed: ${error.message}`);
  if (!data.length) return console.log("Nothing to undo.");
  for (const r of data) console.log(`#${r.change_id}  ${r.op.padEnd(6)} ${r.table_name} ${JSON.stringify(r.pk)}  → ${r.result}`);
  const problems = data.filter((r) => /^(conflict|error)/.test(r.result));
  console.log(`\n${dry ? "Would undo" : "Undid"} ${data.length - problems.length} of ${data.length}.${problems.length ? ` ${problems.length} left as they are (see above).` : ""}`);
  if (problems.length) process.exitCode = 1;
}

const commands = {
  setup,
  dev,
  changes,
  undo,
  session: async () => console.log(JSON.stringify(await signIn(option("--url", "http://localhost:3001")), null, 2)),
};
if (!commands[command]) fail(`Usage: npm run agent -- ${Object.keys(commands).join(" | ")}`);
await commands[command]();
