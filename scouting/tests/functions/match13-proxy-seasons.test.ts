// Source-local: match13 is a fetch stub, nothing leaves the machine.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadEdgeHandler } from './edgeHandler';

let handler: (req: Request) => Promise<Response>;
let calls: string[];
let statusFor: Record<string, number>;

const season = async (year: number) => {
  const res = await handler(
    new Request(`https://example.invalid/?year=${year}`, { headers: { Authorization: 'Bearer t' } }),
  );
  return (await res.json()) as { available?: boolean; year?: number };
};

beforeEach(async () => {
  calls = [];
  statusFor = {};
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/rpc/is_signed_in')) return new Response('true');
    const year = /years\/(\d+)/.exec(url)![1];
    calls.push(year);
    return new Response(JSON.stringify({ total: 1, teams: [{ teamNumber: 1 }] }), {
      status: statusFor[year] ?? 200,
    });
  });
  handler = await loadEdgeHandler('match13-proxy', {
    MATCH13_API_KEY: 'k',
    SUPABASE_URL: 'https://db.invalid',
    SUPABASE_ANON_KEY: 'anon',
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('a season match13 rejects does not pause the others', async () => {
  statusFor['2027'] = 404;
  expect(await season(2027)).toEqual({ available: false });
  expect(await season(2026)).toMatchObject({ year: 2026 });
  // Still paused itself, so it costs no more of the shared allowance.
  expect(await season(2027)).toEqual({ available: false });
  expect(calls).toEqual(['2027', '2026']);
});

it.each([429, 401, 503])('a %i still pauses every season', async (status) => {
  statusFor['2027'] = status;
  expect(await season(2027)).toEqual({ available: false });
  expect(await season(2026)).toEqual({ available: false });
  expect(calls).toEqual(['2027']);
});
