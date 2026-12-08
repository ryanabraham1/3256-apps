// supabase/functions/_shared/toolsSignInToken.ts
// Checks the sign-in token 3256 Tools hands the scouting app (3256tools
// lib/scouting-sign-in.ts makes it): base64url(JSON payload) + "." +
// base64url(HMAC-SHA256(secret, that payload text)). Pure WebCrypto, so the
// Edge Function and the Vitest contract test share it.

export interface ToolsSignInClaim {
  jti: string;
  name: string;
  email: string;
  lead: boolean;
  state: string;
  exp: number;
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    const raw = atob(padded);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/** The claim when the token is genuine, unexpired and meant for scouting; else null. */
export async function verifyToolsSignInToken(
  secret: string,
  token: string,
  nowS = Math.floor(Date.now() / 1000),
): Promise<ToolsSignInClaim | null> {
  if (!secret || typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, mac] = parts;
  const given = fromBase64Url(mac);
  const body = fromBase64Url(payload);
  if (!given || !body) return null;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  // crypto.subtle.verify compares in constant time.
  const ok = await crypto.subtle.verify('HMAC', key, given, new TextEncoder().encode(payload));
  if (!ok) return null;
  let claim: Record<string, unknown>;
  try {
    claim = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
  const { v, aud, jti, name, email, lead, state, exp } = claim;
  if (
    v !== 1 ||
    aud !== 'scouting' ||
    typeof jti !== 'string' ||
    !/^[A-Za-z0-9_-]{16,64}$/.test(jti) ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 128 ||
    typeof email !== 'string' ||
    typeof lead !== 'boolean' ||
    typeof state !== 'string' ||
    typeof exp !== 'number' ||
    exp < nowS
  ) {
    return null;
  }
  return { jti, name: name.trim(), email, lead, state, exp };
}
