import { MAINNET } from '@tally/contracts';
import { reconcileSettlement, classifyAdditionalPayment } from '@tally/engine';
import { Env, nowIso, services } from './lib';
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
    const kind = classifyAdditionalPayment(inv.settled_signature, s.signature);
    const reason = inv.state === 'cancelled' ? 'received_after_cancellation' : inv.expires_at < nowIso() && inv.state !== 'confirmed' ? 'received_after_expiry' : kind === 'additional_payment' ? 'additional_payment_separate_transfer' : required === null ? 'transfer_without_quote' : 'partial_or_mismatched_transfer';
    const delta = tx.postTokenBalances.filter(b => b.owner === inv.recipient && b.mint === MAINNET.usdc.mint).reduce((a, b) => a + BigInt(b.amount), 0n) - tx.preTokenBalances.filter(b => b.owner === inv.recipient && b.mint === MAINNET.usdc.mint).reduce((a, b) => a + BigInt(b.amount), 0n);
    await env.DB.prepare('INSERT OR IGNORE INTO invoice_exceptions (signature, invoice_id, reason, recipient_delta_base, observed_at) VALUES (?,?,?,?,?)').bind(s.signature, inv.id, reason, delta.toString(), nowIso()).run();
  }
}

/** Cron: reconcile in-flight attempts, expire stale intents/invoices. Bounded work per tick (free-tier subrequest limits). */
export async function reconcileOpenWork(env: Env) {
  const open = await env.DB.prepare("SELECT id FROM payment_attempts WHERE state='submitted' ORDER BY updated_at LIMIT 8").all<{ id: string }>();
  for (const a of open.results) await reconcileAttempt(env, a.id).catch(() => undefined);
  await env.DB.prepare("UPDATE payment_attempts SET state='expired', updated_at=? WHERE state='simulated' AND expires_at < ?").bind(nowIso(), nowIso()).run();
  await env.DB.prepare("UPDATE invoices SET state='expired', updated_at=? WHERE state IN ('pending','quoted') AND expires_at < ?").bind(nowIso(), nowIso()).run();
}
