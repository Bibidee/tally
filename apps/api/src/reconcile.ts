import { MAINNET } from '@tally/contracts';
import { reconcileSettlement, classifyAdditionalPayment } from '@tally/engine';
import { Env, nowIso, services, audit } from './lib';
import { reconcileAttempt } from './attempts';

interface Inv { id: string; recipient: string; reference: string; state: string; settled_signature: string | null; expires_at: string; cancelled_at: string | null }

/** Find real on-chain transfers that referenced this invoice and classify each: first settlement, duplicate, additional, partial, wrong mint, late. */
export async function scanInvoiceReference(env: Env, inv: Inv) {
  const { rpc } = services(env);
  const sigs = await rpc.signaturesForAddress(inv.reference, 10);
  const quote = await env.DB.prepare("SELECT required_usdc_base FROM quote_snapshots WHERE invoice_id=? ORDER BY created_at DESC LIMIT 1").bind(inv.id).first<{ required_usdc_base: string }>();
  for (const s of sigs) {
    if (s.err) continue;
    const known = await env.DB.prepare('SELECT 1 AS x FROM transaction_receipts WHERE signature=? UNION SELECT 1 FROM invoice_exceptions WHERE signature=?').bind(s.signature, s.signature).first();
    if (known) continue;
    const tx = await rpc.fetchTx(s.signature, s.confirmationStatus === 'finalized' ? 'finalized' : 'confirmed'); if (!tx) continue;
    const required = quote ? BigInt(quote.required_usdc_base) : null;
    const settleNow = inv.state !== 'confirmed' && inv.state !== 'cancelled' && inv.expires_at >= nowIso() && required !== null;
    if (settleNow) {
      const out = reconcileSettlement(tx, { recipient: inv.recipient, mint: MAINNET.usdc.mint, amountBase: required!, payer: tx.accountKeys[0]! });
      if (out.state === 'confirmed' || out.state === 'finalized') {
        const r = await env.DB.prepare("UPDATE invoices SET state='confirmed', settled_signature=?, updated_at=? WHERE id=? AND settled_signature IS NULL").bind(s.signature, nowIso(), inv.id).run();
        if (r.meta.changes) { await env.DB.prepare('INSERT OR IGNORE INTO transaction_receipts (signature, invoice_id, kind, commitment, slot, block_time, fee_lamports, recipient_delta_base, payer_sol_delta_lamports, verified_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(s.signature, inv.id, 'payment', out.state, out.slot, out.blockTime, String(out.feeLamports), out.recipientDelta.toString(), out.payerSolDelta.toString(), nowIso()).run(); continue; }
      }
    }
    // re-read: a concurrent reconciler may have settled the invoice since this scan began (the snapshot would misclassify an additional payment as the first)
    inv.settled_signature = (await env.DB.prepare('SELECT settled_signature AS s FROM invoices WHERE id=?').bind(inv.id).first<{ s: string | null }>())?.s ?? inv.settled_signature;
    const kind = classifyAdditionalPayment(inv.settled_signature, s.signature);
    const reason = inv.state === 'cancelled' ? 'received_after_cancellation' : inv.expires_at < nowIso() && inv.state !== 'confirmed' ? 'received_after_expiry' : kind === 'additional_payment' ? 'additional_payment_separate_transfer' : required === null ? 'transfer_without_quote' : 'partial_or_mismatched_transfer';
    const delta = tx.postTokenBalances.filter(b => b.owner === inv.recipient && b.mint === MAINNET.usdc.mint).reduce((a, b) => a + BigInt(b.amount), 0n) - tx.preTokenBalances.filter(b => b.owner === inv.recipient && b.mint === MAINNET.usdc.mint).reduce((a, b) => a + BigInt(b.amount), 0n);
    await env.DB.prepare('INSERT OR IGNORE INTO invoice_exceptions (signature, invoice_id, reason, recipient_delta_base, observed_at) VALUES (?,?,?,?,?)').bind(s.signature, inv.id, reason, delta.toString(), nowIso()).run();
  }
}

/** Cron: reconcile in-flight attempts, expire stale intents/invoices. Bounded work per tick (free-tier subrequest limits). */
export async function reconcileOpenWork(env: Env) {
  const t = nowIso();
  // Fair rotation: touch what we pick so a few slow/pending attempts cannot starve the rest of the queue.
  const open = await env.DB.prepare("SELECT id FROM payment_attempts WHERE state='submitted' ORDER BY updated_at LIMIT 8").all<{ id: string }>();
  for (const a of open.results) await env.DB.prepare("UPDATE payment_attempts SET updated_at=? WHERE id=? AND state='submitted'").bind(nowIso(), a.id).run();
  for (const a of open.results) await reconcileAttempt(env, a.id).catch(() => undefined);
  // finality: attempts that are confirmed but not yet finalized keep being checked (bounded, oldest first)
  const confirmed = await env.DB.prepare("SELECT id FROM payment_attempts WHERE state='confirmed' ORDER BY updated_at LIMIT 4").all<{ id: string }>();
  for (const a of confirmed.results) { await env.DB.prepare("UPDATE payment_attempts SET updated_at=? WHERE id=? AND state='confirmed'").bind(nowIso(), a.id).run(); await reconcileAttempt(env, a.id).catch(() => undefined); }
  await recoverOrphanReservations(env).catch(() => undefined);
  await env.DB.prepare("UPDATE payment_attempts SET state='expired', updated_at=? WHERE state='simulated' AND expires_at < ?").bind(t, t).run();
  await env.DB.prepare("UPDATE invoices SET state='expired', updated_at=? WHERE state IN ('pending','quoted') AND expires_at < ?").bind(t, t).run();
}

/**
 * Crash recovery: an invoice stuck in 'submitted' whose reserving attempt is not itself 'submitted' (missing, or never moved / already
 * terminal). New code reserves and moves atomically so this should not occur; it heals data from older versions or partial failures.
 * The reservation is released ONLY once the attempt's blockhash has expired (so a signed copy held by the wallet can no longer land)
 * and no signature of that attempt is known on chain.
 */
export async function recoverOrphanReservations(env: Env) {
  const rows = await env.DB.prepare(`SELECT i.id AS inv, i.reserved_attempt_id AS att, a.state AS astate, a.last_valid_block_height AS lv, a.signature AS sig
    FROM invoices i LEFT JOIN payment_attempts a ON a.id=i.reserved_attempt_id
    WHERE i.state='submitted' AND i.settled_signature IS NULL AND i.updated_at < ? AND (a.id IS NULL OR a.state IN ('simulated','expired','failed')) LIMIT 5`).bind(new Date(Date.now() - 10 * 60_000).toISOString()).all<{ inv: string; att: string | null; astate: string | null; lv: number | null; sig: string | null }>();
  if (!rows.results.length) return;
  const { rpc } = services(env); const height = await rpc.blockHeight();
  for (const r of rows.results) {
    // Fail closed: if the attempt's blockhash lifetime is unknown (row missing or malformed) expiry cannot be established, so the invoice stays held for a person to review.
    if (r.lv === null || !Number.isFinite(r.lv)) { await audit(env, null, 'recovery.needs_review', r.inv, { reason: 'unknown_blockhash_lifetime', attempt: r.att }); continue; }
    if (height <= r.lv + 150) continue; // blockhash may still be live
    if (r.sig && await rpc.signatureStatus(r.sig)) continue; // it landed (or is landing): reconciliation owns it
    await env.DB.prepare("UPDATE invoices SET state='pending', reserved_attempt_id=NULL, updated_at=? WHERE id=? AND state='submitted' AND settled_signature IS NULL AND reserved_attempt_id IS ?").bind(nowIso(), r.inv, r.att).run();
  }
}
