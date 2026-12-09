import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

export interface PrivyIdentity { userId: string; sessionId?: string; expiresAt: number }

/**
 * Verifies a Privy access token (ES256) locally: signature via the app JWKS, issuer 'privy.io', audience = app id, expiry.
 * No delegated signing or server-held user keys are involved; the app secret is only used for optional user lookups.
 */
export function makePrivyVerifier(appId: string, opts: { jwksUrl?: string; clock?: () => Date; jwks?: Parameters<typeof jwtVerify>[1] } = {}) {
  const jwks = opts.jwks ?? createRemoteJWKSet(new URL(opts.jwksUrl ?? `https://auth.privy.io/api/v1/apps/${appId}/jwks.json`), { cooldownDuration: 30_000, cacheMaxAge: 3600_000 });
  return async function verify(token: string): Promise<PrivyIdentity> {
    const { payload } = await jwtVerify(token, jwks as any, { issuer: 'privy.io', audience: appId, algorithms: ['ES256'], currentDate: opts.clock?.() });
    return toIdentity(payload);
  };
}
function toIdentity(p: JWTPayload): PrivyIdentity {
  if (!p.sub) throw new Error('token has no subject'); if (!p.exp) throw new Error('token has no expiry');
  return { userId: p.sub, sessionId: p['sid'] as string | undefined, expiresAt: p.exp };
}

/** Server-side lookup of a user's linked Solana wallet addresses (public data only). Requires the app secret. */
export async function fetchPrivyUser(appId: string, appSecret: string, userId: string, f: typeof fetch = fetch.bind(globalThis)) {
  const r = await f(`https://auth.privy.io/api/v1/users/${encodeURIComponent(userId)}`, { headers: { 'privy-app-id': appId, authorization: `Basic ${btoa(`${appId}:${appSecret}`)}` } });
  if (!r.ok) throw new Error(`Privy user lookup failed: HTTP ${r.status}`);
  const u = (await r.json()) as { linked_accounts?: { type: string; address?: string; chain_type?: string; wallet_client_type?: string }[] };
  return (u.linked_accounts ?? []).filter(a => a.type === 'wallet' && a.chain_type === 'solana' && a.address).map(a => ({ address: a.address!, client: a.wallet_client_type ?? 'unknown' }));
}
