import "server-only";

import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { randomBytes } from "node:crypto";
import { leadSession, readToolsToken, sameText, type LeadSession } from "@/lib/tools-token";

export type { LeadSession };

const SESSION_COOKIE = "attendance_session";
const STATE_COOKIE = "attendance_sign_in";
// Leads are assigned in 3256 Tools and only checked at sign-in, so this is also how long
// someone keeps access after an admin takes it away.
const SESSION_SECONDS = 12 * 60 * 60;
const SIGN_IN_SECONDS = 10 * 60;

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
} as const;

function sessionSecret() {
  const value = process.env.SESSION_SECRET;
  if (!value) {
    if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET is not configured.");
    return new TextEncoder().encode("development-only-attendance-session-secret");
  }
  return new TextEncoder().encode(value);
}

/** The secret shared with 3256 Tools, or null when sign-in isn't set up. */
function signInSecret() {
  const value = process.env.ATTENDANCE_SIGN_IN_SECRET;
  return value && value.length >= 32 ? value : null;
}

export type SignInError = "access" | "setup" | "failed";

/** Starts a sign-in: remembers it in this browser and returns the 3256 Tools address to go to. */
export async function startToolsSignIn(origin: string): Promise<string> {
  if (!signInSecret()) return "/login?error=setup";
  const state = randomBytes(24).toString("base64url");
  (await cookies()).set(STATE_COOKIE, state, { ...cookieOptions, maxAge: SIGN_IN_SECONDS });
  const url = new URL("/attendance/sign-in", process.env.TOOLS_URL || "https://3256tools.vercel.app");
  url.searchParams.set("return", `${origin}/auth/tools`);
  url.searchParams.set("state", state);
  return url.href;
}

/** Finishes a sign-in with what 3256 Tools sent back. Null means signed in. */
export async function finishToolsSignIn(params: URLSearchParams): Promise<SignInError | null> {
  const jar = await cookies();
  const state = jar.get(STATE_COOKIE)?.value;
  jar.delete(STATE_COOKIE); // each sign-in finishes once
  if (!state || !sameText(params.get("state") ?? "", state)) return "failed";
  const secret = signInSecret();
  if (!secret) return "setup";
  if (params.get("error") === "access") return "access";
  const session = readToolsToken(secret, params.get("token") ?? "", state);
  if (!session) return "failed";
  const token = await new SignJWT({ lead: session.group ?? "all" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(sessionSecret());
  jar.set(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS });
  return null;
}

async function getLeadSession(): Promise<LeadSession | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionSecret());
    return leadSession(payload.lead);
  } catch {
    return null;
  }
}

export async function isLead() {
  return (await getLeadSession()) !== null;
}

export async function requireLead(): Promise<LeadSession> {
  const session = await getLeadSession();
  if (!session) redirect("/login");
  return session;
}

export function scopedGroup(session: LeadSession) {
  return session.role === "subteam" ? session.group : undefined;
}

export async function deleteLeadSession() {
  (await cookies()).delete(SESSION_COOKIE);
}
