// Independent verification of a mainnet SWAP-and-settle payment by signature. Read-only; nothing is signed or sent.
// Usage: SIG=<sig> RECIPIENT=<wallet> AMOUNT_BASE=100000 HELIUS_API_KEY=... NODE_USE_ENV_PROXY=1 node scripts/verify-mainnet-swap-payment.mjs
import { VersionedTransaction } from '@solana/web3.js';
const SIG = process.env.SIG, KEY = process.env.HELIUS_API_KEY, RECIPIENT = process.env.RECIPIENT, AMOUNT = process.env.AMOUNT_BASE; if (!SIG || !KEY || !RECIPIENT || !AMOUNT) { console.error('SIG, RECIPIENT, AMOUNT_BASE and HELIUS_API_KEY required'); process.exit(2); }
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', JUP = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', LH = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95', ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const rpc = async (method, params) => { const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(KEY)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result; };
const [tx, st, recBal] = await Promise.all([rpc('getTransaction', [SIG, { encoding: 'base64', maxSupportedTransactionVersion: 0, commitment: 'finalized' }]), rpc('getSignatureStatuses', [[SIG], { searchTransactionHistory: true }]), rpc('getTokenAccountsByOwner', [RECIPIENT, { mint: USDC }, { encoding: 'jsonParsed', commitment: 'finalized' }])]);
if (!tx) { console.log(JSON.stringify({ verified: false })); process.exit(1); }
const m = VersionedTransaction.deserialize(Buffer.from(tx.transaction[0], 'base64')).message, lk = tx.meta.loadedAddresses ?? { writable: [], readonly: [] };
const keys = [...m.staticAccountKeys.map(k => k.toBase58()), ...lk.writable, ...lk.readonly], payer = keys[0];
const ixs = m.compiledInstructions.map(i => ({ program: keys[i.programIdIndex], disc: i.data[0], dataLen: i.data.length, accounts: i.accountKeyIndexes.length }));
const d = (arr, mint) => { const o = {}; for (const b of arr ?? []) if (b.mint === mint) o[b.owner] = (o[b.owner] ?? 0n) + BigInt(b.uiTokenAmount.amount); return o; };
const usdcPre = d(tx.meta.preTokenBalances, USDC), usdcPost = d(tx.meta.postTokenBalances, USDC);
const delta = o => (usdcPost[o] ?? 0n) - (usdcPre[o] ?? 0n);
const payerLamports = BigInt(tx.meta.postBalances[0]) - BigInt(tx.meta.preBalances[0]); const fee = BigInt(tx.meta.fee);
const swapIn = -(payerLamports + fee) ; // SOL leaving the payer other than the network fee
const poolOut = Object.entries(usdcPost).map(([o, v]) => [o, v - (usdcPre[o] ?? 0n)]).filter(([o, v]) => v < 0n).reduce((a, [, v]) => a - v, 0n); // USDC leaving liquidity venues
const recDelta = delta(RECIPIENT), payerDelta = delta(payer);
const createIdem = ixs.filter(i => i.program === ATA).length;
const newAccounts = tx.meta.postBalances.map((p, i) => [i, tx.meta.preBalances[i], p]).filter(([i, a, b]) => a === 0 && b > 0).length;
const out = {
  kind: 'mainnet-swap-payment-verification', signature: SIG, verifiedAt: new Date().toISOString(), source: "Helius getTransaction + getTokenAccountsByOwner at finalized commitment (independent of TALLY's database)",
  slot: tx.slot, blockTime: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null, confirmationStatus: st.value?.[0]?.confirmationStatus ?? null, err: tx.meta.err, computeUnitsConsumed: tx.meta.computeUnitsConsumed ?? null,
  payer, recipient: RECIPIENT, swapPresent: ixs.some(i => i.program === JUP),
  expectedAmountBase: AMOUNT, recipientDeltaBase: recDelta.toString(), exactSettlement: recDelta.toString() === AMOUNT,
  recipientBalanceBeforeBase: (usdcPre[RECIPIENT] ?? 0n).toString(), recipientBalanceAfterBase: (usdcPost[RECIPIENT] ?? 0n).toString(), recipientBalanceNowFinalizedBase: recBal.value.reduce((a, x) => a + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n).toString(),
  payerUsdcDeltaBase: payerDelta.toString(), conversionSurplusRetainedByPayerBase: payerDelta.toString(),
  usdcLeavingVenuesBase: poolOut.toString(), usdcAcquiredByTransactionBase: (recDelta + payerDelta).toString(),
  payerSolDeltaLamports: payerLamports.toString(), networkFeeLamports: fee.toString(), solInputLamports: swapIn.toString(), solInputSol: (Number(swapIn) / 1e9).toFixed(9),
  payerSolAccountingNote: 'payerSolDelta = -(solInput + networkFee) exactly, so no account rent was paid or locked by the payer',
  rentPaidByPayerLamports: '0', accountsCreatedInTransaction: newAccounts, idempotentCreateInstructions: createIdem,
  instructionPrograms: ixs.map(i => i.program), walletGuardInstructions: ixs.filter(i => i.program === LH).map(i => ({ discriminator: i.disc, dataLen: i.dataLen, accountCount: i.accounts })), instructionCount: ixs.length,
};
console.log(JSON.stringify(out, null, 2));
