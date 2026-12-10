import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddressLookupTableAccount, Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, type VersionedMessage } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { MAINNET } from '@tally/contracts';
import { decode, validateEarnMessage, LEND_PROGRAMS, type EarnIntentSpec } from '@tally/engine';
import { lendIx } from './helpers/lend';
import { MainnetRpc } from '../packages/adapters/src/helius';
import { prepareEarn } from '../packages/adapters/src/earn';
import { getDepositIxs, getWithdrawIxs, getRedeemIxs, getUserLendingPositionByAsset } from '@jup-ag/lend/earn';

// Real web3 message compiler, validator and RPC encoding. Only external SDK/RPC I/O is mocked.
vi.mock('@jup-ag/lend/earn', () => ({
  getDepositIxs: vi.fn(), getWithdrawIxs: vi.fn(), getRedeemIxs: vi.fn(),
  getLendingTokenDetails: vi.fn(), getUserLendingPositionByAsset: vi.fn(),
}));
const owner = Keypair.fromSeed(new Uint8Array(32).fill(7)).publicKey;
const asset = new PublicKey(MAINNET.usdc.mint);
const fToken = new PublicKey(MAINNET.earnUsdcFToken);
const blockhash = new PublicKey(new Uint8Array(32).fill(5)).toBase58();
const connection = new Connection('http://127.0.0.1:8899', 'confirmed');
const ownerString = owner.toBase58();
const spec: EarnIntentSpec = { owner: ownerString, action: 'deposit', asset: asset.toBase58(), fToken: fToken.toBase58(), amountBase: 1_000_000n };

// Synthetic instruction bytes, not a claim of real protocol execution. The structural
// validator is real. Existing live/fork tests must still verify actual SDK instructions.
function fixture(kind: 'deposit' | 'withdraw' | 'redeem' = 'deposit', arg = kind === 'redeem' ? 1_900_001n : 1_000_000n) {
  const ata = getAssociatedTokenAddressSync(fToken, owner);
  return [createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, fToken), lendIx(kind, { owner, arg })];
}
function mockRpc(err: unknown = null) {
  const calls: any[] = [];
  const f = vi.fn(async (_url: unknown, init: any) => {
    const payload = JSON.parse(init.body); calls.push(payload);
    const result = payload.method === 'getLatestBlockhash' ? { value: { blockhash, lastValidBlockHeight: 1234 } }
      : payload.method === 'simulateTransaction' ? { value: { err, logs: [], unitsConsumed: 12345 } }
      : (() => { throw new Error(`Unexpected RPC method: ${payload.method}`); })();
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }));
  });
  return { rpc: new MainnetRpc('http://127.0.0.1:8899', f as unknown as typeof fetch), calls };
}
const params = { connection, owner: ownerString, amountBase: 1_000_000n };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getDepositIxs).mockResolvedValue({ ixs: fixture('deposit') } as any);
  vi.mocked(getWithdrawIxs).mockResolvedValue({ ixs: fixture('withdraw') } as any);
  vi.mocked(getRedeemIxs).mockResolvedValue({ ixs: fixture('redeem') } as any);
  vi.mocked(getUserLendingPositionByAsset).mockResolvedValue({ lendingTokenShares: '1900001', underlyingAssets: '2000000', underlyingBalance: '2000000' } as any);
});
afterEach(() => vi.restoreAllMocks());

