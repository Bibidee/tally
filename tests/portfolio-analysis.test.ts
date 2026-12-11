import { describe, it, expect } from 'vitest';
import { MAINNET } from '@tally/contracts';
import { CoinGeckoClient, JupiterError, analysePortfolio } from '@tally/adapters';

const USDC = MAINNET.usdc.mint, SOL = MAINNET.wsol.mint, JL = MAINNET.earnUsdcFToken;
const SMALL = 'SmaLL1111111111111111111111111111111111111', LONGTAIL = 'LonG11111111111111111111111111111111111111', UNLISTED = 'Unl1sted11111111111111111111111111111111111';
const resp = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
interface World { simple?: Record<string, number>; onchain?: Record<string, { p: string; liq?: string }> | 'down'; jup?: (mint: string, amount: bigint) => Promise<bigint> }
function run(w: World, balances: { mint: string; decimals: number; amount: bigint }[], sol = 2_000_000_000n, opts: any = {}) {
  const calls = { onchain: 0, jup: [] as string[] };
  const f: any = async (u: string) => {
    const s = String(u);
    if (s.includes('/onchain/simple/networks/solana/token_price/')) { calls.onchain++; if (w.onchain === 'down') return resp({}, 500); const req = s.split('/token_price/')[1]!.split('?')[0]!.split(','); const tp: any = {}, rv: any = {};
      for (const m of req) if (w.onchain?.[m]) { tp[m] = w.onchain[m]!.p; rv[m] = w.onchain[m]!.liq ?? null; } return resp({ data: { attributes: { token_prices: tp, total_reserve_in_usd: rv, h24_volume_usd: {} } } }); }
    if (s.includes('/simple/token_price/solana')) { const o: any = {}; for (const [m, usd] of Object.entries(w.simple ?? {})) if (s.includes(m)) o[m] = { usd, last_updated_at: Math.floor(Date.now() / 1000) }; return resp(o); }
    return resp({ data: [] });
  };
  const cg = new CoinGeckoClient({ apiKey: 'k', fetchImpl: f });
  const rpc: any = { tokenBalances: async () => ({ balances, restricted: [] }), solBalance: async () => sol };
  const jup: any = { build: async (a: any) => { calls.jup.push(a.inputMint); const out = await (w.jup ?? (async () => { throw new JupiterError(400, 'COULD_NOT_FIND_ANY_ROUTE'); }))(a.inputMint, a.amount); return { otherAmountThreshold: out.toString() }; } };
  return analysePortfolio({ cg, rpc, jup }, 'Addr1111111111111111111111111111111111111111', 'usd', opts).then(v => ({ v, calls, by: Object.fromEntries(v.holdings.map((h: any) => [h.mint, h])) as Record<string, any> }));
}

describe('jlUSDC is an Earn position, not spendable money', () => {
  it('is labelled, never quoted or swapped, excluded from accessible value, and reported separately', async () => {
    const { v, calls, by } = await run({ simple: { [JL]: 1.07 }, jup: async () => 1n }, [{ mint: USDC, decimals: 6, amount: 5_000_000n }, { mint: JL, decimals: 6, amount: 233_028n * 1000n }], 0n);
    expect(by[JL]).toMatchObject({ status: 'earn_position', conversion: 'earn_position', counted: 'excluded', quotedMicroUsd: null });
    expect(calls.jup).not.toContain(JL); expect(v.summary.accessibleMicroUsd).toBe('5000000'); expect(BigInt(v.summary.earnReferenceMicroUsd)).toBeGreaterThan(0n);
    expect(v.summary.completeness).toBe('complete'); // an Earn deposit is not an "unknown" holding
  });
});

