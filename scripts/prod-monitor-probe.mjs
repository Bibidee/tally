// Proves the SCHEDULED coverage monitor on production: a throwaway user adds one bill that its (empty) wallet cannot cover, then NEVER opens Plan.
// The only thing that can evaluate it is the Cloudflare Cron monitor. Polls /v1/alerts until the monitor has raised the alert, then deletes the user.
//   API=... ORIGIN=... NODE_USE_ENV_PROXY=1 node scripts/prod-monitor-probe.mjs
import { Keypair } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
const API = process.env.API, ORIGIN = process.env.ORIGIN;
const call = async (path, o = {}, t) => { const r = await fetch(API + path, { method: o.method ?? 'GET', headers: { origin: ORIGIN, ...(o.json ? { 'content-type': 'application/json' } : {}), ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: o.json ? JSON.stringify(o.json) : undefined }); let body = null; try { body = await r.json(); } catch {} return { status: r.status, body }; };
const kp = Keypair.generate(), a = kp.publicKey.toBase58(); const ch = (await call('/v1/auth/challenge', { method: 'POST', json: { address: a } })).body;
const T = (await call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address: a, signature: Buffer.from(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))).toString('base64') } })).body.token;
const due = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10); const startedAt = new Date().toISOString();
await call('/v1/bills', { method: 'POST', json: { title: 'Monitor probe bill', amountMinor: '5000', currency: 'usd', dueDate: due, priority: 1, recurrence: 'none' } }, T);
let found = null; for (let i = 0; i < 24 && !found; i++) { await new Promise(r => setTimeout(r, 60_000)); const r = await call('/v1/alerts', {}, T); if (r.body?.alerts?.length) found = r.body.alerts[0]; }
const notes = (await call('/v1/notifications', {}, T)).body?.notifications ?? []; await call('/v1/me', { method: 'DELETE' }, T);
console.log(JSON.stringify({ kind: 'production-scheduled-monitor-probe', note: 'Throwaway user, empty wallet, one bill, Plan never opened: only the Cloudflare Cron monitor could have evaluated it. Nothing signed or broadcast.', startedAt, alertRaisedAt: found?.firstSeenAt ?? null, raisedByCron: !!found, alert: found && { kind: found.kind, severity: found.severity, title: found.title }, notificationCount: notes.filter(n => n.kind === 'gap_alert').length }, null, 2));
process.exitCode = found ? 0 : 1;
