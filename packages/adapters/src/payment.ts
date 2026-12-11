import { PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { MAINNET, MAX_PAYMENT_USDC_BASE } from '@tally/contracts';
import { decode, validatePaymentMessage, checkPaymentEffects, TOKEN_ACCOUNT_RENT_LAMPORTS, PaymentIntentSpec, assertU64, solveExactInForMinOut, initialInputGuess, type Decimal, type ValidationReport, TxRejected } from '@tally/engine';
import { JupiterClient, JupBuildResponse, jupiterInstructions, routeLabel } from './jupiter';
import { MainnetRpc, decodeAccountState } from './helius';

const USDC = new PublicKey(MAINNET.usdc.mint);
export interface PreparedPayment {
  spec: PaymentIntentSpec;
  messageB64: string;         // reviewed message
  unsignedTxB64: string;      // for wallet signing
  blockhash: string; lastValidBlockHeight: number;
  report: ValidationReport;
  disclosure: {
    inputMint: string; maxInputBase: string; minOutBase: string; expectedOutBase: string; requiredUsdcBase: string; excessUsdcBase: string;
    route: string; priceImpactPct: string | null; networkFeeLamportsEst: number; ataRentLamportsEst: number; lookupTables: number; slippageBps: number;
    /** Rent facts from the accounts as they exist now (not from instruction counts): CreateIdempotent on an existing account costs nothing. */
    recipientAccountExists: boolean; recipientRentLamports: number; payerUsdcAccountExists: boolean; payerAccountRentLamports: number;
  };
  simulation: { ok: boolean; err: unknown; unitsConsumed?: number };
}

/**
 * Build + validate + simulate a payment. Direct USDC when inputMint is USDC; otherwise a Jupiter V2 ExactIn route solved
 * so that the ENFORCED minimum output covers the exact amount. Nothing is returned unless every check passes.
 */
export async function preparePaymentOnce(a: {
  rpc: MainnetRpc; jup: JupiterClient; payer: string; recipient: string; reference: string;
  inputMint: string; requiredUsdcBase: bigint; slippageBps: number;
  /** Reference price (CoinGecko) for the initial guess; required for non-USDC. */
  inputPriceUsd?: Decimal; inputDecimals?: number; payerInputBalanceBase?: bigint; maxAccounts?: number;
}): Promise<PreparedPayment> {
  assertU64(a.requiredUsdcBase, 'required USDC');
  if (a.requiredUsdcBase <= 0n || a.requiredUsdcBase > MAX_PAYMENT_USDC_BASE) throw new TxRejected('AMOUNT_CAP', `amount outside permitted range (max ${MAX_PAYMENT_USDC_BASE} base units)`);
  const payer = new PublicKey(a.payer), recipient = new PublicKey(a.recipient), ref = new PublicKey(a.reference);
  const payerUsdcAta = getAssociatedTokenAddressSync(USDC, payer, true); const recipientAta = getAssociatedTokenAddressSync(USDC, recipient, true);
  const instructions = []; let spec: PaymentIntentSpec; let body: JupBuildResponse | null = null; let tables: string[] = [];
  const tail = () => {
    instructions.push(createAssociatedTokenAccountIdempotentInstruction(payer, recipientAta, recipient, USDC));
    const t = createTransferCheckedInstruction(payerUsdcAta, USDC, recipientAta, payer, a.requiredUsdcBase, MAINNET.usdc.decimals);
    t.keys.push({ pubkey: ref, isSigner: false, isWritable: false }); instructions.push(t);
  };
  if (a.inputMint === MAINNET.usdc.mint) {
    tail();
    spec = { payer: a.payer, recipient: a.recipient, reference: a.reference, inputMint: a.inputMint, maxInputBase: a.requiredUsdcBase, requiredUsdcBase: a.requiredUsdcBase, minOutBase: a.requiredUsdcBase };
  } else {
    if (!a.inputPriceUsd || a.inputDecimals === undefined) throw new TxRejected('NO_REFERENCE_PRICE', 'a CoinGecko reference price is required to size a conversion');
    const cap = a.payerInputBalanceBase ?? 0n;
    const solved = await solveExactInForMinOut({
      requiredOut: a.requiredUsdcBase, initialIn: initialInputGuess(a.requiredUsdcBase, a.inputDecimals, a.inputPriceUsd), maxIn: cap,
      quote: async (inAmount) => { const b = await a.jup.build({ inputMint: a.inputMint, outputMint: MAINNET.usdc.mint, amount: inAmount, taker: a.payer, slippageBps: a.slippageBps, maxAccounts: a.maxAccounts }); body = b;
        return { inAmount: BigInt(b.inAmount), outAmount: BigInt(b.outAmount), minOut: BigInt(b.otherAmountThreshold) }; },
    });
    if (!solved.ok) throw new TxRejected(solved.reason === 'insufficient_balance' ? 'INSUFFICIENT_FUNDS' : 'NO_ROUTE', solved.detail ?? solved.reason);
    // re-fetch is unnecessary: use the exact build that produced the accepted quote
    if (!body || BigInt((body as JupBuildResponse).inAmount) !== solved.quote.inAmount) body = await a.jup.build({ inputMint: a.inputMint, outputMint: MAINNET.usdc.mint, amount: solved.quote.inAmount, taker: a.payer, slippageBps: a.slippageBps, maxAccounts: a.maxAccounts });
    const b = body as JupBuildResponse;
    if (BigInt(b.otherAmountThreshold) < a.requiredUsdcBase) throw new TxRejected('MIN_OUT', 'enforced minimum output does not cover the exact amount');
    instructions.push(...jupiterInstructions(b)); tail(); tables = Object.keys(b.addressesByLookupTableAddress ?? {});
    spec = { payer: a.payer, recipient: a.recipient, reference: a.reference, inputMint: a.inputMint, maxInputBase: BigInt(b.inAmount), requiredUsdcBase: a.requiredUsdcBase, minOutBase: BigInt(b.otherAmountThreshold) };
  }
  const [bh, tableAccounts] = await Promise.all([a.rpc.latestBlockhash('confirmed'), a.rpc.lookupTables(tables)]);
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: bh.blockhash, instructions }).compileToV0Message(tableAccounts);
  spec.recentBlockhash = bh.blockhash;
  const decoded = decode(msg, tableAccounts);
  const report = validatePaymentMessage(decoded, spec);
  spec.maxRentLamports = BigInt(report.ataCreations) * TOKEN_ACCOUNT_RENT_LAMPORTS;
  const tx = new VersionedTransaction(msg);
  let messageB64: string, unsignedTxB64: string;
  try { // web3.js throws "encoding overruns Uint8Array" when the message cannot fit the 1232-byte packet
    unsignedTxB64 = Buffer.from(tx.serialize()).toString('base64'); messageB64 = Buffer.from(msg.serialize()).toString('base64');
  } catch { throw new TxRejected('TX_TOO_LARGE', 'composed transaction exceeds the Solana packet limit'); }
  if (Buffer.from(unsignedTxB64, 'base64').length > 1232) throw new TxRejected('TX_TOO_LARGE', 'composed transaction exceeds the Solana packet limit');
  const inAta = a.inputMint !== MAINNET.usdc.mint && a.inputMint !== MAINNET.wsol.mint ? getAssociatedTokenAddressSync(new PublicKey(a.inputMint), payer, true).toBase58() : null;
  const watch = [a.payer, payerUsdcAta.toBase58(), recipientAta.toBase58(), ...(inAta ? [inAta] : [])];
  const [sim, pre] = await Promise.all([a.rpc.simulate(tx, watch), a.rpc.accountStates(watch)]);
  const ok = !sim.value.err;
  if (ok) assertSimulatedEffects(sim.value.accounts, pre, a, spec, inAta, report.priorityFeeLamports);
  const b = body as JupBuildResponse | null;
  const rent = Number(TOKEN_ACCOUNT_RENT_LAMPORTS); const payerExists = (pre[1]?.lamports ?? 0n) > 0n, recipientExists = (pre[2]?.lamports ?? 0n) > 0n;
  const recipientRent = recipientExists ? 0 : rent, payerRent = payerExists ? 0 : rent, rentNew = recipientRent + payerRent; // only accounts that do not exist yet are charged
  return {
    spec, messageB64, unsignedTxB64,
    blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight, report, simulation: { ok, err: sim.value.err, unitsConsumed: sim.value.unitsConsumed },
    disclosure: { inputMint: a.inputMint, maxInputBase: spec.maxInputBase.toString(), minOutBase: spec.minOutBase.toString(), expectedOutBase: b ? b.outAmount : spec.requiredUsdcBase.toString(),
      requiredUsdcBase: spec.requiredUsdcBase.toString(), excessUsdcBase: (spec.minOutBase - spec.requiredUsdcBase).toString(), route: b ? routeLabel(b) : 'Direct USDC transfer',
      priceImpactPct: b?.priceImpactPct ?? null, networkFeeLamportsEst: Number(5000n + report.priorityFeeLamports), ataRentLamportsEst: rentNew, recipientAccountExists: recipientExists, recipientRentLamports: recipientRent, payerUsdcAccountExists: payerExists, payerAccountRentLamports: payerRent, lookupTables: tables.length, slippageBps: a.slippageBps },
  };
}

