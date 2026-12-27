// Source-local: the database is a fetch stub, nothing leaves the machine.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RequireSignIn = (req: Request) => Promise<Response | null>;
let requireSignIn: RequireSignIn;
let requireLead: RequireSignIn;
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
  ({ requireSignIn, requireLead } = (await import(
    /* @vite-ignore */ resolve('supabase/functions/_shared/requireSignIn.ts')
  )) as { requireSignIn: RequireSignIn; requireLead: RequireSignIn });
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
        !/await require(SignIn|Lead)\(req\)/.test(
          readFileSync(`supabase/functions/${n}/index.ts`, 'utf8'),
        ),
    );
    expect(open.sort()).toEqual(own);
  });
});

describe('requireLead', () => {
  const leadDatabase = (signedIn: boolean, lead: unknown, status = 200) =>
    database.mockImplementation(async (url: string) =>
      String(url).endsWith('/is_signed_in')
        ? new Response(JSON.stringify(signedIn))
        : new Response(JSON.stringify(lead), { status }),
    );

  it('lets a lead through', async () => {
    leadDatabase(true, true);
    expect(await requireLead(request('Bearer lead'))).toBeNull();
  });

  it('refuses a signed-in scout', async () => {
    leadDatabase(true, false);
    const res = await requireLead(request('Bearer scout'));
    expect(res?.status).toBe(403);
    expect(await res?.json()).toMatchObject({ code: 'PT403', details: 'not_lead' });
  });

  it('asks a signed-out device to sign in first', async () => {
    leadDatabase(false, true);
    expect((await requireLead(request('Bearer out')))?.status).toBe(401);
  });

  it('fails closed when the lead check fails', async () => {
    leadDatabase(true, { message: 'down' }, 500);
    expect((await requireLead(request('Bearer oops')))?.status).toBe(503);
  });

  it.each(['import-event', 'seed-demo', 'discord-post'])('guards %s', (name) => {
    expect(readFileSync(`supabase/functions/${name}/index.ts`, 'utf8')).toContain(
      'await requireLead(req)',
    );
  });

  it('is kept by every later migration that replaces a lead-only function', () => {
    const dir = 'supabase/migrations';
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    const lock = files.findIndex((f) => f.endsWith('_require_scouting_lead.sql'));
    const names = [
      ...(readFileSync(`${dir}/${files[lock]}`, 'utf8')
        .match(/v_names constant text\[\] := array\[([^\]]+)\]/)?.[1] ?? '')
        .matchAll(/'(\w+)'/g),
    ].map((m) => m[1]);
    expect(names).toContain('delete_event');
    for (const file of files.slice(lock + 1)) {
      const sql = readFileSync(`${dir}/${file}`, 'utf8');
      for (const [definition, name] of sql.matchAll(
        /create or replace function public\.(\w+)[\s\S]*?\$(\w*)\$[\s\S]*?\$\2\$/gi,
      )) {
        if (names.includes(name)) expect(definition, `${name} in ${file}`).toContain('require_lead()');
      }
    }
  });
});
