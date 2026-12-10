import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { createTransferCheckedInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import bs58 from 'bs58';
import { MAINNET } from '@tally/contracts';
import { createHarness } from '../apps/api/dev/harness';

/**
 * End-to-end through the real /v1/transactions/submit path with a LOCAL fake JSON-RPC node: real signed bytes, real validation, real D1.
 * Proves what is (and is not) broadcast. No mainnet, no funds.
 */
type H = Awaited<ReturnType<typeof createHarness>>;
const USDC = new PublicKey(MAINNET.usdc.mint); const BH = '11111111111111111111111111111111'; const REQ = 1_000_000n;
const ata = (o: PublicKey) => getAssociatedTokenAddressSync(USDC, o, true);
const rpc = { sent: [] as string[], rejectNext: false, height: 100 };
let server: Server; let h: H; let n = 0;

beforeAll(async () => {
  server = createServer(async (rq, rs) => {
    const chunks: Buffer[] = []; for await (const c of rq) chunks.push(c as Buffer); const j = JSON.parse(Buffer.concat(chunks).toString()); const reply = (result: unknown, error?: unknown) => { rs.setHeader('content-type', 'application/json'); rs.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, ...(error ? { error } : { result }) })); };
    if (j.method === 'getBlockHeight') return reply(rpc.height);
    if (j.method === 'getMultipleAccounts') return reply({ value: (j.params[0] as string[]).map(() => null) });
    if (j.method === 'sendTransaction') {
      if (rpc.rejectNext) { rpc.rejectNext = false; return reply(null, { code: -32002, message: 'Transaction simulation failed: insufficient funds' }); }
      rpc.sent.push(j.params[0]); return reply(bs58.encode(VersionedTransaction.deserialize(Buffer.from(j.params[0], 'base64')).signatures[0]!));
    }
    return reply(null, { code: -32601, message: `unexpected ${j.method}` });
  }); await new Promise<void>(r => server.listen(0, r));
  h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x', MAINNET_RPC_URL: `http://127.0.0.1:${(server.address() as any).port}` } as any);
  await h.DB.exec("INSERT INTO users (id, kind, created_at, last_seen_at) VALUES ('u1','wallet','2026','2026')");
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

async function mkInvoice(over: Record<string, string | null> = {}) {
  const recipient = Keypair.generate(); const id = `inv-${++n}-${Math.random().toString(36).slice(2, 8)}`; const reference = Keypair.generate().publicKey.toBase58();
  const c = { state: 'quoted', expires_at: '2999-01-01T00:00:00.000Z', ...over };
  await h.DB.prepare('INSERT INTO invoices (id,user_id,title,recipient,mint,mode,usdc_base,reference,state,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, 'u1', 't', recipient.publicKey.toBase58(), MAINNET.usdc.mint, 'usdc_fixed', REQ.toString(), reference, c.state, c.expires_at, '2026', '2026').run();
  return { id, recipient, reference };
}
/** Prepare an attempt exactly as /v1/quotes would store it, and return the wallet-signed transaction for it. */
async function prepare(inv: { id: string; recipient: Keypair; reference: string }, payer = Keypair.generate()) {
  const ixs = [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(inv.recipient.publicKey), inv.recipient.publicKey, USDC),
    createTransferCheckedInstruction(ata(payer.publicKey), USDC, ata(inv.recipient.publicKey), payer.publicKey, REQ, 6)];
  ixs[1]!.keys.push({ pubkey: new PublicKey(inv.reference), isSigner: false, isWritable: false });
  const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
  const spec = { payer: payer.publicKey.toBase58(), recipient: inv.recipient.publicKey.toBase58(), reference: inv.reference, inputMint: MAINNET.usdc.mint, maxInputBase: REQ.toString(), requiredUsdcBase: REQ.toString(), minOutBase: REQ.toString(), recentBlockhash: BH, maxRentLamports: '4078560' };
  const attemptId = `att-${++n}-${Math.random().toString(36).slice(2, 8)}`;
  await h.DB.prepare("INSERT INTO payment_attempts (id,kind,invoice_id,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,created_at,expires_at,updated_at) VALUES (?,'payment',?,?,?,?,?,?,?,'simulated','2026','2999-01-01T00:00:00.000Z','2026')")
    .bind(attemptId, inv.id, payer.publicKey.toBase58(), JSON.stringify(spec), Buffer.from(msg.serialize()).toString('base64'), 'd', BH, 1_000_000).run();
  const tx = new VersionedTransaction(msg); const unsigned = Buffer.from(tx.serialize()).toString('base64'); tx.sign([payer]);
  return { attemptId, signed: Buffer.from(tx.serialize()).toString('base64'), unsigned, payer };
}
const submit = (a: { attemptId: string; signed: string }) => h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: a.attemptId, signedTransaction: a.signed } });
const inv = (id: string) => h.DB.prepare('SELECT state, reserved_attempt_id AS r FROM invoices WHERE id=?').bind(id).first<{ state: string; r: string | null }>();
const code = async (r: Response) => ((await r.json()) as any).error?.code;