describe('Earn preparation serialization and safety', () => {
  it.each(['deposit', 'partial', 'full'] as const)('simulates the exact returned bytes once: %s', async mode => {
    const { rpc, calls } = mockRpc();
    const serialize = vi.spyOn(VersionedTransaction.prototype, 'serialize');
    const prep = await prepareEarn({ ...params, rpc, action: mode === 'deposit' ? 'deposit' : 'withdraw', full: mode === 'full' });
    expect(serialize).toHaveBeenCalledTimes(1);
    expect(calls.map(c => c.method)).toEqual(['getLatestBlockhash', 'simulateTransaction']);
    expect(calls[1].params).toEqual([prep.unsignedTxB64, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: [ownerString] } }]);
    const tx = VersionedTransaction.deserialize(Buffer.from(prep.unsignedTxB64, 'base64'));
    expect(Buffer.from(tx.message.serialize()).toString('base64')).toBe(prep.messageB64);
    expect(tx.signatures).toHaveLength(1);
    expect(tx.signatures[0]!.every(n => n === 0)).toBe(true);
    expect(prep.blockhash).toBe(blockhash);
    expect(prep.lastValidBlockHeight).toBe(1234);
    expect(prep.simulation).toEqual({ ok: true, err: null, unitsConsumed: 12345 });
    expect(prep.lendInstructions).toBe(1);
    const builder = mode === 'deposit' ? getDepositIxs : mode === 'partial' ? getWithdrawIxs : getRedeemIxs;
    expect(builder).toHaveBeenCalledTimes(1);
    const args: any = vi.mocked(builder).mock.calls[0]![0];
    expect(args.includeATASetup).toBe(true);
    expect(args.asset.equals(asset)).toBe(true);
    expect(args.signer.equals(owner)).toBe(true);
    expect(args.market).toBe('main');
    if (mode === 'full') {
      expect(args.shares.toString()).toBe('1900001');
      expect(prep.spec.amountBase).toBe(2_000_000n);
    } else expect(args.amount.toString()).toBe('1000000');
    expect(getUserLendingPositionByAsset).toHaveBeenCalledTimes(mode === 'deposit' ? 0 : 1);
  });
  it('does not build or simulate zero/over-limit amounts or withdrawals without enough assets', async () => {
    const { rpc, calls } = mockRpc();
    await expect(prepareEarn({ ...params, rpc, action: 'deposit', amountBase: 0n })).rejects.toThrow();
    await expect(prepareEarn({ ...params, rpc, action: 'deposit', amountBase: 1n << 64n })).rejects.toThrow();
    await expect(prepareEarn({ ...params, rpc, action: 'withdraw', amountBase: 2_000_001n })).rejects.toMatchObject({ code: 'OVER_WITHDRAW' });
    vi.mocked(getUserLendingPositionByAsset).mockResolvedValue({ lendingTokenShares: '0', underlyingAssets: '0', underlyingBalance: '0' } as any);
    await expect(prepareEarn({ ...params, rpc, action: 'withdraw', full: true })).rejects.toMatchObject({ code: 'NO_POSITION' });
    expect(calls).toEqual([]);
    expect(getDepositIxs).not.toHaveBeenCalled(); expect(getWithdrawIxs).not.toHaveBeenCalled(); expect(getRedeemIxs).not.toHaveBeenCalled();
  });
  it('rejects an unreviewed program before simulation', async () => {
    const { rpc, calls } = mockRpc();
    vi.mocked(getDepositIxs).mockResolvedValue({ ixs: [...fixture(), new TransactionInstruction({ programId: new PublicKey(MAINNET.programs.system), keys: [], data: Buffer.alloc(0) })] } as any);
    await expect(prepareEarn({ ...params, rpc, action: 'deposit' })).rejects.toMatchObject({ code: 'PROGRAM_NOT_ALLOWED' });
    expect(calls.map(c => c.method)).toEqual(['getLatestBlockhash']);
  });
  it('re-simulates the identical bytes only on BlockhashNotFound, then succeeds', async () => {
    const seen: any[] = []; let n = 0;
    const f = vi.fn(async (_u: unknown, init: any) => { const p = JSON.parse(init.body); seen.push(p);
      const result = p.method === 'getLatestBlockhash' ? { value: { blockhash, lastValidBlockHeight: 1234 } } : { value: { err: ++n <= 2 ? 'BlockhashNotFound' : null, logs: [], unitsConsumed: 1 } };
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: p.id, result })); });
    const rpc = new MainnetRpc('http://127.0.0.1:8899', f as unknown as typeof fetch);
    const slept: number[] = []; const b64 = Buffer.from('x').toString('base64');
    const res = await rpc.simulateSerializedRetrying(b64, [ownerString], { sleep: async ms => { slept.push(ms); } });
    expect(res.value.err).toBeNull(); expect(seen).toHaveLength(3); expect(slept).toEqual([400, 400]);
    expect(new Set(seen.map(p => JSON.stringify(p.params))).size).toBe(1); // identical bytes and parameters every time
    expect(seen[0].params[1]).toMatchObject({ sigVerify: false, replaceRecentBlockhash: false, commitment: 'confirmed' });
  });
  it('gives up after three tries on persistent BlockhashNotFound, and never retries any other error', async () => {
    const run = async (err: unknown) => { let n = 0; const f = async (_u: unknown, init: any) => { n++; const p = JSON.parse(init.body); return new Response(JSON.stringify({ jsonrpc: '2.0', id: p.id, result: { value: { err, logs: [] } } })); };
      const rpc = new MainnetRpc('http://127.0.0.1:8899', f as unknown as typeof fetch); const r = await rpc.simulateSerializedRetrying('eA==', [ownerString], { sleep: async () => {} }); return { n, err: r.value.err }; };
    expect(await run('BlockhashNotFound')).toEqual({ n: 3, err: 'BlockhashNotFound' });
    expect(await run({ InstructionError: [1, { Custom: 1 }] })).toEqual({ n: 1, err: { InstructionError: [1, { Custom: 1 }] } });
    expect(await run('AccountNotFound')).toEqual({ n: 1, err: 'AccountNotFound' });
    expect(await run(null)).toEqual({ n: 1, err: null });
  });
  it('preserves simulation failure and the legacy RPC wrapper', async () => {
    const err = { InstructionError: [1, { Custom: 1 }] };
    const { rpc, calls } = mockRpc(err);
    const prep = await prepareEarn({ ...params, rpc, action: 'deposit' });
    expect(prep.simulation.ok).toBe(false);
    expect(prep.simulation.err).toEqual(err);
    await rpc.simulate(VersionedTransaction.deserialize(Buffer.from(prep.unsignedTxB64, 'base64')), [ownerString]);
    expect(calls[1].params).toEqual(calls[2].params);
  });
});

