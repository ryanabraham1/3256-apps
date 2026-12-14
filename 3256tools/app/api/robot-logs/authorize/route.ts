import { getWorkUser } from "@/lib/work-auth";
import { supabaseAdmin } from "@/lib/supabase";
import { smallJSON } from "@/lib/robot-logs/access";
import {
  CODE_TTL_MS,
  deviceName,
  loopbackRedirect,
  newCode,
  redirectWith,
  validChallenge,
  validState,
} from "@/lib/robot-logs/sign-in";
export const runtime = "nodejs";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * A signed-in teammate approves (or cancels) "Sign in with 3256 Tools" for Mayhem on their
 * computer. Approving stores a single-use code bound to Mayhem's PKCE challenge and returns the
 * loopback address to send the browser to. Same-site requests only, never a bearer token.
 */
export async function POST(request: Request) {
  if (request.headers.has("authorization")) return json({ error: "Approve from the team website" }, 403);
  const origin = request.headers.get("origin");
  // NextRequest normalizes 127.0.0.1 to localhost. Use the actual Host (including port)
  // so the browser's exact origin must match even when the URL was normalized.
  const url = new URL(request.url);
  const host = request.headers.get("host") ?? url.host;
  if (origin && origin !== `${url.protocol}//${host}`) return json({ error: "Cross-site request refused" }, 403);
  const user = await getWorkUser();
  if (!user) return json({ error: "Team sign-in required" }, 401);
  let body: Record<string, unknown>;
  try {
    body = await smallJSON(request);
  } catch {
    return json({ error: "Expected sign-in details" }, 400);
  }
  const redirect = loopbackRedirect(body.redirectUri);
  if (!redirect || !validState(body.state))
    return json({ error: "This sign-in link is not from Mayhem. Start again from Mayhem." }, 400);
  if (body.approve !== true) return json({ redirect: redirectWith(redirect, { error: "access_denied", state: body.state }) });
  const name = deviceName(body.device);
  if (body.codeChallengeMethod !== "S256" || !validChallenge(body.codeChallenge) || !name)
    return json({ error: "This sign-in link is incomplete. Start again from Mayhem." }, 400);
  try {
    const db = supabaseAdmin();
    const { code, hash } = newCode();
    // Expired codes are useless; clear them as new ones are made.
    await db.from("robot_log_auth_codes").delete().lt("expires_at", new Date().toISOString());
    const { error } = await db.from("robot_log_auth_codes").insert({
      code_hash: hash,
      code_challenge: body.codeChallenge,
      redirect_uri: redirect,
      device_name: name,
      email: user.email,
      dashboard_user_id: body.dashboards === true ? user.userId : null,
      name: user.name,
      expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    });
    if (error) return json({ error: "Mayhem sign-in needs the robot-log sign-in database migration." }, 503);
    return json({ redirect: redirectWith(redirect, { code, state: body.state }) });
  } catch {
    return json({ error: "Log storage is not configured." }, 503);
  }
}
