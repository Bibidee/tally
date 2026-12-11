import { describe, it, expect } from 'vitest';
import { JupiterClient, CoinGeckoClient, jupiterInstructions, makePrivyVerifier } from '@tally/adapters';
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet } from 'jose';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', SOL = 'So11111111111111111111111111111111111111112';
const okBody = { inputMint: SOL, outputMint: USDC, inAmount: '100', outAmount: '200', otherAmountThreshold: '190', swapMode: 'ExactIn', slippageBps: 50, swapInstruction: { programId: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', accounts: [], data: '' } };
const resp = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const p = { inputMint: SOL, outputMint: USDC, amount: 100n, taker: '11111111111111111111111111111112', slippageBps: 50 };

describe('Jupiter gate', () => {
  it('forwards maxAccounts (regression: it was silently dropped once)', async () => {
    const urls: string[] = []; const f: any = async (u: string) => { urls.push(String(u)); return resp(200, okBody); };
    const j = new JupiterClient('k', f); await j.build({ ...p, maxAccounts: 40 }); await j.build({ ...p });
    expect(urls[0]).toContain('maxAccounts=40'); expect(urls[1]).not.toContain('maxAccounts');
  });
  it('sends the key only in the x-api-key header, never in the URL', async () => {
    let seen: any; const f: any = async (u: string, init: any) => { seen = { u: String(u), h: init.headers }; return resp(200, okBody); };
    await new JupiterClient('SECRETKEY', f).build(p); expect(seen.u).not.toContain('SECRETKEY'); expect(seen.h['x-api-key']).toBe('SECRETKEY');
  });
  it('retries a 429 after the reset window and then succeeds', async () => {
    let n = 0; const sleeps: number[] = []; let t = 1_000_000;
    const f: any = async () => (++n === 1 ? resp(429, { code: 429 }, { 'x-ratelimit-reset': String(t / 1000 + 2) }) : resp(200, okBody));
    const j = new JupiterClient('k', f, undefined, async ms => { sleeps.push(ms); t += ms; }, () => t);
    const r = await j.build(p); expect(r.outAmount).toBe('200'); expect(n).toBe(2); expect(j.stats.retried429).toBe(1); expect(sleeps[0]).toBeGreaterThanOrEqual(1000);
  });
  it('gives up after bounded retries and reports the 429', async () => {
    let t = 0; const f: any = async () => resp(429, { code: 429 }); const j = new JupiterClient('k', f, undefined, async ms => { t += ms; }, () => t);
    await expect(j.build(p)).rejects.toMatchObject({ status: 429 }); expect(j.stats.retried429).toBe(3);
  });
  it('waits for the window to reset when the budget is exhausted instead of hammering the gateway', async () => {
    let t = 5_000; const sleeps: number[] = []; let n = 0;
    const f: any = async () => { n++; return resp(200, okBody, { 'x-ratelimit-remaining': '1', 'x-ratelimit-reset': String(t / 1000 + 3) }); };
    const j = new JupiterClient('k', f, undefined, async ms => { sleeps.push(ms); t += ms; }, () => t, 0);
    await j.build({ ...p, amount: 1n }); await j.build({ ...p, amount: 2n }); expect(sleeps.length).toBe(1); expect(sleeps[0]).toBeGreaterThanOrEqual(3000);
  });
  it('de-duplicates identical requests briefly', async () => {
    let n = 0; const f: any = async () => { n++; return resp(200, okBody); }; const j = new JupiterClient('k', f);
    await j.build(p); await j.build(p); expect(n).toBe(1); expect(j.stats.cacheHits).toBe(1);
  });
  it('refuses tip instructions and non-ExactIn modes', async () => {
    expect(() => jupiterInstructions({ ...okBody, tipInstruction: { programId: '11111111111111111111111111111111' } } as any)).toThrow(/tip/);
    const f: any = async () => resp(200, { ...okBody, swapMode: 'ExactOut' });
    await expect(new JupiterClient('k', f).build(p)).rejects.toThrow(/swap mode/);
  });
});

describe('CoinGecko adapter: degradation, never fabrication', () => {
  const mk = (f: any, opt: any = {}) => new CoinGeckoClient({ apiKey: 'k', fetchImpl: f, ...opt });
  const px = { [SOL]: { usd: 63.06, last_updated_at: 1796828314, usd_24h_change: 6.5 } };
  it('resolvePrices: main feed first, on-chain fallback only for unlisted mints, source-tagged, no timestamp invented', async () => {
    const OTHER = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'; const urls: string[] = [];
    const c = mk(async (u: string) => { urls.push(u); if (u.includes('/onchain/')) return resp(200, { data: { attributes: { token_prices: { [OTHER]: '0.00002' } } } }); return resp(200, px); });
    const r = await c.resolvePrices([SOL, OTHER]);
    expect(r.prices.get(SOL)!.source).toBe('simple'); expect(r.prices.get(OTHER)).toMatchObject({ source: 'onchain', updatedAt: null }); expect(r.failed).toBe(false);
    expect(urls.filter(u => u.includes('/onchain/')).length).toBe(1); expect(urls.find(u => u.includes('/onchain/'))).not.toContain(SOL);
    const down = await mk(async () => resp(500, {})).resolvePrices([OTHER]); expect(down.prices.size).toBe(0); expect(down.failed).toBe(true);
  });
  it('keys prices by mint and parses exactly', async () => {
    const c = mk(async () => resp(200, px)); const r = await c.tokenPrices([SOL]);
    expect(r.provenance.confidence).toBe('live'); expect(r.data!.get(SOL)!.priceUsd.v).toBe(63_060_000_000_000_000_000n);
  });
  it('serves the last good value as STALE on outage, and unavailable (null, not zero) when nothing is cached', async () => {
    let t = 0, fail = false; const f: any = async () => (fail ? resp(500, {}) : resp(200, px)); const c = mk(f, { now: () => t, priceTtl: 10 });
    await c.tokenPrices([SOL]); fail = true; t = 1000;
    const stale = await c.tokenPrices([SOL]); expect(stale.provenance.confidence).toBe('stale'); expect(stale.data!.get(SOL)).toBeTruthy();
    const none = await mk(async () => resp(500, {})).tokenPrices([SOL]); expect(none.provenance.confidence).toBe('unavailable'); expect(none.data).toBeNull();
  });
  it('backs off after a 429 and does not call again during the window', async () => {
    let n = 0, t = 0; const f: any = async () => { n++; return resp(429, {}, { 'retry-after': '30' }); }; const c = mk(f, { now: () => t });
    await c.tokenPrices([SOL]); await c.tokenPrices([SOL]); expect(n).toBe(1); expect(c.stats.rateLimited).toBe(1);
  });
  it('disabled adapter degrades explicitly (used to prove CoinGecko dependency)', async () => {
    const c = mk(async () => resp(200, px)); c.disabled = true; const r = await c.tokenPrices([SOL]); expect(r.data).toBeNull(); expect(r.provenance.confidence).toBe('unavailable');
  });
  it('de-duplicates concurrent identical requests', async () => {
    let n = 0; const f: any = async () => { n++; await new Promise(r => setTimeout(r, 5)); return resp(200, px); }; const c = mk(f, { priceTtl: 0 });
    await Promise.all([c.tokenPrices([SOL]), c.tokenPrices([SOL]), c.tokenPrices([SOL])]); expect(n).toBe(1);
  });
  it('sends the key only in the header', async () => {
    let seen: any; const f: any = async (u: string, i: any) => { seen = { u, h: i.headers }; return resp(200, px); }; await new CoinGeckoClient({ apiKey: 'CGSECRET', fetchImpl: f }).tokenPrices([SOL]);
    expect(seen.u).not.toContain('CGSECRET'); expect(seen.h['x-cg-pro-api-key']).toBe('CGSECRET');
  });
});

describe('Privy token verification', () => {
  const APP = 'app123';
  async function setup() {
    const { publicKey, privateKey } = await generateKeyPair('ES256'); const jwk = await exportJWK(publicKey); jwk.kid = 'k1'; jwk.alg = 'ES256'; jwk.use = 'sig';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    const sign = (o: { iss?: string; aud?: string; exp?: string | number; sub?: string } = {}) => new SignJWT({ sid: 's1' }).setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setIssuer(o.iss ?? 'privy.io').setAudience(o.aud ?? APP).setSubject(o.sub ?? 'did:privy:u1').setIssuedAt().setExpirationTime(o.exp ?? '10m').sign(privateKey);
    return { verify: makePrivyVerifier(APP, { jwks: jwks as any }), sign };
  }
  it('accepts a valid token', async () => { const { verify, sign } = await setup(); expect((await verify(await sign())).userId).toBe('did:privy:u1'); });
  it('rejects wrong audience, issuer and expired tokens', async () => {
    const { verify, sign } = await setup();
    await expect(verify(await sign({ aud: 'other-app' }))).rejects.toThrow(); await expect(verify(await sign({ iss: 'evil.io' }))).rejects.toThrow();
    await expect(verify(await sign({ exp: Math.floor(Date.now() / 1000) - 60 }))).rejects.toThrow();
  });
  it('rejects a token signed by a different key', async () => {
    const { verify } = await setup(); const other = await generateKeyPair('ES256');
    const forged = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'k1' }).setIssuer('privy.io').setAudience(APP).setSubject('did:privy:evil').setExpirationTime('10m').sign(other.privateKey);
    await expect(verify(forged)).rejects.toThrow();
  });
  it('rejects alg=none / garbage', async () => { const { verify } = await setup(); await expect(verify('eyJhbGciOiJub25lIn0.e30.')).rejects.toThrow(); await expect(verify('garbage')).rejects.toThrow(); });
});

