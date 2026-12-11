import { MAINNET } from '@tally/contracts';
import { rankFunding, solveExactInForMinOut, initialInputGuess, valueMicroUsd, type ValuedHolding, type AmountQuote, type Decimal, type RiskFlag } from '@tally/engine';
import type { CoinGeckoClient, JupiterClient } from '@tally/adapters';

export interface AffordabilityDeps {
  cg: CoinGeckoClient; jup: JupiterClient;
  /** Serialised portfolio view for the payer (CoinGecko-led analysis). */
  view: { holdings: { imageUrl?: string | null; mint: string; symbol: string; decimals: number; balanceBase: string; status: ValuedHolding['status']; conversion?: ValuedHolding['conversion']; flags: string[] }[]; summary: { accessibleMicroUsd: string }; solLamports: string; feeReserveOk: boolean };
}
const MAX_CANDIDATES = 4;

/**
 * Amount-specific affordability for ONE payment: for the exact requirement, each candidate asset is sized with a genuine Jupiter quote
 * (enforced minimum output after slippage), compared with its CoinGecko reference cost, and its effect on upcoming commitments is shown.
 * Candidates are evaluated INDIVIDUALLY. Quotes drawn from the same pool are never added together into a "combined capacity".
 */
export async function affordabilityFor(d: AffordabilityDeps, a: { payer: string; requiredUsdcBase: bigint; slippageBps: number; upcomingCommitmentsMicroUsd: bigint | null }) {
  const holdings: ValuedHolding[] = d.view.holdings.map(h => ({ mint: h.mint, symbol: h.symbol, decimals: h.decimals, balanceBase: BigInt(h.balanceBase), referenceMicroUsd: null, quotedMicroUsd: null, gapMicroUsd: null, gapBps: null, status: h.status, conversion: h.conversion ?? 'quoted', flags: h.flags as RiskFlag[], explanation: [] }));
  const swappable = holdings.filter(h => h.mint !== MAINNET.usdc.mint && h.balanceBase > 0n && h.status !== 'unpriced' && h.status !== 'earn_position');
  const prices = new Map<string, Decimal>(); let priceInfo: Record<string, { updatedAt: string | null; change24hPct: number | null }> = {};
  if (swappable.length) {
    const px = await d.cg.resolvePrices(swappable.map(h => h.mint), { skip: m => m === MAINNET.earnUsdcFToken });
    for (const h of swappable) { const p = px.prices.get(h.mint); if (p) { prices.set(h.mint, p.priceUsd); priceInfo[h.mint] = { updatedAt: p.updatedAt, change24hPct: p.change24hPct ?? null }; } }
  }
  // size the largest priced holdings (quote budget). The wallet view's SOL balance is ALREADY net of the 0.005 SOL fee reserve (portfolio.ts), so it is used as is: deducting the reserve again would understate what SOL can pay.
  const ranked = swappable.filter(h => prices.has(h.mint)).map(h => ({ h, usable: h.balanceBase }))
    .map(x => ({ ...x, ref: valueMicroUsd(x.usable, x.h.decimals, prices.get(x.h.mint)!) })).filter(x => x.usable > 0n).sort((p, q) => (q.ref > p.ref ? 1 : q.ref < p.ref ? -1 : 0)).slice(0, MAX_CANDIDATES);
  const quotes = new Map<string, AmountQuote>();
  const solved = await Promise.all(ranked.map(async x => {
    const out = await solveExactInForMinOut({ requiredOut: a.requiredUsdcBase, initialIn: initialInputGuess(a.requiredUsdcBase, x.h.decimals, prices.get(x.h.mint)!), maxIn: x.usable, maxIterations: 3,
      quote: d.jup.quoteFn({ inputMint: x.h.mint, outputMint: MAINNET.usdc.mint, taker: a.payer, slippageBps: a.slippageBps }) }).catch(() => null);
    return { x, out };
  }));
  const reasons = new Map<string, string>();
  for (const { x, out } of solved) {
    if (out?.ok) quotes.set(x.h.mint, { mint: x.h.mint, maxInputBase: out.quote.inAmount, minOutUsdcBase: out.quote.minOut });
    else if (out && !out.ok && out.reason === 'insufficient_balance' && out.last) quotes.set(x.h.mint, { mint: x.h.mint, maxInputBase: out.last.inAmount * a.requiredUsdcBase / (out.last.minOut || 1n), minOutUsdcBase: a.requiredUsdcBase });
  }
  const usdc = holdings.find(h => h.mint === MAINNET.usdc.mint); const accessible = BigInt(d.view.summary.accessibleMicroUsd);
  const r = rankFunding({ requiredUsdcBase: a.requiredUsdcBase, usdcBalanceBase: usdc?.balanceBase ?? 0n, holdings: usdc ? [usdc, ...ranked.map(x => ({ ...x.h, balanceBase: x.usable }))] : ranked.map(x => ({ ...x.h, balanceBase: x.usable })), quotes, prices, accessibleMicroUsd: accessible,
    upcomingCommitmentsMicroUsd: a.upcomingCommitmentsMicroUsd ?? 0n, solFeeReserveOk: d.view.feeReserveOk });
  const ser = (v: bigint | null) => (v === null ? null : v.toString());
  const candidates = r.candidates.map(c => {
    const spend = c.referenceCostMicroUsd; const after = spend !== null ? (accessible > spend ? accessible - spend : 0n) : null;
    const commit = a.upcomingCommitmentsMicroUsd;
    return { mint: c.mint, symbol: c.symbol, imageUrl: d.view.holdings.find(h => h.mint === c.mint)?.imageUrl ?? null, decimals: c.decimals, class: c.class, balanceBase: c.balanceBase.toString(), maxInputBase: ser(c.maxInputBase), minOutUsdcBase: ser(c.minOutUsdcBase), referenceCostMicroUsd: ser(c.referenceCostMicroUsd), overheadMicroUsd: ser(c.overheadMicroUsd),
      commitmentImpactBps: c.commitmentImpactBps, flags: c.flags, reasons: c.reasons, coingecko: priceInfo[c.mint] ?? null,
      afterPayment: commit === null || after === null ? null : { accessibleMicroUsd: after.toString(), upcomingCommitmentsMicroUsd: commit.toString(), commitmentsStillCovered: after >= commit } };
  });
  return { requiredUsdcBase: a.requiredUsdcBase.toString(), slippageBps: a.slippageBps, summary: r.summary, fundableCount: r.fundableCount, candidates, upcomingCommitmentsMicroUsd: ser(a.upcomingCommitmentsMicroUsd),
    quotedAssets: ranked.length, notQuoted: swappable.length - ranked.length,
    notes: ['Each asset is sized on its own with a live Jupiter quote and the ENFORCED minimum output; assets are never added together because their routes may share liquidity.', 'Reference cost is CoinGecko price × maximum input; overhead is the gap to the exact USDC amount (slippage headroom plus market spread).', ...(a.upcomingCommitmentsMicroUsd === null ? ['Sign in to see how this payment affects your upcoming bills.'] : [])] };
}
