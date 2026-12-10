// Reproducible local measurement of CPU and subrequests for: submission validation, scheduled reconciliation, affordability and
// multi-wallet planning. NOTHING IS SIGNED BY A FUNDED KEY OR BROADCAST. Submission and reconciliation run against a local fake RPC
// (no real transaction exists to submit); affordability and planning call the real read-only providers (needs the provider keys).
// CPU is Node process CPU (user+system) per operation, a PROXY for Worker CPU (see docs/CPU.md): same JS, different runtime.
//   set -a; . secrets.env; set +a; NODE_USE_ENV_PROXY=1 npx tsx scripts/measure-ops.ts > evidence/ops-measurement.json
import { createServer } from 'node:http';
import { Keypair, PublicKey, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { createTransferCheckedInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import bs58 from 'bs58';
import { MAINNET } from '@tally/contracts';
import { ed25519 } from '@noble/curves/ed25519';
import { createHarness } from '../apps/api/dev/harness';
import { reconcileOpenWork } from '../apps/api/src/reconcile';
import { affordabilityFor } from '../apps/api/src/affordability';
import { services } from '../apps/api/src/lib';

const USDC = new PublicKey(MAINNET.usdc.mint); const BH = '11111111111111111111111111111111'; const REQ = 1_000_000n; const LV = 1_000;
const counts: Record<string, number> = {}; const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => { const u = new URL(typeof input === 'string' ? input : input.url ?? String(input)); let k = u.host;
  if (u.hostname === '127.0.0.1') { try { k = `local-rpc:${JSON.parse(init?.body ?? '{}').method}`; } catch { k = 'local-rpc'; } }
  counts[k] = (counts[k] ?? 0) + 1; return realFetch(input, init); }) as typeof fetch;
const snap = () => ({ ...counts }); const diff = (a: Record<string, number>) => { const o: Record<string, number> = {}; for (const [k, v] of Object.entries(counts)) if (v - (a[k] ?? 0)) o[k] = v - (a[k] ?? 0); return o; };
const cpu = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };
async function timed<T>(f: () => Promise<T>) { const c0 = cpu(), w0 = performance.now(), s = snap(); await f(); return { cpuMs: +(cpu() - c0).toFixed(2), wallMs: +(performance.now() - w0).toFixed(1), subrequests: diff(s) }; }
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!; const max = (xs: number[]) => Math.max(...xs);
const summarize = (rs: { cpuMs: number; wallMs: number; subrequests: Record<string, number> }[]) => ({ runs: rs.length, firstCpuMs: rs[0]!.cpuMs, warmCpuMsMedian: med(rs.slice(1).map(r => r.cpuMs)), warmCpuMsMax: max(rs.slice(1).map(r => r.cpuMs)), wallMsMedian: med(rs.map(r => r.wallMs)),
  subrequestsPerRun: rs[1]!.subrequests, subrequestsTotalPerRun: Object.values(rs[1]!.subrequests).reduce((a, b) => a + b, 0) });

const node = { statuses: new Map<string, any>(), txs: new Map<string, any>() };
const server = createServer(async (rq, rs) => { const ch: Buffer[] = []; for await (const c of rq) ch.push(c as Buffer); const j = JSON.parse(Buffer.concat(ch).toString()); const reply = (result: unknown) => { rs.setHeader('content-type', 'application/json'); rs.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, result })); };
  switch (j.method) { case 'getBlockHeight': return reply(100); case 'getMultipleAccounts': return reply({ value: j.params[0].map(() => null) });
    case 'simulateTransaction': return reply({ context: { slot: 1 }, value: { err: null, logs: [], unitsConsumed: 1 } });
    case 'sendTransaction': return reply(bs58.encode(VersionedTransaction.deserialize(Buffer.from(j.params[0], 'base64')).signatures[0]!));
    case 'getSignatureStatuses': return reply({ value: j.params[0].map((s: string) => node.statuses.get(s) ?? null) }); case 'getTransaction': return reply(node.txs.get(j.params[0]) ?? null); }
  reply(null); });
