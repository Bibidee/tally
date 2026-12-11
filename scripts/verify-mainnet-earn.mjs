// Independent verification of a mainnet Earn (Jupiter Lend) deposit or withdrawal by signature. Read-only; nothing is signed or sent.
// Usage: SIG=<sig> KIND=earn_deposit|earn_withdraw HELIUS_API_KEY=... NODE_USE_ENV_PROXY=1 node scripts/verify-mainnet-earn.mjs
import { VersionedTransaction } from '@solana/web3.js';
const SIG = process.env.SIG; const KEY = process.env.HELIUS_API_KEY; if (!SIG || !KEY) { console.error('SIG and HELIUS_API_KEY required'); process.exit(2); }
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; const LIGHTHOUSE = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'; const LEND = 'jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9';
const rpc = async (method, params) => { const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(KEY)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result; };
const [tx, st] = await Promise.all([rpc('getTransaction', [SIG, { encoding: 'base64', maxSupportedTransactionVersion: 0, commitment: 'finalized' }]), rpc('getSignatureStatuses', [[SIG], { searchTransactionHistory: true }])]);
if (!tx) { console.log(JSON.stringify({ verified: false, reason: 'not found at finalized commitment' })); process.exit(1); }
const m = VersionedTransaction.deserialize(Buffer.from(tx.transaction[0], 'base64')).message;
const lk = tx.meta.loadedAddresses ?? { writable: [], readonly: [] };
const keys = [...m.staticAccountKeys.map(k => k.toBase58()), ...lk.writable, ...lk.readonly];
const ixs = m.compiledInstructions.map(i => ({ program: keys[i.programIdIndex], disc: i.data[0], dataLen: i.data.length, accounts: i.accountKeyIndexes.length }));
const sum = (arr) => { const o = {}; for (const b of arr ?? []) { const k = `${b.mint}|${b.owner}`; o[k] = { mint: b.mint, owner: b.owner, decimals: b.uiTokenAmount.decimals, amount: (o[k]?.amount ?? 0n) + BigInt(b.uiTokenAmount.amount) }; } return o; };
const pre = sum(tx.meta.preTokenBalances), post = sum(tx.meta.postTokenBalances);
const deltas = []; for (const k of new Set([...Object.keys(pre), ...Object.keys(post)])) { const d = (post[k]?.amount ?? 0n) - (pre[k]?.amount ?? 0n); if (d !== 0n) { const ref = post[k] ?? pre[k]; deltas.push({ mint: ref.mint, owner: ref.owner, decimals: ref.decimals, deltaBase: d.toString() }); } }
const payer = keys[0];
const out = {
  kind: 'mainnet-earn-verification', actionKind: process.env.KIND ?? null, signature: SIG, verifiedAt: new Date().toISOString(),
  source: "Helius getTransaction at finalized commitment (independent of TALLY's database)",
  slot: tx.slot, blockTime: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null, confirmationStatus: st.value?.[0]?.confirmationStatus ?? null, err: tx.meta.err,
  feeLamports: String(tx.meta.fee), computeUnitsConsumed: tx.meta.computeUnitsConsumed ?? null, payer,
  payerUsdcDeltaBase: deltas.find(d => d.mint === USDC && d.owner === payer)?.deltaBase ?? '0',
  payerShareDeltas: deltas.filter(d => d.owner === payer && d.mint !== USDC).map(d => ({ mint: d.mint, deltaBase: d.deltaBase, decimals: d.decimals })),
  payerPostBalancesBase: Object.values(post).filter(b => b.owner === payer).map(b => ({ mint: b.mint, amountBase: b.amount.toString() })),
  allTokenDeltas: deltas, lendProgramInvoked: ixs.some(i => i.program === LEND) || keys.includes(LEND),
  instructionPrograms: ixs.map(i => i.program), swapPresent: ixs.some(i => i.program === 'JUP6LkbZbjS1jKKw8UXoRqFd6sERbvMnP9xrAV5tRDEv'),
  walletGuardInstructions: ixs.filter(i => i.program === LIGHTHOUSE).map(i => ({ discriminator: i.disc, dataLen: i.dataLen, accountCount: i.accounts })), instructionCount: ixs.length,
};
console.log(JSON.stringify(out, null, 2));
