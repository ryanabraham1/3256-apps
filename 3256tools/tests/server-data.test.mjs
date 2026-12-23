import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDb, loadApp } from './fake-db.mjs';

const same = '2026-12-20T20:00:00.000Z';
/** `n` rows that all tie on every column but their id. */
const ties = (n, row) => Array.from({ length: n }, (_, i) => ({ id: `r${String(i).padStart(5, '0')}`, ...row }));
const load = (file, tables) => {
  const db = fakeDb(tables);
  return loadApp(file, {
    'server-only': {}, './supabase': { supabaseAdmin: () => db }, './work-auth': { getWorkUser: async () => null },
    'next/headers': { cookies: async () => ({ get: () => undefined }) },
  });
};
/** Every row came back, and none came back twice. */
function complete(rows, count) {
  assert.equal(rows.length, count);
  assert.equal(new Set(rows.map((r) => r.id)).size, count);
}

test('battery history reads past 1,000 rows', async () => {
  const row = { battery_id: 'b', type: 'note', data: {}, occurred_at: same };
  const data = load('lib/data.ts', { battery_events: ties(2500, row), batteries: [], settings: [] });
  complete(await data.getEventsForBattery('b'), 2500);
  complete(await data.getRecentEvents(), 2500);
  complete(await data.getAllEvents({ limit: 100_000 }), 2500);
  assert.equal((await data.getAllEvents()).length, 500);
  assert.equal((await data.getRecentEvents(1200)).length, 1200);
});

test('stock, parts and files read past 1,000 rows', async () => {
  const fab = load('lib/fab-data.ts', {
    fab_pieces: ties(1500, { material_id: 'm', status: 'stock', length_mm: 1, width_mm: null, created_at: same }),
    fab_events: ties(1500, { material_id: 'm', type: 'cut', data: {}, occurred_at: same }),
  });
  complete(await fab.getStockPieces(), 1500);
  complete(await fab.getStockPieces('m'), 1500);
  complete(await fab.getFabEvents({ limit: 20_000 }), 1500);
  const parts = load('lib/parts-data.ts', {
    fab_parts: ties(2300, { name: 'Spacer', missing: false, geometry: null }),
    fab_part_files: ties(1500, { part_id: 'p', created_at: same }),
  });
  complete(await parts.getParts(), 2300);
  complete(await parts.getPartFiles('p'), 1500);
  assert.equal((await parts.getPartFileCounts()).get('p'), 1500);
});

test('auto-match looks at every part', async () => {
  const { rematchParts } = load('lib/parts-match.ts', {
    fab_parts: ties(1500, { kind: 'plate', missing: false, material_locked: true, cut_qty: 0 }), fab_materials: [],
  });
  assert.equal((await rematchParts()).skipped, 1500);
});

test('pit runs, problems and checks saved in the same instant are each read once', async () => {
  const pit = load('lib/pit-data.ts', {
    pit_checks: ties(2500, { run_id: 'run', checked_at: same }),
    pit_runs: ties(1500, { event_id: 'e', started_at: same }),
    pit_problems: ties(1500, { event_id: 'e', occurred_at: same }),
  });
  complete(await pit.getPitChecks(), 2500);
  complete(await pit.getPitChecks(['run']), 2500);
  complete(await pit.getPitRuns({ eventId: 'e', limit: 5000 }), 1500);
  complete(await pit.getPitProblems(), 1500);
});

test('times are shown and read as Pacific, whatever the clock of the machine', () => {
  const was = process.env.TZ;
  try {
    for (const zone of ['UTC', 'Asia/Tokyo', 'America/New_York']) {
      process.env.TZ = zone;
      const f = loadApp('lib/format.ts');
      assert.equal(f.fmtDateTime('2026-12-21T20:04:00Z').replace(/\s/g, ' '), 'Dec 21, 12:04 PM', zone);
      assert.equal(f.fmtDate('2026-12-22T05:00:00Z'), 'Dec 21, 2026', zone);
      assert.equal(f.fmtDate('2026-12-21'), 'Dec 21, 2026', zone);
      assert.equal(f.toPacific(Date.parse('2026-07-01T06:30:00Z')), '2026-06-30T23:30', zone);
      assert.equal(f.fromPacific('2026-12-21T15:00'), '2026-12-21T23:00:00.000Z', zone);
      assert.equal(f.fromPacific('2026-07-01T15:00'), '2026-07-01T22:00:00.000Z', zone);
      // The clocks change at 2 AM on these two days.
      assert.equal(f.fromPacific('2026-03-08T01:30'), '2026-03-08T09:30:00.000Z', zone);
      assert.equal(f.fromPacific('2026-03-08T03:30'), '2026-03-08T10:30:00.000Z', zone);
      assert.equal(f.fromPacific('2026-11-01'), '2026-11-01T07:00:00.000Z', zone);
      assert.equal(f.fromPacific('2026-11-02'), '2026-11-02T08:00:00.000Z', zone);
      for (const bad of ['', 'soon', '2026-13-40', '2026-12-21T23:00:00.000Z']) assert.equal(f.fromPacific(bad), null, bad);
    }
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
});

test('log filters cover whole Pacific days', async () => {
  const at = (id, occurred_at) => ({ id, battery_id: 'b', material_id: 'm', type: 'note', data: {}, occurred_at });
  const rows = [
    at('day before', '2026-12-21T07:59:59Z'), at('first minute', '2026-12-21T08:00:00Z'),
    at('evening', '2026-12-22T05:00:00Z'), at('day after', '2026-12-22T08:00:00Z'),
  ];
  const { getAllEvents } = load('lib/data.ts', { battery_events: rows });
  const { getFabEvents } = load('lib/fab-data.ts', { fab_events: rows });
  for (const read of [getAllEvents, getFabEvents]) {
    const ids = async (f) => Array.from(await read(f), (e) => e.id);
    assert.deepEqual(await ids({ from: '2026-12-21', to: '2026-12-21' }), ['evening', 'first minute']);
    assert.deepEqual(await ids({ to: '2026-12-20' }), ['day before']);
    assert.equal((await ids({ from: 'nonsense', to: 'nonsense' })).length, 4);
  }
});

test('Work reads every robot issue, and leaves them out when they cannot be read', async () => {
  const user = { memberId: 'me' };
  const work = (fail) => {
    const db = fakeDb({ pit_problems: ties(1500, { occurred_at: same }), pit_events: [], work_items: [], work_events: [], work_receipts: [], work_access: [] }, { fail });
    db.rpc = async () => ({ data: null, error: null });
    return loadApp('lib/work-data.ts', { 'server-only': {}, './supabase': { supabaseAdmin: () => db }, './work-auth': { getWorkUser: async () => null } }).getWork(user);
  };
  complete((await work()).problems, 1500);
  const failing = (code) => ({ table }) => (table === 'pit_problems' ? { code, message: 'no' } : null);
  const down = await work(failing('57014'));
  assert.equal(down.error, undefined);
  assert.equal(down.problems, undefined);
  assert.equal((await work(failing('PGRST205'))).problems.length, 0);
});
