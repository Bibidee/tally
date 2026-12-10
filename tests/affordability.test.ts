import { describe, it, expect } from 'vitest';
import { MAINNET } from '@tally/contracts';
import { parseDecimal } from '@tally/engine';
import { affordabilityFor } from '../apps/api/src/affordability';

const SOL = MAINNET.wsol.mint; const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'; const USDC = MAINNET.usdc.mint;
const px = (usd: string) => ({ priceUsd: parseDecimal(usd), updatedAt: '2026-12-10T00:00:00Z', change24hPct: 1.5 });
/** Linear fake Jupiter: out = in × rate, minOut after 1% slippage. */
const jup = (rates: Record<string, number>) => ({ quoteFn: (p: { inputMint: string }) => async (inAmount: bigint) => { const out = BigInt(Math.floor(Number(inAmount) * rates[p.inputMint]!)); return { inAmount, outAmount: out, minOut: (out * 99n) / 100n }; } }) as any;
const cg = (prices: Record<string, string>) => ({ tokenPrices: async (m: string[]) => ({ data: new Map(m.filter(x => prices[x]).map(x => [x, px(prices[x]!)])) }) }) as any;
const view = (hs: { mint: string; symbol: string; decimals: number; balanceBase: string; status?: string }[], accessibleMicro: string) => ({ holdings: hs.map(h => ({ status: 'quoted', flags: [], ...h })), summary: { accessibleMicroUsd: accessibleMicro }, solLamports: '1000000000', feeReserveOk: true }) as any;
// 1 SOL = $150 → 1e9 lamports → 150e6 USDC base: rate 0.15 USDC-base per lamport. BONK 1 = $0.00002 → 5 decimals: 1e5 base → 2000 USDC-base: rate 0.02
const rates = { [SOL]: 0.15, [BONK]: 0.02 };

describe('amount-specific affordability', () => {
  it('direct USDC covers it: no conversion, no overhead', async () => {
    const r = await affordabilityFor({ cg: cg({}), jup: jup(rates), view: view([{ mint: USDC, symbol: 'USDC', decimals: 6, balanceBase: '50000000', status: 'direct_usdc' }], '50000000') }, { payer: 'P', requiredUsdcBase: 20_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: null });
    expect(r.candidates[0]).toMatchObject({ mint: USDC, class: 'direct', maxInputBase: '20000000', overheadMicroUsd: '0' }); expect(r.fundableCount).toBe(1);
  });
  it('SOL sized from a genuine quote: enforced minimum output covers the amount; CoinGecko reference cost and overhead are reported', async () => {
    const r = await affordabilityFor({ cg: cg({ [SOL]: '150' }), jup: jup(rates), view: view([{ mint: SOL, symbol: 'SOL', decimals: 9, balanceBase: '2000000000' }], '300000000') }, { payer: 'P', requiredUsdcBase: 30_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: null });
    const c = r.candidates.find(x => x.mint === SOL)!; expect(c.class).toBe('individually_fundable');
    expect(BigInt(c.minOutUsdcBase!)).toBeGreaterThanOrEqual(30_000_000n); expect(BigInt(c.maxInputBase!)).toBeGreaterThan(200_000_000n); // ≥ 0.2 SOL for $30 incl. slippage
    expect(BigInt(c.overheadMicroUsd!)).toBeGreaterThan(0n); expect(c.coingecko).toMatchObject({ change24hPct: 1.5 });
  });
  it('wSOL keeps a fee reserve: it cannot be drained to fund the payment', async () => {
    const r = await affordabilityFor({ cg: cg({ [SOL]: '150' }), jup: jup(rates), view: view([{ mint: SOL, symbol: 'SOL', decimals: 9, balanceBase: '205000000' }], '31000000') }, { payer: 'P', requiredUsdcBase: 30_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: null });
    const c = r.candidates.find(x => x.mint === SOL)!; expect(c.class).toBe('insufficient'); // 0.205 SOL would fund it ($30.44 after slippage) but the 0.005 SOL fee reserve is kept back
  });
  it('two assets that are each insufficient are NOT added into a combined capacity', async () => {
    const r = await affordabilityFor({ cg: cg({ [SOL]: '150', [BONK]: '0.00002' }), jup: jup(rates), view: view([{ mint: SOL, symbol: 'SOL', decimals: 9, balanceBase: '150000000' }, { mint: BONK, symbol: 'BONK', decimals: 5, balanceBase: '500000000' }], '999999999') }, { payer: 'P', requiredUsdcBase: 30_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: null });
    expect(r.fundableCount).toBe(0); expect(r.summary).toMatch(/No single asset/); expect(r.summary).toMatch(/not shown as available/);
  });
  it('effect on upcoming commitments: shows what is left and whether bills stay covered', async () => {
    const v = view([{ mint: USDC, symbol: 'USDC', decimals: 6, balanceBase: '50000000', status: 'direct_usdc' }], '50000000');
    const ok = await affordabilityFor({ cg: cg({}), jup: jup(rates), view: v }, { payer: 'P', requiredUsdcBase: 20_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: 25_000_000n });
    expect(ok.candidates[0]!.afterPayment).toEqual({ accessibleMicroUsd: '30000000', upcomingCommitmentsMicroUsd: '25000000', commitmentsStillCovered: true });
    const bad = await affordabilityFor({ cg: cg({}), jup: jup(rates), view: v }, { payer: 'P', requiredUsdcBase: 20_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: 40_000_000n });
    expect(bad.candidates[0]!.afterPayment!.commitmentsStillCovered).toBe(false);
  });
  it('an asset without a CoinGecko price is not sized from a guess', async () => {
    const r = await affordabilityFor({ cg: cg({}), jup: jup(rates), view: view([{ mint: BONK, symbol: 'BONK', decimals: 5, balanceBase: '500000000' }], '0') }, { payer: 'P', requiredUsdcBase: 1_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: null });
    expect(r.quotedAssets).toBe(0); expect(r.fundableCount).toBe(0);
  });
});
