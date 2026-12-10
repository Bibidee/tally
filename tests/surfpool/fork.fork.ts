/**
 * SURFPOOL MAINNET-FORK execution tests. The real API (Hono + D1 shim) runs against a local Surfpool surfnet that lazily
 * forks live mainnet state. Test wallets are freshly generated local keypairs funded with Surfpool cheatcodes.
 * Jupiter quotes, CoinGecko prices and Jupiter Lend programs are real; the SETTLEMENT happens on the fork, NOT on mainnet.
 *   Run:  SURFPOOL_BIN=/path/to/surfpool npm run test:fork
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { Keypair, VersionedTransaction, SystemProgram, TransactionMessage } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
import { createHarness } from '../../apps/api/dev/harness';
import { MAINNET } from '@tally/contracts';

const RPC = 'http://127.0.0.1:8899';
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'; const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const SOL = MAINNET.wsol.mint; const USDC = MAINNET.usdc.mint;
type H = Awaited<ReturnType<typeof createHarness>>;
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const rpc = async (m: string, p: unknown[] = []) => { const j: any = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: m, params: p }) })).json(); if (j.error) throw new Error(`${m}: ${j.error.message}`); return j.result; };
const evidence: Record<string, unknown> = { kind: 'surfpool-mainnet-fork', note: 'Settlement occurred on a local Surfpool fork of mainnet state. It is NOT a mainnet transaction.', scenarios: [] as unknown[] };
const log = (s: Record<string, unknown>) => (evidence.scenarios as unknown[]).push(s);

let sp: ChildProcess | null = null; let h: H;
async function up() { try { return (await rpc('getHealth')) === 'ok'; } catch { return false; } }
beforeAll(async () => {
  if (!(await up())) {
    const bin = process.env.SURFPOOL_BIN; if (!bin || !process.env.HELIUS_API_KEY) throw new Error('Set SURFPOOL_BIN and HELIUS_API_KEY (or start surfpool on :8899 yourself).');
    sp = spawn(bin, ['start', '--ci', '--no-tui', '--no-studio', '--no-deploy', '-u', `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`, '-p', '8899', '-w', '8900'], { stdio: 'ignore' });
    for (let i = 0; i < 60 && !(await up()); i++) await new Promise(r => setTimeout(r, 1000));
  }
  evidence.surfpoolVersion = (await rpc('getVersion'))['surfnet-version']; h = await createHarness({ MAINNET_RPC_URL: RPC, JUPITER_DEXES: 'Raydium CLMM,Whirlpool,Orca Whirlpool,Meteora DLMM,Raydium,Meteora' } as any);
});
afterAll(() => { sp?.kill(); evidence.generatedAt = new Date().toISOString(); writeFileSync(new URL('../../evidence/surfpool-fork.json', import.meta.url), JSON.stringify(evidence, null, 2)); });

const fund = async (kp: Keypair, o: { sol?: number; tokens?: [string, number][] }) => {
  const a = kp.publicKey.toBase58(); if (o.sol) await rpc('requestAirdrop', [a, Math.round(o.sol * 1e9)]);
  for (const [mint, amt] of o.tokens ?? []) await rpc('surfnet_setTokenAccount', [a, mint, { amount: amt }]);
};
const bal = async (a: string, mint: string) => { if (mint === SOL) return BigInt((await rpc('getBalance', [a])).value); const r = await rpc('getTokenAccountsByOwner', [a, { mint }, { encoding: 'jsonParsed' }]); return r.value.reduce((s: bigint, x: any) => s + BigInt(x.account.data.parsed.info.tokenAmount.amount), 0n); };
async function login(kp: Keypair) { const address = kp.publicKey.toBase58();
  const ch: any = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address } })).json();
  const v: any = await (await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address, signature: b64(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))) } })).json();
  return { authorization: `Bearer ${v.token}` }; }
async function invoice(merchant: Keypair, auth: Record<string, string>, usdc: bigint) {
  const r = await h.call('/v1/invoices', { method: 'POST', headers: auth, json: { title: 'Fork test', recipient: merchant.publicKey.toBase58(), mode: 'usdc_fixed', usdcBase: usdc.toString() } }); expect(r.status).toBe(201); return ((await r.json()) as any).id as string; }
async function settle(txId: string) { for (let i = 0; i < 20; i++) { const t: any = await (await h.call(`/v1/transactions/${txId}`)).json(); if (['confirmed', 'finalized', 'failed', 'exception', 'expired'].includes(t.state)) return t; await new Promise(r => setTimeout(r, 1000)); if (i === 19) { const dbg: any = await (await h.call(`/v1/transactions/${txId}`)).json(); const st = dbg.signature ? await rpc('getSignatureStatuses', [[dbg.signature], { searchTransactionHistory: true }]) : null; throw new Error('did not settle: ' + JSON.stringify(dbg) + ' surfnetStatus=' + JSON.stringify(st?.value)); } } throw new Error('unreachable'); }
const signB64 = (kp: Keypair, unsigned: string) => { const tx = VersionedTransaction.deserialize(Buffer.from(unsigned, 'base64')); tx.sign([kp]); return b64(tx.serialize()); };

async function payScenario(name: string, mint: string, usdc: bigint, tokenFund: [string, number][]) {
  const merchant = Keypair.generate(), payer = Keypair.generate(); await fund(payer, { sol: 2, tokens: tokenFund }); await fund(merchant, { sol: 0.01 });
  const auth = await login(merchant); const id = await invoice(merchant, auth, usdc);
  const before = { merchant: await bal(merchant.publicKey.toBase58(), USDC), payerIn: await bal(payer.publicKey.toBase58(), mint) };
  const qr = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: payer.publicKey.toBase58(), inputMint: mint, slippageBps: 50 } }); const q: any = await qr.json();
  expect(qr.status, JSON.stringify(q)).toBe(200); expect(q.simulation.ok).toBe(true);
  const sr = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: signB64(payer, q.unsignedTransaction) } }); const s: any = await sr.json();
  expect(sr.status, JSON.stringify(s)).toBe(200); const t = await settle(s.id);
  const after = { merchant: await bal(merchant.publicKey.toBase58(), USDC), payerIn: await bal(payer.publicKey.toBase58(), mint) };
  expect(['confirmed', 'finalized']).toContain(t.state); expect(after.merchant - before.merchant).toBe(usdc);                       // EXACT USDC delivered
  expect(before.payerIn - after.payerIn).toBeLessThanOrEqual(BigInt(q.disclosure.maxInputBase) + 20_000_000n);   // never more than disclosed max (+fees/rent for SOL)
  const inv: any = await (await h.call(`/v1/invoices/${id}`, { headers: auth })).json();
  expect(['confirmed', 'finalized']).toContain(inv.state);
  const dup = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: payer.publicKey.toBase58(), inputMint: mint, slippageBps: 50 } }); expect(dup.status).toBe(409);   // no double pay
  log({ name, inputMint: mint, requiredUsdcBase: usdc.toString(), route: q.disclosure.route, maxInputBase: q.disclosure.maxInputBase, spentInputBase: (before.payerIn - after.payerIn).toString(), recipientDeltaBase: (after.merchant - before.merchant).toString(), signature: t.signature, state: t.state, invoiceState: inv.state, duplicatePaymentBlocked: true, simulationUnits: q.simulation.unitsConsumed });
  return { merchant, payer, id, q, auth };
}

describe('Surfpool mainnet-fork: real API, local keypairs, forked mainnet state', () => {
  it('direct USDC payment settles the exact amount', async () => { await payScenario('direct USDC', USDC, 5_000_000n, [[USDC, 100_000_000]]); });
  it('SOL -> USDC atomic swap + exact transfer', async () => { await payScenario('SOL swap + settle', SOL, 7_500_000n, []); });
  it('USDT -> USDC atomic swap + exact transfer', async () => { await payScenario('USDT swap + settle', USDT, 3_250_000n, [[USDT, 50_000_000]]); });
  it('BONK -> USDC atomic swap + exact transfer', async () => { await payScenario('BONK swap + settle', BONK, 2_000_000n, [[BONK, 5_000_000_000_000]]); });

  it('adversarial: tampered signed transaction is rejected before broadcast; attempt stays unsent', async () => {
    const merchant = Keypair.generate(), payer = Keypair.generate(), thief = Keypair.generate(); await fund(payer, { sol: 1, tokens: [[USDC, 50_000_000]] }); await fund(merchant, { sol: 0.01 });
    const auth = await login(merchant); const id = await invoice(merchant, auth, 4_000_000n);
    const q: any = await (await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: payer.publicKey.toBase58(), inputMint: USDC, slippageBps: 50 } })).json();
    // (1) substitute the whole message with a SOL transfer to the attacker, signed correctly by the payer
    const evil = new VersionedTransaction(new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: (await rpc('getLatestBlockhash')).value.blockhash, instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: thief.publicKey, lamports: 500_000_000 })] }).compileToV0Message()); evil.sign([payer]);
    const r1 = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: b64(evil.serialize()) } }); expect(r1.status).toBeGreaterThanOrEqual(400);
    // (2) unsigned
    const r2 = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: q.unsignedTransaction } }); expect(r2.status).toBeGreaterThanOrEqual(400);
    expect(await bal(thief.publicKey.toBase58(), SOL)).toBe(0n); expect(await bal(merchant.publicKey.toBase58(), USDC)).toBe(0n);
    // the honest signature still works afterwards (attempt was not consumed by the bad submissions)
    const ok = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: signB64(payer, q.unsignedTransaction) } }); expect(ok.status).toBe(200);
    const t = await settle(((await ok.json()) as any).id); expect(['confirmed', 'finalized']).toContain(t.state); expect(await bal(merchant.publicKey.toBase58(), USDC)).toBe(4_000_000n);
    // replay of the same intent is refused
    const rep = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: signB64(payer, q.unsignedTransaction) } }); const repj: any = await rep.json(); expect(repj.idempotent).toBe(true); expect(repj.signature).toBe(t.signature);   // replay returns the same signature; nothing is re-broadcast
    expect(await bal(merchant.publicKey.toBase58(), USDC)).toBe(4_000_000n);
    log({ name: 'adversarial', substitutedMessageRejected: r1.status, unsignedRejected: r2.status, attackerReceived: '0', honestPaymentStillSettled: true, replayIdempotentNoRebroadcast: true });
  });

  it('rollback: if the payer is drained after quoting, nothing partial happens and nothing is credited', async () => {
    const merchant = Keypair.generate(), payer = Keypair.generate(); await fund(payer, { sol: 1, tokens: [[USDC, 50_000_000]] }); await fund(merchant, { sol: 0.01 });
    const auth = await login(merchant); const id = await invoice(merchant, auth, 6_000_000n);
    const q: any = await (await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: payer.publicKey.toBase58(), inputMint: USDC, slippageBps: 50 } })).json();
    await rpc('surfnet_setTokenAccount', [payer.publicKey.toBase58(), USDC, { amount: 1_000_000 }]);             // payer spends elsewhere: now short
    const sr = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: signB64(payer, q.unsignedTransaction) } }); const s: any = await sr.json();
    const state = sr.status >= 400 ? 'rejected' : (await settle(s.id)).state; expect(['rejected', 'failed']).toContain(state);
    expect(await bal(merchant.publicKey.toBase58(), USDC)).toBe(0n); expect(await bal(payer.publicKey.toBase58(), USDC)).toBe(1_000_000n);
    const inv: any = await (await h.call(`/v1/invoices/${id}`, { headers: auth })).json(); // a network refusal HOLDS the invoice until the blockhash expires (the signed bytes could still land elsewhere); it is released by reconciliation, never immediately
    expect(state === 'rejected' ? ['submitted'] : ['pending', 'quoted', 'submitted']).toContain(inv.state);
    log({ name: 'rollback', outcome: state, merchantCredited: '0', payerUsdcUnchanged: '1000000', invoiceState: inv.state });
  });

  it('Earn: deposit USDC to Jupiter Lend then withdraw everything', async () => {
    const owner = Keypair.generate(); await fund(owner, { sol: 1, tokens: [[USDC, 100_000_000]] }); const a = owner.publicKey.toBase58();
    const dr = await h.call('/v1/earn/intents', { method: 'POST', json: { action: 'deposit', owner: a, amountBase: '20000000' } }); const d: any = await dr.json(); expect(dr.status, JSON.stringify(d)).toBe(200);
    const ds = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: d.intentId, signedTransaction: signB64(owner, d.unsignedTransaction) } }); expect(ds.status).toBe(200); const dt = await settle(((await ds.json()) as any).id); expect(['confirmed', 'finalized']).toContain(dt.state);
    expect(await bal(a, USDC)).toBe(80_000_000n);
    const pos: any = await (await h.call(`/v1/earn/positions?owner=${a}`)).json(); expect(BigInt(pos.position.underlyingAssets)).toBeGreaterThanOrEqual(19_990_000n);
    const wr = await h.call('/v1/earn/intents', { method: 'POST', json: { action: 'withdraw', owner: a, amountBase: '1', full: true } }); const w: any = await wr.json(); expect(wr.status, JSON.stringify(w)).toBe(200);
    const ws = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: w.intentId, signedTransaction: signB64(owner, w.unsignedTransaction) } }); expect(ws.status).toBe(200); const wt = await settle(((await ws.json()) as any).id); expect(['confirmed', 'finalized']).toContain(wt.state);
    const after = await bal(a, USDC); expect(after).toBeGreaterThanOrEqual(99_990_000n);
    log({ name: 'earn deposit+withdraw', deposited: '20000000', positionAfterDeposit: pos.position.underlyingAssets, usdcAfterWithdrawAll: after.toString(), depositSignature: dt.signature, withdrawSignature: wt.signature });
  });
});
