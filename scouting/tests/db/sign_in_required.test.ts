// tests/db/sign_in_required.test.ts
// Everything needs a 3256 Tools sign-in: 20261227200000_require_tools_sign_in.sql.
import { beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ANON, URL, adminClient, anonClient, signInAnon, signedInClient } from './seedHelpers';

const callers: Record<string, SupabaseClient> = {};
// Bytes, not a Blob: jsdom's Blob loses its type on the way through Node's fetch.
const photo = new TextEncoder().encode('x');
const jpeg = { contentType: 'image/jpeg' };
const path = () => `_signintest/${crypto.randomUUID()}.jpg`;

beforeAll(async () => {
  callers.none = anonClient();
  callers.device = anonClient();
  await signInAnon(callers.device);
  callers.signedIn = (await signedInClient()).client;
}, 60_000);

describe.each([
  ['none', 'no_session'],
  ['device', 'not_signed_in'],
])('a caller that has not signed in (%s)', (who, details) => {
  it('cannot read a table', async () => {
    const res = await callers[who].from('event').select('event_key');
    expect(res.status).toBe(401);
    expect(res.error).toMatchObject({ code: 'PT401', details });
  });

  it('cannot call an RPC', async () => {
    const res = await callers[who].rpc('set_active_event', { p_event_key: 'nope' });
    expect(res.error).toMatchObject({ code: 'PT401', details });
  });

  it.each(['pit-photos', 'board-assets'])('cannot upload to or list %s', async (bucket) => {
    const store = callers[who].storage.from(bucket);
    expect((await store.upload(path(), photo, jpeg)).error).not.toBeNull();
    expect((await store.list('')).data ?? []).toEqual([]);
  });
});

it('a signed-in device can read, upload and sign a URL', async () => {
  expect((await callers.signedIn.from('event').select('event_key')).error).toBeNull();
  const store = callers.signedIn.storage.from('pit-photos');
  const file = path();
  expect((await store.upload(file, photo, jpeg)).error).toBeNull();
  expect((await store.createSignedUrl(file, 60)).error).toBeNull();
  await store.remove([file]);
});

it('board images have no public URL', async () => {
  const store = adminClient().storage.from('board-assets');
  const file = path();
  expect((await store.upload(file, photo, jpeg)).error).toBeNull();
  const res = await fetch(`${URL}/storage/v1/object/public/board-assets/${file}`, {
    headers: { apikey: ANON },
  });
  expect(res.ok).toBe(false);
  await store.remove([file]);
});

it.each([
  ['device', 'CHANNEL_ERROR'],
  ['signedIn', 'SUBSCRIBED'],
])('board channel for %s: %s', async (who, expected) => {
  const channel = callers[who].channel(`board:_signintest_${who}`, { config: { private: true } });
  const status = await new Promise((done) => channel.subscribe((s) => done(s)));
  expect(status).toBe(expected);
  await callers[who].removeChannel(channel);
}, 20_000);
