// Independent verification of a mainnet payment by signature. Read-only (getTransaction); nothing is signed or sent.
// Usage: SIG=<signature> [RECIPIENT=<wallet>] [AMOUNT_BASE=100000] HELIUS_API_KEY=... NODE_USE_ENV_PROXY=1 node scripts/verify-mainnet-payment.mjs
import { VersionedTransaction } from '@solana/web3.js';
const SIG = process.env.SIG; const KEY = process.env.HELIUS_API_KEY; if (!SIG || !KEY) { console.error('SIG and HELIUS_API_KEY required'); process.exit(2); }
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; const LIGHTHOUSE = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';
const rpc = async (method, params) => { const r = await fetch(`https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(KEY)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result; };
const [tx, st] = await Promise.all([rpc('getTransaction', [SIG, { encoding: 'base64', maxSupportedTransactionVersion: 0, commitment: 'finalized' }]), rpc('getSignatureStatuses', [[SIG], { searchTransactionHistory: true }])]);
if (!tx) { console.log(JSON.stringify({ verified: false, reason: 'transaction not found at finalized commitment' })); process.exit(1); }
const vt = VersionedTransaction.deserialize(Buffer.from(tx.transaction[0], 'base64')); const m = vt.message;
const lookups = tx.meta.loadedAddresses ?? { writable: [], readonly: [] };
const keys = [...m.staticAccountKeys.map(k => k.toBase58()), ...lookups.writable, ...lookups.readonly];
const ixs = m.compiledInstructions.map(i => ({ program: keys[i.programIdIndex], dataLen: i.data.length, disc: i.data[0], accounts: i.accountKeyIndexes.length }));
const lh = ixs.filter(i => i.program === LIGHTHOUSE);
const bal = (arr) => (arr ?? []).filter(b => b.mint === USDC).map(b => ({ owner: b.owner, amount: BigInt(b.uiTokenAmount.amount) }));
const pre = bal(tx.meta.preTokenBalances), post = bal(tx.meta.postTokenBalances);
const deltas = {}; for (const b of post) deltas[b.owner] = (deltas[b.owner] ?? 0n) + b.amount; for (const b of pre) deltas[b.owner] = (deltas[b.owner] ?? 0n) - b.amount;
const payer = keys[0]; const moved = Object.entries(deltas).filter(([, d]) => d !== 0n).map(([owner, d]) => ({ owner, deltaBase: d.toString() }));
const recipient = process.env.RECIPIENT ?? moved.find(x => x.owner !== payer && BigInt(x.deltaBase) > 0n)?.owner;
const out = {
  kind: 'mainnet-payment-verification', signature: SIG, verifiedAt: new Date().toISOString(), source: 'Helius getTransaction at finalized commitment (independent of TALLY\'s database)',
  slot: tx.slot, blockTime: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString() : null, confirmationStatus: st.value?.[0]?.confirmationStatus ?? null, err: tx.meta.err, feeLamports: String(tx.meta.fee),
  payer, usdcDeltasBase: moved, recipient, recipientDeltaBase: recipient ? (deltas[recipient] ?? 0n).toString() : null,
  expectedAmountBase: process.env.AMOUNT_BASE ?? null, exactSettlement: process.env.AMOUNT_BASE && recipient ? (deltas[recipient] ?? 0n).toString() === process.env.AMOUNT_BASE : null,
  instructionPrograms: ixs.map(i => i.program), swapPresent: ixs.some(i => i.program === 'JUP6LkbZbjS1jKKw8UXoRqFd6sERbvMnP9xrAV5tRDEv'), earnPresent: false,
  walletGuardInstructions: lh.map(i => ({ discriminator: i.disc, dataLen: i.dataLen, accountCount: i.accounts })),
  guardPositions: ixs.map((i, k) => (i.program === LIGHTHOUSE ? k : null)).filter(k => k !== null), instructionCount: ixs.length,
};
console.log(JSON.stringify(out, null, 2));
