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
