// Contract: the token 3256 Tools signs (3256tools/lib/scouting-sign-in.ts) must
// pass the Edge Function's check, and nothing else may.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyToolsSignInToken } from '../../supabase/functions/_shared/toolsSignInToken';

const secret = 'k'.repeat(40);
const now = 1_800_000_000;

// Same construction as signScoutingToken in 3256tools.
function sign(claim: Record<string, unknown>, key = secret): string {
  const payload = Buffer.from(JSON.stringify(claim)).toString('base64url');
  return `${payload}.${createHmac('sha256', key).update(payload).digest('base64url')}`;
}

const claim = {
  v: 1,
  aud: 'scouting',
  jti: 'abcdefghijklmnopqrstuv',
  name: ' Ada Lovelace ',
  email: 'ada@example.com',
  lead: true,
  state: 's'.repeat(32),
  iat: now,
  exp: now + 120,
};

describe('verifyToolsSignInToken', () => {
  it('accepts a token 3256 Tools signed', async () => {
    expect(await verifyToolsSignInToken(secret, sign(claim), now)).toEqual({
      jti: claim.jti,
      name: 'Ada Lovelace',
      email: claim.email,
      lead: true,
      state: claim.state,
      exp: claim.exp,
    });
  });

  it('rejects expired, re-signed, tampered or malformed tokens', async () => {
    expect(await verifyToolsSignInToken(secret, sign(claim), now + 121)).toBeNull();
    expect(await verifyToolsSignInToken(secret, sign(claim, 'x'.repeat(40)), now)).toBeNull();
    const [, mac] = sign(claim).split('.');
    const forged = Buffer.from(JSON.stringify({ ...claim, name: 'Eve' })).toString('base64url');
    expect(await verifyToolsSignInToken(secret, `${forged}.${mac}`, now)).toBeNull();
    expect(await verifyToolsSignInToken(secret, 'nope', now)).toBeNull();
    expect(await verifyToolsSignInToken(secret, 'a.b.c', now)).toBeNull();
    expect(await verifyToolsSignInToken('', sign(claim), now)).toBeNull();
  });

  it('rejects tokens for another audience or with a bad shape', async () => {
    expect(await verifyToolsSignInToken(secret, sign({ ...claim, aud: 'work' }), now)).toBeNull();
    expect(await verifyToolsSignInToken(secret, sign({ ...claim, v: 2 }), now)).toBeNull();
    expect(await verifyToolsSignInToken(secret, sign({ ...claim, name: '   ' }), now)).toBeNull();
    expect(await verifyToolsSignInToken(secret, sign({ ...claim, lead: 'yes' }), now)).toBeNull();
    expect(await verifyToolsSignInToken(secret, sign({ ...claim, jti: 'short' }), now)).toBeNull();
  });
});
