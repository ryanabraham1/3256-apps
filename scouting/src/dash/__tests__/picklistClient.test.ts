import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the browser supabase client exactly like the other *Client tests.
// `from()` returns a chainable builder; the read chain ends at `.maybeSingle()`
// and resolves to { data, error }. Saves run against an in-memory table.
const maybeSingle = vi.fn();
const eq = vi.fn(() => ({ maybeSingle }));
const select = vi.fn(() => ({ eq }));
const readOnlyTable = (_table: string): unknown => ({ select });
const from = vi.fn(readOnlyTable);

vi.mock('@/lib/supabase', () => ({
  // Wrapped in a closure: vi.mock factories are hoisted above `const from`,
  // so the mock must reference it lazily, not capture it eagerly.
  supabase: { from: (table: string) => from(table) },
}));

import { queryClient } from '@/lib/queryPersist';
import {
  clearPicklistDraft,
  getCachedPicklist,
  getPicklist,
  savePicklist,
  storePicklistDraft,
} from '../picklistClient';
import type { PicklistEntry } from '../picklistClient';
import { picklistServer, type PicklistServer } from './picklistServer';

beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
  from.mockReset();
  from.mockImplementation(readOnlyTable);
  select.mockClear();
  eq.mockClear();
  maybeSingle.mockReset();
});

describe('getPicklist', () => {
  it('returns [] when no row exists for the event', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    const result = await getPicklist('2026casnv');

    expect(result).toEqual([]);
    expect(from).toHaveBeenCalledWith('picklist');
    expect(select).toHaveBeenCalledWith('entries,updated_at');
    expect(eq).toHaveBeenCalledWith('event_key', '2026casnv');
  });

  it('maps the entries jsonb of an existing row, preserving set fields', async () => {
    const entries: PicklistEntry[] = [
      { teamNumber: 254, tier: 'A', note: 'fast', tierType: 'first', dnp: true },
      { teamNumber: 3256, tier: null, note: null, tierType: 'second', dnp: false },
    ];
    maybeSingle.mockResolvedValue({ data: { entries }, error: null });

    const result = await getPicklist('2026casnv');

    expect(result).toEqual(entries);
  });

  it('normalizes legacy entries lacking dnp/tierType to false/null', async () => {
    const entries = [
      { teamNumber: 254, tier: 'A', note: 'fast' },
      { teamNumber: 3256, tier: null, note: null },
    ];
    maybeSingle.mockResolvedValue({ data: { entries }, error: null });

    const result = await getPicklist('2026casnv');

    expect(result).toEqual([
      { teamNumber: 254, tier: 'A', note: 'fast', dnp: false, tierType: null },
      { teamNumber: 3256, tier: null, note: null, dnp: false, tierType: null },
    ]);
  });

  it('throws when the read errors', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(getPicklist('2026casnv')).rejects.toEqual({ message: 'boom' });
  });

  it("applies this device's unsaved edits, but caches only the server's list", async () => {
    maybeSingle.mockResolvedValue({
      data: { entries: [{ teamNumber: 118 }, { teamNumber: 254 }], updated_at: 'v2' },
      error: null,
    });
    const text = storePicklistDraft(
      '2026casnv',
      [{ teamNumber: 254 }],
      [{ teamNumber: 254, note: 'unsaved' }],
    );

    expect((await getPicklist('2026casnv')).map((e) => [e.teamNumber, e.note ?? null])).toEqual([
      [118, null],
      [254, 'unsaved'],
    ]);
    expect(getCachedPicklist('2026casnv')?.map((e) => e.note ?? null)).toEqual([null, null]);

    clearPicklistDraft('2026casnv', 'some other draft'); // not ours to drop
    expect(await getPicklist('2026casnv')).toHaveLength(2);
    expect((await getPicklist('2026casnv'))[1].note).toBe('unsaved');
    clearPicklistDraft('2026casnv', text);
    expect((await getPicklist('2026casnv'))[1].note ?? null).toBeNull();
  });
});

