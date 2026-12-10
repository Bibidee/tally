// Combines probe run files (client view) with Cloudflare per-minute CPU rows (server view) into one evidence document.
//   RUNS=<dir with deposit-<cohort>-NN.json> CF_BASE=<cf-worker-cpu json> CF_CAND=<cf-worker-cpu json> node scripts/earn-cpu-aggregate.mjs > evidence/earn-cpu-before-after.json
// Honest limits: Cloudflare exposes per-minute QUANTILES, not per-request values, so the pooled numbers below are
// request-weighted means of per-minute p50 and the max of per-minute p99. They are estimates, not exact pooled quantiles.
import { readFileSync, readdirSync } from 'node:fs';
const dir = process.env.RUNS;
const cohorts = { base: process.env.CF_BASE, cand: process.env.CF_CAND };
const label = { base: 'baseline (main 195495b)', cand: 'candidate (review/earn-cpu)' };
const out = { kind: 'earn-cpu-before-after', phase: 'deposit', generatedAt: new Date().toISOString(), cohorts: {} };
const q = (xs, p) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(xs.length * p) - 1)];
for (const c of Object.keys(cohorts)) {
  const runs = readdirSync(dir).filter(f => f.startsWith(`deposit-${c}-`) && f.endsWith('.json')).sort().map(f => ({ f, j: JSON.parse(readFileSync(`${dir}/${f}`, 'utf8') || 'null') })).filter(r => r.j);
  const rows = runs.flatMap(r => r.j.rows); const ok = rows.filter(r => r.simulationOk);
  const cf = JSON.parse(readFileSync(cohorts[c], 'utf8')).rows.filter(r => r.status === 'success');
  const req = cf.reduce((a, r) => a + r.requests, 0);
  const wmean = k => +(cf.reduce((a, r) => a + r[k] * r.requests, 0) / req).toFixed(2);
  out.cohorts[c] = { label: label[c], runs: runs.length, probeRowsTotal: rows.length, probeSimulationOk: ok.length, probeFailures: rows.filter(r => !r.simulationOk).map(r => ({ status: r.status, errorCode: r.errorCode })),
    clientWallMs: { p50: q(ok.map(r => r.wallMs), .5), p95: q(ok.map(r => r.wallMs), .95), max: Math.max(...ok.map(r => r.wallMs)) },
    cloudflare: { successRequests: req, errorsAll: JSON.parse(readFileSync(cohorts[c], 'utf8')).rows.reduce((a, r) => a + r.errors, 0), minuteBuckets: cf.length,
      cpuP50Ms_requestWeightedMeanOfMinuteP50: wmean('cpuP50Ms'), cpuP75Ms_requestWeightedMean: wmean('cpuP75Ms'), cpuP99Ms_maxOfMinuteP99: Math.max(...cf.map(r => r.cpuP99Ms)), cpuP99Ms_requestWeightedMean: wmean('cpuP99Ms'), cpuMinuteP50Range: [Math.min(...cf.map(r => r.cpuP50Ms)), Math.max(...cf.map(r => r.cpuP50Ms))],
      subrequestsPerRequest: +(cf.reduce((a, r) => a + r.subrequests, 0) / req).toFixed(2), minuteRows: cf } };
}
console.log(JSON.stringify(out, null, 2));
