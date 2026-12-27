// src/auth/toolsSignIn.ts
// "Sign in with 3256 Tools". Scouts and leads use their team Google account from
// 3256 Tools instead of picking a name or typing the lead PIN:
//   1. beginToolsSignIn() sends the browser to 3256 Tools' /scouting/sign-in with a
//      random `state` and our /auth/tools page as the return address.
//   2. 3256 Tools checks the person is on the team and comes back to /auth/tools
//      with a short-lived signed token in the URL fragment.
//   3. finishToolsSignIn() hands the token to the `tools-sign-in` Edge Function,
//      which records (for this device's anonymous session) the name it may scout
//      as and whether it is a lead. select_scouter refuses any other name.
// The result is remembered on the device so the app keeps working offline.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { env } from '@/lib/env';
import { timeoutFetch } from '@/lib/timeoutFetch';
import { ensureAnonSession } from '@/auth/ensureAnonSession';
import { clearCachedScout } from '@/auth/useSession';
import { beginPwaUpdateBlock } from '@/pwa/registerPwa';
import { forgetScouterName, markScouterLoggedOut } from '@/roster/selectScouter';

export const TOOLS_URL: string =
  (import.meta.env.VITE_TOOLS_URL as string | undefined) || 'https://3256tools.vercel.app';

/** The return page 3256 Tools sends people back to. */
export const TOOLS_CALLBACK_PATH = '/auth/tools';

const ACCESS_KEY = 'tools_sign_in';
const PENDING_KEY = 'tools_sign_in_pending';
const PENDING_TTL_MS = 15 * 60_000;
/** How soon after leaving for 3256 Tools a reload counts as having cancelled the trip. */
const RESUME_WINDOW_MS = 10_000;

export interface ToolsAccess {
  /** The scouting roster name this device signed in as. */
  name: string;
  /** May open the lead dashboard. */
  lead: boolean;
}

interface Pending {
  state: string;
  next: string;
  at: number;
  /** Already sent on its way again once (resumeToolsSignIn). */
  resumed?: boolean;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the device just signs in again next time */
  }
}

/** Who this device signed in as, or null. */
export function getToolsAccess(): ToolsAccess | null {
  const access = read<ToolsAccess>(ACCESS_KEY);
  return access && typeof access.name === 'string' && access.name.trim()
    ? { name: access.name, lead: access.lead === true }
    : null;
}

/** When this device last signed in (Date.now()), or 0 if unknown. */
export function toolsSignedInAt(): number {
  const at = read<{ at?: unknown }>(ACCESS_KEY)?.at;
  return typeof at === 'number' ? at : 0;
}

/** Forget this device's sign-in without touching the scouter identity. */
export function clearToolsAccess(): void {
  write(ACCESS_KEY, null);
  window.dispatchEvent(new Event('tools-access-changed'));
}

/**
 * Signing in needs the internet, so warn before signing out offline: the device
 * would be locked until it reconnects. Saved reports stay on the device either way.
 */
export function confirmSignOut(): boolean {
  if (typeof navigator === 'undefined' || navigator.onLine !== false) return true;
  return window.confirm(
    "You're offline. After signing out, nobody can sign in on this device until it has internet again. Sign out anyway?",
  );
}

/** Sign this device out: the next person signs in with their own account. */
export function signOutDevice(): void {
  forgetScouterName();
  // Durable: the anonymous auth.uid stays bound to the old scout row, so without
  // this flag a reload would resolve the previous profile again.
  markScouterLoggedOut();
  clearCachedScout();
  clearToolsAccess();
}

function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Only in-app paths are valid places to return to after signing in. */
export function safeNextPath(next: string | null | undefined): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/scout';
}

/** The 3256 Tools address that starts a sign-in. Exported for tests. */
export function toolsSignInUrl(state: string, origin = window.location.origin): string {
  const url = new URL('/scouting/sign-in', TOOLS_URL);
  url.searchParams.set('return', `${origin}${TOOLS_CALLBACK_PATH}`);
  url.searchParams.set('state', state);
  return url.toString();
}

/** Leave for 3256 Tools; come back to `next` once signed in. */
export function beginToolsSignIn(next: string): void {
  const state = randomState();
  write(PENDING_KEY, { state, next: safeNextPath(next), at: Date.now() } satisfies Pending);
  window.location.assign(toolsSignInUrl(state));
}

/**
 * Applying an app update reloads the page, which cancels a trip to 3256 Tools that
 * had just started: tapping "Sign in" then only seems to refresh the page. Called at
 * startup to carry on with that trip. Tries once per tap, so it can't loop.
 */
export function resumeToolsSignIn(): boolean {
  const pending = read<Pending>(PENDING_KEY);
  if (!pending || pending.resumed || window.location.pathname === TOOLS_CALLBACK_PATH) return false;
  const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  if (navigation?.type !== 'reload' || Date.now() - pending.at > RESUME_WINDOW_MS) return false;
  write(PENDING_KEY, { ...pending, resumed: true } satisfies Pending);
  window.location.assign(toolsSignInUrl(pending.state));
  return true;
}

/**
 * Finish a sign-in from the /auth/tools URL fragment. Returns where to go next.
 * Throws a message fit to show the person when the sign-in can't be finished.
 */
export async function finishToolsSignIn(hash: string): Promise<{ access: ToolsAccess; next: string }> {
  // The token works once, so an app update must not reload the page part-way.
  const allowUpdates = beginPwaUpdateBlock();
  try {
    return await finish(hash);
  } finally {
    allowUpdates();
  }
}

async function finish(hash: string): Promise<{ access: ToolsAccess; next: string }> {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const pending = read<Pending>(PENDING_KEY);
  write(PENDING_KEY, null);
  const state = params.get('state');
  if (!pending || !state || pending.state !== state || Date.now() - pending.at > PENDING_TTL_MS) {
    throw new Error('That sign-in link is out of date. Try signing in again.');
  }
  if (params.get('error') === 'access') {
    throw new Error("That Google account isn't on the team in 3256 Tools. Ask an admin to add it.");
  }
  const token = params.get('token');
  if (!token) throw new Error("Sign-in didn't finish. Try again.");

  await ensureAnonSession().catch(() => {});
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('This device is still connecting. Try again in a moment.');

  const res = await timeoutFetch(`${env.SUPABASE_URL}/functions/v1/tools-sign-in`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.access_token}`,
      apikey: env.SUPABASE_PUBLISHABLE_KEY,
    },
    body: JSON.stringify({ token }),
  });
  const body = (await res.json().catch(() => null)) as
    | { name?: unknown; lead?: unknown; state?: unknown; error?: unknown }
    | null;
  if (!res.ok || typeof body?.name !== 'string' || body.state !== state) {
    throw new Error(typeof body?.error === 'string' ? body.error : "Sign-in didn't finish. Try again.");
  }
  const access: ToolsAccess = { name: body.name, lead: body.lead === true };
  write(ACCESS_KEY, { ...access, at: Date.now() });
  window.dispatchEvent(new Event('tools-access-changed'));
  return { access, next: safeNextPath(pending.next) };
}

/** This device's sign-in, kept current when it changes in this or another tab. */
export function useToolsAccess(): ToolsAccess | null {
  const [access, setAccess] = useState(getToolsAccess);
  useEffect(() => {
    const update = () => setAccess(getToolsAccess());
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === ACCESS_KEY) update();
    };
    window.addEventListener('tools-access-changed', update);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('tools-access-changed', update);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return access;
}
