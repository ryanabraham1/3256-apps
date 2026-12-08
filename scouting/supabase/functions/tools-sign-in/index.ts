// supabase/functions/tools-sign-in/index.ts
// Finishes "Sign in with 3256 Tools". The device brings the token 3256 Tools
// signed (TOOLS_SIGN_IN_SECRET, shared with 3256 Tools' SCOUTING_SIGN_IN_SECRET)
// and its own anonymous session JWT. We check the token and record, for that
// device, the name it may scout as and whether it may open the lead dashboard
// (complete_tools_sign_in). select_scouter then only accepts that name.

import { corsHeaders } from "../_shared/cors.ts";
import { BodyTooLargeError, readJsonBody } from "../_shared/readJsonBody.ts";
import { verifyToolsSignInToken } from "../_shared/toolsSignInToken.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
// Trimmed: a pasted secret often picks up a trailing newline or space.
const SIGN_IN_SECRET = (Deno.env.get("TOOLS_SIGN_IN_SECRET") ?? "").trim();

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY || SIGN_IN_SECRET.length < 32) {
    return json({ error: "Sign-in with 3256 Tools isn't set up yet." }, 503);
  }

  const jwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!jwt) return json({ error: "missing authorization" }, 401);

  let body: { token?: unknown };
  try {
    body = (await readJsonBody(req, 16 * 1024)) as { token?: unknown };
  } catch (err) {
    if (err instanceof BodyTooLargeError) return json({ error: "request too large" }, 413);
    return json({ error: "invalid JSON" }, 400);
  }

  const claim = typeof body?.token === "string"
    ? await verifyToolsSignInToken(SIGN_IN_SECRET, body.token)
    : null;
  if (!claim) return json({ error: "This sign-in expired. Try again." }, 401);

  const service = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await service.auth.getUser(jwt);
  if (userErr || !userData?.user) return json({ error: "invalid session" }, 401);

  const { error } = await service.rpc("complete_tools_sign_in", {
    p_auth_uid: userData.user.id,
    p_name: claim.name,
    p_is_lead: claim.lead,
    p_jti: claim.jti,
    p_expires_at: new Date(claim.exp * 1000).toISOString(),
  });
  if (error) {
    if (error.code === "23505") return json({ error: "This sign-in was already used. Try again." }, 409);
    console.error("complete_tools_sign_in failed", { code: error.code, message: error.message });
    return json({ error: "Couldn't finish signing in. Try again." }, 500);
  }

  return json({ name: claim.name, lead: claim.lead, state: claim.state }, 200);
});
