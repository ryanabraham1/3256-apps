// What signing in to the team's other apps shares. Those apps run on their own Supabase
// projects, so they can't read our Google session; they send people to a sign-in route
// here, we check their access, and hand back a short-lived token signed with a secret
// that app shares with us (lib/scouting-sign-in.ts, lib/attendance-sign-in.ts).
// Kept free of "server-only" so tests can import it; the routes read the env.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SIGN_IN_TOKEN_TTL_S = 120;

/** The other app's state value: random, URL-safe, bounded. */
export function isSignInState(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

/**
 * The page to send the token to, or null. Only `/auth/tools` on an origin listed in
 * `allowedOrigins` (comma-separated) is accepted, so a token can never be handed to
 * another site.
 */
export function signInReturnUrl(value: unknown, allowedOrigins: string): URL | null {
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

/** `audience` names the app the token is for, so one app's token is no use to another. */
export function signToken(secret: string, audience: string, claim: object, nowS = Math.floor(Date.now() / 1000)) {
  const payload = Buffer.from(
    JSON.stringify({
      ...claim,
      v: 1,
      aud: audience,
      jti: randomBytes(16).toString("base64url"),
      iat: nowS,
      exp: nowS + SIGN_IN_TOKEN_TTL_S,
    }),
  ).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

/** Test helper mirroring the other app's check. */
export function readToken(secret: string, audience: string, token: string, nowS = Math.floor(Date.now() / 1000)) {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return claim.aud === audience && claim.exp >= nowS ? claim : null;
}
