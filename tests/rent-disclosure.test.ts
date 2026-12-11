import { describe, it, expect } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { MAINNET } from '@tally/contracts';
import { preparePaymentOnce } from '@tally/adapters';

// The message always carries CreateIdempotent instructions; whether they cost rent depends on whether the accounts exist NOW.
const acct = (lamports: bigint) => ({ lamports, tokenAmount: 0n });
const prep = (states: { lamports: bigint; tokenAmount: bigint | null }[]) => {
  const payer = Keypair.generate().publicKey.toBase58(), recipient = Keypair.generate().publicKey.toBase58(), reference = Keypair.generate().publicKey.toBase58();
  const rpc = { latestBlockhash: async () => ({ blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 99 }), lookupTables: async () => [],
    simulate: async () => ({ value: { err: 'AccountNotFound', accounts: [], unitsConsumed: 1 } }), accountStates: async () => states } as any;
  return preparePaymentOnce({ rpc, jup: {} as any, payer, recipient, reference, inputMint: MAINNET.usdc.mint, requiredUsdcBase: 100_000n, slippageBps: 50 });
};
describe('rent disclosure reflects real account existence', () => {
  it('both USDC accounts exist: no rent is charged although idempotent create instructions are present', async () => {
    const r = await prep([acct(5_000_000n), acct(2_039_280n), acct(2_039_280n)]); const d = r.disclosure;
    expect(r.report.ataCreations).toBeGreaterThan(0);
    expect(d.recipientAccountExists).toBe(true); expect(d.recipientRentLamports).toBe(0); expect(d.payerAccountRentLamports).toBe(0); expect(d.ataRentLamportsEst).toBe(0);
  });
  it('missing recipient account: rent is disclosed as the recipient\'s, once', async () => {
    const d = (await prep([acct(5_000_000n), acct(2_039_280n), acct(0n)])).disclosure;
    expect(d.recipientAccountExists).toBe(false); expect(d.recipientRentLamports).toBe(2_039_280); expect(d.payerAccountRentLamports).toBe(0); expect(d.ataRentLamportsEst).toBe(2_039_280);
  });
  it('missing payer USDC account is the payer\'s own deposit, kept separate from the recipient\'s rent', async () => {
    const d = (await prep([acct(5_000_000n), acct(0n), acct(2_039_280n)])).disclosure;
    expect(d.recipientRentLamports).toBe(0); expect(d.payerAccountRentLamports).toBe(2_039_280);
  });
});