await new Promise<void>(r => server.listen(0, r)); const port = (server.address() as any).port;
const keys = { COINGECKO_API_KEY: process.env.COINGECKO_API_KEY ?? 'x', JUPITER_API_KEY: process.env.JUPITER_API_KEY ?? 'x', HELIUS_API_KEY: process.env.HELIUS_API_KEY ?? 'x' };
const live = !!(process.env.COINGECKO_API_KEY && process.env.JUPITER_API_KEY && process.env.HELIUS_API_KEY);
const h = await createHarness({ ...keys, MAINNET_RPC_URL: `http://127.0.0.1:${port}` } as any);
await h.DB.exec("INSERT INTO users (id, kind, created_at, last_seen_at) VALUES ('u1','wallet','2026','2026')");
let n = 0; const ata = (o: PublicKey) => getAssociatedTokenAddressSync(USDC, o, true);
async function mk() {
  const recipient = Keypair.generate(), payer = Keypair.generate(), reference = Keypair.generate().publicKey.toBase58(); const id = `inv-${++n}`;
  await h.DB.prepare('INSERT INTO invoices (id,user_id,title,recipient,mint,mode,usdc_base,reference,state,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, 'u1', 't', recipient.publicKey.toBase58(), MAINNET.usdc.mint, 'usdc_fixed', REQ.toString(), reference, 'quoted', '2999-01-01T00:00:00.000Z', '2026', '2026').run();
  const ixs = [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(recipient.publicKey), recipient.publicKey, USDC), createTransferCheckedInstruction(ata(payer.publicKey), USDC, ata(recipient.publicKey), payer.publicKey, REQ, 6)];
  ixs[1]!.keys.push({ pubkey: new PublicKey(reference), isSigner: false, isWritable: false });
  const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
  const spec = { payer: payer.publicKey.toBase58(), recipient: recipient.publicKey.toBase58(), reference, inputMint: MAINNET.usdc.mint, maxInputBase: REQ.toString(), requiredUsdcBase: REQ.toString(), minOutBase: REQ.toString(), recentBlockhash: BH, maxRentLamports: '4078560' };
  const att = `att-${n}-${Math.random().toString(36).slice(2, 8)}`; await h.DB.prepare("INSERT INTO payment_attempts (id,kind,invoice_id,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,created_at,expires_at,updated_at) VALUES (?,'payment',?,?,?,?,?,?,?,'simulated','2026','2999-01-01T00:00:00.000Z','2026')").bind(att, id, payer.publicKey.toBase58(), JSON.stringify(spec), Buffer.from(msg.serialize()).toString('base64'), 'd', BH, LV).run();
  const tx = new VersionedTransaction(msg); tx.sign([payer]); return { att, signed: Buffer.from(tx.serialize()).toString('base64'), sig: bs58.encode(tx.signatures[0]!), recipient, payer, id };
}
const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const out: Record<string, unknown> = { kind: 'ops-measurement', generatedAt: new Date().toISOString(), node: process.version, note: 'Local Node CPU is a proxy for Worker CPU. Nothing was signed with a funded key or broadcast. Subrequests = outbound fetch calls (Workers Free allows 50 per invocation).' };

// 1. submission validation (exact bytes, real signature check, atomic reservation, broadcast to a LOCAL fake RPC)
const sub = []; for (let i = 0; i < 12; i++) { const a = await mk(); sub.push(await timed(async () => { const r = await h.call('/v1/transactions/submit', { method: 'POST', headers: { 'cf-connecting-ip': ip() }, json: { intentId: a.att, signedTransaction: a.signed } }); if (r.status !== 200) throw new Error(await r.text()); })); }
out.submissionValidation = summarize(sub);

