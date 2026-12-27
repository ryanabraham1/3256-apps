// supabase/functions/_shared/requireSignIn.ts
// Browser-facing functions only answer devices signed in with 3256 Tools. Asks the
// database with the caller's own session, so the rule lives in one place
// (require_sign_in, 20261227200000_require_tools_sign_in.sql). Webhooks and the
// Auto-Scout worker have their own secrets and don't use this.

import { corsHeaders } from "./cors.ts";

const CACHE_MS = 60_000;
const MAX_CACHED = 500;
const signedInUntil = new Map<string, number>();

function reply(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** null when the caller is signed in; otherwise the response to send back. */
export async function requireSignIn(req: Request): Promise<Response | null> {
  const refused = (details: string) =>
    // Same shape as the Data API's refusal, so the app handles both alike.
    reply({
      code: "PT401",
      details,
      message: "Sign in with 3256 Tools to use scouting.",
      error: "Sign in with 3256 Tools to use scouting.",
    }, 401);

  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S/i.test(auth)) return refused("no_session");
  if ((signedInUntil.get(auth) ?? 0) > Date.now()) return null;

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!url || !anonKey) return reply({ error: "function not configured" }, 500);

  try {
    const res = await fetch(`${url}/rest/v1/rpc/is_signed_in`, {
      method: "POST",
      headers: { apikey: anonKey, Authorization: auth, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(8_000),
    });
    const body = await res.json().catch(() => null) as unknown;
    if (res.ok && body === true) {
      if (signedInUntil.size >= MAX_CACHED) signedInUntil.clear();
      signedInUntil.set(auth, Date.now() + CACHE_MS);
      return null;
    }
    if (res.ok && body === false) return refused("not_signed_in");
    if (res.status === 401 || res.status === 403) {
      // An expired or foreign token isn't proof that the device is signed out.
      const details = (body as { details?: unknown } | null)?.details;
      return refused(details === "not_signed_in" ? "not_signed_in" : "no_session");
    }
  } catch {
    // Fall through: the database couldn't be asked.
  }
  return reply({ error: "Couldn't check your sign-in. Try again in a moment." }, 503);
}
