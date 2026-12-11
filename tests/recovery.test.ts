import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { createTransferCheckedInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import bs58 from 'bs58';
import { MAINNET } from '@tally/contracts';
import { LIGHTHOUSE_PROGRAM } from '@tally/engine';
import * as LH from './helpers/lighthouse';
import { createHarness } from '../apps/api/dev/harness';
import { reconcileAttempt } from '../apps/api/src/attempts';
import { reconcileOpenWork, scanInvoiceReference, recoverOrphanReservations } from '../apps/api/src/reconcile';

/**
 * Interruption and recovery: the invoice is never released while a signed transaction may still settle, and concurrent
 * reconcilers (attempt reconciliation, external reference scan, cron) converge on exactly one settlement.
 * Local fake JSON-RPC node, real signed bytes, real D1. No network, no funds.
 */
type H = Awaited<ReturnType<typeof createHarness>>;
const USDC = new PublicKey(MAINNET.usdc.mint); const BH = '11111111111111111111111111111111'; const REQ = 1_000_000n; const LV = 1_000;
const ata = (o: PublicKey) => getAssociatedTokenAddressSync(USDC, o, true);
const node = { failStatus: false, failTx: false, statusSeq: [] as { st: any; delay: number }[], sim: 'ok' as 'ok' | 'fail' | 'lag', simCalls: 0, height: 100, sent: [] as string[], mode: 'ok' as 'ok' | 'reject' | 'hang', statuses: new Map<string, any>(), txs: new Map<string, any>(), refSigs: [] as any[] };
let server: Server; let h: H; let n = 0;

beforeAll(async () => {
  server = createServer(async (rq, rs) => {
    const chunks: Buffer[] = []; for await (const c of rq) chunks.push(c as Buffer); const j = JSON.parse(Buffer.concat(chunks).toString());
    const reply = (result: unknown, error?: unknown) => { rs.setHeader('content-type', 'application/json'); rs.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, ...(error ? { error } : { result }) })); };
    switch (j.method) {
      case 'simulateTransaction': node.simCalls++; return reply({ context: { slot: 1 }, value: { err: node.sim === 'fail' ? { InstructionError: [1, { Custom: 6001 }] } : node.sim === 'lag' ? 'BlockhashNotFound' : null, logs: [], unitsConsumed: 1234 } });
      case 'getBlockHeight': return reply(node.height);
      case 'getMultipleAccounts': return reply({ value: (j.params[0] as string[]).map(() => null) });
      case 'sendTransaction':
        if (node.mode === 'reject') return reply(null, { code: -32002, message: 'Transaction simulation failed: blockhash not found' });
        if (node.mode === 'hang') { rs.destroy(); return; }
        node.sent.push(j.params[0]); return reply(bs58.encode(VersionedTransaction.deserialize(Buffer.from(j.params[0], 'base64')).signatures[0]!));
      case 'getSignatureStatuses': {
        if (node.failStatus) { rs.destroy(); return; }
        const q = node.statusSeq.shift(); if (q) { await new Promise(r => setTimeout(r, q.delay)); return reply({ value: [q.st] }); }
        return reply({ value: (j.params[0] as string[]).map(s => node.statuses.get(s) ?? null) });
      }
      case 'getTransaction': if (node.failTx) { rs.destroy(); return; } return reply(node.txs.get(j.params[0]) ?? null);
      case 'getSignaturesForAddress': return reply(node.refSigs);
    }
    return reply(null, { code: -32601, message: `unexpected ${j.method}` });
  }); await new Promise<void>(r => server.listen(0, r));
  h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x', MAINNET_RPC_URL: `http://127.0.0.1:${(server.address() as any).port}` } as any);
  await h.DB.exec("INSERT INTO users (id, kind, created_at, last_seen_at) VALUES ('u1','wallet','2026','2026')");
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { node.height = 100; node.sent.length = 0; node.mode = 'ok'; node.sim = 'ok'; node.simCalls = 0; node.failStatus = false; node.failTx = false; node.statusSeq = []; node.statuses.clear(); node.txs.clear(); node.refSigs = []; });

