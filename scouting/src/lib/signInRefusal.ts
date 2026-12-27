// src/lib/signInRefusal.ts
// Recognizes the server's "sign in with 3256 Tools" refusal (see serverSignIn.ts).

/** SQLSTATE-style code on the refusal; PostgREST turns PT401 into HTTP 401. */
export const SIGN_IN_REQUIRED_CODE = 'PT401';
export const SIGN_IN_REFUSED_EVENT = 'tools-sign-in-refused';

export interface SignInRefusal {
  /** Date.now() when the refused request was sent. */
  requestedAt: number;
}

export function isSignInRequired(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === SIGN_IN_REQUIRED_CODE
  );
}

/**
 * Announce a refusal of this device's session. A request that carried no session
 * (`no_session`) proves nothing: supabase-js falls back to the public key when it
 * can't refresh a good session on bad wifi.
 */
export async function announceSignInRefusal(res: Response, requestedAt: number): Promise<void> {
  if (res.status !== 401) return;
  const body = (await res.clone().json().catch(() => null)) as { details?: unknown } | null;
  if (!isSignInRequired(body) || body?.details !== 'not_signed_in') return;
  window.dispatchEvent(
    new CustomEvent<SignInRefusal>(SIGN_IN_REFUSED_EVENT, { detail: { requestedAt } }),
  );
}
