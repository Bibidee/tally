// Production journey for savings goals and gap alerts with THROWAWAY local keypairs. No funds, nothing signed with a funded key, nothing broadcast.
// Exercises goal create/edit/earmark/complete/archive, the goals-in-plan response, the pre-sign impact preview (hypothetical, writes nothing),
// alert listing, and user isolation between two throwaway users. Cleans up with DELETE /v1/me.
//   API=https://... ORIGIN=https://... NODE_USE_ENV_PROXY=1 node scripts/prod-goals-journey.mjs
import { Keypair } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
const API = process.env.API, ORIGIN = process.env.ORIGIN; if (!API || !ORIGIN) { console.error('API and ORIGIN required'); process.exit(1); }
const steps = []; const rec = (name, ok, detail) => { steps.push({ name, ok, detail }); if (!ok) process.exitCode = 1; };
const call = async (path, o = {}, token) => { const r = await fetch(API + path, { method: o.method ?? 'GET', headers: { origin: ORIGIN, ...(o.json ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: o.json ? JSON.stringify(o.json) : undefined }); let body = null; try { body = await r.json(); } catch {} return { status: r.status, body }; };
async function login() { const kp = Keypair.generate(), a = kp.publicKey.toBase58(); const ch = (await call('/v1/auth/challenge', { method: 'POST', json: { address: a } })).body;
  const v = await call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address: a, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))).toString('base64') } }); return { a, T: v.body.token }; }
const plus = d => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const A = await login(), B = await login();
const g = await call('/v1/goals', { method: 'POST', json: { name: 'Laptop', targetMinor: '80000', currency: 'usd', deadline: plus(45), priority: 2 } }, A.T); rec('create goal', g.status === 201, g.status);
const bill = await call('/v1/bills', { method: 'POST', json: { title: 'Rent', amountMinor: '5000', currency: 'usd', dueDate: plus(5), priority: 1, recurrence: 'monthly' } }, A.T);
const ed = await call(`/v1/goals/${g.body.id}`, { method: 'PATCH', json: { name: 'Laptop Pro', targetMinor: '90000' } }, A.T); rec('edit goal', ed.status === 200, ed.status);
const al = await call(`/v1/goals/${g.body.id}/allocations`, { method: 'PUT', json: { items: [{ mint: 'So11111111111111111111111111111111111111112', amountBase: '1000000' }] } }, A.T);
const alg = await call(`/v1/goals/${g.body.id}/allocations`, {}, A.T); rec('earmark a token towards the goal (planning record only)', al.status === 200 && alg.body.items.length === 1, [al.status, alg.body?.items?.length]);
const plan = await call('/v1/plan/coverage?currency=usd', {}, A.T); const gi = plan.body?.goals?.items?.[0];
rec('plan returns the goal beside the bill; empty wallet is never shown as funded', plan.status === 200 && gi?.name === 'Laptop Pro' && gi.status !== 'funded' && plan.body.plan.bills.length === 1 && plan.body.confidence !== undefined, { goal: gi && { status: gi.status, allocatedMinor: gi.allocatedMinor, targetMinor: gi.targetMinor, notCounted: gi.earmarkNotCounted }, confidence: plan.body?.confidence, note: plan.body?.goals?.note });
const before = await call('/v1/alerts', {}, A.T); const nBefore = (await call('/v1/notifications', {}, A.T)).body.notifications.length;
rec('a bill due within 7 days that the (empty) wallet cannot cover raises ONE deadline alert, in-app only, with a non-locking message', before.status === 200 && before.body.alerts.length === 1 && before.body.alerts[0].kind === 'deadline' && /nothing is locked/.test(before.body.alerts[0].body), before.body.alerts.map(a => ({ kind: a.kind, severity: a.severity, title: a.title })));
const again = await call('/v1/plan/coverage?currency=usd', {}, A.T); const dedup = await call('/v1/alerts', {}, A.T); const nAgain = (await call('/v1/notifications', {}, A.T)).body.notifications.length;
rec('re-reading the plan does not duplicate the alert or its notification', again.status === 200 && dedup.body.alerts.length === 1 && nAgain === nBefore, { alerts: dedup.body.alerts.length, notifications: nAgain });
const im = await call('/v1/plan/impact?currency=usd', { method: 'POST', json: { requiredUsdcBase: '25000000' } }, A.T); const alerts1 = await call('/v1/alerts', {}, A.T); const nAfter = (await call('/v1/notifications', {}, A.T)).body.notifications.length;
rec('impact preview is hypothetical: returns an estimate and writes no alert or notification', im.status === 200 && im.body.impact && alerts1.body.alerts.length === 1 && nAfter === nBefore, { known: im.body?.impact?.known, note: im.body?.impact?.note });
const bGoals = await call('/v1/goals', {}, B.T); const bPatch = await call(`/v1/goals/${g.body.id}`, { method: 'PATCH', json: { name: 'x' } }, B.T); const bAlloc = await call(`/v1/goals/${g.body.id}/allocations`, {}, B.T); const bAlerts = await call('/v1/alerts', {}, B.T);
rec('user isolation: another user sees no goals, cannot read or change them, sees no alerts', bGoals.body.goals.length === 0 && bPatch.status === 404 && bAlloc.status === 404 && bAlerts.body.alerts.length === 0, [bGoals.status, bPatch.status, bAlloc.status]);
const noauth = await call('/v1/goals'); rec('goals require sign-in', noauth.status === 401, noauth.status);
const done = await call(`/v1/goals/${g.body.id}/complete`, { method: 'POST' }, A.T); const after = await call('/v1/plan/coverage?currency=usd', {}, A.T); rec('completing releases the goal from the plan', done.status === 200 && after.body.goals.items.length === 0, done.status);
const arch = await call(`/v1/goals/${g.body.id}/reopen`, { method: 'POST' }, A.T); const arc = await call(`/v1/goals/${g.body.id}`, { method: 'DELETE' }, A.T); rec('reopen and archive', arch.status === 200 && arc.status === 200, [arch.status, arc.status]);
void bill;
const dA = await call('/v1/me', { method: 'DELETE' }, A.T), dB = await call('/v1/me', { method: 'DELETE' }, B.T); rec('cleanup: delete both throwaway users and their data', dA.status === 200 && dB.status === 200, [dA.status, dB.status]);
console.log(JSON.stringify({ kind: 'production-goals-alerts-journey', at: new Date().toISOString(), note: 'Throwaway keypairs; no funds; nothing signed or broadcast.', steps }, null, 2));
