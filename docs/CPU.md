# Worker CPU on the Cloudflare free plan

Measured on the production Worker `tally-api` (free plan) with real mainnet data on 2026-12-09, version `553dc138`. Raw numbers: `evidence/prod-worker-cpu.json`.
Method: `node scripts/prod-cpu.mjs` (PHASE=wallet|direct|swap|earn, one phase per minute) then `scripts/cf-cpu.sh` (Cloudflare GraphQL `workersInvocationsAdaptive`).

| Operation | Client wall time | Worker CPU p50 | Worker CPU p99 |
|---|---|---|---|
| Wallet analysis, cold | 1.2 to 2.4 s | 4 to 6 ms (mixed minute) | 41 to 75 ms |
| Payment preparation, direct USDC (build, validate, simulate, assert) | 0.45 to 0.8 s | 6.0 ms | 28.6 ms |
| Payment preparation, SOL to USDC swap | 0.5 to 4.4 s | 5.1 ms | 44.0 ms |
| Earn deposit construction + simulation | 0.33 to 0.36 s | 25.9 ms | 40.5 ms |
| Earn withdraw construction | not measured (the funded wallet had no position) | | |

Cloudflare documents 10 ms CPU per invocation on the free plan. These numbers exceed it for the heavy calls, yet every one of about 130 observed
invocations returned `success` with zero errors, so **no blocker is established** and the free plan is kept. This is a measured observation,
not a guarantee: buckets are per minute and contain a few cheap calls (auth, invoice create/cancel) alongside the heavy one.
If Cloudflare begins rejecting (`exceededCpu`, error 1102), the options in order: cache Lend SDK setup per isolate, reduce lookup-table work,
then Workers Paid at $5 a month (outside the zero-budget constraint).
