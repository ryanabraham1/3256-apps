import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeDb, loadApp } from './fake-db.mjs';

const form = (fields) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  return fd;
};
const old = '2026-12-01T00:00:00.000Z';
const load = (file, db, stubs = {}, globals = {}) => {
  const supabase = { supabaseAdmin: () => db };
  return loadApp(file, {
    'server-only': {}, 'next/cache': { revalidatePath() {} }, 'next/headers': { cookies: async () => ({ get: () => undefined }) },
    '@/lib/supabase': supabase, './supabase': supabase, '@/lib/work-auth': { requireWorkUser: async () => ({ name: 'Ada' }) }, './work-auth': {}, ...stubs,
  }, { Buffer, TextEncoder, ...globals });
};

function stock(options) {
  const db = fakeDb({
    fab_materials: [{ id: 'm', material: '6061 Al', shape: 'square_tube', full_length_mm: 3000, full_width_mm: null, archived: false }],
    fab_pieces: [{ id: 'p', material_id: 'm', length_mm: 1000, width_mm: null, has_cutouts: false, dead_zones: [], location_id: null, status: 'stock', notes: '', updated_at: old }],
    fab_orders: [{ id: 'o', material_id: 'm', quantity: 2, length_mm: 1000, width_mm: null, status: 'ordered', expected_date: null, notes: '', received_at: null }],
    fab_settings: [{ id: 1, kerf_mm: 3, scrap_min_mm: 50 }], fab_locations: [], fab_events: [],
  }, options);
  return { db, t: db.tables, actions: load('app/fab-actions.ts', db) };
}
const receive = { material_id: 'm', count: 2, length_mm: 1000, order_id: 'o' };

test('two people receiving one order add its pieces once', async () => {
  const { actions, t } = stock();
  const results = await Promise.all([actions.receivePieces(form(receive)), actions.receivePieces(form(receive))]);
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
  assert.match(results.find((r) => !r.ok).error, /already received or removed/);
  assert.equal(t.fab_pieces.length, 3);
  assert.equal(t.fab_events.length, 1);
});

test('receiving an order that was removed adds nothing', async () => {
  const { actions, t } = stock();
  t.fab_orders.length = 0;
  assert.equal((await actions.receivePieces(form(receive))).ok, false);
  assert.equal(t.fab_pieces.length, 1);
});

test('an order stays open when its pieces cannot be saved, and undo reverses a receipt', async () => {
  let broken = true;
  const { actions, t } = stock({ fail: ({ table, op }) => (broken && table === 'fab_pieces' && op === 'insert' ? { code: '', message: 'down' } : null) });
  assert.deepEqual({ ...(await actions.receivePieces(form(receive))) }, { ok: false, error: 'down' });
  assert.equal(t.fab_orders[0].status, 'ordered');
  assert.equal(t.fab_orders[0].received_at, null);
  broken = false;
  assert.equal((await actions.receivePieces(form(receive))).ok, true);
  assert.equal(t.fab_orders[0].status, 'received');
  const undone = await actions.undoEvent(form({ id: t.fab_events[0].id }));
  assert.equal(undone.ok, true, undone.error);
  assert.equal(t.fab_orders[0].status, 'ordered');
  assert.equal(t.fab_pieces.length, 1);
});

test('two people cutting one stick cannot both take the same length', async () => {
  const { actions, t } = stock();
  const cut = (used_mm) => actions.cutLinear(form({ piece_id: 'p', used_mm, count: 1 }));
  const results = await Promise.all([cut(100), cut(200)]);
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true]);
  assert.match(results.find((r) => !r.ok).error, /Someone else just changed that piece/);
  assert.equal(t.fab_events.length, 1);
  const before = t.fab_pieces[0].length_mm;
  assert.equal((await cut(100)).ok, true, 'and the next try works');
  assert.equal(t.fab_pieces[0].length_mm, before - 103);
});

test('replacing the pit checklist keeps the old one when the import fails', async () => {
  const items = () => [1, 2].map((n) => ({ id: `old${n}`, title: `Old ${n}`, archived_at: null, created_at: old, sort: n }));
  const run = async (fail) => {
    const db = fakeDb({ pit_items: items() }, { fail });
    const { importPitItems } = load('app/pit-actions.ts', db, { '@/lib/discord-notify': {} });
    const r = await importPitItems(form({ replace: 'on', rows: JSON.stringify([{ phase: 'pre_match', title: 'New 1' }, { phase: 'pre_match', title: 'New 2' }]) }));
    return { r, active: db.tables.pit_items.filter((i) => !i.archived_at).map((i) => i.title) };
  };
  const failed = await run(({ op }) => (op === 'insert' ? { code: '23514', message: 'check violation' } : null));
  assert.equal(failed.r.ok, false);
  assert.deepEqual(failed.active, ['Old 1', 'Old 2']);
  const worked = await run();
  assert.equal(worked.r.ok, true, worked.r.error);
  assert.deepEqual(worked.active, ['New 1', 'New 2']);
});

test('checks added to the pit list lose their bullet, not their voltage', async () => {
  const db = fakeDb({ pit_items: [] });
  const { addPitItems } = load('app/pit-actions.ts', db, { '@/lib/discord-notify': {} });
  const titles = ['12.5V or more on the battery', '1. Bumpers on', '2)Radio lit', '- [ ] Chain tension', '[x] Main breaker', '• Bolts'];
  const r = await addPitItems(form({ phase: 'pre_match', titles: titles.join('\n') }));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(db.tables.pit_items.map((i) => i.title), ['12.5V or more on the battery', 'Bumpers on', 'Radio lit', 'Chain tension', 'Main breaker', 'Bolts']);
  const { parseChecklist } = loadApp('lib/pit-import.ts');
  assert.deepEqual(Array.from(parseChecklist('Pre-match:\n- [ ] Chain tension\n- [x] Main breaker'), (i) => i.title), ['Chain tension', 'Main breaker']);
});

