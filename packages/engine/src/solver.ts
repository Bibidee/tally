/**
 * ExactOut is NOT assumed. We solve for a bounded ExactIn input whose *enforced* minimum output
 * (otherAmountThreshold, i.e. after slippage) covers the exact USDC requirement.
 */
export interface QuoteResult {
  inAmount: bigint;
  outAmount: bigint;
  /** minimum output enforced on chain after slippage */
  minOut: bigint;
}
export type QuoteFn = (inAmount: bigint) => Promise<QuoteResult>;

export interface SolveParams {
  requiredOut: bigint;
  /** First guess from the CoinGecko reference price (already padded). */
  initialIn: bigint;
  maxIn: bigint;            // payer's spendable balance cap
  quote: QuoteFn;
  maxIterations?: number;
  /** accept when minOut ∈ [required, required*(1+overshootBps)]. */
  overshootBps?: number;
}
export type SolveOutcome =
  | { ok: true; quote: QuoteResult; iterations: number; overshootBps: number }
  | { ok: false; reason: 'insufficient_balance' | 'no_convergence' | 'quote_failed'; last?: QuoteResult; detail?: string };

export async function solveExactInForMinOut(p: SolveParams): Promise<SolveOutcome> {
  const maxIter = p.maxIterations ?? 5;
  const overshoot = BigInt(p.overshootBps ?? 300);
  let guess = p.initialIn < 1n ? 1n : p.initialIn;
  let best: QuoteResult | undefined;
  let last: QuoteResult | undefined;
  for (let i = 1; i <= maxIter; i++) {
    if (guess > p.maxIn) guess = p.maxIn;
    let q: QuoteResult;
    try { q = await p.quote(guess); } catch (e) { return { ok: false, reason: 'quote_failed', last, detail: (e as Error).message }; }
    last = q;
    if (q.minOut >= p.requiredOut) {
      if (!best || q.inAmount < best.inAmount) best = q;
      const over = ((q.minOut - p.requiredOut) * 10_000n) / p.requiredOut;
      if (over <= overshoot) return { ok: true, quote: q, iterations: i, overshootBps: Number(over) };
    } else if (guess >= p.maxIn) {
      return { ok: false, reason: 'insufficient_balance', last: q };
    }
    if (q.minOut <= 0n) return { ok: false, reason: 'no_convergence', last: q, detail: 'zero output' };
    // proportional update with +0.5% padding so a passing quote is reached monotonically
    let next = (q.inAmount * p.requiredOut * 10_050n) / (q.minOut * 10_000n) + 1n;
    if (next === guess) next += 1n;
    guess = next;
  }
  if (best) return { ok: true, quote: best, iterations: maxIter, overshootBps: Number(((best.minOut - p.requiredOut) * 10_000n) / p.requiredOut) };
  return { ok: false, reason: 'no_convergence', last };
}