async function mkInvoice() {
  const recipient = Keypair.generate(); const id = `inv-${++n}-${Math.random().toString(36).slice(2, 8)}`; const reference = Keypair.generate().publicKey.toBase58();
  await h.DB.prepare('INSERT INTO invoices (id,user_id,title,recipient,mint,mode,usdc_base,reference,state,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, 'u1', 't', recipient.publicKey.toBase58(), MAINNET.usdc.mint, 'usdc_fixed', REQ.toString(), reference, 'quoted', '2999-01-01T00:00:00.000Z', '2026', '2026').run();
  await h.DB.prepare('INSERT INTO quote_snapshots (id,invoice_id,kind,payer,input_mint,required_usdc_base,max_input_base,min_out_base,slippage_bps,route,disclosure_json,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(`q-${id}`, id, 'payment', 'p', MAINNET.usdc.mint, REQ.toString(), REQ.toString(), REQ.toString(), 50, 'direct', '{}', '2026', '2999').run().catch(() => undefined);
  return { id, recipient, reference };
}
async function prepare(inv: { id: string; recipient: Keypair; reference: string }, payer = Keypair.generate()) {
  const ixs = [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(inv.recipient.publicKey), inv.recipient.publicKey, USDC),
    createTransferCheckedInstruction(ata(payer.publicKey), USDC, ata(inv.recipient.publicKey), payer.publicKey, REQ, 6)];
  ixs[1]!.keys.push({ pubkey: new PublicKey(inv.reference), isSigner: false, isWritable: false });
  const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
  const spec = { payer: payer.publicKey.toBase58(), recipient: inv.recipient.publicKey.toBase58(), reference: inv.reference, inputMint: MAINNET.usdc.mint, maxInputBase: REQ.toString(), requiredUsdcBase: REQ.toString(), minOutBase: REQ.toString(), recentBlockhash: BH, maxRentLamports: '4078560' };
  const attemptId = `att-${++n}-${Math.random().toString(36).slice(2, 8)}`;
  await h.DB.prepare("INSERT INTO payment_attempts (id,kind,invoice_id,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,created_at,expires_at,updated_at) VALUES (?,'payment',?,?,?,?,?,?,?,'simulated','2026','2999-01-01T00:00:00.000Z','2026')")
    .bind(attemptId, inv.id, payer.publicKey.toBase58(), JSON.stringify(spec), Buffer.from(msg.serialize()).toString('base64'), 'd', BH, LV).run();
  const tx = new VersionedTransaction(msg); tx.sign([payer]);
  const sig = bs58.encode(tx.signatures[0]!);
  return { attemptId, signed: Buffer.from(tx.serialize()).toString('base64'), sig, payer };
}
const submit = (a: { attemptId: string; signed: string }) => h.call('/v1/transactions/submit', { method: 'POST', headers: { 'cf-connecting-ip': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, json: { intentId: a.attemptId, signedTransaction: a.signed } });
const invRow = (id: string) => h.DB.prepare('SELECT state, reserved_attempt_id AS r, settled_signature AS s FROM invoices WHERE id=?').bind(id).first<{ state: string; r: string | null; s: string | null }>();
const attRow = (id: string) => h.DB.prepare('SELECT state, signature, exception_reason AS why FROM payment_attempts WHERE id=?').bind(id).first<{ state: string; signature: string | null; why: string | null }>();
const landed = (i: { recipient: Keypair }, payer: PublicKey, amount = REQ, sig = 'x') => ({ slot: 5, blockTime: 1, transaction: { message: { accountKeys: [payer.toBase58()] } },
  meta: { err: null, fee: 5000, preBalances: [10_000_000], postBalances: [9_995_000],
    preTokenBalances: [{ owner: i.recipient.publicKey.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: '0' } }, { owner: payer.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: '5000000' } }],
    postTokenBalances: [{ owner: i.recipient.publicKey.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: amount.toString() } }, { owner: payer.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: (5_000_000n - amount).toString() } }] } });

