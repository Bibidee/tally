// Exercises the PRODUCTION Worker with real mainnet data (read-only: wallet analysis, payment preparation/simulation, Earn instruction construction).
// Nothing is signed or broadcast. Prints wall time per call; CPU time is read separately from Cloudflare analytics (see docs/CPU.md).
import { ed25519 } from '@noble/curves/ed25519'; import { Keypair } from '@solana/web3.js';
const API = process.env.API ?? 'https://tally-api.tally-fin-9677b8c0.workers.dev'; const ORIGIN = 'https://the-tally-app.vercel.app';
const j = async (path, init = {}) => { const t = Date.now(); const r = await fetch(API + path, { ...init, headers: { origin: ORIGIN, 'content-type': 'application/json', ...(init.headers ?? {}) } }); const body = await r.json().catch(() => ({})); return { status: r.status, ms: Date.now() - t, body }; };
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const PHASE = process.env.PHASE ?? 'all'; const on = p => PHASE === 'all' || PHASE === p;
const rows = [];
const log = (name, r, extra = '') => { rows.push({ name, status: r.status, wallMs: r.ms, note: extra }); console.log(name.padEnd(34), r.status, `${r.ms}ms`, extra); };

// pick a funded wallet from CoinGecko on-chain holders (public data) so the quote paths are exercised with real balances
const cg = await (await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${USDC}/info`, { headers: { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY } })).json();
const rich = cg.data?.attributes?.holders?.list?.[0]?.address ?? null;
const holders = await (await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${USDC}/top_holders?holders=10`, { headers: { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY } })).json();
const payer = holders.data?.attributes?.holders?.map(h => h.address).find(a => a && !a.startsWith('1111')) ?? rich; if (!payer) throw new Error('no funded wallet found');
console.log('using public funded wallet', payer.slice(0, 6) + '…');

if (on('wallet')) for (let i = 0; i < 3; i++) log(`wallet analysis #${i + 1}`, await j(`/v1/wallet/${payer}?currency=usd`));

const kp = Keypair.generate(); const address = kp.publicKey.toBase58();
const ch = (await j('/v1/auth/challenge', { method: 'POST', body: JSON.stringify({ address }) })).body;
const v = await j('/v1/auth/verify', { method: 'POST', body: JSON.stringify({ nonce: ch.nonce, address, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))).toString('base64') }) });
const auth = { authorization: `Bearer ${v.body.token}` };
if (on('direct')) for (let i = 0; i < 3; i++) {
  const inv = (await j('/v1/invoices', { method: 'POST', headers: auth, body: JSON.stringify({ title: `cpu probe ${i}`, recipient: address, mode: 'usdc_fixed', usdcBase: '1000000' }) })).body;
  const q = await j('/v1/quotes', { method: 'POST', body: JSON.stringify({ invoiceId: inv.id, payer, inputMint: USDC }) }); log(`payment prepare (direct USDC) #${i + 1}`, q, q.status === 200 ? `sim.ok=${q.body.simulation?.ok} warnings=${(q.body.warnings ?? []).map(w => w.code).join(',')}` : JSON.stringify(q.body.error ?? q.body).slice(0, 140));
  await j(`/v1/invoices/${inv.id}/cancel`, { method: 'POST', headers: auth });
}
// swap-funded preparation: use the largest non-USDC priced holding of the payer
const w = on('swap') ? (await j(`/v1/wallet/${payer}?currency=usd`)).body : { holdings: [] }; const tok = (w.holdings ?? []).filter(h => h.mint !== USDC && h.status === 'quoted').sort((a, b) => Number(BigInt(b.quotedMicroUsd) - BigInt(a.quotedMicroUsd)))[0];
if (tok && on('swap')) for (let i = 0; i < 3; i++) {
  const inv = (await j('/v1/invoices', { method: 'POST', headers: auth, body: JSON.stringify({ title: `cpu swap ${i}`, recipient: address, mode: 'usdc_fixed', usdcBase: '2000000' }) })).body;
  const q = await j('/v1/quotes', { method: 'POST', body: JSON.stringify({ invoiceId: inv.id, payer, inputMint: tok.mint }) }); log(`payment prepare (swap ${tok.symbol}) #${i + 1}`, q, q.status === 200 ? `route=${q.body.disclosure?.route} sim.ok=${q.body.simulation?.ok}` : JSON.stringify(q.body.error ?? q.body).slice(0, 160));
  await j(`/v1/invoices/${inv.id}/cancel`, { method: 'POST', headers: auth });
}
if (on('earn')) for (const [action, full] of [['deposit', false], ['withdraw', true]]) for (let i = 0; i < 3; i++) { const e = await j('/v1/earn/intents', { method: 'POST', body: JSON.stringify({ action, owner: payer, amountBase: '1000000', ...(full ? { full: true } : {}) }) }); log(`earn ${action} construct #${i + 1}`, e, e.status === 200 ? `sim.ok=${e.body.simulation?.ok}` : JSON.stringify(e.body.error ?? e.body).slice(0, 140)); }
console.log(JSON.stringify({ at: new Date().toISOString(), api: API, rows }));
