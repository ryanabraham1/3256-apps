import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { fakeDb, loadApp } from './fake-db.mjs';

const MIN = 60_000;
const ago = (minutes) => new Date(Date.now() - minutes * MIN).toISOString();
const near = (iso, minutes) => assert.ok(Math.abs(Date.parse(iso) - (Date.now() - minutes * MIN)) < 5000, `${iso} is not ${minutes} minutes ago`);
const form = (fields) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, String(v));
  return fd;
};
const SIGN_IN_FIRST = 'Sign in with Google to access team tools.';

function setup(battery = {}, events = [], { fail, signedIn = true } = {}) {
  const db = fakeDb({
    batteries: [{ id: 'b', name: 'A7', state: 'ready', state_changed_at: ago(600), cycle_count: 10, status: 'active', ...battery }],
    battery_events: events, settings: [],
  }, { fail });
  const supabase = { supabaseAdmin: () => db };
  const actions = loadApp('app/actions.ts', {
    'server-only': {}, 'next/cache': { revalidatePath() {} }, 'next/navigation': { redirect() {} },
    '@/lib/supabase': supabase, './supabase': supabase,
    '@/lib/work-auth': { SIGN_IN_FIRST, requireWorkUser: async () => { if (!signedIn) throw new Error(SIGN_IN_FIRST); } },
  });
  return { db, actions, battery: db.tables.batteries[0], events: db.tables.battery_events };
}
const ok = (r) => assert.equal(r.ok, true, r.error);
const openCharge = () => ({ id: 'charge', battery_id: 'b', type: 'charge', occurred_at: ago(60), data: { started_at: ago(60), charger: 'C2' } });

test('a queued change is recorded when it was made, not when it was sent', async () => {
  const queued_ms_ago = 45 * MIN;
  const beak = { voltage: 12.8, internal_resistance_mohm: 11 };
  const forms = {
    addNote: { text: 'hi' }, logBeak: beak, logCba: { measured_capacity: 17000 }, logIncident: { kind: 'other' },
    logLoadTest: { loaded_voltage: 11 }, logPostMatch: { ...beak, driver_rating: 4 }, logPreMatch: beak,
    logUsage: { driver_rating: 4 }, moveStateForm: { to: 'cooling' }, setStatusForm: { to: 'retired' },
  };
  for (const [name, fields] of Object.entries(forms)) {
    const { actions, events } = setup();
    ok(await actions[name]('b', form({ ...fields, queued_ms_ago })));
    assert.ok(events.length, name);
    for (const e of events) near(e.occurred_at, 45);
  }
});

test('a wrong clock cannot date a change in the future or the distant past', async () => {
  for (const [queued_ms_ago, minutes] of [[-500 * MIN, 0], [NaN, 0], ['soon', 0], [9e15, 30 * 24 * 60]]) {
    const { actions, events } = setup();
    ok(await actions.addNote('b', form({ text: 'hi', queued_ms_ago })));
    near(events[0].occurred_at, minutes);
  }
});

test('a late change never undoes a newer battery move, and its reading is still saved', async () => {
  const now = { state: 'in_robot', state_changed_at: ago(10) };
  const queued_ms_ago = 45 * MIN;
  const moved = setup(now);
  const r = await moved.actions.moveStateForm('b', form({ to: 'charging', queued_ms_ago }));
  assert.equal(r.ok, false);
  assert.match(r.error, /moved the battery again/);
  assert.equal(r.retry, undefined);
  assert.equal(moved.events.length, 0);
  for (const [name, fields] of [['logUsage', { driver_rating: 4 }], ['logIncident', { kind: 'other' }], ['logPostMatch', { voltage: 12, internal_resistance_mohm: 11, driver_rating: 3 }]]) {
    const { actions, battery, events } = setup(now);
    ok(await actions[name]('b', form({ ...fields, queued_ms_ago })));
    assert.ok(events.length && events.every((e) => e.type !== 'state_change'), name);
    assert.equal(battery.state, 'in_robot', name);
    assert.equal(battery.state_changed_at, now.state_changed_at, name);
  }
});

