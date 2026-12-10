/**
 * Independent reconciliation of a transaction fetched from trusted RPC (jsonParsed / versioned).
 * A signature alone is never a receipt: execution status, expected reference/recipient/mint/amount
 * and actual balance deltas must all agree.
 */
export interface FetchedTx {
  slot: number; blockTime: number | null;
  err: unknown | null;
  feeLamports: number;
  accountKeys: string[];
  preTokenBalances: { owner?: string; mint: string; amount: string }[];
  postTokenBalances: { owner?: string; mint: string; amount: string }[];
  preBalances: number[]; postBalances: number[];
  commitment: 'confirmed' | 'finalized';
}

export type ReconcileOutcome =
  | { state: 'confirmed' | 'finalized'; recipientDelta: bigint; payerSolDelta: bigint; feeLamports: number; slot: number; blockTime: number | null }
  | { state: 'failed'; feeLamports: number; reason: string }
  | { state: 'exception'; reason: 'wrong_mint_or_recipient' | 'underpayment' | 'overpayment' | 'payer_overdebit'; recipientDelta: bigint }
  | { state: 'pending' };

export interface ExpectedSettlement {
  recipient: string; mint: string; amountBase: bigint; payer: string;
  /** Payer-side bounds from the reviewed intent. When given, post-state is checked on BOTH sides, with token debits and SOL fee/rent kept separate. */
  limits?: { inputMint: string; maxInputBase: bigint; maxRentLamports: bigint; solFunded: boolean };
}

function sumDelta(pre: FetchedTx['preTokenBalances'], post: FetchedTx['postTokenBalances'], owner: string, mint: string): bigint {
  const s = (xs: typeof pre) => xs.filter(x => x.owner === owner && x.mint === mint).reduce((a, x) => a + BigInt(x.amount), 0n);
  return s(post) - s(pre);
}

export function reconcileSettlement(tx: FetchedTx | null, exp: ExpectedSettlement): ReconcileOutcome {
  if (!tx) return { state: 'pending' };
  if (tx.err) return { state: 'failed', feeLamports: tx.feeLamports, reason: JSON.stringify(tx.err) };
  const delta = sumDelta(tx.preTokenBalances, tx.postTokenBalances, exp.recipient, exp.mint);
  if (delta === 0n) return { state: 'exception', reason: 'wrong_mint_or_recipient', recipientDelta: 0n };
  if (delta < exp.amountBase) return { state: 'exception', reason: 'underpayment', recipientDelta: delta };
  if (delta > exp.amountBase) return { state: 'exception', reason: 'overpayment', recipientDelta: delta };
  const idx = tx.accountKeys.indexOf(exp.payer);
  const payerSol = idx >= 0 ? BigInt(tx.postBalances[idx]!) - BigInt(tx.preBalances[idx]!) : 0n;
  if (exp.limits) {
    const L = exp.limits;
    if (!L.solFunded && L.inputMint !== exp.mint) { // token side: only the disclosed input mint, at most the disclosed maximum
      const debit = -sumDelta(tx.preTokenBalances, tx.postTokenBalances, exp.payer, L.inputMint);
      if (debit > L.maxInputBase) return { state: 'exception', reason: 'payer_overdebit', recipientDelta: delta };
    }
    if (L.inputMint === exp.mint) { const d = -sumDelta(tx.preTokenBalances, tx.postTokenBalances, exp.payer, exp.mint); if (d > exp.amountBase) return { state: 'exception', reason: 'payer_overdebit', recipientDelta: delta }; }
    // SOL side: network fee + rent (+ swap input when SOL funded); never more
    const allowance = BigInt(tx.feeLamports) + L.maxRentLamports + (L.solFunded ? L.maxInputBase : 0n);
    if (-payerSol > allowance) return { state: 'exception', reason: 'payer_overdebit', recipientDelta: delta };
  }
  return { state: tx.commitment, recipientDelta: delta, payerSolDelta: payerSol, feeLamports: tx.feeLamports, slot: tx.slot, blockTime: tx.blockTime };
}

/** A distinct signature crediting the same invoice must never be silently double counted. */
export function classifyAdditionalPayment(settledSignature: string | null, newSignature: string): 'duplicate_signature' | 'additional_payment' | 'first' {
  if (!settledSignature) return 'first';
  return settledSignature === newSignature ? 'duplicate_signature' : 'additional_payment';
}

