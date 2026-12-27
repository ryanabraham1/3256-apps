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

/** Ask the database a yes/no question about the caller, using the caller's session. */
async function ask(rpc: string, auth: string): Promise<{ status: number; body: unknown } | null> {
  try {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/${rpc}`, {
      method: "POST",
      headers: {
        apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "",
        Authorization: auth,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(8_000),
    });
    return { status: res.status, body: await res.json().catch(() => null) as unknown };
  } catch {
    return null;
  }
}

const cantCheck = () =>
  reply({ error: "Couldn't check your sign-in. Try again in a moment." }, 503);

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

  if (!Deno.env.get("SUPABASE_URL") || !Deno.env.get("SUPABASE_ANON_KEY")) {
    return reply({ error: "function not configured" }, 500);
  }

  const answer = await ask("is_signed_in", auth);
  if (answer?.status === 200 && answer.body === true) {
    if (signedInUntil.size >= MAX_CACHED) signedInUntil.clear();
    signedInUntil.set(auth, Date.now() + CACHE_MS);
    return null;
  }
  if (answer?.status === 200 && answer.body === false) return refused("not_signed_in");
  if (answer?.status === 401 || answer?.status === 403) {
    // An expired or foreign token isn't proof that the device is signed out.
    const details = (answer.body as { details?: unknown } | null)?.details;
    return refused(details === "not_signed_in" ? "not_signed_in" : "no_session");
  }
  return cantCheck();
}

/** Like requireSignIn, but only scouting leads get through. */
export async function requireLead(req: Request): Promise<Response | null> {
  const refused = await requireSignIn(req);
  if (refused) return refused;
  const answer = await ask("is_lead", req.headers.get("Authorization") ?? "");
  if (answer?.status !== 200) return cantCheck();
  if (answer.body === true) return null;
  const message = "Only scouting leads can do this. An admin can turn on Scouting lead " +
    "for you in 3256 Tools, then sign in again.";
  // Same shape as require_lead's refusal from the Data API.
  return reply({ code: "PT403", details: "not_lead", message, error: message }, 403);
}
