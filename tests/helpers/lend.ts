import { PublicKey, TransactionInstruction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { MAINNET } from '@tally/contracts';
import { LEND_DISCRIMINATORS, LEND_PROGRAMS } from '@tally/engine';

/** A correctly shaped Jupiter Lend Earn instruction (account roles and data layout taken from the SDK's own IDL). Protocol PDAs are filler. */
export function lendIx(kind: 'deposit' | 'withdraw' | 'redeem', a: { owner: PublicKey; asset?: string; fToken?: string; arg: bigint; signer?: PublicKey }) {
  const asset = new PublicKey(a.asset ?? MAINNET.usdc.mint), fToken = new PublicKey(a.fToken ?? MAINNET.earnUsdcFToken);
  const usdcAta = getAssociatedTokenAddressSync(asset, a.owner, true), fAta = getAssociatedTokenAddressSync(fToken, a.owner, true);
  const filler = (n: number) => new PublicKey(new Uint8Array(32).fill(100 + n));
  const p = MAINNET.programs; const acct = (pk: PublicKey, w = false, s = false) => ({ pubkey: pk, isSigner: s, isWritable: w });
  const signer = acct(a.signer ?? a.owner, true, true);
  const keys = kind === 'deposit'
    ? [signer, acct(usdcAta, true), acct(fAta, true), acct(asset), acct(filler(1)), acct(filler(2), true), acct(fToken, true), acct(filler(3), true), acct(filler(4), true), acct(filler(5)), acct(filler(6), true), acct(filler(7), true), acct(filler(8)), acct(filler(9)),
      acct(new PublicKey(p.token)), acct(new PublicKey(p.associatedToken)), acct(new PublicKey(p.system))]
    : [signer, acct(fAta, true), acct(usdcAta, true), acct(filler(1)), acct(filler(2), true), acct(asset), acct(fToken, true), acct(filler(3), true), acct(filler(4), true), acct(filler(5)), acct(filler(6), true), acct(filler(10), true), acct(filler(7), true), acct(filler(8)), acct(filler(9)),
      acct(new PublicKey(p.token)), acct(new PublicKey(p.associatedToken)), acct(new PublicKey(p.system))];
  const data = Buffer.alloc(16); Buffer.from(LEND_DISCRIMINATORS[kind], 'hex').copy(data, 0); data.writeBigUInt64LE(a.arg, 8);
  return new TransactionInstruction({ programId: new PublicKey(LEND_PROGRAMS[0]!), keys, data });
}
