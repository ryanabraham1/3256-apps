// Source-local: the database is a fetch stub, nothing leaves the machine.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RequireSignIn = (req: Request) => Promise<Response | null>;
let requireSignIn: RequireSignIn;
let database: ReturnType<typeof vi.fn>;

const request = (auth?: string) =>
  new Request('https://example.invalid/', { headers: auth ? { Authorization: auth } : {} });
const answers = (status: number, body: unknown) =>
  database.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

beforeEach(async () => {
  database = vi.fn();
  vi.stubGlobal('fetch', database);
  vi.stubGlobal('Deno', { env: { get: (key: string) => `https://${key}.invalid` } });
  vi.resetModules();
  ({ requireSignIn } = (await import(
    /* @vite-ignore */ resolve('supabase/functions/_shared/requireSignIn.ts')
  )) as { requireSignIn: RequireSignIn });
});
afterEach(() => vi.unstubAllGlobals());

describe('requireSignIn', () => {
  it('lets a signed-in device through and remembers it briefly', async () => {
    answers(200, true);
    expect(await requireSignIn(request('Bearer a'))).toBeNull();
    expect(await requireSignIn(request('Bearer a'))).toBeNull();
    expect(database).toHaveBeenCalledTimes(1);
  });

  it('refuses a request with no session without asking the database', async () => {
    const res = await requireSignIn(request());
    expect(res?.status).toBe(401);
    expect(await res?.json()).toMatchObject({ code: 'PT401', details: 'no_session' });
    expect(database).not.toHaveBeenCalled();
  });

  it.each([
    ['not_signed_in', 401, { code: 'PT401', details: 'not_signed_in' }],
    ['no_session', 401, { code: 'PT401', details: 'no_session' }],
    ['no_session', 401, { code: 'PGRST303', message: 'JWT expired' }],
    ['not_signed_in', 200, false],
  ])('refuses with %s when the database answers %i', async (details, status, body) => {
    answers(status, body);
    const res = await requireSignIn(request('Bearer b'));
    expect(res?.status).toBe(401);
    expect(await res?.json()).toMatchObject({ code: 'PT401', details });
  });

  it('fails closed, and retryably, when the database is unreachable', async () => {
    database.mockRejectedValue(new TypeError('down'));
    expect((await requireSignIn(request('Bearer c')))?.status).toBe(503);
  });

  it('guards every function except the ones with their own secret', () => {
    const own = ['autoscout-worker', 'nexus-webhook', 'tba-webhook', 'tools-sign-in'];
    const names = readdirSync('supabase/functions').filter((n) => n !== '_shared' && !n.includes('.'));
    const open = names.filter(
      (n) =>
        !readFileSync(`supabase/functions/${n}/index.ts`, 'utf8').includes('await requireSignIn(req)'),
    );
    expect(open.sort()).toEqual(own);
  });
});