test('queued changes replayed in order each apply', async () => {
  const { actions, battery, events } = setup();
  const beak = { voltage: 13, internal_resistance_mohm: 11 };
  ok(await actions.logPreMatch('b', form({ ...beak, queued_ms_ago: 40 * MIN })));
  ok(await actions.logPostMatch('b', form({ ...beak, voltage: 12, driver_rating: 5, queued_ms_ago: 30 * MIN })));
  assert.equal(battery.state, 'charging');
  near(battery.state_changed_at, 30);
  const usage = events.find((e) => e.type === 'usage').data;
  assert.equal(usage.voltage_before, 13);
  assert.equal(usage.duration_min, 10);
  ok(await actions.moveStateForm('b', form({ to: 'ready', queued_ms_ago: 5 * MIN })));
  assert.equal(battery.cycle_count, 11);
  near(events.find((e) => e.type === 'charge').data.ended_at, 5);
});

test('leaving the charger through a pre-match check or an incident closes the charge', async () => {
  for (const [name, fields, state] of [['logPreMatch', { voltage: 13, internal_resistance_mohm: 11 }, 'in_robot'], ['logIncident', { kind: 'other' }, 'needs_attention']]) {
    const { actions, battery, events } = setup({ state: 'charging', state_changed_at: ago(60) }, [openCharge()]);
    ok(await actions[name]('b', form(fields)));
    assert.equal(battery.state, state);
    near(events.find((e) => e.id === 'charge').data.ended_at, 0);
    assert.equal(events.find((e) => e.id === 'charge').data.charger, 'C2');
  }
});

test('a charge that cannot be closed stops the move and says so', async () => {
  const fail = ({ table, op }) => (table === 'battery_events' && op === 'update' ? { code: '42501', message: 'permission denied' } : null);
  const { actions, battery, events } = setup({ state: 'charging', state_changed_at: ago(60) }, [openCharge()], { fail });
  assert.deepEqual({ ...(await actions.moveStateForm('b', form({ to: 'ready' }))) }, { ok: false, error: 'permission denied' });
  assert.equal(battery.state, 'charging');
  assert.equal(events.length, 1);
});

