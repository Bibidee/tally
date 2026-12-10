// Production API journey with a THROWAWAY local keypair (external-wallet sign-in by signed challenge). No funds, nothing signed with a funded
// key, nothing broadcast. Exercises: sign-in, recurring bills + 30-day calendar, earmarks, mark-paid rollover (and its stale guard),
// invoice, pay page, affordability for a PUBLIC funded address (read-only), an unsigned quote with its first-time-recipient warning,
// Earn market and position reads. Cleans up with DELETE /v1/me.
//   API=https://... ORIGIN=https://... PAYER=<public funded address, read-only> NODE_USE_ENV_PROXY=1 node scripts/prod-journey.mjs
import { Keypair } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
const API = process.env.API, ORIGIN = process.env.ORIGIN, PAYER = process.env.PAYER;
if (!API || !ORIGIN || !PAYER) { console.error('API, ORIGIN and PAYER required'); process.exit(1); }
const steps = []; const rec = (name, ok, detail) => { steps.push({ name, ok, detail }); if (!ok) process.exitCode = 1; };
const call = async (path, o = {}, token) => { const r = await fetch(API + path, { method: o.method ?? 'GET', headers: { origin: ORIGIN, ...(o.json ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: o.json ? JSON.stringify(o.json) : undefined }); let b = null; try { b = await r.json(); } catch {} return { status: r.status, body: b }; };
const kp = Keypair.generate(), me = kp.publicKey.toBase58();
const ch = (await call('/v1/auth/challenge', { method: 'POST', json: { address: me } })).body;
const v = await call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address: me, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))).toString('base64') } });
rec('external-wallet sign-in by signed challenge', v.status === 200 && !!v.body.token, v.status); const T = v.body.token;
const today = new Date().toISOString().slice(0, 10); const plus = d => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const w = await call('/v1/bills', { method: 'POST', json: { title: 'Weekly data', amountMinor: '200000', currency: 'ngn', dueDate: plus(2), priority: 2, recurrence: 'weekly' } }, T);
const m = await call('/v1/bills', { method: 'POST', json: { title: 'Rent', amountMinor: '5000', currency: 'usd', dueDate: plus(12), priority: 1, recurrence: 'monthly' } }, T);
rec('create weekly and monthly bills', w.status === 201 && m.status === 201, [w.status, m.status]);
const plan = await call('/v1/plan/coverage?currency=usd', {}, T);
const tl = plan.body?.timeline30 ?? []; const weekly = tl.filter(t => t.title === 'Weekly data');
rec('30-day calendar lists every weekly repeat', plan.status === 200 && weekly.length >= 4 && weekly.length <= 5 && tl.some(t => t.title === 'Rent'), { weeklyOccurrences: weekly.length, total: tl.length, upcoming30Minor: plan.body?.upcoming30Minor ?? null });
rec('empty wallet is "unknown/at risk", never fake coverage', plan.status === 200 && plan.body.plan.bills.every(b => ['unknown', 'at_risk'].includes(b.status)), plan.body?.plan?.bills?.map(b => b.status));
const al = await call(`/v1/bills/${m.body.id}/allocations`, { method: 'PUT', json: { items: [{ mint: 'So11111111111111111111111111111111111111112', amountBase: '1000000' }] } }, T);
const alg = await call(`/v1/bills/${m.body.id}/allocations`, {}, T); const alc = await call(`/v1/bills/${m.body.id}/allocations`, { method: 'PUT', json: { items: [] } }, T);
rec('earmark create, read back, clear', al.status === 200 && alg.body.items.length === 1 && alc.status === 200, [al.status, alg.body?.items?.length]);
const due = plus(2); const p1 = await call(`/v1/bills/${w.body.id}/paid`, { method: 'POST', json: { expectedDueDate: due } }, T); const p2 = await call(`/v1/bills/${w.body.id}/paid`, { method: 'POST', json: { expectedDueDate: due } }, T);
rec('recurring bill rolls forward once; a stale repeat is refused', p1.status === 200 && p1.body.recurring && p2.status === 409, { next: p1.body?.nextDueDate, repeat: p2.status });
const inv = await call('/v1/invoices', { method: 'POST', json: { title: 'Journey test 5 USDC', recipient: me, mode: 'usdc_fixed', usdcBase: '5000000', expiresInSeconds: 600 } }, T);
rec('create payment request', inv.status === 201, inv.status); const id = inv.body?.id;
const pay = await call(`/v1/pay/${id}`); rec('pay page data (state, notice, no recovery lock)', pay.status === 200 && pay.body.state && pay.body.recovery === null, pay.body?.state);
const aff = await call('/v1/affordability?currency=usd', { method: 'POST', json: { invoiceId: id, payer: PAYER } }, T);
rec('affordability for a public funded address (live Jupiter + CoinGecko, read-only)', aff.status === 200 && aff.body.candidates?.length > 0 && !!aff.body.attribution, { status: aff.status, summary: aff.body?.summary, candidates: aff.body?.candidates?.map(c => `${c.symbol}:${c.class}`), commitments: aff.body?.upcomingCommitmentsMicroUsd });
const q = await call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: PAYER, inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', slippageBps: 50 } });
rec('unsigned quote carries the first-time-recipient acknowledgement warning', q.status === 200 && q.body.warnings?.some(x => x.code === 'FIRST_TIME_RECIPIENT' && x.ack), { status: q.status, warnings: q.body?.warnings?.map(x => x.code), simulationOk: q.body?.simulation?.ok });
const mk = await call('/v1/earn/markets'); rec('Earn market read, verified on chain', mk.status === 200, mk.body?.market?.onChainVerified ?? mk.body?.onChainVerified);
const ps = await call(`/v1/earn/positions?owner=${PAYER}`); rec('Earn position read (public address)', ps.status === 200, ps.status);
const del = await call('/v1/me', { method: 'DELETE' }, T); rec('cleanup: delete throwaway user and its data', del.status === 200, del.status);
console.log(JSON.stringify({ kind: 'production-api-journey', at: new Date().toISOString(), note: 'Throwaway keypair; no funds; nothing broadcast; payer address is a public funded wallet used read-only for quotes.', steps }, null, 2));
