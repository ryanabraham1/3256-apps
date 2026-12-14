import "server-only";
import { createHash, randomBytes } from "node:crypto";

/**
 * "Sign in with 3256 Tools" for Mayhem desktop: an OAuth-style authorization code flow with PKCE
 * for a native app (RFC 8252). Mayhem listens on a one-shot loopback port, opens
 * /connect/mayhem in the browser, a signed-in teammate approves, and the site redirects to the
 * loopback with a short-lived, single-use code bound to Mayhem's code challenge. Mayhem trades the
 * code and its verifier at /api/robot-logs/token for a revocable device token.
 */

/** How long an approval code can be exchanged. */
export const CODE_TTL_MS = 5 * 60 * 1000;

/** Only Mayhem's own loopback listener may receive a code: http://127.0.0.1:<port>/callback. */
export function loopbackRedirect(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const match = /^http:\/\/127\.0\.0\.1:(\d{4,5})\/callback$/.exec(value);
  if (!match) return null;
  const port = Number(match[1]);
  return port >= 1024 && port <= 65535 ? value : null;
}

/** An S256 code challenge: base64url SHA-256, 43 characters. */
export const validChallenge = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

/** Mayhem's opaque state, echoed back on the redirect. */
export const validState = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(value);

/** RFC 7636 code verifier: 43–128 unreserved characters. */
export const validVerifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(value);

export const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/** Whether the verifier Mayhem presents is the one its challenge was made from. */
export const verifierMatches = (verifier: unknown, challenge: string) =>
  validVerifier(verifier) && s256(verifier) === challenge;

/** A device name as shown in Connected devices: 1–60 printable characters. */
export function deviceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 60);
  return name || null;
}

/** A new approval code. Only its hash is stored. */
export function newCode() {
  const code = randomBytes(32).toString("base64url");
  return { code, hash: createHash("sha256").update(code).digest("hex") };
}
export const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");
export const validCode = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

/** Where the browser goes after Approve or Cancel. */
export function redirectWith(redirect: string, params: Record<string, string>) {
  const url = new URL(redirect);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}
