import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createHarness } from '../apps/api/dev/harness';
import { resetServices } from '../apps/api/src/lib';
import { _clearWalletCache } from '../apps/api/src/walletcache';
import { MAINNET } from '@tally/contracts';

const USDC = MAINNET.usdc.mint, JL = MAINNET.earnUsdcFToken, SMALL = 'SmaLL1111111111111111111111111111111111111';
const ADDR = '5asemAh4QzQSEKbY6Zm24hZ6fWv6T8Kiiin2P7DcFkqP';
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const acct = (mint: string, amount: string, decimals: number) => ({ pubkey: `acct-${mint.slice(0, 4)}`, account: { data: { parsed: { info: { mint, state: 'initialized', tokenAmount: { amount, decimals } } } } } });
let jupCalls: string[] = []; let jupMode: 'ok' | '503' = 'ok';
const realFetch = globalThis.fetch;
type H = Awaited<ReturnType<typeof createHarness>>;

describe('POST /v1/wallet/:address/check (on-demand conversion check)', () => {
  let h: H;
  beforeAll(async () => {
    globalThis.fetch = (async (input: any, init?: any) => {
      const u = String(typeof input === 'string' ? input : input.url ?? input);
      if (u.includes('mainnet') || u.includes('helius') || u.includes('127.0.0.1')) { const b = JSON.parse(init.body); return json({ jsonrpc: '2.0', id: b.id, result: b.method === 'getBalance' ? { value: 0 } : b.method === 'getTokenAccountsByOwner' ? { value: b.params[1].programId.startsWith('Tokenkeg') ? [acct(USDC, '5000000', 6), acct(SMALL, '100000', 6), acct(JL, '233028', 6)] : [] } : null }); }
      if (u.includes('/onchain/simple/')) return json({ data: { attributes: { token_prices: {}, total_reserve_in_usd: {}, h24_volume_usd: {} } } });
      if (u.includes('/simple/token_price/solana')) return json({ [SMALL]: { usd: 2, last_updated_at: Math.floor(Date.now() / 1000) }, [JL]: { usd: 1.07, last_updated_at: Math.floor(Date.now() / 1000) } });
      if (u.includes('/swap/v2/build')) { jupCalls.push(new URL(u).searchParams.get('inputMint')!); return jupMode === 'ok' ? json({ inAmount: '100000', outAmount: '190000', otherAmountThreshold: '189000', swapMode: 'ExactIn' }) : json({ error: 'busy' }, 503); }
      return json({ data: [] });
    }) as any;
    resetServices(); _clearWalletCache();
    h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' });
  });
  afterAll(() => { globalThis.fetch = realFetch; resetServices(); });
  const get = () => h.call(`/v1/wallet/${ADDR}`).then(r => r.json() as Promise<any>);
  const check = (mints: string[]) => h.call(`/v1/wallet/${ADDR}/check`, { method: 'POST', json: { mints } });

  it('the automatic pass leaves a $0.20 token "not checked" and treats jlUSDC as an Earn position', async () => {
    const v = await get(); const by = Object.fromEntries(v.holdings.map((x: any) => [x.mint, x]));
    expect(by[SMALL].conversion).toBe('not_checked'); expect(by[JL].conversion).toBe('earn_position'); expect(jupCalls).toEqual([]);
  });
  it('a temporary quote failure is stored as temporary, shown as "quote service busy", and never as no-route', async () => {
    jupMode = '503'; const r = await check([SMALL]); expect(r.status).toBe(200); const b = await r.json() as any;
    expect(b.results[0]).toMatchObject({ mint: SMALL, outcome: 'checked' }); expect(b.view.holdings.find((x: any) => x.mint === SMALL).conversion).toBe('quote_provider_error');
  });
  it('checking again after the provider recovers measures the conversion; the result persists in later wallet reads', async () => {
    jupMode = 'ok'; jupCalls = []; await h.DB.prepare('DELETE FROM conversion_checks').run(); // simulate the 5-minute expiry of the failed attempt
    const b = await (await check([SMALL])).json() as any; expect(jupCalls).toEqual([SMALL]);
    expect(b.view.holdings.find((x: any) => x.mint === SMALL)).toMatchObject({ conversion: 'quoted', quotedMicroUsd: '189000' });
    const later = await get(); expect(later.holdings.find((x: any) => x.mint === SMALL).conversion).toBe('quoted'); // another request, same stored check
  });
  it('is cached per exact balance: a repeat costs no Jupiter call', async () => {
    jupCalls = []; const b = await (await check([SMALL])).json() as any; expect(jupCalls).toEqual([]); expect(b.results[0].outcome).toBe('cached');
  });
  it('refuses USDC, Earn deposits and tokens not in the wallet; caps the batch at 3', async () => {
    jupCalls = []; const b = await (await check([USDC, JL, 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'])).json() as any;
    expect(b.results.map((x: any) => x.outcome)).toEqual(['not_eligible', 'not_eligible', 'not_eligible']); expect(jupCalls).toEqual([]);
    expect((await check(['a'.repeat(44), 'b'.repeat(44), 'c'.repeat(44), 'd'.repeat(44)])).status).toBe(400);
  });
});
