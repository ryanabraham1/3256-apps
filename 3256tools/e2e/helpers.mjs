// Shared bits for the end-to-end tests: the fake test user, a guard that keeps
// the tests on a local copy of the app, and signing that user in.
//
// The sign-in here is a password sign-in against the LOCAL Supabase that
// e2e/run.mjs starts. Nothing in the app changes for it: the app still only
// offers Google. It works only because seed.sql made this user (with a fake
// Google identity) in the local database. The hosted project has no such user.

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

export const TEST_USER = { email: "e2e-member@example.com", password: "local-e2e-only" };
export const TEST_PART = { id: "e2e00000-0000-4000-8000-0000000000c1", name: "E2E spacer tube" };
export const TEST_PIECE_ID = "e2e00000-0000-4000-8000-0000000000b1";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** True for http(s) URLs on this computer. */
export function isLocal(url) {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * The app and Supabase this run talks to. Refuses anything that isn't on this
 * computer, so the test user and the clicks never reach the real site or data.
 */
export function e2eEnv() {
  const env = {
    baseUrl: process.env.E2E_BASE_URL,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const missing = Object.entries(env)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) throw new Error(`Missing ${missing.join(", ")}. Run the tests with \`npm run test:e2e\`.`);
  if (!isLocal(env.baseUrl) || !isLocal(env.supabaseUrl)) {
    throw new Error(
      `End-to-end tests only run against a local app and a local Supabase (got ${env.baseUrl} and ${env.supabaseUrl}).`,
    );
  }
  return env;
}

/** Service-role client on the LOCAL database, for checking what a click saved. */
export function localDb() {
  const { supabaseUrl, serviceKey } = e2eEnv();
  return createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/**
 * Signs the test user in and returns the app's session cookies, in the exact
 * format the app's own Supabase client writes them, ready for Playwright's
 * context.addCookies().
 */
export async function testUserCookies() {
  const { baseUrl, supabaseUrl, anonKey } = e2eEnv();
  const jar = new Map();
  const client = createServerClient(supabaseUrl, anonKey, {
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
  const { error } = await client.auth.signInWithPassword(TEST_USER);
  if (error) throw new Error(`Test user sign-in failed: ${error.message}. Is the local Supabase seeded (npm run test:e2e)?`);
  // the cookie write can land a tick after the promise
  for (let i = 0; i < 20 && !jar.size; i++) await new Promise((r) => setTimeout(r, 50));
  if (!jar.size) throw new Error("Signed in, but no session cookie was written.");
  return [...jar].map(([name, value]) => ({ name, value, url: baseUrl, httpOnly: true, sameSite: "Lax" }));
}

/** Where screenshots go (gitignored), so a person or an agent can look at the pages. */
export function shotPath(name) {
  const dir = path.resolve(".verify/e2e");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${name}.png`);
}