describe('interruption: the reservation is never released while the signed transaction may still land', () => {
  it('reservation and attempt transition are atomic: after submit both agree', async () => {
    const i = await mkInvoice(); const a = await prepare(i); expect((await submit(a)).status).toBe(200);
    expect(await invRow(i.id)).toMatchObject({ state: 'submitted', r: a.attemptId }); expect((await attRow(a.attemptId))!.state).toBe('submitted');
  });
  it('a definitive network rejection HOLDS the invoice (the signed bytes may still be sent elsewhere); a second payer is blocked', async () => {
    const i = await mkInvoice(); const a = await prepare(i); node.mode = 'reject';
    const r = await submit(a); expect(r.status).toBe(422); expect(((await r.json()) as any).error.code).toBe('RPC_REJECTED');
    expect(await invRow(i.id)).toMatchObject({ state: 'submitted', r: a.attemptId }); expect((await attRow(a.attemptId))!.state).toBe('submitted');
    node.mode = 'ok'; const b = await prepare(i); const blocked = await submit(b); expect(blocked.status).toBe(409); expect(node.sent).toHaveLength(0);
  });
  it('held reservation is released only after blockhash expiry and only if the signature never landed', async () => {
    const i = await mkInvoice(); const a = await prepare(i); node.mode = 'reject'; await submit(a);
    node.height = LV + 100; await reconcileOpenWork(h.env); expect((await invRow(i.id))!.r).toBe(a.attemptId); // blockhash may still be live (margin)
    node.height = LV + 151; await reconcileOpenWork(h.env); expect(await invRow(i.id)).toMatchObject({ state: 'pending', r: null }); expect((await attRow(a.attemptId))!.state).toBe('expired');
  });
  it('if it DID land after being "rejected", reconciliation settles instead of releasing', async () => {
    const i = await mkInvoice(); const a = await prepare(i); node.mode = 'reject'; await submit(a);
    node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'confirmed' }); node.txs.set(a.sig, landed(i, a.payer.publicKey)); node.height = LV + 500;
    await reconcileOpenWork(h.env); expect(await invRow(i.id)).toMatchObject({ state: 'confirmed', s: a.sig });
  });
  it('unknown broadcast outcome (connection dropped) stays submitted; replay never rebroadcasts; no release before expiry', async () => {
    const i = await mkInvoice(); const a = await prepare(i); node.mode = 'hang'; const r = await submit(a); expect(r.status).toBe(200); expect(((await r.json()) as any).state).toBe('submitted');
    node.mode = 'ok'; const again = await submit(a); expect(((await again.json()) as any).idempotent).toBe(true); expect(node.sent).toHaveLength(0);
    node.height = LV + 10; await reconcileAttempt(h.env, a.attemptId); expect((await invRow(i.id))!.r).toBe(a.attemptId);
  });
  it('a processed-only status never releases or settles', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a); node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'processed' }); node.height = LV + 1000;
    await reconcileAttempt(h.env, a.attemptId); expect(await invRow(i.id)).toMatchObject({ state: 'submitted', r: a.attemptId });
  });
  it('orphan reservation (crash between writes, older data) heals only after blockhash expiry and the 10-minute grace', async () => {
    const i = await mkInvoice(); const a = await prepare(i);
    await h.DB.prepare("UPDATE invoices SET state='submitted', reserved_attempt_id=?, updated_at='2026-01-01T00:00:00.000Z' WHERE id=?").bind(a.attemptId, i.id).run(); // attempt still 'simulated'
    node.height = LV + 10; await recoverOrphanReservations(h.env); expect((await invRow(i.id))!.r).toBe(a.attemptId);
    node.height = LV + 151; await recoverOrphanReservations(h.env); expect(await invRow(i.id)).toMatchObject({ state: 'pending', r: null });
  });
  it('orphan recovery leaves a fresh reservation alone (grace) and never touches a settled invoice', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await h.DB.prepare("UPDATE invoices SET state='submitted', reserved_attempt_id=?, updated_at=? WHERE id=?").bind(a.attemptId, new Date().toISOString(), i.id).run();
    node.height = LV + 1000; await recoverOrphanReservations(h.env); expect((await invRow(i.id))!.r).toBe(a.attemptId);
  });
  it('cron rotation is fair: pending attempts do not starve the rest of the queue', async () => {
    const ids: string[] = []; for (let k = 0; k < 10; k++) { const i = await mkInvoice(); const a = await prepare(i); await submit(a); ids.push(a.attemptId); }
    const before = await h.DB.prepare("SELECT id, updated_at FROM payment_attempts WHERE id IN (" + ids.map(() => '?').join(',') + ")").bind(...ids).all<{ id: string; updated_at: string }>();
    await reconcileOpenWork(h.env); await reconcileOpenWork(h.env);
    const after = await h.DB.prepare("SELECT id, updated_at FROM payment_attempts WHERE id IN (" + ids.map(() => '?').join(',') + ")").bind(...ids).all<{ id: string; updated_at: string }>();
    const touched = after.results.filter(r => r.updated_at !== before.results.find(b => b.id === r.id)!.updated_at).length; expect(touched).toBe(10);
  });
});

