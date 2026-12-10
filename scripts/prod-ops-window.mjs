// Drives ONE production operation in a clean time window so Cloudflare's per-minute CPU quantiles (scripts/cf-worker-cpu.mjs) can be
// attributed to it. Throwaway keypair, no funds, nothing broadcast. OP = wallet | plan | afford.   N requests, DELAY_MS apart (rate limits: 20/min quote, 30/min plan).
import { Keypair } from '@solana/web3.js'; import { ed25519 } from '@noble/curves/ed25519';
const { API, ORIGIN, PAYER, OP } = process.env; const N = +(process.env.N ?? 14), D = +(process.env.DELAY_MS ?? 3200);
const call = async (path, o = {}, t) => { const r = await fetch(API + path, { method: o.method ?? 'GET', headers: { origin: ORIGIN, ...(o.json ? { 'content-type': 'application/json' } : {}), ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: o.json ? JSON.stringify(o.json) : undefined }); await r.arrayBuffer(); return r.status; };
const kp = Keypair.generate(), me = kp.publicKey.toBase58(); const ch = await (await fetch(API + '/v1/auth/challenge', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ address: me }) })).json();
const v = await (await fetch(API + '/v1/auth/verify', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ nonce: ch.nonce, address: me, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))).toString('base64') }) })).json(); const T = v.token;
let invId; if (OP === 'afford') { const i = await (await fetch(API + '/v1/invoices', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${T}` }, body: JSON.stringify({ title: 'window', recipient: me, mode: 'usdc_fixed', usdcBase: '5000000', expiresInSeconds: 900 }) })).json(); invId = i.id; }
if (OP === 'plan') await call('/v1/bills', { method: 'POST', json: { title: 'Rent', amountMinor: '5000', currency: 'usd', dueDate: '2027-01-05', priority: 1, recurrence: 'monthly' } }, T);
const cur = ['usd', 'eur', 'gbp', 'ngn', 'ghs', 'kes', 'zar', 'inr', 'brl', 'cad', 'aud'];
const start = new Date().toISOString(); const st = [];
for (let k = 0; k < N; k++) { const c = cur[k % cur.length]; st.push(OP === 'wallet' ? await call(`/v1/wallet/${PAYER}?currency=${c}`) : OP === 'plan' ? await call(`/v1/plan/coverage?currency=${c}`, {}, T) : await call(`/v1/affordability?currency=${c}`, { method: 'POST', json: { invoiceId: invId, payer: PAYER } }, T)); await new Promise(r => setTimeout(r, D)); }
await call('/v1/me', { method: 'DELETE' }, T);
console.log(JSON.stringify({ op: OP, start, end: new Date().toISOString(), requests: N, statuses: st.reduce((a, s) => ({ ...a, [s]: (a[s] ?? 0) + 1 }), {}) }));
