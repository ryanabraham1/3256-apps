// An in-memory `picklist` table for tests, with the PostgREST calls picklistClient makes.
import type { PicklistEntry, PicklistSnapshot } from '@/dash/picklistClient';

export interface PicklistServer {
  rows: Map<string, { entries: PicklistEntry[]; updated_at: string }>;
  /** Successful writes, in order. */
  writes: { eventKey: string; entries: PicklistEntry[] }[];
  /** Runs before each write reaches the table; hold it open or throw to fail the write. */
  beforeWrite: () => Promise<void> | void;
  from: (table: string) => unknown;
  put: (eventKey: string, entries: PicklistEntry[]) => PicklistSnapshot;
  teams: (eventKey: string) => string[];
}

export function picklistServer(): PicklistServer {
  let clock = 0;
  const server: PicklistServer = {
    rows: new Map(),
    writes: [],
    beforeWrite: () => {},
    put(eventKey, entries) {
      clock += 1;
      // Microseconds, as Postgres `now()` writes them.
      const updated_at = `2026-03-01T00:00:00.${String(clock).padStart(6, '0')}+00:00`;
      server.rows.set(eventKey, { entries: structuredClone(entries), updated_at });
      return { entries, updatedAt: updated_at };
    },
    teams: (eventKey) =>
      (server.rows.get(eventKey)?.entries ?? []).map(
        (e) => `${e.teamNumber}${e.dnp ? 'x' : ''}${e.note ? `:${e.note}` : ''}`,
      ),
    from: () => ({
      select: () => ({
        eq: (_column: string, eventKey: string) => ({
          maybeSingle: async () => ({
            data: structuredClone(server.rows.get(eventKey) ?? null),
            error: null,
          }),
        }),
      }),
      update: (row: { entries: PicklistEntry[]; updated_at: string }) => ({
        eq: (_event: string, eventKey: string) => ({
          eq: (_version: string, version: string) => ({
            select: () =>
              write(eventKey, row, () => server.rows.get(eventKey)?.updated_at === version),
          }),
        }),
      }),
      upsert: (row: { event_key: string; entries: PicklistEntry[]; updated_at: string }) => ({
        select: () => write(row.event_key, row, () => !server.rows.has(row.event_key)),
      }),
    }),
  };

  async function write(
    eventKey: string,
    row: { entries: PicklistEntry[]; updated_at: string },
    matches: () => boolean,
  ): Promise<{ data: { updated_at: string }[] | null; error: unknown }> {
    const { entries, updated_at } = structuredClone(row);
    try {
      await server.beforeWrite();
    } catch (error) {
      return { data: null, error };
    }
    if (!matches()) return { data: [], error: null };
    server.rows.set(eventKey, { entries, updated_at });
    server.writes.push({ eventKey, entries });
    return { data: [{ updated_at }], error: null };
  }
  return server;
}
