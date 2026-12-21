// Source-local: runs the real sync action against an in-memory autoscout_job table.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadEdgeHandler } from './edgeHandler';

const TOKEN = 'w'.repeat(40);
type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  afterRead: null as null | (() => void),
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2', () => {
  // Only the PostgREST calls the sync action makes.
  function from(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null;
    let limit = Infinity;
    const run = () => {
      const rows = (state.tables[table] ??= []).filter((r) => filters.every((f) => f(r))).slice(0, limit);
      if (patch) rows.forEach((r) => Object.assign(r, patch));
      const data = rows.map((r) => ({ ...r }));
      if (table === 'autoscout_job' && !patch) state.afterRead?.();
      return { data, error: null };
    };
    const q = {
      select: () => q,
      upsert: () => q,
      order: () => q,
      update: (p: Row) => ((patch = p), q),
      limit: (n: number) => ((limit = n), q),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      is: (k: string, v: unknown) => (filters.push((r) => (r[k] ?? null) === v), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return q;
  }
  return { createClient: () => ({ from }) };
});

const job = (id: string, extra: Row = {}): Row => ({
  id, status: 'queued', cancel_requested: false, claimed_at: null, ...extra,
});

async function sync() {
  const handler = await loadEdgeHandler('autoscout-worker', {});
  const res = await handler(
    new Request('https://example.invalid', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ action: 'sync' }),
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as { jobs: Row[]; cancel: string[] };
}

beforeEach(async () => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TOKEN));
  const token_sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  state.tables = { autoscout_worker_secret: [{ token_sha256 }] };
  state.afterRead = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('does not hand out a job cancelled between the read and the claim', async () => {
  const cancelled = job('a');
  state.tables.autoscout_job = [cancelled, job('b')];
  // What autoscout_cancel does to a job nobody has claimed yet.
  state.afterRead = () => void (cancelled.status = 'cancelled');
  expect((await sync()).jobs.map((j) => j.id)).toEqual(['b']);
  expect(cancelled.claimed_at).toBeNull();
});

it('sends a claimed job again until it is reported, and stops a cancelled one', async () => {
  const claimed_at = '2026-12-01T00:00:00Z';
  state.tables.autoscout_job = [job('a', { claimed_at }), job('b', { claimed_at, cancel_requested: true })];
  const reply = await sync();
  expect(reply.jobs).toEqual([{ id: 'a', status: 'queued', cancel_requested: false }]);
  expect(reply.cancel).toEqual(['b']);
  expect(state.tables.autoscout_job[0].claimed_at).toBe(claimed_at);
});