describe('conversion states distinguish what is unknown from what is a real loss', () => {
  it('under-$0.50 tokens are "not_checked" (not a loss, not "no route") until checked on demand', async () => {
    const small = { mint: SMALL, decimals: 6, amount: 100_000n }; // 0.1 token at $2 = $0.20
    const a = await run({ simple: { [SMALL]: 2 } }, [small]);
    expect(a.by[SMALL]).toMatchObject({ conversion: 'not_checked', status: 'unassessed', quotedMicroUsd: null, gapMicroUsd: null }); expect(a.calls.jup).toEqual([]);
    expect(BigInt(a.v.summary.unassessedReferenceMicroUsd)).toBe(200_000n); expect(a.v.summary.quoteGapMicroUsd).toBe('0'); // unassessed value is NOT a conversion loss
    const checked = new Map([[SMALL, { balanceBase: 100_000n, out: 190_000n }]]);
    const b = await run({ simple: { [SMALL]: 2 } }, [small], 2_000_000_000n, { checked });
    expect(b.by[SMALL]).toMatchObject({ conversion: 'quoted', quotedMicroUsd: '190000', gapMicroUsd: '10000' }); expect(b.calls.jup).toEqual([]); // the cached check is used; no new Jupiter call
    expect(b.v.summary.unassessedReferenceMicroUsd).toBe('0'); expect(b.v.summary.quoteGapMicroUsd).toBe('10000'); // now a MEASURED loss
  });
  it('a cached check for a different balance is ignored', async () => {
    const r = await run({ simple: { [SMALL]: 2 } }, [{ mint: SMALL, decimals: 6, amount: 120_000n }], 2_000_000_000n, { checked: new Map([[SMALL, { balanceBase: 100_000n, out: 190_000n }]]) });
    expect(r.by[SMALL].conversion).toBe('not_checked');
  });
  it('a temporary provider failure is not reported as "no route"; a genuine no-route is', async () => {
    const big = { mint: LONGTAIL, decimals: 6, amount: 10_000_000n }; const base = { simple: { [LONGTAIL]: 1 } };
    const t = await run({ ...base, jup: async () => { throw new JupiterError(503, 'upstream'); } }, [big]);
    expect(t.by[LONGTAIL]).toMatchObject({ conversion: 'quote_provider_error', status: 'unquoted' }); expect(t.by[LONGTAIL].flags).toContain('quote_failed_temporarily'); expect(t.by[LONGTAIL].flags).not.toContain('no_route');
    const r429 = await run({ ...base, jup: async () => { throw new JupiterError(429, 'rate'); } }, [big]); expect(r429.by[LONGTAIL].conversion).toBe('quote_provider_error');
    const n = await run({ ...base, jup: async () => { throw new JupiterError(400, 'COULD_NOT_FIND_ANY_ROUTE'); } }, [big]);
    expect(n.by[LONGTAIL]).toMatchObject({ conversion: 'no_route' }); expect(n.by[LONGTAIL].flags).toContain('no_route');
  });
});

describe('CoinGecko on-chain price fallback for long-tail tokens', () => {
  const tail = { mint: LONGTAIL, decimals: 6, amount: 40_000_000n };
  it('prices an unlisted token from the on-chain endpoint, labels it, and carries its pool reserve', async () => {
    const r = await run({ simple: {}, onchain: { [LONGTAIL]: { p: '0.5', liq: '250000' } }, jup: async () => 19_000_000n }, [tail], 0n);
    expect(r.calls.onchain).toBe(1); expect(r.by[LONGTAIL]).toMatchObject({ referenceMicroUsd: '20000000', conversion: 'quoted' }); expect(r.by[LONGTAIL].flags).toContain('onchain_price');
    expect(r.by[LONGTAIL].flags).not.toContain('thin_liquidity'); expect(r.by[LONGTAIL].explanation.join(' ')).toMatch(/on-chain \(DEX\)/);
    // the pool reserve it reports feeds the same thin-liquidity check as the main feed's evidence: $20 against a $100 pool is thin
    const thin = await run({ simple: {}, onchain: { [LONGTAIL]: { p: '0.5', liq: '100' } }, jup: async () => 19_000_000n }, [tail], 0n); expect(thin.by[LONGTAIL].flags).toContain('thin_liquidity');
  });
  it('a token neither feed lists stays UNPRICED (unknown, not zero, nothing invented)', async () => {
    const r = await run({ simple: {}, onchain: {} }, [{ mint: UNLISTED, decimals: 6, amount: 1_000_000n }], 0n);
    expect(r.by[UNLISTED]).toMatchObject({ referenceMicroUsd: null, status: 'unpriced', conversion: 'price_unavailable' });
  });
  it('a provider outage is reported as a failed lookup, not as "no price exists"', async () => {
    const r = await run({ simple: {}, onchain: 'down' }, [{ mint: UNLISTED, decimals: 6, amount: 1_000_000n }], 0n);
    expect(r.by[UNLISTED]).toMatchObject({ referenceMicroUsd: null, conversion: 'price_provider_error' });
  });
  it('mints the main feed already prices never trigger the fallback call', async () => {
    const r = await run({ simple: { [LONGTAIL]: 0.5 }, jup: async () => 19_000_000n }, [tail], 0n); expect(r.calls.onchain).toBe(0);
  });
});

describe('SOL fee reserve is deducted exactly once', () => {
  it('the SOL holding is the balance minus 0.005 SOL, and the affordability layer uses it unchanged', async () => {
    const r = await run({ simple: { [SOL]: 150 }, jup: async () => 1n }, [], 205_000_000n);
    expect(r.by[SOL].balanceBase).toBe('200000000'); // 0.205 SOL on chain, 0.005 reserved once
  });
});
