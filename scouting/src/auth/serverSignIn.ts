// src/auth/serverSignIn.ts
// The server refuses devices that haven't signed in with 3256 Tools (HTTP 401 with
// code PT401, from require_sign_in or an Edge Function's requireSignIn). A device can
// still remember a sign-in the server doesn't have: its session was replaced, or it
// signed in before the server kept a record. Then the app has to ask again.
import { clearToolsAccess, getToolsAccess, toolsSignedInAt } from '@/auth/toolsSignIn';
import { SIGN_IN_REFUSED_EVENT, type SignInRefusal } from '@/lib/signInRefusal';
import { getPwaUpdateState } from '@/pwa/registerPwa';

const RECHECK_MS = 5_000;

/**
 * Show the sign-in wall when the server says this device isn't signed in. Never in
 * the middle of scouting a match or a pit: that waits until the screen is closed.
 * Saved reports stay queued on the device throughout.
 */
export function watchServerSignIn(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const apply = (requestedAt: number): void => {
    timer = null;
    // Signed in since that request went out: the refusal is out of date.
    if (!getToolsAccess() || toolsSignedInAt() >= requestedAt) return;
    if (getPwaUpdateState().blocked) {
      timer = setTimeout(() => apply(requestedAt), RECHECK_MS);
      return;
    }
    clearToolsAccess();
  };
  const onRefused = (event: Event): void => {
    if (!timer) apply((event as CustomEvent<SignInRefusal>).detail.requestedAt);
  };
  window.addEventListener(SIGN_IN_REFUSED_EVENT, onRefused);
  return () => {
    window.removeEventListener(SIGN_IN_REFUSED_EVENT, onRefused);
    if (timer) clearTimeout(timer);
  };
}
