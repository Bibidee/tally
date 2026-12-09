import { Keypair, VersionedTransaction, Connection } from '@solana/web3.js';
import { MainnetRpc, prepareEarn, readPosition } from '@tally/adapters';
const R = 'http://127.0.0.1:8899'; const rpc = new MainnetRpc(R); const connection = new Connection(R, 'confirmed');
const call = async (m: string, p: unknown[]) => (await (await fetch(R, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: m, params: p }) })).json()) as any;
const kp = Keypair.generate(); const a = kp.publicKey.toBase58();
await call('requestAirdrop', [a, 1e9]); await call('surfnet_setTokenAccount', [a, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', { amount: 100_000_000 }]);
const send = async (action: 'deposit' | 'withdraw', amt: bigint, full = false) => {
  const p = await prepareEarn({ rpc, connection, owner: a, action, amountBase: amt, full }); console.log(action, amt, full, JSON.stringify(p.simulation).slice(0, 200));
  if (!p.simulation.ok) return false; const tx = VersionedTransaction.deserialize(Buffer.from(p.unsignedTxB64, 'base64')); tx.sign([kp]); await rpc.sendSigned(Buffer.from(tx.serialize()).toString('base64')); await new Promise(r => setTimeout(r, 1500)); return true; };
await send('deposit', 20_000_000n); console.log('pos', JSON.stringify(await readPosition(connection, a)));
await send('withdraw', 1n, true);
const pos = await readPosition(connection, a); console.log('pos2', JSON.stringify(pos));