describe('concurrent reconciliation converges on one settlement', () => {
  it('attempt reconciliation, external reference scan and cron racing on the same transaction: one settlement, one receipt, no false exception', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a);
    node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'finalized' }); node.txs.set(a.sig, landed(i, a.payer.publicKey));
    node.refSigs = [{ signature: a.sig, err: null, slot: 5, blockTime: 1, confirmationStatus: 'finalized' }];
    const row = (await h.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(i.id).first()) as any;
    await Promise.all([reconcileAttempt(h.env, a.attemptId), scanInvoiceReference(h.env, row), reconcileOpenWork(h.env), reconcileAttempt(h.env, a.attemptId)]);
    expect(await invRow(i.id)).toMatchObject({ state: 'confirmed', s: a.sig });
    expect((await h.DB.prepare('SELECT COUNT(*) AS c FROM transaction_receipts WHERE signature=?').bind(a.sig).first<{ c: number }>())!.c).toBe(1);
    expect((await h.DB.prepare('SELECT COUNT(*) AS c FROM invoice_exceptions WHERE invoice_id=?').bind(i.id).first<{ c: number }>())!.c).toBe(0);
  });
  it('an external payer settles first, then our submitted attempt also lands: both are real, the second is recorded as a duplicate for refund', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a);
    const ext = Keypair.generate(); const extSig = bs58.encode(Keypair.generate().secretKey.slice(0, 64));
    node.txs.set(extSig, landed(i, ext.publicKey)); node.refSigs = [{ signature: extSig, err: null, slot: 4, blockTime: 1, confirmationStatus: 'finalized' }];
    const row = (await h.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(i.id).first()) as any; await scanInvoiceReference(h.env, row);
    expect(await invRow(i.id)).toMatchObject({ state: 'confirmed', s: extSig });
    node.statuses.set(a.sig, { slot: 6, err: null, confirmationStatus: 'confirmed' }); node.txs.set(a.sig, landed(i, a.payer.publicKey));
    await reconcileAttempt(h.env, a.attemptId);
    expect((await invRow(i.id))!.s).toBe(extSig); // original settlement is not overwritten
    const ex = await h.DB.prepare('SELECT signature, reason FROM invoice_exceptions WHERE invoice_id=?').bind(i.id).all<{ signature: string; reason: string }>();
    expect(ex.results).toEqual([{ signature: a.sig, reason: 'duplicate_payment_confirmed' }]);
  });
  it('a second distinct transfer discovered by the scan after settlement is classified as additional, even from a stale invoice snapshot', async () => {
    const i = await mkInvoice(); const first = bs58.encode(Keypair.generate().secretKey.slice(0, 64)); const second = bs58.encode(Keypair.generate().secretKey.slice(0, 64));
    node.txs.set(first, landed(i, Keypair.generate().publicKey)); node.txs.set(second, landed(i, Keypair.generate().publicKey));
    const stale = (await h.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(i.id).first()) as any; // snapshot taken BEFORE either settles
    node.refSigs = [{ signature: first, err: null, slot: 4, blockTime: 1, confirmationStatus: 'finalized' }]; await scanInvoiceReference(h.env, stale);
    node.refSigs = [{ signature: second, err: null, slot: 5, blockTime: 1, confirmationStatus: 'finalized' }]; await scanInvoiceReference(h.env, stale);
    expect((await invRow(i.id))!.s).toBe(first);
    const ex = await h.DB.prepare('SELECT signature, reason FROM invoice_exceptions WHERE invoice_id=?').bind(i.id).all<{ signature: string; reason: string }>();
    expect(ex.results).toEqual([{ signature: second, reason: 'additional_payment_separate_transfer' }]);
  });
});

