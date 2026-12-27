// tests/db/lead_required.test.ts
// Lead-only actions: 20261227220000_require_scouting_lead.sql. Bad arguments on purpose,
// so a lead's call gets past the check without changing anything.
import { beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient, signedInClient } from './seedHelpers';

const NONE = '2026leadtestnone';
const LEAD_RPCS: [string, Record<string, unknown>][] = [
  ['autoscout_cancel', { p_id: crypto.randomUUID() }],
  [
    'autoscout_enqueue',
    {
      p_event_key: NONE,
      p_kind: 'nope',
      p_match_keys: [],
      p_source_url: null,
      p_stream_starts: {},
      p_force: false,
      p_scout: false,
    },
  ],
  ['autoscout_send_command', { p_event_key: NONE, p_kind: 'nope', p_payload: {} }],
  ['delete_event', { p_event_key: NONE }],
  ['delete_roster_scouter', { p_name: '_nobody_' }],
  ['seed_event_scouts_from_roster', { p_event_key: NONE }],
  ['set_active_event', { p_event_key: NONE }],
  ['set_assignments', { p_event_key: NONE, p_assignments: [], p_base_revision: 0 }],
  ['set_pit_assignments', { p_event_key: NONE, p_assignments: [], p_base_revision: 0 }],
  ['set_roster_hidden', { p_name: '_nobody_', p_hidden: true }],
  ['upsert_board_records', { p_board_key: NONE, p_records: [] }],
  ['upsert_matchup_note', { p: { event_key: NONE, our_team: 1, opp_team: 2, note: '' } }],
  ['upsert_strategy_canvas', { p: { event_key: NONE, match_key: `${NONE}_qm1` } }],
];

let scout: SupabaseClient;
let lead: SupabaseClient;
beforeAll(async () => {
  scout = (await signedInClient('Test Scout')).client;
  lead = (await signedInClient('Test Lead', true)).client;
}, 60_000);

describe.each(LEAD_RPCS)('%s', (fn, args) => {
  it('refuses a scout', async () => {
    const res = await scout.rpc(fn, args);
    expect(res.status).toBe(403);
    expect(res.error).toMatchObject({ code: 'PT403', details: 'not_lead' });
  });

  it('is not refused for a lead or the service role', async () => {
    for (const client of [lead, adminClient()]) {
      const { error } = await client.rpc(fn, args);
      expect(error?.code).not.toBe('PT403');
      expect(error?.code).not.toBe('PGRST202');
    }
  });
});

it('a scout can read the picklist but not change it, or delete roster names', async () => {
  expect((await scout.from('picklist').select('event_key').limit(1)).error).toBeNull();
  const row = { event_key: NONE, entries: [] };
  expect((await scout.from('picklist').insert(row)).error).toMatchObject({ code: 'PT403' });
  // Fails on the missing event instead: a lead gets past the check.
  expect((await lead.from('picklist').insert(row)).error).toMatchObject({ code: '23503' });
});

it('only leads can upload board images', async () => {
  const bytes = new TextEncoder().encode('x');
  const path = `_leadtest/${crypto.randomUUID()}.png`;
  const options = { contentType: 'image/png', upsert: true };
  expect((await scout.storage.from('board-assets').upload(path, bytes, options)).error).not.toBeNull();
  expect((await lead.storage.from('board-assets').upload(path, bytes, options)).error).toBeNull();
  await adminClient().storage.from('board-assets').remove([path]);
});

it('only leads can join a board channel', async () => {
  for (const [client, expected] of [
    [scout, 'CHANNEL_ERROR'],
    [lead, 'SUBSCRIBED'],
  ] as const) {
    const channel = client.channel('board:_leadtest', { config: { private: true } });
    expect(await new Promise((done) => channel.subscribe((s) => done(s)))).toBe(expected);
    await client.removeChannel(channel);
  }
}, 20_000);
