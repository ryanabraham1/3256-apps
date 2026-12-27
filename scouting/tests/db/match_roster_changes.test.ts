// tests/db/match_roster_changes.test.ts
//
// What happens to reports and assignments when TBA changes a match lineup after
// they were made, and who a report is credited to when its scout row is gone
// (migrations 20261221210000 and 20261221210200), plus the Auto-Scout command
// limit (20261221210100). Fixtures use the granted paths only (see ./seedHelpers);
// match rows are written with service_role upserts, like the TBA reconcile does.
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  adminClient,
  dropEvent,
  allowScoutName,
  provisionScouts,
  seedEvent,
  uniqueEventKey,
} from './seedHelpers';

const EVENT = uniqueEventKey('roster');
const T = [999011, 999012, 999013, 999014, 999015, 999016, 999017];
const QM = [1, 2, 3].map((n) => `${EVENT}_qm${n}`);
const LINEUP = { red1: T[0], red2: T[1], red3: T[2], blue1: T[3], blue2: T[4], blue3: T[5] };

let admin: SupabaseClient;
let device: SupabaseClient; // signed in as Ben, the last name provisioned
let scouts: Record<string, string>;

async function setLineup(matchNumber: number, change: Partial<Record<keyof typeof LINEUP, number | null>>) {
  const { error } = await admin.from('match').upsert(
    {
      match_key: QM[matchNumber - 1],
      event_key: EVENT,
      comp_level: 'qm',
      match_number: matchNumber,
      ...LINEUP,
      ...change,
    },
    { onConflict: 'match_key' },
  );
  if (error) throw new Error(error.message);
}

function report(matchNumber: number, extra: Record<string, unknown> = {}) {
  return {
    id: crypto.randomUUID(),
    schema_version: 2,
    event_key: EVENT,
    match_key: QM[matchNumber - 1],
    scout_id: scouts.Ben,
    scout_name: 'Ben',
    target_team_number: T[0],
    alliance_color: 'red',
    station: 1,
    inactive_first: null,
    fuel_bursts: [],
    row_revision: 1,
    ...extra,
  };
}

const upload = (p: Record<string, unknown>) => device.rpc('upsert_match_report', { p });

async function stored(id: string) {
  const { data, error } = await device
    .from('match_scouting_report')
    .select('station,scout_id,deleted')
    .eq('id', id)
    .single();
  if (error) throw new Error(error.message);
  return data;
}

beforeAll(async () => {
  admin = adminClient();
  await seedEvent(admin, {
    eventKey: EVENT,
    teams: T.map((team_number) => ({ team_number })),
    matches: QM.map((match_key, i) => ({ match_key, match_number: i + 1, ...LINEUP })),
  });
  ({ client: device, scouts } = await provisionScouts(EVENT, ['Ana', 'Ben']));
  // These tests also assign scouts and queue Auto-Scout commands: lead-only.
  await allowScoutName(device, 'Ben', true);
}, 90_000);

afterAll(async () => {
  if (admin) await dropEvent(admin, EVENT);
  await device?.auth.signOut();
});

it('accepts a report whose team moved to another station on its alliance', async () => {
  const p = report(1);
  expect((await upload(p)).data.status).toBe('applied');
  await setLineup(1, { red1: T[1], red2: T[0] });
  // The reply to the first upload was lost, so the phone sends it again.
  expect((await upload(p)).data.status).toBe('idempotent');
  expect((await upload({ ...p, row_revision: 2, notes: 'edited' })).data.status).toBe('applied');
  expect((await stored(p.id)).station).toBe(2);
});

it('still rejects a team on the other alliance or not in the match', async () => {
  for (const wrong of [{ alliance_color: 'blue' }, { target_team_number: T[6] }]) {
    const { error } = await upload(report(2, wrong));
    expect(error?.code).toBe('23503');
    expect(error?.message).toBe('target team does not occupy the reported station');
  }
});

it('never credits a named report to whoever is signed in on the phone', async () => {
  const mine = report(2);
  expect((await upload(mine)).data.status).toBe('applied');
  // Zed's scout row no longer exists, but his report is still on this phone.
  const zed = report(2, { scout_id: crypto.randomUUID(), scout_name: 'Zed' });
  const { data } = await upload(zed);
  expect(data).toMatchObject({ status: 'applied', superseded_id: null });
  expect(await stored(mine.id)).toMatchObject({ deleted: false, scout_id: scouts.Ben });
  const { data: scout } = await device
    .from('scout')
    .select('display_name')
    .eq('id', (await stored(zed.id)).scout_id)
    .single();
  expect(scout?.display_name).toBe('Zed');
});

it('moves an assignment to the new team without disturbing an open lead board', async () => {
  const seat = (scout_id: string, alliance_color: string, target_team_number: number) => ({
    match_key: QM[2],
    scout_id,
    alliance_color,
    station: 1,
    target_team_number,
  });
  const publish = (rows: unknown[], base: number) =>
    device.rpc('set_assignments', { p_event_key: EVENT, p_assignments: rows, p_base_revision: base });
  const teams = async () => {
    const { data } = await device
      .from('assignment')
      .select('alliance_color,target_team_number')
      .eq('event_key', EVENT)
      .order('alliance_color');
    return data?.map((a) => a.target_team_number);
  };

  const first = await publish([seat(scouts.Ana, 'red', T[0]), seat(scouts.Ben, 'blue', T[3])], 0);
  expect(first.data.status).toBe('applied');

  await setLineup(3, { red1: null });
  expect(await teams()).toEqual([T[3], T[0]]);
  await setLineup(3, { red1: T[6] });
  expect(await teams()).toEqual([T[3], T[6]]);

  // The board was loaded before the change, so it publishes on that revision.
  const next = await publish([seat(scouts.Ben, 'red', T[6])], first.data.revision);
  expect(next.data.status).toBe('applied');
});

it('does not count commands lost over an hour ago toward the Auto-Scout limit', async () => {
  const send = () =>
    device.rpc('autoscout_send_command', { p_event_key: EVENT, p_kind: 'capture_frame' });
  const running = (minutesAgo: number) =>
    admin
      .from('autoscout_command')
      .update({ status: 'running', updated_at: new Date(Date.now() - minutesAgo * 60_000).toISOString() })
      .eq('event_key', EVENT);
  const { error } = await admin
    .from('autoscout_command')
    .insert(Array.from({ length: 20 }, () => ({ event_key: EVENT, kind: 'capture_frame' })));
  expect(error).toBeNull();
  await running(5);
  expect((await send()).error?.code).toBe('53400');
  await running(120);
  expect((await send()).error).toBeNull();
});
