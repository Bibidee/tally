import { ValuedHolding } from './valuation';
import { microUsdToBaseUp, valueMicroUsd, Decimal } from './money';

export type FundingClass = 'direct' | 'individually_fundable' | 'insufficient' | 'unknown';

export interface FundingCandidate {
  mint: string; symbol: string; decimals: number;
  class: FundingClass;
  /** Amount-specific: input needed so that ENFORCED minimum output ≥ requirement (null if no route/unknown). */
  maxInputBase: bigint | null;
  minOutUsdcBase: bigint | null;
  referenceCostMicroUsd: bigint | null;
  /** Estimated total cost over the exact USDC requirement: slippage headroom + reference gap. */
  overheadMicroUsd: bigint | null;
  balanceBase: bigint;
  flags: string[];
  reasons: string[];
  /** Share of upcoming commitments this spend would consume (bps of accessible value). */
  commitmentImpactBps: number | null;
}

export interface AmountQuote { mint: string; maxInputBase: bigint; minOutUsdcBase: bigint }

export interface AffordabilityInput {
  requiredUsdcBase: bigint;
  usdcBalanceBase: bigint;
  holdings: ValuedHolding[];
  /** Per-mint amount-specific solved quotes (absent => no route at this size). */
  quotes: Map<string, AmountQuote>;
  prices: Map<string, Decimal>;
  accessibleMicroUsd: bigint;
  upcomingCommitmentsMicroUsd: bigint;
  solFeeReserveOk: boolean;
}

export function rankFunding(inp: AffordabilityInput): { candidates: FundingCandidate[]; fundableCount: number; summary: string } {
  const out: FundingCandidate[] = [];
  for (const h of inp.holdings) {
    const reasons: string[] = []; const flags: string[] = [...h.flags];
    if (h.status === 'direct_usdc') {
      const ok = h.balanceBase >= inp.requiredUsdcBase;
      out.push({ mint: h.mint, symbol: h.symbol, decimals: h.decimals, class: ok ? 'direct' : 'insufficient',
        maxInputBase: ok ? inp.requiredUsdcBase : null, minOutUsdcBase: ok ? inp.requiredUsdcBase : null,
        referenceCostMicroUsd: ok ? inp.requiredUsdcBase : null, overheadMicroUsd: ok ? 0n : null,
        balanceBase: h.balanceBase, flags, reasons: [ok ? 'Direct USDC transfer, no conversion.' : 'USDC balance is below the amount.'],
        commitmentImpactBps: ok ? impact(inp.requiredUsdcBase, inp) : null });
      continue;
    }
    const q = inp.quotes.get(h.mint);
    if (!q) {
      out.push({ mint: h.mint, symbol: h.symbol, decimals: h.decimals, class: 'unknown', maxInputBase: null, minOutUsdcBase: null,
        referenceCostMicroUsd: null, overheadMicroUsd: null, balanceBase: h.balanceBase, flags,
        reasons: [h.status === 'unpriced' ? 'No CoinGecko price and no current route: capacity cannot be established.' : 'No executable route at this amount: capacity cannot be established.'], commitmentImpactBps: null });
      continue;
    }
    const price = inp.prices.get(h.mint);
    const refCost = price ? valueMicroUsd(q.maxInputBase, h.decimals, price) : null;
    const fits = q.maxInputBase <= h.balanceBase;
    if (!fits) reasons.push('Your balance is below the maximum input this amount needs; this asset is insufficient alone.');
    else reasons.push('Enforced minimum output covers the amount; any excess output stays with you.');
    const overhead = refCost !== null ? refCost - q.minOutUsdcBase : null;
    out.push({ mint: h.mint, symbol: h.symbol, decimals: h.decimals, class: fits ? 'individually_fundable' : 'insufficient',
      maxInputBase: q.maxInputBase, minOutUsdcBase: q.minOutUsdcBase, referenceCostMicroUsd: refCost, overheadMicroUsd: overhead,
      balanceBase: h.balanceBase, flags, reasons, commitmentImpactBps: fits && refCost !== null ? impact(refCost, inp) : null });
  }
  const order: Record<FundingClass, number> = { direct: 0, individually_fundable: 1, insufficient: 2, unknown: 3 };
  out.sort((a, b) => order[a.class] - order[b.class] ||
    Number((a.overheadMicroUsd ?? 1n << 60n) - (b.overheadMicroUsd ?? 1n << 60n)) ||
    (a.commitmentImpactBps ?? 1e9) - (b.commitmentImpactBps ?? 1e9));
  const fundable = out.filter(c => c.class === 'direct' || c.class === 'individually_fundable');
  const summary = fundable.length
    ? `${fundable.length} asset${fundable.length > 1 ? 's' : ''} can fund this on their own.${inp.solFeeReserveOk ? '' : ' You need a little SOL for network fees.'}`
    : 'No single asset can fund this amount right now. Combining separate quotes is not shown as available because pool liquidity may overlap.';
  return { candidates: out, fundableCount: fundable.length, summary };
}

function impact(spendMicroUsd: bigint, inp: AffordabilityInput): number | null {
  if (inp.accessibleMicroUsd <= 0n) return null;
  return Number((spendMicroUsd * 10_000n) / inp.accessibleMicroUsd);
}

/** Initial guess for solver from the CoinGecko reference price, padded for slippage + fee headroom. */
export function initialInputGuess(requiredUsdcBase: bigint, decimals: number, priceUsd: Decimal, padBps = 150n): bigint {
  return (microUsdToBaseUp(requiredUsdcBase, decimals, priceUsd) * (10_000n + padBps)) / 10_000n + 1n;
}
