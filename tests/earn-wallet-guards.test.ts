import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ComputeBudgetProgram, PublicKey, TransactionInstruction, TransactionMessage, VersionedMessage, VersionedTransaction, Keypair } from '@solana/web3.js';
import { MAINNET } from '@tally/contracts';
import { LIGHTHOUSE_PROGRAM, checkSignedMatchesReview, decode, validateEarnMessage, TxRejected } from '@tally/engine';

/**
 * Regression for the production Earn deposit refusal (audit event R7-N5eV..., reason too_many_guards, count 9, max 8).
 * The reviewed message is the REAL unsigned message TALLY produced for that attempt (public data, no keys). The wallet's additions are laid out
 * exactly as the audit row recorded them: 15 instructions = 2 compute-budget, 8 guards (ix 2-9), the original ATA creation and lending deposit,
 * then 3 guards (ix 12-14); discriminators and data lengths as recorded. Only the assertion bodies are filler (the audit stores no bytes).
 */
const reviewedB64 = readFileSync(new URL('./fixtures/earn-deposit-reviewed.b64', import.meta.url), 'utf8').trim();
const reviewed = VersionedMessage.deserialize(Buffer.from(reviewedB64, 'base64')); const base = TransactionMessage.decompile(reviewed);
const owner = base.payerKey; const FT = '9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D';
const spec = { owner: owner.toBase58(), action: 'deposit' as const, asset: MAINNET.usdc.mint, fToken: FT, amountBase: 1_000_000n };
const L = new PublicKey(LIGHTHOUSE_PROGRAM);
const AUDITED: [number, number][] = [[10, 17], [6, 37], [6, 13], [6, 51], [6, 52], [6, 37], [6, 37], [6, 37], /* original ATA + lend sit here */ [6, 26], [10, 17], [10, 27]];
// guards reference accounts the reviewed transaction already writes (the wallet asserts on each account the deposit changes)
const writable = [...new Map(base.instructions.flatMap(i => i.keys).filter(k => k.isWritable).map(k => [k.pubkey.toBase58(), k.pubkey])).values()];
const guard = (n: number) => { const [disc, len] = AUDITED[n]!; const data = Buffer.alloc(len, 0); data[0] = disc; data[1] = 4; return new TransactionInstruction({ programId: L, data, keys: [{ pubkey: n === 8 ? owner : writable[n % writable.length]!, isSigner: false, isWritable: false }] }); };
const walletLayout = () => { const g = AUDITED.map((_, n) => guard(n)); const [create, lend] = base.instructions;
  return [ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000 }), ...g.slice(0, 8), create!, lend!, ...g.slice(8)]; };
const signedFrom = (ixs: TransactionInstruction[]) => { const m = new TransactionMessage({ payerKey: owner, recentBlockhash: reviewed.recentBlockhash, instructions: ixs }).compileToV0Message(); const t = new VersionedTransaction(m); t.sign([Keypair.generate()].slice(0, 0)); return Buffer.from(t.serialize()).toString('base64'); };
const validate = (m: ReturnType<typeof decode>) => { validateEarnMessage(m, spec, { allowWalletInjected: true }); };

describe('Earn deposit with the wallet-injected guard layout recorded in production', () => {
  it('the reviewed production message is a deposit that passes the pre-signing validator', () => {
    expect(() => validateEarnMessage(decode(reviewed, []), spec)).not.toThrow(); expect(walletLayout()).toHaveLength(15);
  });
  it('11 read-only guards (8 before, 3 after the deposit) are accepted, and the signed message still matches the reviewed core', async () => {
    const r = await checkSignedMatchesReview({ reviewedMessageB64: reviewedB64, signedTxB64: signedFrom(walletLayout()), tables: [], validate });
    expect(r.exact).toBe(false);
  });
  it('the bound still holds: guards beyond what the transaction can justify are refused', async () => {
    // compact guards (13 bytes) so the transaction still fits a packet; 19 > the 18 accounts the deposit touches
    const extra = Array.from({ length: 19 }, (_, n) => new TransactionInstruction({ programId: L, data: Buffer.from([6, 4, ...new Array(11).fill(0)]), keys: [{ pubkey: writable[n % writable.length]!, isSigner: false, isWritable: false }] }));
    const [create, lend] = base.instructions;
    await expect(checkSignedMatchesReview({ reviewedMessageB64: reviewedB64, signedTxB64: signedFrom([create!, lend!, ...extra]), tables: [], validate })).rejects.toMatchObject({ code: 'LIGHTHOUSE_SHAPE', diag: { reason: 'too_many_guards' } });
  });
  it('a mutating or privilege-escalating guard inside the same large layout is still refused', async () => {
    const [create, lend] = base.instructions; const memWrite = new TransactionInstruction({ programId: L, data: Buffer.from([0, 0, 255, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0]), keys: [{ pubkey: owner, isSigner: true, isWritable: true }, { pubkey: Keypair.generate().publicKey, isSigner: false, isWritable: true }] });
    const ixs = walletLayout(); ixs.splice(5, 0, memWrite);
    await expect(checkSignedMatchesReview({ reviewedMessageB64: reviewedB64, signedTxB64: signedFrom(ixs), tables: [], validate })).rejects.toMatchObject({ code: 'LIGHTHOUSE_MUTATION' });
    const stranger = Keypair.generate().publicKey; const esc = new TransactionInstruction({ programId: L, data: Buffer.alloc(26, 6), keys: [{ pubkey: stranger, isSigner: false, isWritable: true }] });
    const ixs2 = walletLayout(); ixs2.splice(3, 0, esc); void create; void lend;
    await expect(checkSignedMatchesReview({ reviewedMessageB64: reviewedB64, signedTxB64: signedFrom(ixs2), tables: [], validate })).rejects.toBeInstanceOf(TxRejected);
  });
});
