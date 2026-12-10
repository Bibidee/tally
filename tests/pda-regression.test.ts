import { describe, it, expect, afterAll } from 'vitest';
import { Keypair, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import { MAINNET } from '@tally/contracts';
import { installPdaCache, uninstallPdaCache, pdaCacheSize, preparePaymentOnce } from '@tally/adapters';

/**
 * The PDA cache is process-global: installing it (importing the Earn adapter does) affects every caller of
 * PublicKey.findProgramAddressSync, not only Earn. This proves the OTHER operations are byte-identical with it on and off.
 */
const USDC = new PublicKey(MAINNET.usdc.mint);
afterAll(() => installPdaCache());

describe('PDA cache is transparent to payments and other address derivations', () => {
  it('ATA derivation is identical with and without the cache (random owners, both token programs, on/off-curve owners)', () => {
    const owners = Array.from({ length: 200 }, () => Keypair.generate().publicKey);
    const offCurve = owners.slice(0, 20).map(o => PublicKey.findProgramAddressSync([o.toBuffer()], TOKEN_PROGRAM_ID)[0]);
    const derive = () => [...owners, ...offCurve].flatMap(o => [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map(tp => getAssociatedTokenAddressSync(USDC, o, true, tp).toBase58()));
    uninstallPdaCache(); const plain = derive();
    installPdaCache(); const cold = derive(); const warm = derive(); // cold fills the cache, warm is served from it
    expect(cold).toEqual(plain); expect(warm).toEqual(plain); expect(pdaCacheSize()).toBeGreaterThan(0);
  });
  it('a direct-USDC payment message is byte-identical with the cache off, cold and warm', async () => {
    const payer = Keypair.generate().publicKey.toBase58(), recipient = Keypair.generate().publicKey.toBase58(), reference = Keypair.generate().publicKey.toBase58();
    const rpc = { latestBlockhash: async () => ({ blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 99 }), lookupTables: async () => [],
      simulate: async () => ({ value: { err: 'AccountNotFound', accounts: [], unitsConsumed: 1 } }), accountStates: async () => [] } as any;
    const run = () => preparePaymentOnce({ rpc, jup: {} as any, payer, recipient, reference, inputMint: MAINNET.usdc.mint, requiredUsdcBase: 12_345_678n, slippageBps: 50 }).then(r => r.messageB64);
    uninstallPdaCache(); const plain = await run(); installPdaCache(); const cold = await run(); const warm = await run();
    expect(cold).toBe(plain); expect(warm).toBe(plain);
  });
  it('invalid derivations still throw the same way (errors are never cached)', () => {
    installPdaCache(); const bad = () => PublicKey.findProgramAddressSync([new Uint8Array(33)], USDC);
    expect(bad).toThrow(); expect(bad).toThrow();
  });
  it('createProgramAddressSync and isOnCurve are untouched by the cache', () => {
    const seeds = [Buffer.from('tally')]; const [pda, bump] = PublicKey.findProgramAddressSync(seeds, USDC);
    expect(PublicKey.createProgramAddressSync([...seeds, Buffer.from([bump])], USDC).toBase58()).toBe(pda.toBase58()); expect(PublicKey.isOnCurve(pda.toBytes())).toBe(false);
  });
});
