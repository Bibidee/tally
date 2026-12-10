import { describe, it, expect } from 'vitest';
import { reconcileEarn, type FetchedTx } from '@tally/engine';
import { MAINNET } from '@tally/contracts';

const OWNER = 'Owner1111111111111111111111111111111111111'; const USDC = MAINNET.usdc.mint; const F = MAINNET.earnUsdcFToken;
const bal = (mint: string, amount: bigint, owner = OWNER) => ({ owner, mint, amount: amount.toString() });
const tx = (pre: [string, bigint][], post: [string, bigint][], over: Partial<FetchedTx> = {}): FetchedTx => ({ slot: 9, blockTime: 1, err: null, feeLamports: 5000, accountKeys: [OWNER], preBalances: [1e7], postBalances: [1e7 - 5000],
  preTokenBalances: pre.map(([m, a]) => bal(m, a)), postTokenBalances: post.map(([m, a]) => bal(m, a)), commitment: 'confirmed', ...over });
const dep = { owner: OWNER, action: 'deposit' as const, asset: USDC, fToken: F, amountBase: 1_000_000n };
const wd = { ...dep, action: 'withdraw' as const };

describe('Earn reconciliation: exact financial assertions', () => {
  it('deposit: exact USDC debit and minted shares settles; finality is carried through', () => {
    const t = tx([[USDC, 5_000_000n], [F, 0n]], [[USDC, 4_000_000n], [F, 950_000n]]);
    expect(reconcileEarn(t, dep)).toMatchObject({ state: 'confirmed', assetDelta: -1_000_000n, shareDelta: 950_000n, impliedRateMilli: 1052n });
    expect(reconcileEarn({ ...t, commitment: 'finalized' }, dep).state).toBe('finalized');
  });
  it('deposit: a different amount than reviewed is an exception (even if the sign is right)', () => {
    expect(reconcileEarn(tx([[USDC, 5_000_000n], [F, 0n]], [[USDC, 3_000_000n], [F, 1_900_000n]]), dep)).toMatchObject({ state: 'exception', reason: 'deposit_amount_mismatch' });
    expect(reconcileEarn(tx([[USDC, 5_000_000n], [F, 0n]], [[USDC, 4_000_000n], [F, 0n]]), dep)).toMatchObject({ state: 'exception', reason: 'deposit_minted_no_shares' });
  });
  it('rounding bound: an implied exchange rate outside [1.0, 2.0] is refused (mis-priced or wrong market)', () => {
    expect(reconcileEarn(tx([[USDC, 5_000_000n], [F, 0n]], [[USDC, 4_000_000n], [F, 400_000n]]), dep)).toMatchObject({ reason: 'implied_exchange_rate_out_of_bounds' });
    expect(reconcileEarn(tx([[USDC, 5_000_000n], [F, 0n]], [[USDC, 4_000_000n], [F, 1_100_000n]]), dep)).toMatchObject({ reason: 'implied_exchange_rate_out_of_bounds' }); // < 1.0
  });
  it('partial withdrawal: exact USDC received, shares burned (rounded up by the protocol)', () => {
    expect(reconcileEarn(tx([[USDC, 0n], [F, 2_000_000n]], [[USDC, 1_000_000n], [F, 1_049_000n]]), wd)).toMatchObject({ state: 'confirmed', assetDelta: 1_000_000n, shareDelta: -951_000n });
    expect(reconcileEarn(tx([[USDC, 0n], [F, 2_000_000n]], [[USDC, 999_999n], [F, 1_049_000n]]), wd)).toMatchObject({ reason: 'withdraw_amount_mismatch' });
    expect(reconcileEarn(tx([[USDC, 0n], [F, 2_000_000n]], [[USDC, 1_000_000n], [F, 2_000_000n]]), wd)).toMatchObject({ reason: 'withdraw_burned_no_shares' });
  });
  it('full redemption: exact share count burned, zero shares left, USDC received', () => {
    const full = { ...wd, amountBase: 2_100_000n, shares: 2_000_000n };
    expect(reconcileEarn(tx([[USDC, 0n], [F, 2_000_000n]], [[USDC, 2_100_000n], [F, 0n]]), full)).toMatchObject({ state: 'confirmed', shareDelta: -2_000_000n, postShares: 0n });
    expect(reconcileEarn(tx([[USDC, 0n], [F, 2_500_000n]], [[USDC, 2_100_000n], [F, 0n]]), full)).toMatchObject({ reason: 'redeem_share_count_mismatch' }); // burned 2.5M, reviewed 2.0M
    expect(reconcileEarn(tx([[USDC, 0n], [F, 2_000_000n]], [[USDC, 0n], [F, 0n]]), full)).toMatchObject({ reason: 'redeem_paid_no_assets' });
  });
  it('full redemption that burns the reviewed count but leaves shares behind is refused', () => {
    const full = { ...wd, amountBase: 1_000_000n, shares: 1_000_000n };
    expect(reconcileEarn(tx([[USDC, 0n], [F, 1_500_000n]], [[USDC, 1_050_000n], [F, 500_000n]]), full)).toMatchObject({ reason: 'redeem_left_shares_behind' });
  });
  it('any other balance change for the owner is an exception', () => {
    const other = 'So11111111111111111111111111111111111111112';
    expect(reconcileEarn(tx([[USDC, 5_000_000n], [F, 0n], [other, 10n]], [[USDC, 4_000_000n], [F, 950_000n], [other, 0n]]), dep)).toMatchObject({ reason: 'unexpected_balance_change_in_other_mint' });
  });
  it('a failed transaction and a missing transaction are not settlements', () => {
    expect(reconcileEarn(tx([], [], { err: { InstructionError: [0, 'x'] } }), dep).state).toBe('failed'); expect(reconcileEarn(null, dep).state).toBe('pending');
  });
  it('another account\'s balances never count', () => {
    const t = tx([[USDC, 5_000_000n], [F, 0n]], [[USDC, 4_000_000n], [F, 950_000n]]); t.postTokenBalances.push(bal(USDC, 99_000_000n, 'Someone'));
    expect(reconcileEarn(t, dep).state).toBe('confirmed');
  });
});
