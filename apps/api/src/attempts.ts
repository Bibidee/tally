import { invalidateWallet } from './walletcache';
import { VersionedTransaction, VersionedMessage, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { MAINNET, MAX_PAYMENT_USDC_BASE, QUOTE_TTL_SECONDS } from '@tally/contracts';
import { preparePayment, prepareEarn, RpcError } from '@tally/adapters';
import {
  reconcileEarn, decode, validatePaymentMessage, validateEarnMessage, checkSignedMatchesReview, reconcileSettlement, earnDeltaSummary, fiatMinorToMicroUsdUp,
  TxRejected, guardSummary, sha256Hex as engineSha, type PaymentIntentSpec, type EarnIntentSpec,
} from '@tally/engine';
import { Env, HttpError, nowIso, addSeconds, randomId, services, assertFlow, audit } from './lib';
import { verifyEd25519 } from './auth';
import { checkEligibility, paymentWarnings } from './risk';

interface InvoiceRow { id: string; user_id: string; created_at: string; memo: string | null; title: string; recipient: string; mint: string; mode: string; usdc_base: string | null; fiat_amount_minor: string | null; fiat_currency: string | null; reference: string; state: string; settled_signature: string | null; expires_at: string; cancelled_at: string | null; reserved_attempt_id: string | null }

/** Resolve the exact USDC requirement. Fiat-reference invoices are re-priced at quote time with a timestamped CoinGecko rate. */
export async function resolveRequirement(env: Env, inv: InvoiceRow) {
  if (inv.mode === 'usdc_fixed') return { usdcBase: BigInt(inv.usdc_base!), fx: null as null | { rate: string; updatedAt: string | null; currency: string } };
  const { cg } = services(env); const fx = await cg.fiatPerUsd(inv.fiat_currency!);
  if (!fx.data) throw new HttpError(503, 'FX_UNAVAILABLE', `CoinGecko reference rate for ${inv.fiat_currency!.toUpperCase()} is unavailable right now; try again shortly.`);
  if (fx.data.updatedAt && Date.now() - Date.parse(fx.data.updatedAt) > 30 * 60_000) throw new HttpError(503, 'FX_STALE', 'The reference exchange rate is stale; a new quote cannot be priced safely.');
  const micro = fiatMinorToMicroUsdUp(BigInt(inv.fiat_amount_minor!), fx.data.rate);
  return { usdcBase: micro, fx: { rate: `${fx.data.rate.v}e-${fx.data.rate.s}`, updatedAt: fx.data.updatedAt, currency: inv.fiat_currency! } };
}

export async function createPaymentQuote(env: Env, a: { invoiceId: string; payer: string; inputMint: string; slippageBps: number }) {
  assertFlow(env, 'pay');
  const inv = await env.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(a.invoiceId).first<InvoiceRow>();
  if (!inv) throw new HttpError(404, 'NOT_FOUND', 'Payment request not found.');
  if (inv.state === 'confirmed') throw new HttpError(409, 'ALREADY_PAID', 'This request is already settled; a second payment is blocked to prevent a duplicate.');
  if (inv.state === 'cancelled') throw new HttpError(409, 'CANCELLED', 'This request was cancelled.');
  if (inv.expires_at < nowIso() || inv.state === 'expired') throw new HttpError(409, 'EXPIRED', 'This request has expired; no new authorization is possible.');
  const open = await env.DB.prepare("SELECT id FROM payment_attempts WHERE invoice_id=? AND state='submitted' LIMIT 1").bind(inv.id).first();
  if (open) throw new HttpError(409, 'PAYMENT_IN_FLIGHT', 'A payment for this request was already submitted and is being verified; refresh status instead of paying again.');
  const { usdcBase, fx } = await resolveRequirement(env, inv);
  if (usdcBase <= 0n || usdcBase > MAX_PAYMENT_USDC_BASE) throw new HttpError(422, 'AMOUNT_CAP', 'Amount is outside the permitted range for a single payment (max 10,000 USDC).');
  // Backend eligibility: the Earn share token is a deposit, never a payment funding asset (withdraw it first).
  if (a.inputMint === MAINNET.earnUsdcFToken) throw new HttpError(422, 'EARN_POSITION_NOT_SPENDABLE', 'This is an Earn deposit (jlUSDC), not spendable funds. Withdraw it on the Earn page first, then pay with the USDC.');
  const { cg, jup, rpc } = services(env);
  let price, decimals, balance = 0n;
  const [bals, solBal] = await Promise.all([rpc.tokenBalances(a.payer), rpc.solBalance(a.payer)]);
  checkEligibility({ payer: a.payer, recipient: inv.recipient, inputMint: a.inputMint, usdcMint: MAINNET.usdc.mint, solLamports: solBal, restricted: bals.restricted });
  if (a.inputMint !== MAINNET.usdc.mint) {
    const prices = await cg.resolvePrices([a.inputMint]);
    const p = prices.prices.get(a.inputMint);
    if (!p) throw new HttpError(422, 'NO_REFERENCE_PRICE', 'CoinGecko has no price for this asset, so a safe conversion amount cannot be sized.');
    price = p.priceUsd;
    if (a.inputMint === MAINNET.wsol.mint) { decimals = 9; balance = solBal > 5_000_000n ? solBal - 5_000_000n : 0n; }
    else { const b = bals.balances.find(x => x.mint === a.inputMint); if (!b) throw new HttpError(422, 'NO_BALANCE', 'You do not hold this asset.'); decimals = b.decimals; balance = b.amount; }
  }
  let prep;
  try { prep = await preparePayment({ rpc, jup, payer: a.payer, recipient: inv.recipient, reference: inv.reference, inputMint: a.inputMint, requiredUsdcBase: usdcBase, slippageBps: a.slippageBps, inputPriceUsd: price, inputDecimals: decimals, payerInputBalanceBase: balance }); }
  catch (e) { if (e instanceof TxRejected) throw new HttpError(422, e.code, friendly(e)); throw e; }
  if (!prep.simulation.ok) throw new HttpError(422, 'SIMULATION_FAILED', simulationHint(prep.simulation.err));

  const quoteId = randomId(12); const attemptId = randomId(18); const created = nowIso(); const expires = addSeconds(Math.min(QUOTE_TTL_SECONDS * 2, 120));
  const digest = await engineSha(Buffer.from(prep.messageB64, 'base64'));
  await env.DB.batch([
    env.DB.prepare('INSERT INTO quote_snapshots (id, invoice_id, kind, payer, input_mint, required_usdc_base, max_input_base, min_out_base, fx_rate, fx_updated_at, slippage_bps, route, disclosure_json, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(quoteId, inv.id, 'payment', a.payer, a.inputMint, usdcBase.toString(), prep.spec.maxInputBase.toString(), prep.spec.minOutBase.toString(), fx?.rate ?? null, fx?.updatedAt ?? null, a.slippageBps, prep.disclosure.route, JSON.stringify(prep.disclosure), created, expires),
    env.DB.prepare('INSERT INTO payment_attempts (id, kind, invoice_id, quote_id, payer, spec_json, message_b64, message_digest, blockhash, last_valid_block_height, lookup_tables_json, state, created_at, expires_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(attemptId, 'payment', inv.id, quoteId, a.payer, JSON.stringify(prep.spec, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), prep.messageB64, digest, prep.blockhash, prep.lastValidBlockHeight, '[]', 'simulated', created, expires, created),
    env.DB.prepare("UPDATE invoices SET state='quoted', updated_at=? WHERE id=? AND state IN ('pending','quoted')").bind(created, inv.id),
  ]);
  const warnings = await paymentWarnings(env, { invoice: inv, payer: a.payer, usdcBase, ataRentLamportsEst: prep.disclosure.recipientRentLamports });
  await audit(env, null, 'quote.created', attemptId, { warnings: warnings.map(w => w.code) });
  return { intentId: attemptId, unsignedTransaction: prep.unsignedTxB64, expiresAt: expires, requiredUsdcBase: usdcBase.toString(), fx, disclosure: prep.disclosure, simulation: prep.simulation, warnings,
    notice: 'Simulation does not guarantee execution. Fees are paid by you; TALLY does not sponsor transactions. The amount is enforced on-chain: the transaction fails atomically if the minimum output is not met.' };
}

export async function createEarnIntent(env: Env, a: { action: 'deposit' | 'withdraw'; owner: string; amountBase: bigint; full?: boolean }) {
  assertFlow(env, a.action === 'deposit' ? 'earn_deposit' : 'earn_withdraw');
  const { rpc, connection } = services(env);
  let prep; try { prep = await prepareEarn({ rpc, connection, owner: a.owner, action: a.action, amountBase: a.amountBase, full: a.full }); }
  catch (e) { if (e instanceof TxRejected) throw new HttpError(422, e.code, friendly(e)); throw e; }
  if (!prep.simulation.ok) throw new HttpError(422, 'SIMULATION_FAILED', simulationHint(prep.simulation.err));
  const id = randomId(18); const created = nowIso(); const expires = addSeconds(120); const digest = await engineSha(Buffer.from(prep.messageB64, 'base64'));
  await env.DB.prepare('INSERT INTO payment_attempts (id, kind, payer, spec_json, message_b64, message_digest, blockhash, last_valid_block_height, state, created_at, expires_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, a.action === 'deposit' ? 'earn_deposit' : 'earn_withdraw', a.owner, JSON.stringify(prep.spec, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), prep.messageB64, digest, prep.blockhash, prep.lastValidBlockHeight, 'simulated', created, expires, created).run();
  return { intentId: id, unsignedTransaction: prep.unsignedTxB64, expiresAt: expires, action: a.action, amountBase: prep.spec.amountBase.toString(), simulation: prep.simulation,
    notice: 'Earn rates are variable and not guaranteed. Withdrawal availability depends on protocol liquidity. Not insured savings.' };
}

interface AttemptRow { id: string; kind: 'payment' | 'earn_deposit' | 'earn_withdraw'; invoice_id: string | null; payer: string; spec_json: string; message_b64: string; blockhash: string; last_valid_block_height: number; state: string; signature: string | null; expires_at: string; created_at: string }

/** Accept a signed transaction. Validates the exact signed bytes against the reviewed intent before ANY broadcast. */
export async function submitSigned(env: Env, a: { intentId: string; signedTransaction: string; principalAddresses: string[] }) {
  const att = await env.DB.prepare('SELECT * FROM payment_attempts WHERE id=?').bind(a.intentId).first<AttemptRow>();
  if (!att) throw new HttpError(404, 'NOT_FOUND', 'Unknown intent.');
  if (att.signature && att.state !== 'simulated') return { id: att.id, signature: att.signature, state: att.state, idempotent: true };
  assertFlow(env, att.kind === 'payment' ? 'pay' : att.kind === 'earn_deposit' ? 'earn_deposit' : 'earn_withdraw');
  if (att.state !== 'simulated') throw new HttpError(409, 'BAD_STATE', `Intent is ${att.state}.`);
  if (att.expires_at < nowIso()) { await setState(env, att.id, 'expired'); throw new HttpError(410, 'INTENT_EXPIRED', 'Quote expired; request a new one. No transaction was submitted and no fee was charged.'); }
  const { rpc } = services(env);
  if ((await rpc.blockHeight()) > att.last_valid_block_height) { await setState(env, att.id, 'expired'); throw new HttpError(410, 'BLOCKHASH_EXPIRED', 'Blockhash expired before submission; request a new quote.'); }

  let tx: VersionedTransaction; try { tx = VersionedTransaction.deserialize(Buffer.from(a.signedTransaction, 'base64')); } catch { throw new HttpError(400, 'BAD_TX', 'Could not decode the signed transaction.'); }
  const reviewed = VersionedMessage.deserialize(Buffer.from(att.message_b64, 'base64'));
  const tableKeys = reviewed.addressTableLookups.map(l => l.accountKey.toBase58());
  const signedTables = tx.message.addressTableLookups.map(l => l.accountKey.toBase58());
  const tables = await rpc.lookupTables([...new Set([...tableKeys, ...signedTables])]);
  const spec = JSON.parse(att.spec_json);
  // Any refusal carries safe diagnostics (counts, positions, discriminators, role flags; never bytes) so the exact rejected shape can be read from the audit log.
  const validate = (m: ReturnType<typeof decode>) => {
    try { if (att.kind === 'payment') validatePaymentMessage(m, rehydratePay(spec), { allowWalletInjected: true }); else validateEarnMessage(m, rehydrateEarn(spec), { allowWalletInjected: true }); }
    catch (e) { if (e instanceof TxRejected) e.diag = { ...e.diag, kind: att.kind, ...guardSummary(m) }; throw e; }
  };
  let digest: string; let exact = true;
  try { ({ digest, exact } = (await checkSignedMatchesReview({ reviewedMessageB64: att.message_b64, signedTxB64: a.signedTransaction, tables, validate }))); }
  catch (e) { if (e instanceof TxRejected) { await audit(env, att.payer, 'submit.rejected', att.id, { code: e.code, ...e.diag }); throw new HttpError(422, e.code, friendly(e)); } throw e; }
  // The wallet changed the message (guard assertions / priority settings only; everything else was rejected above). What will actually be
  // broadcast is therefore NOT what was simulated at review time: simulate the exact signed bytes again and refuse on any failure.
  if (!exact) {
    // Same bytes, same parameters; only more patience for a node that has not yet seen the blockhash (production: one BlockhashNotFound 32 s after review, the known provider-lag class).
    const re = await rpc.simulateSerializedRetrying(a.signedTransaction, [att.payer], { attempts: 5, delayMs: 600 }).catch(() => null);
    if (!re || re.value.err) {
      const lag = !!re && re.value.err === 'BlockhashNotFound';
      await audit(env, att.payer, 'submit.resim_failed', att.id, { err: re ? JSON.stringify(re.value.err).slice(0, 120) : 'rpc', kind: att.kind, ageSec: Math.round((Date.now() - Date.parse(att.created_at)) / 1000), lag });
      if (lag) throw new HttpError(422, 'NETWORK_LAG', 'The network was slow to recognise this quote, so it was not sent and nothing was charged. Get a fresh quote and approve again.');
      throw new HttpError(422, 'RESIMULATION_FAILED', 'Your wallet modified the transaction and the modified version does not simulate successfully. Nothing was sent; request a new quote and approve again.'); }
    await audit(env, att.payer, 'submit.resimulated', att.id, { units: re.value.unitsConsumed ?? null });
  }
  // payer must have signed these exact bytes (Ed25519), as the only required signer
  const sigBytes = tx.signatures[0]; const payerKey = tx.message.staticAccountKeys[0]!.toBase58();
  if (payerKey !== att.payer || !sigBytes || sigBytes.every(b => b === 0) || !(await verifyEd25519(payerKey, tx.message.serialize(), sigBytes))) throw new HttpError(422, 'BAD_SIGNATURE', 'The payer signature is missing or does not match the signed message.');
  const signature = bs58.encode(sigBytes);

  // Reserve the invoice AND move the attempt to 'submitted' in ONE atomic D1 batch: a crash can never leave an invoice reserved by an
  // attempt that was never recorded as submitted (or the reverse). Nothing is broadcast before both writes are durable.
  const t = nowIso();
  const stmts = [] as ReturnType<typeof env.DB.prepare>[];
  if (att.invoice_id) stmts.push(reserveStatement(env, att.invoice_id, att.id, t));
  stmts.push(env.DB.prepare("UPDATE payment_attempts SET state='submitted', signature=?, signed_digest=?, submitted_at=?, updated_at=? WHERE id=? AND state='simulated' AND (invoice_id IS NULL OR EXISTS (SELECT 1 FROM invoices i WHERE i.id=payment_attempts.invoice_id AND i.reserved_attempt_id=payment_attempts.id AND i.state='submitted'))")
    .bind(signature, digest, t, t, att.id));
  const res = await env.DB.batch(stmts);
  const reserved = att.invoice_id ? res[0]!.meta.changes > 0 : true; const moved = res[res.length - 1]!.meta.changes > 0;
  if (!moved) {
    if (att.invoice_id && reserved) await releaseInvoice(env, att.invoice_id, att.id); // reserved but attempt was not movable: undo (nothing was broadcast)
    const cur = await env.DB.prepare('SELECT signature, state FROM payment_attempts WHERE id=?').bind(att.id).first<{ signature: string; state: string }>();
    if (att.invoice_id && !reserved) {
      const d = await diagnoseReservation(env, att.invoice_id, att.id, t);
      if (d.sameAttempt) return { id: att.id, signature: cur?.signature, state: cur?.state, idempotent: true };
      await env.DB.prepare("UPDATE payment_attempts SET state='expired', exception_reason=?, updated_at=? WHERE id=? AND state='simulated'").bind(`superseded:${d.code}`, nowIso(), att.id).run();
      await audit(env, att.payer, 'submit.blocked', att.id, { code: d.code });
      throw new HttpError(409, d.code, d.message);
    }
    return { id: att.id, signature: cur?.signature, state: cur?.state, idempotent: true };
  }
  try {
    const sent = await rpc.sendSigned(a.signedTransaction);
    if (sent !== signature) await audit(env, att.payer, 'submit.signature_mismatch', att.id);
    await audit(env, att.payer, 'submit.broadcast', att.id, { signature, kind: att.kind });
  } catch (e) {
    if (e instanceof RpcError && e.rpcCode !== null) {
      // The node refused it, but the signed bytes exist outside our control and could still be sent elsewhere while the blockhash is
      // valid. The reservation is therefore HELD (attempt stays 'submitted') and only released by reconciliation once the blockhash has
      // expired and no landing was found. This is what makes "never release while it may still settle" true.
      await env.DB.prepare("UPDATE payment_attempts SET exception_reason=?, updated_at=? WHERE id=? AND state='submitted'").bind(`rpc_rejected:${e.message.slice(0, 200)}`, nowIso(), att.id).run();
      throw new HttpError(422, 'RPC_REJECTED', `The network refused the transaction (${simulationHintText(e.message)}). Because the signed copy could still be sent until its blockhash expires, this request stays locked so it cannot be paid twice. Open the request page to see exactly when it can be retried.`);
    }
    // unknown outcome (timeout/network): keep 'submitted', it may have landed. Reconcile by signature; never auto-resend.
  }
  return { id: att.id, signature, state: 'submitted', explorer: MAINNET.explorer(signature) };
}

/**
 * Atomically reserve an invoice for ONE attempt before anything is broadcast. A single conditional UPDATE is the only gate:
 * it succeeds only while the invoice is open (pending/quoted), unexpired, uncancelled, unsettled and unreserved.
 */
export const reserveStatement = (env: Env, invoiceId: string, attemptId: string, t: string) => env.DB.prepare("UPDATE invoices SET state='submitted', reserved_attempt_id=?, updated_at=? WHERE id=? AND reserved_attempt_id IS NULL AND state IN ('pending','quoted') AND expires_at > ? AND cancelled_at IS NULL AND settled_signature IS NULL")
  .bind(attemptId, t, invoiceId, t);

export async function reserveInvoice(env: Env, invoiceId: string, attemptId: string): Promise<{ ok: true } | { ok: false; code: string; message: string; sameAttempt: boolean }> {
  const t = nowIso();
  const r = await reserveStatement(env, invoiceId, attemptId, t).run();
  if (r.meta.changes) return { ok: true };
  return { ok: false, ...(await diagnoseReservation(env, invoiceId, attemptId, t)) };
}

export async function diagnoseReservation(env: Env, invoiceId: string, attemptId: string, t: string): Promise<{ code: string; message: string; sameAttempt: boolean }> {
  const inv = await env.DB.prepare('SELECT state, expires_at, cancelled_at, settled_signature, reserved_attempt_id FROM invoices WHERE id=?').bind(invoiceId).first<{ state: string; expires_at: string; cancelled_at: string | null; settled_signature: string | null; reserved_attempt_id: string | null }>();
  if (!inv) return { code: 'NOT_FOUND', message: 'Payment request not found.', sameAttempt: false };
  if (inv.reserved_attempt_id === attemptId) return { code: 'ALREADY_SUBMITTED', message: 'This payment was already submitted.', sameAttempt: true };
  if (inv.settled_signature || inv.state === 'confirmed') return { code: 'ALREADY_PAID', message: 'This request is already settled; a second payment is blocked to prevent a duplicate.', sameAttempt: false };
  if (inv.cancelled_at || inv.state === 'cancelled') return { code: 'CANCELLED', message: 'This request was cancelled; no payment was sent.', sameAttempt: false };
  if (inv.expires_at <= t || inv.state === 'expired') return { code: 'EXPIRED', message: 'This request expired; no payment was sent.', sameAttempt: false };
  if (inv.reserved_attempt_id || inv.state === 'submitted') return { code: 'PAYMENT_IN_FLIGHT', message: 'Another payment for this request is already in flight; yours was not sent.', sameAttempt: false };
  return { code: 'NOT_PAYABLE', message: `This request is ${inv.state} and cannot take a payment.`, sameAttempt: false };
}

/** Release the reservation only if this attempt still holds it (never clears another attempt's reservation or a settled invoice). */
export const releaseInvoice = (env: Env, invoiceId: string, attemptId: string) =>
  env.DB.prepare("UPDATE invoices SET state='pending', reserved_attempt_id=NULL, updated_at=? WHERE id=? AND reserved_attempt_id=? AND state='submitted'").bind(nowIso(), invoiceId, attemptId).run();

const setState = (env: Env, id: string, state: string) => env.DB.prepare('UPDATE payment_attempts SET state=?, updated_at=? WHERE id=? AND state IN (\'simulated\',\'submitted\')').bind(state, nowIso(), id).run();

function rehydratePay(s: any): PaymentIntentSpec {
  return { payer: s.payer, recipient: s.recipient, reference: s.reference, inputMint: s.inputMint, maxInputBase: BigInt(s.maxInputBase), requiredUsdcBase: BigInt(s.requiredUsdcBase), minOutBase: BigInt(s.minOutBase), recentBlockhash: s.recentBlockhash, maxRentLamports: s.maxRentLamports !== undefined ? BigInt(s.maxRentLamports) : undefined };
}
function rehydrateEarn(s: any): EarnIntentSpec { return { owner: s.owner, action: s.action, asset: s.asset, fToken: s.fToken, amountBase: BigInt(s.amountBase), ...(s.shares !== undefined ? { shares: BigInt(s.shares) } : {}) }; }

/** Reconcile one submitted attempt from trusted RPC. Never marks settled from a signature, simulation or client claim. */
export async function reconcileAttempt(env: Env, attemptId: string) {
  const att = await env.DB.prepare('SELECT * FROM payment_attempts WHERE id=?').bind(attemptId).first<AttemptRow>();
  // 'confirmed' attempts keep being tracked until 'finalized' (cluster-confirmed is not final); 'submitted' ones until they land or provably cannot.
  if (!att || (att.state !== 'submitted' && att.state !== 'confirmed') || !att.signature) return att;
  const { rpc } = services(env); const st = await rpc.signatureStatus(att.signature);
  if (!st && att.state === 'confirmed') return att; // never demote a confirmed settlement on a missing status (RPC lag)
  if (!st) {
    if ((await rpc.blockHeight()) > att.last_valid_block_height + 150) { // beyond blockhash validity + search margin: cannot land anymore
      await env.DB.prepare("UPDATE payment_attempts SET state='expired', updated_at=? WHERE id=? AND state='submitted'").bind(nowIso(), att.id).run();
      if (att.invoice_id) await releaseInvoice(env, att.invoice_id, att.id);
    }
    return { ...att };
  }
  const commitment = st.confirmationStatus === 'finalized' ? 'finalized' : 'confirmed';
  if (st.confirmationStatus === 'processed') return att;
  const tx = await rpc.fetchTx(att.signature, commitment); const spec = JSON.parse(att.spec_json);
  if (att.kind === 'payment') {
    const out = reconcileSettlement(tx, { recipient: spec.recipient, mint: MAINNET.usdc.mint, amountBase: BigInt(spec.requiredUsdcBase), payer: spec.payer,
      limits: spec.inputMint ? { inputMint: spec.inputMint, maxInputBase: BigInt(spec.maxInputBase), maxRentLamports: BigInt(spec.maxRentLamports ?? 2 * 2_039_280), solFunded: spec.inputMint === MAINNET.wsol.mint } : undefined });
    if (out.state === 'pending') return att;
    if (out.state === 'failed') {
      await env.DB.prepare("UPDATE payment_attempts SET state='failed', exception_reason=?, updated_at=? WHERE id=? AND state='submitted'").bind(`onchain_error:${out.reason.slice(0, 200)}; fee_lamports:${out.feeLamports}`, nowIso(), att.id).run();
      if (att.invoice_id) await releaseInvoice(env, att.invoice_id, att.id);
    } else if (out.state === 'exception') {
      await env.DB.prepare("UPDATE payment_attempts SET state='exception', exception_reason=?, updated_at=? WHERE id=? AND state='submitted'").bind(out.reason, nowIso(), att.id).run();
      if (att.invoice_id) await env.DB.prepare("UPDATE invoices SET state='exception', updated_at=? WHERE id=? AND state NOT IN ('confirmed')").bind(nowIso(), att.invoice_id).run();
    } else {
      await env.DB.batch([
        env.DB.prepare('UPDATE payment_attempts SET state=?, updated_at=? WHERE id=? AND state IN (\'submitted\',\'confirmed\')').bind(out.state, nowIso(), att.id),
        env.DB.prepare('INSERT INTO transaction_receipts (signature, attempt_id, invoice_id, kind, commitment, slot, block_time, fee_lamports, recipient_delta_base, payer_sol_delta_lamports, verified_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(signature) DO UPDATE SET commitment=CASE WHEN transaction_receipts.commitment=\'finalized\' THEN \'finalized\' ELSE excluded.commitment END, verified_at=CASE WHEN transaction_receipts.commitment=\'finalized\' AND excluded.commitment<>\'finalized\' THEN transaction_receipts.verified_at ELSE excluded.verified_at END')
          .bind(att.signature, att.id, att.invoice_id, 'payment', out.state, out.slot, out.blockTime, String(out.feeLamports), out.recipientDelta.toString(), out.payerSolDelta.toString(), nowIso()),
        env.DB.prepare("UPDATE invoices SET state='confirmed', settled_signature=?, updated_at=? WHERE id=? AND settled_signature IS NULL").bind(att.signature, nowIso(), att.invoice_id),
      ]);
      // Another confirmed transfer may already have settled this invoice (e.g. an external payer using the same reference). Never hide it:
      // our transfer is real money moved, so record it as a duplicate exception for refund/review instead of silently overwriting.
      const cur = await env.DB.prepare('SELECT settled_signature FROM invoices WHERE id=?').bind(att.invoice_id).first<{ settled_signature: string | null }>();
      if (cur?.settled_signature && cur.settled_signature !== att.signature)
        await env.DB.prepare('INSERT OR IGNORE INTO invoice_exceptions (signature, invoice_id, reason, recipient_delta_base, observed_at) VALUES (?,?,?,?,?)').bind(att.signature, att.invoice_id, 'duplicate_payment_confirmed', out.recipientDelta.toString(), nowIso()).run();
      const inv = await env.DB.prepare('SELECT user_id, title FROM invoices WHERE id=?').bind(att.invoice_id).first<{ user_id: string; title: string }>();
      if (inv) await env.DB.prepare('INSERT OR IGNORE INTO notification_events (id, user_id, kind, title, body, created_at) VALUES (?,?,?,?,?,?)').bind(`pay-${att.signature.slice(0, 24)}`, inv.user_id, 'payment_confirmed', 'Payment confirmed', `"${inv.title}" was paid and verified on Solana mainnet.`, nowIso()).run();
    }
  } else {
    if (!tx) return att;
    const out = reconcileEarn(tx, { owner: spec.owner, action: att.kind === 'earn_deposit' ? 'deposit' : 'withdraw', asset: MAINNET.usdc.mint, fToken: spec.fToken, amountBase: BigInt(spec.amountBase), ...(spec.shares !== undefined ? { shares: BigInt(spec.shares) } : {}) });
    if (out.state === 'pending') return att;
    if (out.state === 'failed') { await env.DB.prepare("UPDATE payment_attempts SET state='failed', exception_reason=?, updated_at=? WHERE id=? AND state IN ('submitted','confirmed')").bind(`onchain_error:${out.reason}`, nowIso(), att.id).run(); return att; }
    if (out.state === 'exception') {
      await env.DB.prepare("UPDATE payment_attempts SET state='exception', exception_reason=?, updated_at=? WHERE id=? AND state IN ('submitted','confirmed')").bind(`${out.reason}; asset_delta:${out.assetDelta}; share_delta:${out.shareDelta}`, nowIso(), att.id).run(); return att;
    }
    await env.DB.batch([
      env.DB.prepare("UPDATE payment_attempts SET state=?, updated_at=? WHERE id=? AND state IN ('submitted','confirmed')").bind(out.state, nowIso(), att.id),
      env.DB.prepare('INSERT INTO transaction_receipts (signature, attempt_id, kind, commitment, slot, block_time, fee_lamports, asset_delta_base, share_delta_base, verified_at) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(signature) DO UPDATE SET commitment=CASE WHEN transaction_receipts.commitment=\'finalized\' THEN \'finalized\' ELSE excluded.commitment END, verified_at=CASE WHEN transaction_receipts.commitment=\'finalized\' AND excluded.commitment<>\'finalized\' THEN transaction_receipts.verified_at ELSE excluded.verified_at END')
        .bind(att.signature, att.id, att.kind, out.state, out.slot, out.blockTime, String(out.feeLamports), out.assetDelta.toString(), out.shareDelta.toString(), nowIso()),
    ]);
  }
  const done = await env.DB.prepare('SELECT * FROM payment_attempts WHERE id=?').bind(att.id).first<AttemptRow>();
  if (done && (done.state === 'confirmed' || done.state === 'finalized')) { invalidateWallet(done.payer); try { const r = JSON.parse(done.spec_json)?.recipient; if (typeof r === 'string') invalidateWallet(r); } catch { /* spec is opaque here */ } }
  return done;
}

/** Plain-language messages for validator refusals. Nothing is broadcast when one of these is raised. */
const FRIENDLY: Record<string, string> = {
  TRANSFER_ORDER: 'Your wallet added or reordered instructions in a way we cannot verify as safe, so it was not sent. Nothing was charged. Request a new quote and approve again.',
  MESSAGE_SUBSTITUTED: 'The transaction your wallet signed is different from the one you reviewed, so it was not sent. Nothing was charged. Request a new quote and review it again.',
  BLOCKHASH_CHANGED: 'Your wallet refreshed the transaction timing, so we need a fresh review. Nothing was sent or charged. Request a new quote and approve again.',
  BLOCKHASH: 'The transaction timing does not match this quote. Nothing was sent. Request a new quote.',
  LIGHTHOUSE_SHAPE: 'Your wallet added a safety check in a format we could not verify, so it was not sent. Nothing was charged. Request a new quote and approve again.',
  LIGHTHOUSE_MUTATION: 'Your wallet added a step that writes data on-chain and could move SOL, so it was not sent. Nothing was charged. Request a new quote and approve again, or use a different wallet.',
  LIGHTHOUSE_UNKNOWN: 'Your wallet added a safety check we do not recognise, so it was not sent. Nothing was charged. Request a new quote and approve again.',
  LIGHTHOUSE_PRIVILEGE: 'Your wallet added a check that would give an account extra permissions, so it was not sent. Nothing was charged. Request a new quote and approve again.',
  PROGRAM_NOT_ALLOWED: 'The transaction contains an action TALLY did not prepare, so it was not sent. Nothing was charged. Request a new quote and approve again.',
  TRANSFER_COUNT: 'The transaction contains more than one payment, so it was not sent. Nothing was charged.',
  TRANSFER_ACCOUNTS: 'The payment destination does not match this request, so it was not sent. Nothing was charged.',
  TRANSFER_AMOUNT: 'The payment amount does not match this request, so it was not sent. Nothing was charged.',
  PRIORITY_FEE_TOO_HIGH: 'Your wallet set a network fee above our safety limit, so it was not sent. Nothing was charged. Request a new quote and approve again.',
  SIGNERS: 'The transaction needs a signature we did not expect, so it was not sent. Nothing was charged.',
  FEE_PAYER: 'The fee payer is not your connected wallet, so it was not sent. Nothing was charged.',
};
const friendly = (e: TxRejected) => FRIENDLY[e.code] ?? `This transaction did not pass our safety check, so it was not sent. Nothing was charged. Request a new quote and try again. (${e.code})`;
const simulationHintText = (m: string) => (/insufficient|0x1\b|custom program error: 0x1/i.test(m) ? 'balance is too low to cover the amount and fees' : m.slice(0, 160));
function simulationHint(err: unknown): string {
  const s = JSON.stringify(err);
  if (/InsufficientFundsForRent|"Custom":1\b/.test(s)) return 'Simulation failed: your balance is too low for the amount plus network fees and any account setup rent. You can still explore and plan without funds.';
  if (/AccountNotFound/.test(s)) return 'Simulation failed: the paying account does not exist on-chain yet (it needs a small SOL balance for fees).';
  return `Simulation failed (${s.slice(0, 120)}). Nothing was sent and no fee was charged.`;
}
export { PublicKey };

/** Slots are about 0.4 s apart; this only turns a block count into a human estimate, never a safety decision. */
const SECONDS_PER_BLOCK = 0.4; export const RELEASE_MARGIN_BLOCKS = 150;

/**
 * Why an invoice cannot take another payment right now, and exactly what has to happen before it can. Safety is decided by chain data
 * (blockhash expiry plus no landing), never by a timer; the estimate is informational. Returns null when the invoice is not held.
 */
export async function recoveryStatus(env: Env, invoiceId: string) {
  const row = await env.DB.prepare("SELECT a.id, a.state, a.signature, a.last_valid_block_height AS lv, a.exception_reason AS why FROM invoices i JOIN payment_attempts a ON a.id=i.reserved_attempt_id WHERE i.id=? AND i.state='submitted'").bind(invoiceId).first<{ id: string; state: string; signature: string | null; lv: number; why: string | null }>();
  if (!row) return null;
  let height: number | null = null; try { height = await services(env).rpc.blockHeight(); } catch { /* unknown: say so */ }
  const releaseAfter = row.lv + RELEASE_MARGIN_BLOCKS; const remaining = height === null ? null : Math.max(0, releaseAfter - height + 1);
  const refused = !!row.why?.startsWith('rpc_rejected');
  const eta = remaining === null ? 'We could not read the network height just now, so we cannot estimate the time.' : remaining === 0 ? 'The blockhash window has passed; the final check runs the next time this page is refreshed.' : `Roughly ${Math.max(1, Math.ceil((remaining * SECONDS_PER_BLOCK) / 60))} more minute(s) until the signed copy can no longer be sent (an estimate; the check uses network data, not a timer).`;
  return { kind: refused ? 'network_refused' : 'awaiting_confirmation', attemptState: row.state, signature: row.signature, canRetryNow: false,
    blockhashValidUntilHeight: row.lv, safeToReleaseAfterHeight: releaseAfter, currentHeight: height, blocksRemaining: remaining, estimatedSecondsRemaining: remaining === null ? null : Math.ceil(remaining * SECONDS_PER_BLOCK),
    why: refused ? 'The network refused this payment, but the signed copy could still be sent until its blockhash expires. To make sure you are never charged twice, the request stays locked until that is no longer possible.'
      : 'This payment was submitted and has not been confirmed or ruled out yet. Paying again could charge you twice.',
    nextStep: refused ? `The network refused it, so it has most likely not been charged, but that cannot be confirmed until the final check finishes. ${eta} The request unlocks automatically after the final check, which runs whenever this page is refreshed and every 5 minutes in the background.` : `Keep this page open or refresh it. ${eta}`,
    checks: 'Each check asks the network whether this exact signature landed; the request is released only if it did not and its blockhash can no longer be used.' };
}
