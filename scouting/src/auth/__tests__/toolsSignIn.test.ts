import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 'jwt' } } }) },
  },
}));
vi.mock('@/auth/ensureAnonSession', () => ({ ensureAnonSession: () => Promise.resolve() }));

import {
  confirmSignOut,
  finishToolsSignIn,
  getToolsAccess,
  resumeToolsSignIn,
  safeNextPath,
  signOutDevice,
  toolsSignInUrl,
} from '@/auth/toolsSignIn';
import { getPwaUpdateState } from '@/pwa/registerPwa';

const STATE = 'state_1234567890abcdef';

function pending(state = STATE, next = '/dashboard', at = Date.now()): void {
  localStorage.setItem('tools_sign_in_pending', JSON.stringify({ state, next, at }));
}

function reply(status: number, body: unknown): void {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))));
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('toolsSignIn', () => {
  it('only returns to in-app paths', () => {
    expect(safeNextPath('/dashboard?tab=board')).toBe('/dashboard?tab=board');
    expect(safeNextPath('//evil.example.com')).toBe('/scout');
    expect(safeNextPath('/\\evil.example.com')).toBe('/scout');
    expect(safeNextPath('https://evil.example.com')).toBe('/scout');
    expect(safeNextPath(null)).toBe('/scout');
  });

  it('sends people to 3256 Tools with our callback and state', () => {
    const url = new URL(toolsSignInUrl(STATE, 'https://scout.example.com'));
    expect(url.pathname).toBe('/scouting/sign-in');
    expect(url.searchParams.get('return')).toBe('https://scout.example.com/auth/tools');
    expect(url.searchParams.get('state')).toBe(STATE);
  });

  it('finishes a sign-in and remembers the name and lead access', async () => {
    pending();
    reply(200, { name: 'Ada', lead: true, state: STATE });
    const result = await finishToolsSignIn(`#token=t.k&state=${STATE}`);
    expect(result).toEqual({ access: { name: 'Ada', lead: true }, next: '/dashboard' });
    expect(getToolsAccess()).toEqual({ name: 'Ada', lead: true });
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ token: 't.k' });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt');
    // The pending attempt is used up.
    expect(localStorage.getItem('tools_sign_in_pending')).toBeNull();
  });

  it('rejects a reply that does not match this device’s attempt', async () => {
    pending('another_state_123456789');
    await expect(finishToolsSignIn(`#token=t.k&state=${STATE}`)).rejects.toThrow(/out of date/);
    await expect(finishToolsSignIn(`#token=t.k&state=${STATE}`)).rejects.toThrow(/out of date/);
    pending(STATE, '/scout', Date.now() - 60 * 60_000);
    await expect(finishToolsSignIn(`#token=t.k&state=${STATE}`)).rejects.toThrow(/out of date/);
    expect(getToolsAccess()).toBeNull();
  });

  it('explains when the account is not on the team or the server refuses', async () => {
    pending();
    await expect(finishToolsSignIn(`#error=access&state=${STATE}`)).rejects.toThrow(/isn't on the team/);
    pending();
    reply(409, { error: 'This sign-in was already used. Try again.' });
    await expect(finishToolsSignIn(`#token=t.k&state=${STATE}`)).rejects.toThrow(/already used/);
    expect(getToolsAccess()).toBeNull();
  });

  describe('a reload just after tapping Sign in', () => {
    const assign = vi.fn();
    const load = (type: string, pathname = '/scout') => {
      vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type }] as never);
      vi.stubGlobal('location', { pathname, origin: 'https://scout.example.com', assign });
    };
    beforeEach(() => assign.mockClear());

    it('carries on to 3256 Tools, once', () => {
      pending();
      load('reload');
      expect(resumeToolsSignIn()).toBe(true);
      expect(new URL(assign.mock.calls[0][0] as string).searchParams.get('state')).toBe(STATE);
      expect(resumeToolsSignIn()).toBe(false);
      expect(assign).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['no sign-in was started', 'reload', '/scout', null],
      ['it started a while ago', 'reload', '/scout', 60_000],
      ['the person came back themselves', 'back_forward', '/scout', 0],
      ['3256 Tools already sent them back', 'reload', '/auth/tools', 0],
    ])('stays put when %s', (_why, type, path, age) => {
      if (age !== null) pending(STATE, '/scout', Date.now() - age);
      load(type, path);
      expect(resumeToolsSignIn()).toBe(false);
      expect(assign).not.toHaveBeenCalled();
    });
  });

  it('holds app updates back until the sign-in is finished', async () => {
    pending();
    let blockedDuring = false;
    vi.stubGlobal('fetch', vi.fn(() => {
      blockedDuring = getPwaUpdateState().blocked;
      return Promise.resolve(new Response(JSON.stringify({ name: 'Ada', state: STATE })));
    }));
    await finishToolsSignIn(`#token=t.k&state=${STATE}`);
    expect(blockedDuring).toBe(true);
    expect(getPwaUpdateState().blocked).toBe(false);
  });

  it('signs the device out', () => {
    localStorage.setItem('tools_sign_in', JSON.stringify({ name: 'Ada', lead: true }));
    localStorage.setItem('my_scouter_name', 'Ada');
    signOutDevice();
    expect(getToolsAccess()).toBeNull();
    expect(localStorage.getItem('my_scouter_name')).toBeNull();
    expect(localStorage.getItem('scouter_logged_out')).toBe('1');
  });

  it('asks before signing out offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(confirmSignOut()).toBe(false);
    expect(confirm).toHaveBeenCalled();
  });
});