export function earnDeltaSummary(tx: FetchedTx, owner: string, asset: string, fToken: string) {
  return { assetDelta: sumDelta(tx.preTokenBalances, tx.postTokenBalances, owner, asset), shareDelta: sumDelta(tx.preTokenBalances, tx.postTokenBalances, owner, fToken) };
}

export interface EarnSpecForReconcile { owner: string; action: 'deposit' | 'withdraw'; asset: string; fToken: string; amountBase: bigint; shares?: bigint }
export type EarnOutcome =
  | { state: 'confirmed' | 'finalized'; assetDelta: bigint; shareDelta: bigint; postShares: bigint; feeLamports: number; slot: number; blockTime: number | null; impliedRateMilli: bigint }
  | { state: 'failed'; reason: string }
  | { state: 'exception'; reason: string; assetDelta: bigint; shareDelta: bigint }
  | { state: 'pending' };

/** The jlUSDC exchange rate (assets per share) starts at 1.0 and only grows; a settlement outside this band is not an Earn settlement we understand. */
const RATE_MIN_MILLI = 1_000n; const RATE_MAX_MILLI = 2_000n;

/**
 * Exact financial assertions for a landed Earn transaction. A sign check is not enough:
 *  - deposit: the owner's USDC falls by EXACTLY the reviewed amount and shares are minted;
 *  - partial withdrawal: USDC rises by EXACTLY the reviewed amount (Lend rounds shares burned up, never the assets paid) and shares are burned;
 *  - full redemption: EXACTLY the reviewed number of shares is burned, USDC is received, and the owner's fToken balance afterwards is ZERO;
 *  - the owner's balances in every other mint are unchanged;
 *  - the implied exchange rate (assets per share) lies in [1.0, 2.0], which bounds rounding and rules out a mis-priced settlement.
 */
export function reconcileEarn(tx: FetchedTx | null, s: EarnSpecForReconcile): EarnOutcome {
  if (!tx) return { state: 'pending' };
  if (tx.err) return { state: 'failed', reason: JSON.stringify(tx.err).slice(0, 200) };
  const assetDelta = sumDelta(tx.preTokenBalances, tx.postTokenBalances, s.owner, s.asset);
  const shareDelta = sumDelta(tx.preTokenBalances, tx.postTokenBalances, s.owner, s.fToken);
  const postShares = tx.postTokenBalances.filter(x => x.owner === s.owner && x.mint === s.fToken).reduce((a, x) => a + BigInt(x.amount), 0n);
  const ex = (reason: string): EarnOutcome => ({ state: 'exception', reason, assetDelta, shareDelta });
  const mints = new Set([...tx.preTokenBalances, ...tx.postTokenBalances].filter(x => x.owner === s.owner).map(x => x.mint));
  for (const m of mints) if (m !== s.asset && m !== s.fToken && sumDelta(tx.preTokenBalances, tx.postTokenBalances, s.owner, m) !== 0n) return ex('unexpected_balance_change_in_other_mint');
  const abs = (v: bigint) => (v < 0n ? -v : v);
  if (s.action === 'deposit') {
    if (assetDelta !== -s.amountBase) return ex('deposit_amount_mismatch');
    if (shareDelta <= 0n) return ex('deposit_minted_no_shares');
  } else if (s.shares !== undefined) {
    if (shareDelta !== -s.shares) return ex('redeem_share_count_mismatch');
    if (postShares !== 0n) return ex('redeem_left_shares_behind');
    if (assetDelta <= 0n) return ex('redeem_paid_no_assets');
  } else {
    if (assetDelta !== s.amountBase) return ex('withdraw_amount_mismatch');
    if (shareDelta >= 0n) return ex('withdraw_burned_no_shares');
  }
  const impliedRateMilli = (abs(assetDelta) * 1_000n) / abs(shareDelta);
  if (impliedRateMilli < RATE_MIN_MILLI || impliedRateMilli > RATE_MAX_MILLI) return ex('implied_exchange_rate_out_of_bounds');
  return { state: tx.commitment, assetDelta, shareDelta, postShares, feeLamports: tx.feeLamports, slot: tx.slot, blockTime: tx.blockTime, impliedRateMilli };
}
