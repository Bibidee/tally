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
  | { state: 'exception'; reason: 'wrong_mint_or_recipient' | 'underpayment' | 'overpayment'; recipientDelta: bigint }
  | { state: 'pending' };

export interface ExpectedSettlement { recipient: string; mint: string; amountBase: bigint; payer: string }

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
