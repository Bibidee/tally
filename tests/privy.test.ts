import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';
import { Keypair } from '@solana/web3.js';
import { createHarness } from '../apps/api/dev/harness';
import { pickSigningWallet, assertSignerIsPayer, SignerError } from '../apps/web/lib/wallet';

/**
 * Privy production onboarding, exercised end to end on the server with a LOCAL issuer: real ES256 tokens verified against a JWKS,
 * the real /v1/auth/privy sync, embedded vs externally linked wallets. Privy's network is replaced by a stub; no Privy account is touched.
 */
const APP = 'test-app'; // harness PRIVY_APP_ID
let priv: CryptoKey; let jwks: { keys: any[] }; let linked: any[] = [];
const realFetch = globalThis.fetch;
async function token(over: { sub?: string; aud?: string; iss?: string; exp?: number } = {}) {
  return new SignJWT({ sid: 's1' }).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).setSubject(over.sub ?? 'did:privy:abc').setIssuer(over.iss ?? 'privy.io').setAudience(over.aud ?? APP)
    .setIssuedAt().setExpirationTime(over.exp ?? Math.floor(Date.now() / 1000) + 600).sign(priv);
}
beforeAll(async () => {
  const kp = await generateKeyPair('ES256', { extractable: true }); priv = kp.privateKey as CryptoKey; const jwk = await exportJWK(kp.publicKey); jwks = { keys: [{ ...jwk, kid: 'k1', alg: 'ES256', use: 'sig' }] };
  vi.stubGlobal('fetch', async (input: any, init?: any) => {
    const url = String(typeof input === 'string' ? input : input.url);
    if (url.includes('auth.privy.io') && url.endsWith('/jwks.json')) return new Response(JSON.stringify(jwks), { headers: { 'content-type': 'application/json' } });
    if (url.includes('auth.privy.io/api/v1/users/')) return new Response(JSON.stringify({ linked_accounts: linked }), { headers: { 'content-type': 'application/json' } });
    return realFetch(input, init);
  });
});
afterEach(() => { linked = []; });