test('renaming subsystems onto each other\'s names keeps their parts apart', async () => {
  const part = (id, subsystem) => ({ id, subsystem });
  const rename = async (list, renames) => {
    const db = fakeDb({ fab_settings: [{ id: 1, subsystems: [] }], fab_parts: [part('i1', 'Intake'), part('i2', 'intake'), part('s', 'Shooter'), part('d', 'Drive_1')] });
    const r = await load('app/parts-actions.ts', db, { '@/lib/fab-data': {}, '@/app/fab-actions': {}, '@/lib/onshape-keys': {} }).saveSubsystems(list, renames);
    assert.equal(r.ok, true, r.error);
    return Object.fromEntries(db.tables.fab_parts.map((p) => [p.id, p.subsystem]));
  };
  assert.deepEqual(await rename(['Shooter', 'Launcher', 'Drive_1'], [['Intake', 'Shooter'], ['Shooter', 'Launcher']]), { i1: 'Shooter', i2: 'Shooter', s: 'Launcher', d: 'Drive_1' });
  assert.deepEqual(await rename(['Shooter', 'Intake', 'Drivetrain'], [['Intake', 'Shooter'], ['Shooter', 'Intake'], ['Drive_1', 'Drivetrain']]), { i1: 'Shooter', i2: 'Shooter', s: 'Intake', d: 'Drivetrain' });
});

test('one battery\'s history downloads whatever the battery is called', async () => {
  for (const [name, file] of [['⚡ Zeus', '_ Zeus'], ['The "good" one', 'The _good_ one'], ['A7', 'A7']]) {
    const { GET } = load('app/api/export/full/route.ts', fakeDb({}), {
      '@/lib/auth': { isAuthed: async () => true }, '@/components/event-row': { describeEvent: () => '' },
      '@/lib/data': { getBatteries: async () => [{ id: 'b', name }], getAllEvents: async () => [] },
    });
    const res = await GET(new Request('https://tools.example/api/export/full?battery=b'));
    assert.match(res.headers.get('content-disposition'), new RegExp(`^attachment; filename="battery-full-history-${file}-[\\d-]+\\.csv"$`));
    assert.match(await res.text(), /Zeus|good|A7/);
  }
});

test('marking a repeating task blocked from Discord keeps its date', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const sent = [];
  const blocked = async (data) => {
    const db = fakeDb({ work_items: [{ id, number: 7, title: 'Grease gearbox', kind: 'issue', revision: 3, deleted_at: null, data }] });
    db.rpc = async (name, args) => { sent.push([name, args.changes[0]]); return { error: null }; };
    await load('lib/discord-server.ts', db).setTaskBlocked({ userId: 'u' }, id, 'No grease');
  };
  await blocked({ status: 'Todo', due: '2026-12-22', recurrence: 'weekly' });
  await blocked({ status: 'Todo' });
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(sent[0]), ['mutate_work_authenticated', { id, revision: 3, data: { due: '2026-12-22', recurrence: 'weekly', blocked: 'No grease' } }]);
  assert.deepEqual(plain(sent[1][1].data), { blocked: 'No grease' });
});

test('a signed-in laptop stops working when its owner is removed; upload tokens keep working', async () => {
  const token = `mhm_${'x'.repeat(43)}`;
  const check = async (device, access, options) => {
    const db = fakeDb({
      robot_log_devices: [{ id: 'd', name: 'Laptop', token_hash: createHash('sha256').update(token).digest('hex'), revoked_at: null, ...device }],
      work_access: access ? [{ email: 'ada@example.com', user_id: 'u', disabled: false, ...access }] : [],
    }, options);
    const { uploadAuth, readAuth, organizeAuth } = load('lib/robot-logs/access.ts', db, { '@/lib/auth': { isAuthed: async () => false } });
    const request = () => new Request('https://tools.example/api/robot-logs', { headers: { authorization: `Bearer ${token}` } });
    const [read, upload, organize] = [await readAuth(request()), !!(await uploadAuth(request())), !!(await organizeAuth(request()))];
    assert.equal(read, upload);
    assert.equal(read, organize);
    return read;
  };
  const signedIn = { kind: 'sign-in', created_by: 'Ada@example.com', dashboard_user_id: 'u' };
  assert.equal(await check(signedIn, {}), true);
  assert.equal(await check(signedIn, { disabled: true }), false);
  assert.equal(await check(signedIn, null), false);
  assert.equal(await check(signedIn, { user_id: 'someone-else' }), false);
  assert.equal(await check({ ...signedIn, dashboard_user_id: null }, {}), true, 'signed in before accounts were recorded');
  assert.equal(await check(signedIn, {}, { fail: ({ table }) => (table === 'work_access' ? { code: '', message: 'down' } : null) }), false);
  assert.equal(await check({}, null), true, 'a token from before the sign-in migration');
  assert.equal(await check({ kind: 'token', created_by: null }, null), true);
  assert.equal(await check({ kind: 'token', created_by: null, revoked_at: old }, null), false);
});