function originalDecode(msg: VersionedMessage, tables: AddressLookupTableAccount[]) {
  const needed = msg.addressTableLookups.map(l => l.accountKey.toBase58());
  const tm = TransactionMessage.decompile(msg, { addressLookupTableAccounts: tables });
  return { feePayer: tm.payerKey.toBase58(), blockhash: tm.recentBlockhash,
    requiredSigners: msg.staticAccountKeys.slice(0, msg.header.numRequiredSignatures).map(k => k.toBase58()), lookupTables: needed,
    ixs: tm.instructions.map(i => ({ programId: i.programId.toBase58(), data: i.data, keys: i.keys.map(k => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })) })) };
}
describe('request-local decoder memoization', () => {
  it.each([false, true])('matches previous decoder, with lookup table=%s', useTable => {
    const instructions = fixture();
    const table = new AddressLookupTableAccount({ key: new PublicKey(new Uint8Array(32).fill(9)), state: {
      deactivationSlot: (1n << 64n) - 1n, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [fToken, getAssociatedTokenAddressSync(fToken, owner)] } });
    const tables = useTable ? [table] : [];
    const msg = new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions }).compileToV0Message(tables);
    expect(msg.addressTableLookups).toHaveLength(useTable ? 1 : 0);
    expect(decode(msg, tables)).toEqual(originalDecode(msg, tables));
    expect(validateEarnMessage(decode(msg, tables), spec).ok).toBe(true);
    if (useTable) expect(() => decode(msg, [])).toThrow(/LOOKUP_TABLE_UNRESOLVED/);
    const other = Keypair.fromSeed(new Uint8Array(32).fill(8)).publicKey;
    const otherMsg = new TransactionMessage({ payerKey: other, recentBlockhash: blockhash, instructions: [] }).compileToV0Message();
    expect(decode(otherMsg, []).feePayer).toBe(other.toBase58());
    expect(decode(msg, tables)).toEqual(originalDecode(msg, tables));
  });
  it('retains the reviewed owner and ATA checks', () => {
    const msg = new TransactionMessage({ payerKey: owner, recentBlockhash: blockhash, instructions: fixture() }).compileToV0Message();
    const decoded = decode(msg, []);
    expect(() => validateEarnMessage(decoded, { ...spec, owner: asset.toBase58() })).toThrow(/FEE_PAYER/);
    const changed = decode(msg, []); changed.ixs[0]!.keys[1]!.pubkey = asset.toBase58();
    expect(() => validateEarnMessage(changed, spec)).toThrow(/ATA_TARGET/);
  });
});