test('only a problem that can pass is marked for the offline queue to retry', async () => {
  const send = (options, fields = { text: 'hi' }) => setup({}, [], options).actions.addNote('b', form(fields));
  const failing = (error) => ({ fail: ({ op }) => (op === 'insert' ? error : null) });
  assert.deepEqual({ ...(await send({ signedIn: false })) }, { ok: false, error: SIGN_IN_FIRST, retry: true });
  for (const error of [{ code: '', message: 'TypeError: fetch failed' }, { message: '<html>502</html>' }, { code: '57P01', message: 'x' }, { code: 'PGRST001', message: 'x' }]) {
    const r = await send(failing(error));
    assert.equal(r.retry, true, error.message);
    assert.match(r.error, /database didn't answer/);
  }
  assert.deepEqual({ ...(await send(failing({ code: '23503', message: 'no such battery' }))) }, { ok: false, error: 'no such battery' });
  assert.deepEqual({ ...(await send({}, { text: ' ' })) }, { ok: false, error: 'Note is empty' });
});

test('a reading that was saved is not sent again when the move after it fails', async () => {
  const fail = ({ table, op }) => (table === 'batteries' && op === 'update' ? { code: '', message: 'fetch failed' } : null);
  const { actions } = setup({ state: 'in_robot' }, [], { fail });
  const r = await actions.logUsage('b', form({ driver_rating: 4 }));
  assert.equal(r.ok, false);
  assert.equal(r.retry, undefined);
  assert.match(r.error, /^Saved, but A7 wasn't moved/);
});

test('charge times are exact or Pacific, and in order', async () => {
  const { actions, battery, events } = setup();
  ok(await actions.logCharge('b', form({ started_at: '2026-12-21T15:00', ended_at: '2026-12-21T17:30', count_cycle: 1 })));
  assert.equal(events[0].occurred_at, '2026-12-21T23:00:00.000Z');
  assert.equal(events[0].data.ended_at, '2026-12-22T01:30:00.000Z');
  assert.equal(battery.cycle_count, 11);
  ok(await actions.logCharge('b', form({ started_at: '2026-12-21T23:00:00.000Z' })));
  assert.equal(events[1].occurred_at, '2026-12-21T23:00:00.000Z');
  for (const [fields, error] of [
    [{ started_at: '2026-12-21T15:00', ended_at: '2026-12-21T14:59' }, /ends before it starts/],
    [{ started_at: 'soon' }, /Couldn't read/],
  ]) {
    const r = await actions.logCharge('b', form(fields));
    assert.equal(r.ok, false);
    assert.match(r.error, error);
  }
  assert.equal(events.length, 2);
});

test('a cycle is counted on top of one counted at the same moment, and a failure is reported', async () => {
  let once = true;
  const both = setup({}, [], { fail: ({ table, op }) => {
    if (table === 'batteries' && op === 'update' && once) { once = false; both.battery.cycle_count++; }
    return null;
  } });
  const charge = { started_at: '2026-12-21T15:00', ended_at: '2026-12-21T17:30', count_cycle: 1 };
  ok(await both.actions.logCharge('b', form(charge)));
  assert.equal(both.battery.cycle_count, 12);
  const { actions } = setup({}, [], { fail: ({ table, op }) => (table === 'batteries' && op === 'update' ? { code: '', message: 'x' } : null) });
  const r = await actions.logCharge('b', form(charge));
  assert.match(r.error, /logged, but its cycle wasn't counted/);
  assert.equal(r.retry, undefined);
});

test('Discord /battery moves as before, and a failed save is answered with an error', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const DISCORD_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  const send = async (failing) => {
    const fail = ({ table, op }) => (failing && table === 'battery_events' && op === 'update' ? { code: '', message: 'fetch failed' } : null);
    const { db, battery, events } = setup({ state: 'charging', state_changed_at: ago(60) }, [openCharge()], { fail });
    db.tables.work_access = [{ discord_id: 'd', disabled: false, email: 'a@example.com', role: 'member', member_id: 'm', user_id: 'u' }];
    db.tables.work_items = [{ id: 'm', title: 'Ada' }];
    const supabase = { supabaseAdmin: () => db };
    const { POST } = loadApp('app/api/discord/route.ts', {
      'server-only': {}, 'next/cache': { revalidatePath() {} }, 'next/server': { after() {} }, '@/lib/supabase': supabase, './supabase': supabase,
      '@/lib/discord-notify': {}, '@/lib/discord-posts': {}, '@/lib/work-updates': {},
    }, { console: { error() {} }, process: { env: { DISCORD_PUBLIC_KEY } }, Buffer, TextEncoder, Uint8Array });
    const body = JSON.stringify({ type: 2, member: { user: { id: 'd' } }, data: { name: 'battery', options: [{ name: 'battery', value: 'b' }, { name: 'state', value: 'ready' }] } });
    const at = String(Math.floor(Date.now() / 1000));
    const response = await POST(new Request('https://tools.example/api/discord', {
      method: 'POST', body, headers: { 'x-signature-timestamp': at, 'x-signature-ed25519': sign(null, Buffer.from(at + body), privateKey).toString('hex') },
    }));
    assert.equal(response.status, 200);
    return { text: (await response.json()).data.content, battery, events };
  };
  const moved = await send(false);
  assert.match(moved.text, /A7.*Charging.*→.*Ready/);
  assert.equal(moved.battery.state, 'ready');
  assert.equal(moved.battery.cycle_count, 11);
  near(moved.battery.state_changed_at, 0);
  const failed = await send(true);
  assert.match(failed.text, /Something went wrong saving that/);
  assert.equal(failed.battery.state, 'charging');
});

/** The offline provider with a queue, whose actions answer with `answers` in turn. */
function offline(queue, answers, browser = {}) {
  const storage = (browser.storage ??= { queue: JSON.stringify(queue) });
  const effects = [];
  const sent = [];
  const state = new Map();
  let context;
  let slot = 0;
  const react = {
    createContext: () => ({ Provider: 'provider' }), useContext() {}, useSyncExternalStore() {},
    useCallback: (cb) => cb, useMemo: (cb) => cb(), useRef: (value) => ({ current: value }),
    useState: (value) => { const id = slot++; state.set(id, value); return [value, (v) => state.set(id, v)]; }, useEffect: (cb) => effects.push(cb),
  };
  const action = async (_id, fd) => { sent.push(Object.fromEntries(fd)); const a = answers.shift(); if (a instanceof Error) throw a; return a; };
  const { OfflineProvider } = loadApp('components/offline.tsx', {
    react, 'react/jsx-runtime': { jsx: (_type, props) => { context = props.value; return null; } },
    'next/navigation': { useRouter: () => ({ refresh() {} }) },
    '@/lib/offline-actions': { ACTIONS: { addNote: action }, fromFields: (fields) => form(Object.fromEntries(fields)), toFields: (fd) => [...fd.entries()] },
  }, { localStorage: { getItem: () => storage.queue, setItem: (_key, value) => { storage.queue = value; } }, navigator: { onLine: true, locks: browser.locks }, setInterval: () => 0, clearInterval() {} });
  OfflineProvider({ children: null });
  return { context, sent, drain: async () => { effects[1](); await new Promise((r) => setTimeout(r, 5)); }, left: () => JSON.parse(storage.queue).map((e) => e.id), messages: () => [...state.values()].filter((v) => typeof v === 'string') };
}
const entry = (id, minutes = 0) => ({ id, name: 'addNote', batteryId: 'b', fields: [['text', id]], queuedAt: ago(minutes) });

test('the queue says how old each change is', async () => {
  const q = offline([entry('one', 90)], [{ ok: true }]);
  await q.drain();
  assert.equal(q.sent[0].text, 'one');
  assert.ok(Math.abs(Number(q.sent[0].queued_ms_ago) - 90 * MIN) < 5000);
  assert.deepEqual(q.left(), []);
});

test('two tabs open on one queue send each change once', async () => {
  let last = Promise.resolve();
  // like the browser's: one holder at a time, across tabs
  const locks = { request: (_name, hold) => (last = last.then(hold)) };
  const browser = { locks };
  const slow = () => new Promise((r) => setTimeout(r, 2, { ok: true }));
  const tabs = [0, 1].map(() => offline([entry('one'), entry('two')], [slow(), slow()], browser));
  await Promise.all(tabs.map((tab) => tab.drain()));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(tabs.flatMap((tab) => tab.sent.map((s) => s.text)), ['one', 'two']);
  assert.deepEqual(tabs[0].left(), []);
});

test('the queue keeps changes through a sign-out or a server problem, and drops only a refused one', async () => {
  for (const answer of [{ ok: false, error: SIGN_IN_FIRST, retry: true }, new Error('An unexpected response was received from the server.'), undefined]) {
    const q = offline([entry('one'), entry('two')], [answer, { ok: true }, { ok: true }]);
    await q.drain();
    assert.deepEqual(q.left(), ['one', 'two']);
    assert.equal(q.sent.length, 1, 'stops at the first one, so order is kept');
    assert.match(q.messages().join(), /2 queued changes not sent yet/);
    await q.drain();
    assert.deepEqual(q.left(), []);
    assert.deepEqual(q.messages(), []);
  }
  const refused = offline([entry('one'), entry('two')], [{ ok: false, error: 'Note is empty' }, { ok: true }]);
  await refused.drain();
  assert.deepEqual(refused.left(), []);
  assert.match(refused.messages().join(), /Note is empty/);
});