describe('Privy sign-in: server side', () => {
  let h: Awaited<ReturnType<typeof createHarness>>;
  beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x', PRIVY_APP_SECRET: 'secret' } as any); });
  const auth = async (o?: Parameters<typeof token>[0]) => ({ authorization: `Bearer ${await token(o)}` });

  it('a first-time email user gets an embedded Solana wallet linked from Privy, read server-side', async () => {
    const emb = Keypair.generate().publicKey.toBase58(); linked = [{ type: 'email', address: 'a@b.c' }, { type: 'wallet', chain_type: 'solana', address: emb, wallet_client_type: 'privy' }];
    const r = await h.call('/v1/auth/privy', { method: 'POST', headers: await auth({ sub: 'did:privy:new1' }) }); expect(r.status).toBe(200);
    const j = await r.json() as any; expect(j.addresses).toEqual([emb]); expect(j.userId).toBe('privy:did:privy:new1');
    const row = await h.DB.prepare('SELECT source FROM wallet_links WHERE address=?').bind(emb).first<{ source: string }>(); expect(row!.source).toBe('privy_embedded');
  });
  it('an external wallet (Phantom, Solflare...) linked in Privy is recorded as linked, alongside the embedded one', async () => {
    const emb = Keypair.generate().publicKey.toBase58(), ext = Keypair.generate().publicKey.toBase58();
    linked = [{ type: 'wallet', chain_type: 'solana', address: emb, wallet_client_type: 'privy' }, { type: 'wallet', chain_type: 'solana', address: ext, wallet_client_type: 'phantom' }];
    const j = await (await h.call('/v1/auth/privy', { method: 'POST', headers: await auth({ sub: 'did:privy:two' }) })).json() as any; expect(new Set(j.addresses)).toEqual(new Set([emb, ext]));
    const src = await h.DB.prepare('SELECT address, source FROM wallet_links WHERE user_id=?').bind('privy:did:privy:two').all<any>(); expect(Object.fromEntries(src.results.map(x => [x.address, x.source]))).toEqual({ [emb]: 'privy_embedded', [ext]: 'privy_linked' });
  });
  it('ignores non-Solana wallets and malformed addresses, and is idempotent on repeat sign-in', async () => {
    const ok = Keypair.generate().publicKey.toBase58();
    linked = [{ type: 'wallet', chain_type: 'ethereum', address: '0x1234', wallet_client_type: 'metamask' }, { type: 'wallet', chain_type: 'solana', address: 'not-a-key', wallet_client_type: 'phantom' }, { type: 'wallet', chain_type: 'solana', address: ok, wallet_client_type: 'privy' }];
    const a = await (await h.call('/v1/auth/privy', { method: 'POST', headers: await auth({ sub: 'did:privy:three' }) })).json() as any;
    const b = await (await h.call('/v1/auth/privy', { method: 'POST', headers: await auth({ sub: 'did:privy:three' }) })).json() as any; expect(a.addresses).toEqual([ok]); expect(b.addresses).toEqual([ok]);
  });
  it('rejects tokens for another app, another issuer, expired tokens and garbage; never creates a user for them', async () => {
    for (const o of [{ aud: 'someone-elses-app' }, { iss: 'evil.example' }, { exp: Math.floor(Date.now() / 1000) - 60 }]) {
      const r = await h.call('/v1/auth/privy', { method: 'POST', headers: await auth({ ...o, sub: 'did:privy:evil' }) }); expect(r.status).toBe(401);
    }
    expect((await h.call('/v1/auth/privy', { method: 'POST', headers: { authorization: 'Bearer a.b.c' } })).status).toBe(401);
    expect((await h.call('/v1/auth/privy', { method: 'POST' })).status).toBe(401);
    expect(await h.DB.prepare("SELECT 1 AS x FROM users WHERE id='privy:did:privy:evil'").first()).toBeNull();
  });
  it('a token signed by an attacker key (not in the app JWKS) is rejected', async () => {
    const evil = await generateKeyPair('ES256'); const t = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).setSubject('did:privy:x').setIssuer('privy.io').setAudience(APP).setExpirationTime('10m').sign(evil.privateKey);
    expect((await h.call('/v1/auth/privy', { method: 'POST', headers: { authorization: `Bearer ${t}` } })).status).toBe(401);
  });
  it('Privy users and external-wallet users are isolated from each other', async () => {
    const w = Keypair.generate().publicKey.toBase58(); linked = [{ type: 'wallet', chain_type: 'solana', address: w, wallet_client_type: 'privy' }];
    const t = await auth({ sub: 'did:privy:iso' }); await h.call('/v1/auth/privy', { method: 'POST', headers: t });
    await h.call('/v1/bills', { method: 'POST', headers: t, json: { title: 'Rent', amountMinor: '100', currency: 'usd', dueDate: '2026-12-28' } });
    const other = await h.call('/v1/auth/challenge', { method: 'POST', json: { address: Keypair.generate().publicKey.toBase58() } }); expect(other.status).toBe(200);
    expect(((await (await h.call('/v1/bills', { headers: t })).json()) as any).bills).toHaveLength(1);
  });
});

describe('Privy sign-in: client-side signing rules', () => {
  const A = { address: Keypair.generate().publicKey.toBase58() }, B = { address: Keypair.generate().publicKey.toBase58() };
  it('signs with exactly the selected wallet', () => { expect(pickSigningWallet([A, B], B.address)).toBe(B); });
  it('never silently falls back to another wallet when the selected one is not connected', () => {
    expect(() => pickSigningWallet([A], B.address)).toThrowError(SignerError); try { pickSigningWallet([A], B.address); } catch (e: any) { expect(e.code).toBe('WALLET_NOT_CONNECTED'); }
  });
  it('refuses to guess between several wallets when none is selected; a single wallet is fine', () => {
    try { pickSigningWallet([A, B], null); } catch (e: any) { expect(e.code).toBe('WALLET_AMBIGUOUS'); } expect(pickSigningWallet([A], null)).toBe(A);
  });
  it('no wallet at all is a clear error', () => { try { pickSigningWallet([], null); } catch (e: any) { expect(e.code).toBe('NO_WALLET'); } });
  it('the signer must be the payer the server prepared the transaction for', () => { expect(() => assertSignerIsPayer(A, B.address)).toThrowError(SignerError); expect(() => assertSignerIsPayer(A, A.address)).not.toThrow(); });
});
