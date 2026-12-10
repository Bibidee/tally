import { afterEach, describe, expect, it } from 'vitest';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import BN from 'bn.js';
import { readFileSync } from 'node:fs';
import { getDepositIxs, getWithdrawIxs, getRedeemIxs } from '@jup-ag/lend/earn';
import { MainnetRpc } from '../packages/adapters/src/helius';
import { prepareEarn } from '../packages/adapters/src/earn';
import { installPdaCache, uninstallPdaCache, pdaCacheSize } from '../packages/adapters/src/pda-cache';

// Importing earn.ts installs the cache at module load, so restore first: `original` must be web3.js's own function, not the wrapper.
uninstallPdaCache();
const original = PublicKey.findProgramAddressSync;
afterEach(() => uninstallPdaCache());
it('the reference function is the genuine web3.js derivation, not the cache wrapper', () => { expect(String(original)).toContain('createProgramAddressSync'); expect(String(original)).not.toContain('MAX_ENTRIES'); });

// deterministic PRNG so failures are reproducible
let s = 0x9e3779b9; const rnd = () => (s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x6d2b79f5) >>> 0) / 2 ** 32;
const bytes = (n: number) => Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));

describe('PDA cache equals the original derivation', () => {
  it('fuzz: 400 random seed sets, miss then hit, same address and bump, fresh objects', () => {
    installPdaCache();
    for (let i = 0; i < 400; i++) {
      const seeds = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => bytes(Math.floor(rnd() * 33)));
      const program = new PublicKey(bytes(32));
      const want = original.call(PublicKey, seeds, program);
      const first = PublicKey.findProgramAddressSync(seeds, program);
      const second = PublicKey.findProgramAddressSync(seeds, program);
      for (const got of [first, second]) { expect(got[0].toBase58()).toBe(want[0].toBase58()); expect(got[1]).toBe(want[1]); }
      expect(second[0]).not.toBe(first[0]);
    }
  });
  it('same seeds under a different program id, and seeds differing by one byte, never share an entry', () => {
    installPdaCache(); const a = new PublicKey(bytes(32)); const b = new PublicKey(bytes(32));
    const base = bytes(32); const flipped = Uint8Array.from(base); flipped[31] ^= 1; const short = base.slice(0, 31);
    for (let round = 0; round < 2; round++) for (const [seeds, prog] of [[[base], a], [[base], b], [[flipped], a], [[short], a], [[base, new Uint8Array(0)], a]] as const) {
      const want = original.call(PublicKey, seeds as any, prog); const got = PublicKey.findProgramAddressSync(seeds as any, prog);
      expect(got[0].toBase58()).toBe(want[0].toBase58()); expect(got[1]).toBe(want[1]);
    }
  });
  it('seed boundaries behave exactly like the original (Solana hashes concatenated seeds)', () => {
    installPdaCache(); const program = new PublicKey(bytes(32));
    const shapes = [[[1, 2, 3]], [[1, 2], [3]], [[1], [2, 3]], [[1], [2], [3]], [[], [1, 2, 3]], [[1, 2, 3], []]].map(x => x.map(a => Uint8Array.from(a)));
    for (let round = 0; round < 2; round++) for (const seeds of shapes) {
      const want = original.call(PublicKey, seeds, program); const got = PublicKey.findProgramAddressSync(seeds, program);
      expect(got[0].toBase58()).toBe(want[0].toBase58()); expect(got[1]).toBe(want[1]);
    }
  });
  it('different program ids and different owners never collide with each other', () => {
    installPdaCache(); const mint = new PublicKey(bytes(32)); const out = new Set<string>();
    for (let i = 0; i < 40; i++) { const owner = Keypair.generate().publicKey; const a = getAssociatedTokenAddressSync(mint, owner); expect(a.toBase58()).toBe(original.call(PublicKey, [owner.toBuffer(), new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA').toBuffer(), mint.toBuffer()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0].toBase58()); out.add(a.toBase58()); }
    expect(out.size).toBe(40);
  });
  it('passes errors straight through and never caches them', () => {
    installPdaCache(); const program = new PublicKey(bytes(32));
    const tooLong = [new Uint8Array(33)];
    let want: unknown; try { original.call(PublicKey, tooLong, program); } catch (e) { want = e; }
    expect(want).toBeInstanceOf(Error);
    expect(() => PublicKey.findProgramAddressSync(tooLong, program)).toThrow((want as Error).message);
    expect(pdaCacheSize()).toBe(0);
  });
  it('is bounded', () => {
    installPdaCache(); const program = new PublicKey(bytes(32));
    for (let i = 0; i < 700; i++) PublicKey.findProgramAddressSync([bytes(8)], program);
    expect(pdaCacheSize()).toBeLessThanOrEqual(512);
  });
  it('uninstall restores the original function', () => { installPdaCache(); expect(PublicKey.findProgramAddressSync).not.toBe(original); uninstallPdaCache(); expect(PublicKey.findProgramAddressSync).toBe(original); });
});

// The REAL pinned @jup-ag/lend SDK against recorded mainnet account data (read-only; no signing, no simulation, no broadcast).
const store: Record<string, unknown> = JSON.parse(readFileSync(new URL('./fixtures/earn-sdk-rpc.json', import.meta.url), 'utf8'));
const answer = (r: any) => { const k = JSON.stringify([r.method, r.params]); if (!(k in store)) throw new Error('fixture miss ' + r.method); return { ...(store[k] as object), id: r.id }; };
const connection = new Connection('http://replay.invalid', { commitment: 'confirmed', fetch: (async (_u: unknown, init: any) => { const b = JSON.parse(init.body); return new Response(JSON.stringify(Array.isArray(b) ? b.map(answer) : answer(b))); }) as any });
const owner = new PublicKey('CAi4Dxk66CnL2ND19yCTnHmQPusTWH9pjwb7oUYRQijo'); const usdc = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const common = { asset: usdc, signer: owner, connection, market: 'main' as const, includeATASetup: true };
const digest = (r: { ixs: any[] }) => r.ixs.map(i => ({ program: i.programId.toBase58(), data: Buffer.from(i.data).toString('hex'), keys: i.keys.map((k: any) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]) }));
const builders = { deposit: () => getDepositIxs({ amount: new BN(1_000_000), ...common }), withdraw: () => getWithdrawIxs({ amount: new BN(1_000_000), ...common }), redeem: () => getRedeemIxs({ shares: new BN(1_000_000), ...common }) };
describe('real SDK instructions are byte-identical with and without the cache', () => {
  for (const [name, build] of Object.entries(builders)) it(name, async () => {
    uninstallPdaCache(); const plain = digest(await build());
    expect(plain.length).toBeGreaterThanOrEqual(1); expect(plain.at(-1)!.data.length).toBeGreaterThan(16); // the lending instruction (this owner already has its token accounts, so no ATA setup)
    installPdaCache(); const cold = digest(await build()); const warm = digest(await build());
    expect(cold).toEqual(plain); expect(warm).toEqual(plain);
    expect(pdaCacheSize()).toBeGreaterThan(5);
  });
});

// Whole preparation path (real SDK -> compile -> validate -> serialize -> simulate request), with the blockhash and simulation RPC faked deterministically.
describe('prepareEarn output bytes are identical with and without the cache', () => {
  const blockhash = new PublicKey(new Uint8Array(32).fill(5)).toBase58();
  const fakeRpc = () => { const sent: any[] = []; const f = async (_u: unknown, init: any) => { const p = JSON.parse(init.body); sent.push(p);
    const result = p.method === 'getLatestBlockhash' ? { value: { blockhash, lastValidBlockHeight: 99 } } : { value: { err: null, logs: [], unitsConsumed: 1 } };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: p.id, result })); }; return { rpc: new MainnetRpc('http://x.invalid', f as any), sent }; };
  for (const mode of ['deposit', 'partial'] as const) it(mode, async () => {
    const run = async () => { const { rpc, sent } = fakeRpc(); const prep = await prepareEarn({ rpc, connection, owner: owner.toBase58(), action: mode === 'deposit' ? 'deposit' : 'withdraw', amountBase: 1_000_000n }).catch(e => ({ error: String(e.code ?? e.message) }));
      return { prep, sim: sent.filter(x => x.method === 'simulateTransaction').map(x => x.params) }; };
    uninstallPdaCache(); const before = await run(); installPdaCache(); const after1 = await run(); const after2 = await run();
    expect(after1).toEqual(before); expect(after2).toEqual(before);
  });
});