// 2. scheduled reconciliation: 8 submitted attempts that have landed (the per-tick bound)
const rec = []; for (let r = 0; r < 8; r++) {
  const batch = []; for (let i = 0; i < 8; i++) { const a = await mk(); await h.DB.prepare("UPDATE invoices SET state='submitted', reserved_attempt_id=? WHERE id=?").bind(a.att, a.id).run(); await h.DB.prepare("UPDATE payment_attempts SET state='submitted', signature=?, submitted_at='2026' WHERE id=?").bind(a.sig, a.att).run();
    node.statuses.set(a.sig, { slot: 5, err: null, confirmationStatus: 'finalized' });
    node.txs.set(a.sig, { slot: 5, blockTime: 1, transaction: { message: { accountKeys: [a.payer.publicKey.toBase58()] } }, meta: { err: null, fee: 5000, preBalances: [10_000_000], postBalances: [9_995_000],
      preTokenBalances: [{ owner: a.recipient.publicKey.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: '0' } }, { owner: a.payer.publicKey.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: '5000000' } }],
      postTokenBalances: [{ owner: a.recipient.publicKey.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: REQ.toString() } }, { owner: a.payer.publicKey.toBase58(), mint: MAINNET.usdc.mint, uiTokenAmount: { amount: (5_000_000n - REQ).toString() } }] } }); batch.push(a); }
  rec.push(await timed(() => reconcileOpenWork(h.env))); void batch; }
out.scheduledReconciliation = { ...summarize(rec), attemptsPerTick: 8, note: 'one cron tick reconciling 8 landed payments (the configured per-tick bound); finality tracking adds up to 4 more reads' };

if (live) {
  // 3. affordability: real Jupiter quotes and CoinGecko prices for a real public wallet; view built from the real portfolio analysis
  const PUBLIC = process.env.MEASURE_ADDRESS ?? '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
  const liveH = await createHarness({ ...keys } as any); const s = services(liveH.env);
  const aff = []; for (let i = 0; i < 4; i++) { const cur = ['usd', 'eur', 'gbp', 'ngn'][i]!; aff.push(await timed(async () => { const v: any = await (await liveH.call(`/v1/wallet/${PUBLIC}?currency=${cur}`, { headers: { 'cf-connecting-ip': ip() } })).json();
    await affordabilityFor({ cg: s.cg, jup: s.jup, view: v }, { payer: PUBLIC, requiredUsdcBase: 25_000_000n, slippageBps: 100, upcomingCommitmentsMicroUsd: 100_000_000n }); })); }
  out.affordability = { ...summarize(aff), includes: 'wallet analysis (cold per currency) + up to 4 sized candidates; real CoinGecko, Helius and Jupiter, read-only' };
  // 4. multi-wallet planning: a signed-in user with THREE linked public wallets
  const kp = Keypair.generate(); const address = kp.publicKey.toBase58(); const ch: any = await (await liveH.call('/v1/auth/challenge', { method: 'POST', headers: { 'cf-connecting-ip': ip() }, json: { address } })).json();
  const ver: any = await (await liveH.call('/v1/auth/verify', { method: 'POST', headers: { 'cf-connecting-ip': ip() }, json: { nonce: ch.nonce, address, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))).toString('base64') } })).json();
  const uid = (await liveH.DB.prepare('SELECT user_id FROM sessions LIMIT 1').first<{ user_id: string }>())!.user_id;
  for (const a of ['9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9']) await liveH.DB.prepare("INSERT OR IGNORE INTO wallet_links (user_id,address,source,verified_at) VALUES (?,?,'external_signed','2026')").bind(uid, a).run();
  await liveH.call('/v1/bills', { method: 'POST', headers: { authorization: `Bearer ${ver.token}`, 'cf-connecting-ip': ip() }, json: { title: 'Rent', amountMinor: '5000000', currency: 'usd', dueDate: '2027-01-05', priority: 1, recurrence: 'monthly' } });
  const plan = []; for (let i = 0; i < 4; i++) { const cur = ['usd', 'eur', 'gbp', 'ngn'][i]!; plan.push(await timed(async () => { const r = await liveH.call(`/v1/plan/coverage?currency=${cur}`, { headers: { authorization: `Bearer ${ver.token}`, 'cf-connecting-ip': ip() } }); if (r.status !== 200) throw new Error(await r.text()); })); }
  out.multiWalletPlanning = { ...summarize(plan), wallets: 3, includes: 'three wallet analyses (cold per currency), CoinGecko prices/FX, quotes for the top holdings, Earn position reads, D1 writes' };
} else out.liveSkipped = 'provider keys not set: affordability and multi-wallet planning not measured';
console.log(JSON.stringify(out, null, 2)); server.close(); process.exit(0);