describe('submit path: one invoice, one broadcast', () => {
  it('a correctly signed reviewed payment is broadcast once and reserves the invoice', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const a = await prepare(i);
    const r = await submit(a); expect(r.status).toBe(200); expect(((await r.json()) as any).state).toBe('submitted');
    expect(rpc.sent).toHaveLength(1); expect(await inv(i.id)).toEqual({ state: 'submitted', r: a.attemptId });
  });
  it('replaying the same submit never re-broadcasts (idempotent)', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const a = await prepare(i); await submit(a); const again = await submit(a);
    expect(again.status).toBe(200); expect(((await again.json()) as any).idempotent).toBe(true); expect(rpc.sent).toHaveLength(1);
  });
  it('two different payers racing on one invoice: exactly one is broadcast, the loser gets a clear 409 and nothing is sent for it', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const [a, b] = await Promise.all([prepare(i), prepare(i)]);
    const res = await Promise.all([submit(a), submit(b)]); const statuses = res.map(r => r.status).sort();
    expect(statuses).toEqual([200, 409]); expect(rpc.sent).toHaveLength(1);
    const loser = res.find(r => r.status === 409)!; expect(await code(loser)).toBe('PAYMENT_IN_FLIGHT');
    const states = await h.DB.prepare('SELECT state FROM payment_attempts WHERE invoice_id=? ORDER BY state').bind(i.id).all<{ state: string }>(); expect(states.results.map(x => x.state)).toEqual(['expired', 'submitted']);
  });
  it('8 prepared attempts submitted at once: one broadcast', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const atts = await Promise.all(Array.from({ length: 8 }, () => prepare(i)));
    const res = await Promise.all(atts.map(submit)); expect(res.filter(r => r.status === 200)).toHaveLength(1); expect(res.filter(r => r.status === 409)).toHaveLength(7); expect(rpc.sent).toHaveLength(1);
  });
  it('a prepared attempt is rejected after the invoice is cancelled, and nothing is broadcast', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const a = await prepare(i);
    await h.DB.prepare("UPDATE invoices SET state='cancelled', cancelled_at='2026-01-01T00:00:00.000Z' WHERE id=?").bind(i.id).run();
    const r = await submit(a); expect(r.status).toBe(409); expect(await code(r)).toBe('CANCELLED'); expect(rpc.sent).toHaveLength(0);
  });
  it('a prepared attempt is rejected after the invoice expires, even if the state column is stale', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const a = await prepare(i);
    await h.DB.prepare("UPDATE invoices SET expires_at='2020-01-01T00:00:00.000Z' WHERE id=?").bind(i.id).run();
    const r = await submit(a); expect(r.status).toBe(409); expect(await code(r)).toBe('EXPIRED'); expect(rpc.sent).toHaveLength(0);
  });
  it('a prepared attempt is rejected after settlement', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const a = await prepare(i);
    await h.DB.prepare("UPDATE invoices SET state='confirmed', settled_signature=? WHERE id=?").bind(`sig-${Math.random()}`, i.id).run();
    const r = await submit(a); expect(r.status).toBe(409); expect(await code(r)).toBe('ALREADY_PAID'); expect(rpc.sent).toHaveLength(0);
  });
  it('an unsigned or tampered transaction is rejected before reservation and before broadcast', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const a = await prepare(i);
    const unsigned = await submit({ attemptId: a.attemptId, signed: a.unsigned }); expect(unsigned.status).toBe(422); expect(await code(unsigned)).toBe('BAD_SIGNATURE');
    const other = Keypair.generate(); const t = VersionedTransaction.deserialize(Buffer.from(a.signed, 'base64')); t.signatures[0] = other.secretKey.slice(0, 64).slice(0, 64); // wrong signature bytes
    const bad = await submit({ attemptId: a.attemptId, signed: Buffer.from(t.serialize()).toString('base64') }); expect(bad.status).toBe(422);
    expect(rpc.sent).toHaveLength(0); expect(await inv(i.id)).toEqual({ state: 'quoted', r: null });
  });
  it('a definitive network rejection HOLDS the reservation (signed bytes may still be sent elsewhere); a retry is blocked until blockhash expiry', async () => {
    rpc.sent.length = 0; const i = await mkInvoice(); const a = await prepare(i); rpc.rejectNext = true;
    const r = await submit(a); expect(r.status).toBe(422); expect(await code(r)).toBe('RPC_REJECTED'); expect(await inv(i.id)).toEqual({ state: 'submitted', r: a.attemptId });
    const b = await prepare(i); const blocked = await submit(b); expect(blocked.status).toBe(409); expect(rpc.sent).toHaveLength(0); // release happens in reconciliation (tests/recovery.test.ts)
  });
});
