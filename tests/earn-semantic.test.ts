import { describe, expect, it } from 'vitest';
import { Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage } from '@solana/web3.js';
import BN from 'bn.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getDepositIxs, getWithdrawIxs, getRedeemIxs } from '@jup-ag/lend/earn';
import { MAINNET } from '@tally/contracts';
import { decode, validateEarnMessage, LEND_DISCRIMINATORS, LEND_PROGRAMS, TxRejected, type EarnIntentSpec } from '@tally/engine';

// Real pinned SDK against recorded mainnet account data (read-only; nothing signed, simulated or sent).
const store: Record<string, unknown> = JSON.parse(readFileSync(new URL('./fixtures/earn-sdk-rpc.json', import.meta.url), 'utf8'));
const answer = (r: any) => { const k = JSON.stringify([r.method, r.params]); if (!(k in store)) throw new Error('fixture miss ' + r.method); return { ...(store[k] as object), id: r.id }; };
const connection = new Connection('http://replay.invalid', { commitment: 'confirmed', fetch: (async (_u: unknown, init: any) => { const b = JSON.parse(init.body); return new Response(JSON.stringify(Array.isArray(b) ? b.map(answer) : answer(b))); }) as any });
const owner = new PublicKey('CAi4Dxk66CnL2ND19yCTnHmQPusTWH9pjwb7oUYRQijo'); const asset = new PublicKey(MAINNET.usdc.mint); const fToken = MAINNET.earnUsdcFToken;
const blockhash = new PublicKey(new Uint8Array(32).fill(5)).toBase58();
const common = { asset, signer: owner, connection, market: 'main' as const, includeATASetup: true };
const msgOf = (ixs: TransactionInstruction[]) => decode(new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(), []);
const base = { owner: owner.toBase58(), asset: asset.toBase58(), fToken };
const specs = { deposit: { ...base, action: 'deposit', amountBase: 1_000_000n } as EarnIntentSpec, withdraw: { ...base, action: 'withdraw', amountBase: 1_000_000n } as EarnIntentSpec, redeem: { ...base, action: 'withdraw', amountBase: 2_000_000n, shares: 1_900_001n } as EarnIntentSpec };
const build = {
  deposit: async () => (await getDepositIxs({ amount: new BN(1_000_000), ...common })).ixs,
  withdraw: async () => (await getWithdrawIxs({ amount: new BN(1_000_000), ...common })).ixs,
  redeem: async () => (await getRedeemIxs({ shares: new BN(1_900_001), ...common })).ixs,
};
const code = (f: () => unknown) => { try { f(); return 'NO_ERROR'; } catch (e) { return e instanceof TxRejected ? e.code : 'OTHER:' + String(e); } };
const lendIdx = (ixs: TransactionInstruction[]) => ixs.findIndex(i => LEND_PROGRAMS.includes(i.programId.toBase58()));
const tamper = (ixs: TransactionInstruction[], f: (i: TransactionInstruction) => void) => { const c = ixs.map(i => new TransactionInstruction({ programId: i.programId, keys: i.keys.map(k => ({ ...k })), data: Buffer.from(i.data) })); f(c[lendIdx(c)]!); return c; };

describe('discriminators are independently re-derived', () => {
  for (const [name, hexv] of Object.entries(LEND_DISCRIMINATORS)) it(name, () => expect(createHash('sha256').update(`global:${name}`).digest().subarray(0, 8).toString('hex')).toBe(hexv));
});

describe('the real SDK output passes the semantic check', () => {
  for (const kind of ['deposit', 'withdraw', 'redeem'] as const) it(kind, async () => { const ixs = await build[kind](); expect(code(() => validateEarnMessage(msgOf(ixs), specs[kind]))).toBe('NO_ERROR'); });
});

describe('tampering is rejected', () => {
  const amountOff = (i: TransactionInstruction, v: bigint) => { const b = Buffer.from(i.data); b.writeBigUInt64LE(v, 8); i.data = b; };
  it('wrong amount (deposit, withdraw) and wrong share count (redeem)', async () => {
    const d = await build.deposit(), w = await build.withdraw(), r = await build.redeem();
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => amountOff(i, 1_000_001n))), specs.deposit))).toBe('LEND_SEMANTICS');
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => amountOff(i, 18_446_744_073_709_551_615n))), specs.deposit))).toBe('LEND_SEMANTICS');
    expect(code(() => validateEarnMessage(msgOf(tamper(w, i => amountOff(i, 999_999n))), specs.withdraw))).toBe('LEND_SEMANTICS');
    expect(code(() => validateEarnMessage(msgOf(tamper(r, i => amountOff(i, 1_900_000n))), specs.redeem))).toBe('LEND_SEMANTICS');
  });
  it('wrong instruction kind for the intent', async () => {
    const d = await build.deposit(), w = await build.withdraw(), r = await build.redeem();
    expect(code(() => validateEarnMessage(msgOf(w), specs.deposit))).toBe('LEND_KIND');
    expect(code(() => validateEarnMessage(msgOf(d), specs.withdraw))).toBe('LEND_KIND');
    expect(code(() => validateEarnMessage(msgOf(r), specs.withdraw))).toBe('LEND_KIND'); // a partial-withdraw intent may not carry a redeem
    expect(code(() => validateEarnMessage(msgOf(w), specs.redeem))).toBe('LEND_KIND');   // a full exit may not carry a plain withdraw
  });
  it('funds routed to somebody else, wrong mint, wrong token program, extra data', async () => {
    const other = Keypair.generate().publicKey; const d = await build.deposit(), w = await build.withdraw();
    expect(code(() => validateEarnMessage(msgOf(tamper(w, i => { i.keys[2]!.pubkey = other; })), specs.withdraw))).toBe('LEND_SEMANTICS');   // receiving account
    expect(code(() => validateEarnMessage(msgOf(tamper(w, i => { i.keys[1]!.pubkey = other; })), specs.withdraw))).toBe('LEND_SEMANTICS');   // share account
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => { i.keys[2]!.pubkey = other; })), specs.deposit))).toBe('LEND_SEMANTICS');    // shares minted to someone else
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => { i.keys[3]!.pubkey = other; })), specs.deposit))).toBe('LEND_SEMANTICS');    // wrong asset mint
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => { i.keys[14]!.pubkey = other; })), specs.deposit))).toBe('LEND_SEMANTICS');   // wrong token program
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => { i.data = Buffer.concat([i.data, Buffer.from([1])]); })), specs.deposit))).toBe('LEND_DATA');
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => { i.keys.pop(); })), specs.deposit))).toBe('LEND_SEMANTICS');
  });
  it('two lending instructions, or none, are refused', async () => {
    const d = await build.deposit(); const l = d[lendIdx(d)]!;
    expect(code(() => validateEarnMessage(msgOf([...d, l]), specs.deposit))).toBe('MULTIPLE_LEND_IX');
    expect(code(() => validateEarnMessage(msgOf(d.filter(i => i !== l)), specs.deposit))).toBe('NO_LEND_IX');
  });
  it('an unknown discriminator is refused (e.g. the mint instruction)', async () => {
    const d = await build.deposit();
    expect(code(() => validateEarnMessage(msgOf(tamper(d, i => { i.data = Buffer.concat([Buffer.from('3339e12fb69289a6', 'hex'), i.data.subarray(8)]); })), specs.deposit))).toBe('LEND_KIND');
  });
});
