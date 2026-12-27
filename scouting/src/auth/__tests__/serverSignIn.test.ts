import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ blocked: false }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
vi.mock('@/pwa/registerPwa', () => ({ getPwaUpdateState: () => ({ pending: false, ...state }) }));

import { watchServerSignIn } from '@/auth/serverSignIn';
import { getToolsAccess } from '@/auth/toolsSignIn';
import { timeoutFetch } from '@/lib/timeoutFetch';

const NOW = 1_800_000_000_000;
let stop: () => void;

function signedIn(at?: number): void {
  localStorage.setItem('tools_sign_in', JSON.stringify({ name: 'Ada', lead: false, at }));
}
async function request(status: number, body: unknown): Promise<Response> {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
  const res = await timeoutFetch('https://x.supabase.co/rest/v1/match');
  await vi.advanceTimersByTimeAsync(0);
  return res;
}
const refusal = (details: string) => ({ code: 'PT401', details, message: 'Sign in' });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  state.blocked = false;
  stop = watchServerSignIn();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('watchServerSignIn', () => {
  it('asks for a sign-in again when the server refuses this device', async () => {
    signedIn(NOW - 1000);
    const res = await request(401, refusal('not_signed_in'));
    expect(getToolsAccess()).toBeNull();
    // The caller can still read the body itself.
    expect(await res.json()).toMatchObject({ code: 'PT401' });
  });

  it('keeps the sign-in when the request just had no session, or failed another way', async () => {
    signedIn();
    await request(401, refusal('no_session'));
    await request(401, { message: 'Invalid JWT' });
    await request(403, refusal('not_signed_in'));
    expect(getToolsAccess()).not.toBeNull();
  });

  it('ignores a refusal of a request sent before the latest sign-in', async () => {
    signedIn(NOW);
    await request(401, refusal('not_signed_in'));
    expect(getToolsAccess()).not.toBeNull();
  });

  it('waits until nobody is in the middle of scouting', async () => {
    signedIn();
    state.blocked = true;
    await request(401, refusal('not_signed_in'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getToolsAccess()).not.toBeNull();
    state.blocked = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(getToolsAccess()).toBeNull();
  });
});
