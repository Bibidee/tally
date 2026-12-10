// Local CPU profile of the pinned @jup-ag/lend SDK instruction builders. Read-only: it never signs, simulates or broadcasts.
// RPC is RECORDED once from a read-only endpoint, then REPLAYED from memory, so the numbers are CPU only (no network, no TLS).
//   RPC_URL=<read-only mainnet RPC> OWNER=<public address> node --cpu-prof --cpu-prof-dir=out scripts/profile-earn-sdk.mjs
// PDA_CACHE=1 installs packages/adapters/src/pda-cache.ts (run under tsx).
// RECORD=path.json  stores the recorded responses; REPLAY=path.json reuses them (no network at all).
import { Connection, PublicKey } from '@solana/web3.js';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const owner = new PublicKey(process.env.OWNER ?? '');
const usdc = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
const store = process.env.REPLAY && existsSync(process.env.REPLAY) ? JSON.parse(readFileSync(process.env.REPLAY, 'utf8')) : {};
const live = !process.env.REPLAY; const rpcCalls = [];
const key = r => JSON.stringify([r.method, r.params]);
const answer = async (r) => {
  rpcCalls.push(r.method); const k = key(r);
  if (!(k in store)) { if (!live) throw new Error('replay miss ' + r.method); const res = await fetch(process.env.RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...r, id: 1 }) }); store[k] = await res.json(); }
  return { ...store[k], id: r.id };
};
const customFetch = async (_url, init) => { const b = JSON.parse(init.body); const out = Array.isArray(b) ? await Promise.all(b.map(answer)) : await answer(b); return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json' } }); };
const connection = new Connection('http://replay.invalid', { commitment: 'confirmed', fetch: customFetch });
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
if (process.env.PDA_CACHE === '1') { (await import('../packages/adapters/src/pda-cache.ts')).installPdaCache(); }
const t0 = cpu();
const sdk = await import('@jup-ag/lend/earn');
const importMs = cpu() - t0;
const BN = (await import('bn.js')).default;
const phases = {
  deposit: () => sdk.getDepositIxs({ amount: new BN(1000000), asset: usdc, signer: owner, connection, market: 'main', includeATASetup: true }),
  withdraw: () => sdk.getWithdrawIxs({ amount: new BN(1000000), asset: usdc, signer: owner, connection, market: 'main', includeATASetup: true }),
  redeem: () => sdk.getRedeemIxs({ shares: new BN(1000000), asset: usdc, signer: owner, connection, market: 'main', includeATASetup: true }),
  position: () => sdk.getUserLendingPositionByAsset({ user: owner, asset: usdc, connection, market: 'main' }),
};
const only = (process.env.ONLY ?? 'deposit,withdraw,redeem,position').split(',');
const warm = Number(process.env.WARM ?? 20); const out = { kind: 'sdk-cpu-profile', node: process.version, pdaCache: process.env.PDA_CACHE === '1', importMs: +importMs.toFixed(2), phases: {} };
const digest = r => JSON.stringify(r, (_k, v) => (v && v.type === 'Buffer' ? Buffer.from(v.data).toString('hex') : typeof v === 'bigint' ? v.toString() : v));
for (const name of only) {
  rpcCalls.length = 0; const a = cpu(); let first; try { first = await phases[name](); } catch (e) { out.phases[name] = { error: String(e.message).slice(0, 120) }; continue; }
  const coldMs = cpu() - a; const calls = [...rpcCalls]; const runs = [];
  for (let i = 0; i < warm; i++) { const s = cpu(); await phases[name](); runs.push(cpu() - s); }
  runs.sort((x, y) => x - y);
  out.phases[name] = { firstCallCpuMs: +coldMs.toFixed(2), warmMedianMs: +runs[Math.floor(runs.length / 2)].toFixed(2), warmP95Ms: +runs[Math.ceil(runs.length * 0.95) - 1].toFixed(2), rpcMethods: calls, resultDigest: digest(first).length };
}
if (process.env.RECORD) writeFileSync(process.env.RECORD, JSON.stringify(store));
console.log(JSON.stringify(out, null, 2));
