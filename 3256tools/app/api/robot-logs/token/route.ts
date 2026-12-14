import { supabaseAdmin } from "@/lib/supabase";
import { newDeviceToken, smallJSON } from "@/lib/robot-logs/access";
import { hashCode, loopbackRedirect, validCode, verifierMatches } from "@/lib/robot-logs/sign-in";
export const runtime = "nodejs";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const MAX_DEVICES = 50;
const refused = () =>
  json({ error: "invalid_grant", message: "This sign-in expired or was already used. Sign in again from Mayhem." }, 400);

/**
 * Mayhem trades an approval code and its PKCE verifier for a device token scoped to robot logs.
 * The code is burned on the first attempt, right or wrong, and works for five minutes at most.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await smallJSON(request);
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  const redirect = loopbackRedirect(body.redirectUri);
  if (!validCode(body.code) || !redirect) return refused();
  try {
    const db = supabaseAdmin();
    const { data: grant, error } = await db
      .from("robot_log_auth_codes")
      .update({ used_at: new Date().toISOString() })
      .eq("code_hash", hashCode(body.code))
      .is("used_at", null)
      .gt("expires_at", new Date().toISOString())
      .select("code_challenge,redirect_uri,device_name,email,name,dashboard_user_id")
      .maybeSingle();
    if (error) return json({ error: "temporarily_unavailable" }, 503);
    if (!grant || grant.redirect_uri !== redirect || !verifierMatches(body.codeVerifier, grant.code_challenge))
      return refused();
    const { count } = await db
      .from("robot_log_devices")
      .select("id", { count: "exact", head: true })
      .is("revoked_at", null);
    if ((count ?? 0) >= MAX_DEVICES)
      return json({ error: "too_many_devices", message: `Revoke an unused device on the team site first (limit ${MAX_DEVICES}).` }, 409);
    const { token, hash } = newDeviceToken();
    const { data: device, error: insert } = await db
      .from("robot_log_devices")
      .insert({ name: grant.device_name, token_hash: hash, kind: "sign-in", created_by: grant.email, created_by_name: grant.name, dashboard_user_id: grant.dashboard_user_id })
      .select("id,name")
      .single();
    if (insert || !device) return json({ error: "temporarily_unavailable" }, 503);
    return json({ token, device, account: { name: grant.name, email: grant.email }, team: "3256", scope: grant.dashboard_user_id ? "robot-logs dashboards" : "robot-logs" });
  } catch {
    return json({ error: "temporarily_unavailable" }, 503);
  }
}