import { assertSimulatedEffects, decodeAccountState } from '@tally/adapters';
describe('simulated post-state is asserted against the reviewed intent', () => {
  const tokAcct = (amt: bigint, lamports = 2_039_280) => { const b = Buffer.alloc(165); b.writeBigUInt64LE(amt, 64); return { lamports, data: [b.toString('base64'), 'base64'] as [string, string] }; };
  const sys = (lamports: number) => ({ lamports, data: ['', 'base64'] as [string, string] });
  const PAYER = 'PayerPayerPayerPayerPayerPayerPayerPayerPaye', RCPT = 'RcptRcptRcptRcptRcptRcptRcptRcptRcptRcptRcp1';
  const spec: any = { payer: PAYER, recipient: RCPT, inputMint: USDC, maxInputBase: 1_000_000n, requiredUsdcBase: 1_000_000n, minOutBase: 1_000_000n, maxRentLamports: 2_039_280n };
  const pre = [{ lamports: 50_000_000n, tokenAmount: null }, { lamports: 2_039_280n, tokenAmount: 5_000_000n }, { lamports: 0n, tokenAmount: 0n }];
  const run = (post: any, s = spec) => { try { assertSimulatedEffects(post, pre as any, { payer: PAYER, recipient: RCPT }, s, null, 0n); return 'ok'; } catch (e: any) { return e.code + ':' + String(e.message).match(/\(([A-Z_]+):/)?.[1]; } };
  it('accepts exact recipient credit, exact payer debit, SOL = fee + new-account rent', () => {
    expect(run([sys(50_000_000 - 5_000 - 2_039_280), tokAcct(4_000_000n), tokAcct(1_000_000n)])).toBe('ok');
  });
  it('rejects a recipient credit that is not exact', () => { expect(run([sys(50_000_000 - 5_000), tokAcct(4_000_000n), tokAcct(999_999n)])).toBe('EFFECTS_MISMATCH:RECIPIENT_DELTA'); });
  it('rejects an over-debit of the payer USDC', () => { expect(run([sys(50_000_000 - 5_000), tokAcct(3_000_000n), tokAcct(1_000_000n)])).toBe('EFFECTS_MISMATCH:INPUT_DEBIT'); });
  it('rejects a SOL drain beyond fee + rent even when the token side is perfect', () => { expect(run([sys(1_000_000), tokAcct(4_000_000n), tokAcct(1_000_000n)])).toBe('EFFECTS_MISMATCH:SOL_DEBIT'); });
  it('refuses to proceed if the simulation returned no post-state (cannot verify, so does not guess)', () => { expect(run(undefined as any)).toBe('EFFECTS_UNAVAILABLE:undefined'); });
  it('decodes SPL token amounts and treats missing accounts as zero', () => { expect(decodeAccountState(tokAcct(42n)).tokenAmount).toBe(42n); expect(decodeAccountState(null)).toEqual({ lamports: 0n, tokenAmount: 0n }); expect(decodeAccountState(sys(7)).tokenAmount).toBeNull(); });
});