/** Routes vary per call and the packet limit is tight, so retry with progressively tighter account limits. */
export const MAX_ACCOUNT_LADDER: (number | undefined)[] = [undefined, 64, 48, 40];
export async function preparePayment(a: Parameters<typeof preparePaymentOnce>[0]): Promise<PreparedPayment> {
  if (a.inputMint === MAINNET.usdc.mint) return preparePaymentOnce(a);
  let last: unknown;
  for (const maxAccounts of MAX_ACCOUNT_LADDER) {
    try { return await preparePaymentOnce({ ...a, maxAccounts }); }
    catch (e) { last = e; if (!(e instanceof TxRejected && e.code === 'TX_TOO_LARGE')) throw e; }
  }
  throw last;
}

/**
 * Post-state assertion on the simulated result: token movements and SOL movements are derived separately from pre/post account state
 * and must satisfy the reviewed intent exactly (recipient +exact USDC, bounded input debit, SOL = fee + rent [+ SOL input]).
 */
export function assertSimulatedEffects(post: ({ lamports: number; data: [string, string] } | null)[] | undefined, pre: { lamports: bigint; tokenAmount: bigint | null }[], a: { payer: string; recipient: string }, spec: PaymentIntentSpec, inAta: string | null, priorityLamports: bigint) {
  if (!post || post.length < 3) throw new TxRejected('EFFECTS_UNAVAILABLE', 'the simulation did not return post-state accounts, so the payment effects cannot be verified');
  const po = post.map(decodeAccountState); const dTok = (i: number) => (po[i]!.tokenAmount ?? 0n) - (pre[i]!.tokenAmount ?? 0n);
  const tokenDeltas: { owner: string; mint: string; delta: bigint }[] = [{ owner: a.payer, mint: MAINNET.usdc.mint, delta: dTok(1) }, { owner: a.recipient, mint: MAINNET.usdc.mint, delta: dTok(2) }];
  if (inAta) tokenDeltas.push({ owner: a.payer, mint: spec.inputMint, delta: dTok(3) });
  try { checkPaymentEffects({ payerSolDeltaLamports: po[0]!.lamports - pre[0]!.lamports, tokenDeltas }, spec, 5_000n + priorityLamports); }
  catch (e) { if (e instanceof TxRejected) throw new TxRejected('EFFECTS_MISMATCH', `simulated post-state violates the reviewed intent (${e.message})`); throw e; }
}