describe('savePicklist', () => {
  const EVENT = '2026casnv';
  let server: PicklistServer;
  beforeEach(() => {
    server = picklistServer();
    from.mockImplementation(server.from);
  });

  it('creates the row for an event without one, keeping every field', async () => {
    const entries: PicklistEntry[] = [
      { teamNumber: 254, tier: 'A', note: null, tierType: 'first', dnp: true },
    ];

    const saved = await savePicklist(EVENT, entries, { entries: [], updatedAt: null });

    expect(from).toHaveBeenCalledWith('picklist');
    expect(server.rows.get(EVENT)?.entries).toEqual(entries);
    expect(saved).toEqual({ entries, updatedAt: server.rows.get(EVENT)?.updated_at });
  });

  it('saves over the version it was edited from and updates both local copies', async () => {
    const base = server.put(EVENT, [{ teamNumber: 254 }]);
    const entries: PicklistEntry[] = [{ teamNumber: 254, note: 'fast' }];

    const saved = await savePicklist(EVENT, entries, base);
    expect(saved.entries).toBe(entries);
    expect(server.teams(EVENT)).toEqual(['254:fast']);
    expect(queryClient.getQueryData(['picklist', EVENT])).toBe(entries);
    expect(getCachedPicklist(EVENT)?.[0]?.note).toBe('fast');

    // The returned version is good for the next save.
    await savePicklist(EVENT, [], saved);
    expect(server.teams(EVENT)).toEqual([]);
    expect(server.writes).toHaveLength(2);
  });

  it("merges a teammate's newer save instead of overwriting it", async () => {
    const base = server.put(EVENT, [{ teamNumber: 254 }, { teamNumber: 1678 }]);
    server.put(EVENT, [
      { teamNumber: 118 },
      { teamNumber: 254 },
      { teamNumber: 1678, note: 'battery problems' },
      { teamNumber: 9999, dnp: true },
    ]);

    const saved = await savePicklist(
      EVENT,
      [{ teamNumber: 254, note: 'ok' }, { teamNumber: 1678 }],
      base,
    );

    expect(server.teams(EVENT)).toEqual(['118', '254:ok', '1678:battery problems', '9999x']);
    expect(saved.entries.map((e) => e.teamNumber)).toEqual([118, 254, 1678, 9999]);
  });

  it('merges when a teammate created the row first', async () => {
    server.put(EVENT, [{ teamNumber: 118 }]);
    await savePicklist(EVENT, [{ teamNumber: 254 }], { entries: [], updatedAt: null });
    expect(server.teams(EVENT)).toEqual(['118', '254']);
  });

  it('writes nothing when the server already has the same list', async () => {
    const base = server.put(EVENT, [{ teamNumber: 254 }]);
    const current = server.put(EVENT, [{ teamNumber: 254, note: 'fast' }]);
    const saved = await savePicklist(EVENT, [{ teamNumber: 254, note: 'fast' }], base);
    expect(server.writes).toHaveLength(0);
    expect(saved.updatedAt).toBe(current.updatedAt);
  });

  it('puts the list back if the row was deleted rather than treating it as emptied', async () => {
    const base = server.put(EVENT, [{ teamNumber: 254 }]);
    server.rows.delete(EVENT);
    await savePicklist(EVENT, [{ teamNumber: 254 }, { teamNumber: 118 }], base);
    expect(server.teams(EVENT)).toEqual(['254', '118']);
  });

  it('always moves the version forward, even past a device with a fast clock', async () => {
    server.put(EVENT, [{ teamNumber: 254 }]);
    const row = server.rows.get(EVENT)!;
    row.updated_at = '2099-01-01T00:00:00.000900+00:00';
    const saved = await savePicklist(EVENT, [], {
      entries: [{ teamNumber: 254 }],
      updatedAt: row.updated_at,
    });
    expect(saved.updatedAt).toBe('2099-01-01T00:00:00.001Z');
  });

  it('gives up with an error when it loses every race', async () => {
    const base = server.put(EVENT, []);
    let n = 0;
    server.beforeWrite = () => {
      n += 1;
      server.put(EVENT, [{ teamNumber: n }]);
    };
    await expect(savePicklist(EVENT, [{ teamNumber: 254 }], base)).rejects.toThrow(
      'keeps changing',
    );
  });

  it('throws when the write errors', async () => {
    const base = server.put(EVENT, []);
    server.beforeWrite = () => {
      throw { message: 'denied' };
    };
    await expect(savePicklist(EVENT, [{ teamNumber: 254 }], base)).rejects.toEqual({
      message: 'denied',
    });
    expect(server.teams(EVENT)).toEqual([]);
  });
});
