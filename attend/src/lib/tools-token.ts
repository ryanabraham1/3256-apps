// The sign-in token 3256 Tools hands us (3256tools/lib/attendance-sign-in.ts makes it):
// base64url(JSON payload) + "." + base64url(HMAC-SHA256(secret, that payload text)).
// Kept free of "server-only" so tests can import it; src/lib/auth.ts reads the env.
import { createHmac, timingSafeEqual } from "node:crypto";
import { LEAD_GROUPS, type LeadGroup } from "./types";

export type LeadSession =
  | { role: "admin"; group: null }
  | { role: "subteam"; group: LeadGroup };

/**
 * The session for `lead`, the roster 3256 Tools says this person opens to: "all" or one subteam.
 * Every lead can switch to any roster; only "all" leads delete meetings and move members.
 */
export function leadSession(lead: unknown): LeadSession | null {
  if (lead === "all") return { role: "admin", group: null };
  const group = LEAD_GROUPS.find((name) => name === lead);
  return group ? { role: "subteam", group } : null;
}

export function sameText(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * The session a token gives, when it is genuine, unexpired, meant for this app and the
 * answer to the sign-in this browser started (`state`); else null.
 */
export function readToolsToken(secret: string, token: string, state: string, nowS = Math.floor(Date.now() / 1000)): LeadSession | null {
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) return null;
  if (!sameText(mac, createHmac("sha256", secret).update(payload).digest("base64url"))) return null;
  try {
    const claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (claim.v !== 1 || claim.aud !== "attendance" || claim.state !== state) return null;
    if (typeof claim.exp !== "number" || claim.exp < nowS) return null;
    return leadSession(claim.lead);
  } catch {
    return null;
  }
}