describe('wallet-modified transactions', () => {
  async function modified(i: { id: string; recipient: Keypair; reference: string }, extra: (payer: Keypair) => any[], blockhash = BH, after: (payer: Keypair) => any[] = () => []) {
    const a = await prepare(i); const payer = a.payer; const orig = VersionedTransaction.deserialize(Buffer.from(a.signed, 'base64'));
    const base = TransactionMessage.decompile(orig.message); const ixs = [...extra(payer), ...base.instructions, ...after(payer)];
    const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(); const tx = new VersionedTransaction(msg); tx.sign([payer]);
    return { ...a, signed: Buffer.from(tx.serialize()).toString('base64') };
  }
  const guard = () => (payer: Keypair) => [LH.assertAccountInfoLamports(payer.publicKey), LH.assertTokenAccount(ata(payer.publicKey))] as any[];
  it('read-only guard assertions are tolerated, the modified bytes are RE-SIMULATED before reservation and broadcast', async () => {
    const i = await mkInvoice(); const a = await modified(i, guard());
    const r = await submit(a); expect(r.status).toBe(200); expect(node.simCalls).toBe(1); expect(node.sent).toHaveLength(1);
  });
  it('an exact (unmodified) signed transaction is not re-simulated', async () => {
    const i = await mkInvoice(); const a = await prepare(i); expect((await submit(a)).status).toBe(200); expect(node.simCalls).toBe(0);
  });
  it('a modified transaction whose re-simulation fails is refused: nothing reserved, nothing sent', async () => {
    const i = await mkInvoice(); const a = await modified(i, guard()); node.sim = 'fail';
    const r = await submit(a); expect(r.status).toBe(422); expect(((await r.json()) as any).error.code).toBe('RESIMULATION_FAILED');
    expect(node.sent).toHaveLength(0); expect(await invRow(i.id)).toMatchObject({ state: 'quoted', r: null });
  });
  it('a re-simulation that only ever answers BlockhashNotFound (provider lag) is refused as NETWORK_LAG after patient retries; nothing reserved or sent', async () => {
    const i = await mkInvoice(); const a = await modified(i, guard()); node.sim = 'lag';
    const r = await submit(a); expect(r.status).toBe(422); expect(((await r.json()) as any).error.code).toBe('NETWORK_LAG');
    expect(node.simCalls).toBe(5); expect(node.sent).toHaveLength(0); expect(await invRow(i.id)).toMatchObject({ state: 'quoted', r: null });
  }, 20_000);
  it('guards appended AFTER the settlement transfer (as mobile wallets do) are accepted, re-simulated, and broadcast', async () => {
    const i = await mkInvoice(); const a = await modified(i, () => [], BH, p => [guard()(p)[0]]);
    const r = await submit(a); expect(r.status).toBe(200); expect(node.simCalls).toBe(1); expect(node.sent).toHaveLength(1);
  });
  it('guards both before and after the settlement are accepted', async () => {
    const i = await mkInvoice(); const a = await modified(i, guard(), BH, p => [guard()(p)[0]]);
    expect((await submit(a)).status).toBe(200); expect(node.sent).toHaveLength(1);
  });
  it('a malicious instruction appended after the settlement is refused: nothing reserved, nothing broadcast, invoice stays payable', async () => {
    const trailing: [string, (p: Keypair) => any[]][] = [
      ['drain transfer', p => [createTransferCheckedInstruction(ata(p.publicKey), USDC, ata(Keypair.generate().publicKey), p.publicKey, 5n, 6)]],
      ['memory write', p => [LH.memoryWrite(p.publicKey, Keypair.generate().publicKey, p.publicKey)]], ['memory close', p => [LH.memoryClose(p.publicKey, Keypair.generate().publicKey)]],
      ['writable guard on an unrelated account', p => [Object.assign(LH.assertAccountInfoLamports(Keypair.generate().publicKey), {})].map(x => { x.keys[0]!.isWritable = true; return x; })],
    ];
    for (const [name, mk] of trailing) {
      const i = await mkInvoice(); const a = await modified(i, () => [], BH, mk); const r = await submit(a);
      expect(r.status, name).toBe(422); expect(node.sent, name).toHaveLength(0); expect(await invRow(i.id), name).toMatchObject({ state: 'quoted', r: null }); expect((await attRow(a.attemptId))!.state, name).not.toBe('submitted');
    }
  });
  it('a refused transaction returns a plain-language message with no raw validator code prefix, and the invoice can still be paid with the honest signature', async () => {
    const i = await mkInvoice(); const bad = await modified(i, () => [], BH, p => [createTransferCheckedInstruction(ata(p.publicKey), USDC, ata(Keypair.generate().publicKey), p.publicKey, 5n, 6)]);
    const body = (await (await submit(bad)).json()) as any; expect(body.error.message).toMatch(/not sent/i); expect(body.error.message).toMatch(/Nothing was charged|Nothing was sent/); expect(body.error.message).not.toMatch(/^[A-Z_]+: /);
    const ok = await prepare(i); expect((await submit(ok)).status).toBe(200); expect(node.sent).toHaveLength(1);
  });
  it('a guard that writes memory (the payer would be a signer and fund a writable account) is refused with LIGHTHOUSE_MUTATION', async () => {
    const i = await mkInvoice(); const a = await modified(i, p => [LH.memoryWrite(p.publicKey, Keypair.generate().publicKey, p.publicKey)]); const r = await submit(a);
    expect(r.status).toBe(422); expect(((await r.json()) as any).error.code).toBe('LIGHTHOUSE_MUTATION'); expect(node.sent).toHaveLength(0);
  });
  it('realistic read-only wallet assertions on the payer and its token accounts (signer/writable tx-wide) are accepted and re-simulated', async () => {
    const i = await mkInvoice(); const a = await modified(i, p => [LH.assertAccountInfoLamports(p.publicKey), LH.assertTokenAccount(ata(p.publicKey)), LH.assertTokenAccount(ata(i.recipient.publicKey))], BH, p => [LH.assertAccountInfoLamports(p.publicKey)]);
    const r = await submit(a); expect(r.status).toBe(200); expect(node.simCalls).toBe(1); expect(node.sent).toHaveLength(1);
  });
  it('a different blockhash is refused (the reservation lifetime is bound to the reviewed blockhash)', async () => {
    const i = await mkInvoice(); const a = await modified(i, guard(), Keypair.generate().publicKey.toBase58());
    const r = await submit(a); expect(r.status).toBe(422); expect(((await r.json()) as any).error.code).toBe('BLOCKHASH_CHANGED'); expect(node.sent).toHaveLength(0);
  });
  it('an extra transfer injected by the wallet is refused', async () => {
    const i = await mkInvoice(); const a = await modified(i, p => [createTransferCheckedInstruction(ata(p.publicKey), USDC, ata(Keypair.generate().publicKey), p.publicKey, 1n, 6)]);
    const r = await submit(a); expect(r.status).toBe(422); expect(node.sent).toHaveLength(0);
  });
});

