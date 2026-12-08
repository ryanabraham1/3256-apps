// Sign-in tokens for the scouting app. Scouting runs on its own Supabase project, so
// it can't read our Google session; instead it sends people to /scouting/sign-in, we
// check their team access here, and hand back a short-lived token signed with a secret
// both apps share (SCOUTING_SIGN_IN_SECRET). Scouting's `tools-sign-in` Edge Function
// checks the same signature (supabase/functions/_shared/toolsSignInToken.ts there).
// Kept free of "server-only" so tests can import it; the route reads the env.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SCOUTING_TOKEN_TTL_S = 120;

export type ScoutingClaim = {
  /** Member name to scout as. */
  name: string;
  email: string;
  /** May open the scouting lead dashboard. */
  lead: boolean;
  /** The scouting device's sign-in attempt, echoed back so it can match the reply. */
  state: string;
};

/** The device's state value: random, URL-safe, bounded. */
export function isScoutingState(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

/**
 * The scouting page to send the token to, or null. Only `/auth/tools` on an origin
 * listed in `allowedOrigins` (SCOUTING_APP_URL, comma-separated) is accepted, so a
 * token can never be handed to another site.
 */
export function scoutingReturnUrl(value: unknown, allowedOrigins: string): URL | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const allowed = allowedOrigins
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean)
    .map((o) => {
      try {
        return new URL(o).origin;
      } catch {
        return null;
      }
    });
  if (!allowed.includes(url.origin) || url.pathname !== "/auth/tools" || url.username || url.password) return null;
  url.hash = "";
  url.search = "";
  return url;
}

export function signScoutingToken(secret: string, claim: ScoutingClaim, nowS = Math.floor(Date.now() / 1000)) {
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      aud: "scouting",
      jti: randomBytes(16).toString("base64url"),
      name: claim.name,
      email: claim.email,
      lead: claim.lead,
      state: claim.state,
      iat: nowS,
      exp: nowS + SCOUTING_TOKEN_TTL_S,
    }),
  ).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

/** Test helper mirroring the scouting side's check. */
export function readScoutingToken(secret: string, token: string, nowS = Math.floor(Date.now() / 1000)) {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return claim.aud === "scouting" && claim.exp >= nowS ? claim : null;
}
