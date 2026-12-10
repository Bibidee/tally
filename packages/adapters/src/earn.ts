import { Connection, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import BN from 'bn.js';
import { getDepositIxs, getWithdrawIxs, getRedeemIxs, getLendingTokenDetails, getUserLendingPositionByAsset } from '@jup-ag/lend/earn';
import { MAINNET } from '@tally/contracts';
import { decode, validateEarnMessage, TxRejected, assertU64, type EarnIntentSpec } from '@tally/engine';
import { MainnetRpc } from './helius';
import { installPdaCache } from './pda-cache';
import type { JupiterClient } from './jupiter';

// Memoizes pure program-address derivation only (see pda-cache.ts); never balances, positions, blockhashes or decisions.
installPdaCache();

export interface EarnMarket {
  asset: string; fToken: string; symbol: 'USDC';
  /** Rates are reported by Jupiter in basis points (305 = 3.05%). Variable; never guaranteed. */
  supplyRateBps: number | null; rewardsRateBps: number | null; totalRateBps: number | null;
  totalAssetsBase: string; exchangeRateRaw: string;       // convertToAssets, 1e6-scaled
  withdrawableBase: string | null;                        // current protocol-level withdrawable liquidity (USDC base units)
  onChainVerified: boolean;                               // SDK on-chain details agree with the API
  fetchedAt: string; source: 'jupiter-lend-api+sdk'; note: string;
}
export interface EarnPosition { shares: string; underlyingAssets: string; underlyingBalance: string; fetchedAt: string }

const EARN_NOTE = 'Rates are variable and are not guaranteed; withdrawal availability depends on protocol liquidity. Shares are raw units, not fiat. Not insured savings; stablecoin, smart-contract and borrower risks apply.';

/** USDC market: Jupiter Earn API for rate/liquidity, cross-checked against on-chain SDK details (one market only to respect Workers subrequest limits). */
export async function readUsdcMarket(connection: Connection, jup?: JupiterClient): Promise<EarnMarket> {
  const sdk: any = await getLendingTokenDetails({ lendingToken: new PublicKey(MAINNET.earnUsdcFToken), connection, market: 'main' });
  if (sdk.address.toBase58() !== MAINNET.earnUsdcFToken) throw new Error('fToken mismatch against verified configuration');
  if (sdk.asset.toBase58() !== MAINNET.usdc.mint) throw new Error(`Earn market asset ${sdk.asset.toBase58()} is not mainnet USDC`);
  let api: any = null;
  if (jup) {
    try { api = (await jup.getJson<any[]>('https://api.jup.ag/lend/v1/earn/tokens', 'Jupiter Earn tokens')).find(t => t.address === MAINNET.earnUsdcFToken && t.assetAddress === MAINNET.usdc.mint) ?? null; }
    catch { /* degrade: on-chain SDK values still present; withdrawable becomes unknown rather than zero */ }
  }
  const n = (v: unknown) => (v === undefined || v === null || v === '' ? null : Number(v));
  const supply = n(api?.supplyRate ?? sdk.supplyRate?.toString()); const rewards = n(api?.rewardsRate ?? sdk.rewardsRate?.toString());
  const verified = !api || (String(api.convertToAssets) === sdk.convertToAssets.toString() || Math.abs(Number(api.convertToAssets) - Number(sdk.convertToAssets.toString())) <= 5);
  return { asset: MAINNET.usdc.mint, fToken: sdk.address.toBase58(), symbol: 'USDC', supplyRateBps: supply, rewardsRateBps: rewards, totalRateBps: n(api?.totalRate) ?? (supply !== null && rewards !== null ? supply + rewards : null),
    totalAssetsBase: sdk.totalAssets.toString(), exchangeRateRaw: sdk.convertToAssets.toString(), withdrawableBase: api?.liquiditySupplyData?.withdrawable ?? null, onChainVerified: verified,
    fetchedAt: new Date().toISOString(), source: 'jupiter-lend-api+sdk', note: EARN_NOTE };
}

export async function readPosition(connection: Connection, owner: string): Promise<EarnPosition> {
  const p: any = await getUserLendingPositionByAsset({ user: new PublicKey(owner), asset: new PublicKey(MAINNET.usdc.mint), connection, market: 'main' });
  return { shares: p.lendingTokenShares.toString(), underlyingAssets: p.underlyingAssets.toString(), underlyingBalance: p.underlyingBalance.toString(), fetchedAt: new Date().toISOString() };
}

export interface PreparedEarn { spec: EarnIntentSpec; messageB64: string; unsignedTxB64: string; blockhash: string; lastValidBlockHeight: number; simulation: { ok: boolean; err: unknown; unitsConsumed?: number }; lendInstructions: number }

export async function prepareEarn(a: { rpc: MainnetRpc; connection: Connection; owner: string; action: 'deposit' | 'withdraw'; amountBase: bigint; full?: boolean }): Promise<PreparedEarn> {
  assertU64(a.amountBase); if (a.amountBase <= 0n) throw new TxRejected('AMOUNT', 'amount must be positive');
  const owner = new PublicKey(a.owner); const asset = new PublicKey(MAINNET.usdc.mint);
  let amount = a.amountBase; let sharesToRedeem: bigint | null = null;
  if (a.action === 'withdraw') {
    const pos = await readPosition(a.connection, a.owner); const redeemable = BigInt(pos.underlyingAssets);
    if (redeemable === 0n) throw new TxRejected('NO_POSITION', 'there is no Earn position to withdraw');
    // A full exit must burn ALL shares. Withdrawing the rounded-down asset amount can require more shares than are held
    // (found by the Surfpool fork test: Custom:1 insufficient shares), so full exits redeem shares instead.
    if (a.full) { amount = redeemable; sharesToRedeem = BigInt(pos.shares); } else if (amount > redeemable) throw new TxRejected('OVER_WITHDRAW', `requested ${amount} exceeds redeemable ${redeemable}`);
  }
  const common = { asset, signer: owner, connection: a.connection, market: 'main' as const, includeATASetup: true };
  const built = a.action === 'deposit' ? await getDepositIxs({ amount: new BN(amount.toString()), ...common })
    : sharesToRedeem !== null ? await getRedeemIxs({ shares: new BN(sharesToRedeem.toString()), ...common })
    : await getWithdrawIxs({ amount: new BN(amount.toString()), ...common });
  const bh = await a.rpc.latestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: owner, recentBlockhash: bh.blockhash, instructions: built.ixs }).compileToV0Message();
  const spec: EarnIntentSpec = { owner: a.owner, action: a.action, asset: MAINNET.usdc.mint, fToken: MAINNET.earnUsdcFToken, amountBase: amount, ...(sharesToRedeem !== null ? { shares: sharesToRedeem } : {}) };
  const rep = validateEarnMessage(decode(msg, []), spec);
  const tx = new VersionedTransaction(msg);
  // Serialize exactly once; the RPC and wallet receive the same unsigned bytes.
  const unsignedTxB64 = Buffer.from(tx.serialize()).toString('base64');
  const sim = await a.rpc.simulateSerializedRetrying(unsignedTxB64, [a.owner]);
  return { spec, messageB64: Buffer.from(msg.serialize()).toString('base64'), unsignedTxB64, blockhash: bh.blockhash,
    lastValidBlockHeight: bh.lastValidBlockHeight, simulation: { ok: !sim.value.err, err: sim.value.err, unitsConsumed: sim.value.unitsConsumed }, lendInstructions: rep.lendInstructions };
}