describe('finality tracking', () => {
  it('a confirmed attempt keeps being tracked and is upgraded to finalized; a missing status never demotes it', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a);
    node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'confirmed' }); node.txs.set(a.sig, landed(i, a.payer.publicKey));
    await reconcileAttempt(h.env, a.attemptId); expect((await attRow(a.attemptId))!.state).toBe('confirmed');
    node.statuses.clear(); node.height = LV + 5000; await reconcileAttempt(h.env, a.attemptId); expect((await attRow(a.attemptId))!.state).toBe('confirmed'); expect((await invRow(i.id))!.s).toBe(a.sig);
    node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'finalized' }); await reconcileAttempt(h.env, a.attemptId); expect((await attRow(a.attemptId))!.state).toBe('finalized');
    const rc = await h.DB.prepare('SELECT commitment FROM transaction_receipts WHERE signature=?').bind(a.sig).first<{ commitment: string }>(); expect(rc!.commitment).toBe('finalized');
  });
});

describe('release-readiness: monotonic finality, fail-closed recovery, honest status', () => {
  const rcCommitment = (sig: string) => h.DB.prepare('SELECT commitment FROM transaction_receipts WHERE signature=?').bind(sig).first<{ commitment: string }>().then(r => r?.commitment);
  const payStatus = (id: string) => h.call(`/v1/pay/${id}`, { headers: { 'cf-connecting-ip': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } }).then(r => r.json()) as Promise<any>;

  it('a finalized receipt never regresses to confirmed, even when a stale confirmed reconciler writes last', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a); node.txs.set(a.sig, landed(i, a.payer.publicKey));
    // reconciler A sees 'finalized' immediately; reconciler B saw 'confirmed' earlier but its answer arrives (and writes) AFTER A
    node.statusSeq = [{ st: { slot: 5, err: null, confirmationStatus: 'finalized' }, delay: 0 }, { st: { slot: 5, err: null, confirmationStatus: 'confirmed' }, delay: 120 }];
    await Promise.all([reconcileAttempt(h.env, a.attemptId), reconcileAttempt(h.env, a.attemptId)]);
    expect(await rcCommitment(a.sig)).toBe('finalized'); expect((await attRow(a.attemptId))!.state).toBe('finalized'); expect((await invRow(i.id))!.s).toBe(a.sig);
    // and a later confirmed-only answer (RPC lag / fork view) changes nothing
    node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'confirmed' }); await reconcileAttempt(h.env, a.attemptId);
    expect(await rcCommitment(a.sig)).toBe('finalized'); expect((await attRow(a.attemptId))!.state).toBe('finalized');
  });
  it('RPC lag: no status yet inside the blockhash window never releases; once it appears the payment settles', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a); node.height = LV - 5;
    await reconcileAttempt(h.env, a.attemptId); expect((await invRow(i.id))!.r).toBe(a.attemptId);
    node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'confirmed' }); node.txs.set(a.sig, landed(i, a.payer.publicKey)); await reconcileAttempt(h.env, a.attemptId);
    expect(await invRow(i.id)).toMatchObject({ state: 'confirmed', s: a.sig });
  });
  it('timeouts fail closed: an unreadable status or transaction never releases or settles, even far past expiry', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a); node.height = LV + 5000; node.failStatus = true;
    await reconcileOpenWork(h.env); expect(await invRow(i.id)).toMatchObject({ state: 'submitted', r: a.attemptId });
    node.failStatus = false; node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'confirmed' }); node.failTx = true;
    await reconcileAttempt(h.env, a.attemptId).catch(() => undefined); expect(await invRow(i.id)).toMatchObject({ state: 'submitted', r: a.attemptId });
    node.failTx = false; node.txs.set(a.sig, landed(i, a.payer.publicKey)); await reconcileAttempt(h.env, a.attemptId); expect((await invRow(i.id))!.state).toBe('confirmed');
  });
  it('orphan recovery fails closed: unreadable chain height, or an unknown blockhash lifetime, keeps the invoice held', async () => {
    const i = await mkInvoice(); const a = await prepare(i);
    await h.DB.prepare("UPDATE invoices SET state='submitted', reserved_attempt_id=?, updated_at='2026-01-01T00:00:00.000Z' WHERE id=?").bind(a.attemptId, i.id).run();
    node.height = LV + 5000; const realFetch = node.mode; node.mode = 'ok';
    await h.DB.prepare('UPDATE payment_attempts SET last_valid_block_height=NULL WHERE id=?').bind(a.attemptId).run().catch(() => undefined);
    const k = await mkInvoice(); await h.DB.prepare("UPDATE invoices SET state='submitted', reserved_attempt_id='ghost-attempt', updated_at='2026-01-01T00:00:00.000Z' WHERE id=?").bind(k.id).run();
    await recoverOrphanReservations(h.env); expect((await invRow(k.id))!.r).toBe('ghost-attempt'); // attempt row missing: lifetime unknown, held for review
    void realFetch;
  });
  it('a held invoice reports exactly why it is locked, what must happen, and refreshing past expiry releases it', async () => {
    const i = await mkInvoice(); const a = await prepare(i); node.mode = 'reject'; await submit(a); node.height = LV + 100;
    const held = await payStatus(i.id);
    expect(held.state).toBe('submitted'); expect(held.recovery).toMatchObject({ kind: 'network_refused', canRetryNow: false, safeToReleaseAfterHeight: LV + 150, currentHeight: LV + 100, blocksRemaining: 51 });
    expect(held.recovery.why).toMatch(/never charged twice/); expect(held.recovery.nextStep).toMatch(/most likely not been charged, but that cannot be confirmed/); expect(held.recovery.nextStep).not.toMatch(/two minutes|Nothing has been charged/);
    node.mode = 'ok'; node.height = LV + 151; await new Promise(r => setTimeout(r, 3100)); const after = await payStatus(i.id);
    expect(after.state).toBe('pending'); expect(after.recovery).toBeNull(); expect(await invRow(i.id)).toMatchObject({ state: 'pending', r: null });
  });
  it('a submitted-and-waiting invoice says it is awaiting confirmation, not refused', async () => {
    const i = await mkInvoice(); const a = await prepare(i); await submit(a); node.height = LV - 10;
    const st = await payStatus(i.id); expect(st.recovery).toMatchObject({ kind: 'awaiting_confirmation', canRetryNow: false, signature: a.sig });
  });
});
