// One operation per run; never signs, sends or broadcasts. The intent route DOES write D1 rows.
// Run only against a dedicated preview (preferred) or an explicitly authorized production API.
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
const phases = new Set(['deposit', 'partial', 'full']);
const address = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function readConfig(env = process.env) {
  if (env.ALLOW_INTENT_WRITES !== '1') throw new Error('Set ALLOW_INTENT_WRITES=1 only for an authorized test API; intents create D1 records.');
  if (!env.API || !env.ORIGIN || !env.OWNER || !env.PHASE) throw new Error('API, ORIGIN, OWNER and PHASE are required');
  const url = new URL(env.API);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('API must be an origin, without path, credentials or query');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw new Error('Use HTTPS or loopback HTTP');
  const origin = new URL(env.ORIGIN);
  if (origin.origin !== env.ORIGIN || !['http:', 'https:'].includes(origin.protocol)) throw new Error('ORIGIN must be an exact HTTP(S) origin');
  if (!address.test(env.OWNER)) throw new Error('OWNER must be a public address of a wallet you are authorized to test');
  if (!phases.has(env.PHASE)) throw new Error('PHASE must be deposit, partial or full');
  const amountBase = env.AMOUNT_BASE ?? '1000000';
  if (!/^\d{1,20}$/.test(amountBase) || BigInt(amountBase) <= 0n || BigInt(amountBase) > ((1n << 64n)-1n)) throw new Error('AMOUNT_BASE must be a positive u64 string');
  const samples = Number(env.SAMPLES ?? '5');
  const delayMs = Number(env.DELAY_MS ?? '5000');
  if (!Number.isInteger(samples) || samples < 1 || samples > 10) throw new Error('SAMPLES must be 1..10 per run');
  if (!Number.isInteger(delayMs) || delayMs < 3000 || delayMs > 60000) throw new Error('DELAY_MS must be 3000..60000');
  return { api: url.origin, origin: origin.origin, owner: env.OWNER, phase: env.PHASE, amountBase, samples, delayMs };
}
export async function runProbe(config, fetcher = fetch, pause = sleep) {
  const { api, origin, owner, phase, amountBase, samples, delayMs } = config;
  if (!phases.has(phase)) throw new Error('Unknown phase');
  const rows = [];
  for (let i=0;i<samples;i++) {
    const start = new Date().toISOString();
    const t = performance.now();
    let r;
    try {
      r = await fetcher(`${api}/v1/earn/intents`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000), headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action: phase === 'deposit' ? 'deposit' : 'withdraw', owner, amountBase, ...(phase === 'full' ? { full: true } : {}) }) });
    } catch {
      rows.push({ phase, start, wallMs: Math.round(performance.now()-t), status: null, simulationOk: false, errorCode: 'TRANSPORT_ERROR', rayId: null });
      break; // no automatic retries on uncertain outcome
    }
    const body = await r.json().catch(() => null);
    const rawCode = body?.error?.code ?? body?.code;
    const row = { phase, start, wallMs: Math.round(performance.now()-t), status: r.status, simulationOk: r.status === 200 && body?.simulation?.ok === true, errorCode: typeof rawCode === 'string' && /^[A-Z0-9_]{1,64}$/.test(rawCode) ? rawCode : null, rayId: r.headers.get('cf-ray') };
    rows.push(row);
    if (!row.simulationOk) break; // do not hammer a failing endpoint or count early rejections as success
    if (i+1 < samples) await pause(delayMs);
  }
  return { kind: 'unsigned-intent-probe', phase, samplesRequested: samples, rows, allSuccessful: rows.length === samples && rows.every(r => r.simulationOk) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runProbe(readConfig());
    console.log(JSON.stringify(result, null, 2));
    if (!result.allSuccessful) process.exitCode = 1;
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
