import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import { LIGHTHOUSE_PROGRAM } from '@tally/engine';

/**
 * Lighthouse instruction fixtures laid out like the published lighthouse-sdk 3.0.0 encoders: first byte is the instruction enum
 * (MemoryWrite 0, MemoryClose 1, AssertAccountData 2 ... AssertSysvarClock 15), then a log-level byte, then the assertion body.
 * Assertion accounts are read-only at instruction level; privileges only become signer/writable transaction-wide when the same account is
 * used that way by the reviewed instructions, which is exactly what wallets produce. The assertion bodies are shaped, not semantically
 * meaningful: the validator checks discriminator, account count and privileges, and the signed bytes are re-simulated before broadcast.
 */
const PROGRAM = new PublicKey(LIGHTHOUSE_PROGRAM);
const u64 = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); return b; };
const ro = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
const ix = (keys: ReturnType<typeof ro>[], data: Buffer) => new TransactionInstruction({ programId: PROGRAM, keys, data });

/** Lamport balance assertion on an account (the wallet's own SOL balance guard). */
export const assertAccountInfoLamports = (target: PublicKey, min = 1n) => ix([ro(target)], Buffer.concat([Buffer.from([5, 0, 0]), u64(min), Buffer.from([5])]));
/** Token account assertion (amount / owner / delegate). */
export const assertTokenAccount = (target: PublicKey, min = 1n) => ix([ro(target)], Buffer.concat([Buffer.from([9, 0, 1]), u64(min), Buffer.from([5])]));
export const assertMintAccount = (target: PublicKey) => ix([ro(target)], Buffer.from([7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
export const assertAccountDelta = (a: PublicKey, b: PublicKey) => ix([ro(a), ro(b)], Buffer.concat([Buffer.from([4, 0, 0, 0, 0]), u64(1n), Buffer.from([2])]));
export const assertSysvarClock = () => ix([], Buffer.concat([Buffer.from([15, 0, 0]), u64(1n), Buffer.from([2])]));
/** Mutating: creates/writes a memory account funded by the payer. */
export const memoryWrite = (payer: PublicKey, memory: PublicKey, source: PublicKey) => new TransactionInstruction({ programId: PROGRAM, data: Buffer.from([0, 0, 255, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0]),
  keys: [{ pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: payer, isSigner: true, isWritable: true }, { pubkey: memory, isSigner: false, isWritable: true }, ro(source)] });
/** Mutating: closes a memory account and refunds rent. */
export const memoryClose = (payer: PublicKey, memory: PublicKey) => new TransactionInstruction({ programId: PROGRAM, data: Buffer.from([1, 0, 255]),
  keys: [{ pubkey: payer, isSigner: true, isWritable: true }, { pubkey: memory, isSigner: false, isWritable: true }] });
/** An instruction in the Lighthouse program with a discriminator that is not part of the program. */
export const unknownLighthouse = (target: PublicKey) => ix([ro(target)], Buffer.from([99, 0, 0]));
