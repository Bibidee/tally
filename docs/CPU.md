# Worker CPU on the Cloudflare free plan

Measured on the production Worker `tally-api` (free plan) with real mainnet data on 2026-12-09, version `553dc138`. Raw numbers: `evidence/prod-worker-cpu.json`.
Method: `node scripts/prod-cpu.mjs` (PHASE=wallet|direct|swap|earn, one phase per minute) then `scripts/cf-cpu.sh` (Cloudflare GraphQL `workersInvocationsAdaptive`).

| Operation | Client wall time | Worker CPU p50 | Worker CPU p99 |
|---|---|---|---|
| Wallet analysis, cold | 1.2 to 2.4 s | 4 to 6 ms (mixed minute) | 41 to 75 ms |
| Payment preparation, direct USDC (build, validate, simulate, assert) | 0.45 to 0.8 s | 6.0 ms | 28.6 ms |
| Payment preparation, SOL to USDC swap | 0.5 to 4.4 s | 5.1 ms | 44.0 ms |
| Earn deposit construction + simulation | 0.33 to 0.36 s | 25.9 ms | 40.5 ms |
| Earn withdraw construction | not measured on the edge; see the 2026-12-10 section below | | |

Cloudflare documents 10 ms CPU per invocation on the free plan. These numbers exceed it for the heavy calls, yet every one of about 130 observed
invocations returned `success` with zero errors, so **no blocker is established** and the free plan is kept. This is a measured observation,
not a guarantee: buckets are per minute and contain a few cheap calls (auth, invoice create/cancel) alongside the heavy one.
If Cloudflare begins rejecting (`exceededCpu`, error 1102), the options in order: cache Lend SDK setup per isolate, reduce lookup-table work,
then Workers Paid at $5 a month (outside the zero-budget constraint).

---

## Earn CPU review (2026-12-10): measured before and after

Raw data: `evidence/earn-cpu-before-after.json` and `evidence/earn-cpu/`. Nothing here signed, broadcast or bypassed simulation. The plan stays **Workers Free**.

### What changed (branch `review/earn-cpu`)
1. One serialization of the unsigned transaction, reused for simulation and the response (same bytes, same RPC parameters).
2. A per-call memo of base58 encodings in the transaction decoder (validation decisions unchanged).
3. A bounded memo of `PublicKey.findProgramAddressSync` (`packages/adapters/src/pda-cache.ts`), added after profiling the pinned SDK. Derivation is a pure function of seed bytes and program id; hits return a fresh `PublicKey` with identical bytes and bump; errors are passed through and never cached; the cache holds at most 512 entries. It caches no balances, positions, liquidity, blockhashes, transactions or validation results.

Equivalence evidence: a 400-case fuzz against web3.js's own function (miss and hit); the real `@jup-ag/lend` 1.0.0 deposit, withdraw and redeem instructions are byte-identical with and without the cache against recorded mainnet account data; the whole `prepareEarn` output (message and transaction bytes, simulation request) is identical with and without it. Deliberately breaking the cache (dropping the program id from the key, ignoring a seed byte, returning a wrong bump) makes tests fail. Offline suite: 195 tests pass, typecheck clean.

### Where the SDK spends CPU (Node profile, recorded RPC replayed, `scripts/profile-earn-sdk.mjs`)
| Phase | Warm CPU per call, cache off | cache on |
|---|---|---|
| Deposit build | 5.9 ms | 2.4 ms |
| Partial withdraw build | 4.7 ms | 1.7 ms |
| Full redeem build | 4.6 ms | 1.7 ms |
| Position read (used by every withdrawal) | 5.5 ms | 4.5 ms |

Dominant costs: ed25519 `isOnCurve` inside program-address derivation (about 31% of sampled time; roughly 15 derivations per build, all fixed for the USDC market), then Anchor building a `Program` and `BorshCoder` from the full IDL on every call, then the position read's eight RPC reads. The first call in a fresh process costs far more (about 32 ms locally) because of one-time initialisation. Only the derivation cost could be removed with proven equivalence; the Anchor construction is inside the SDK and has no supported hook.

### Cloudflare edge, deposit preparation (Free plan, 91 baseline and 92 candidate requests, 0 errors)
| | Baseline (`main` 195495b) | Candidate |
|---|---|---|
| CPU p50 (request-weighted mean of per-minute p50) | 30.1 ms | 24.8 ms |
| CPU p99 (request-weighted mean of per-minute p99) | 54.8 ms | 43.6 ms |
| Worst minute p99 | 87.7 ms | 76.5 ms |
| Subrequests per request | 5 | 5 |

### Cloudflare edge, withdrawal position read only
A withdrawal for an address with no position reads the position and rejects with `NO_POSITION`. 39 requests each, 0 errors: baseline **30.2 ms** p50, candidate **27.5 ms**, eight subrequests each. This single read costs about as much as a whole deposit preparation, so a real withdrawal (read plus build plus simulation) is heavier than a deposit.

### Local Worker runtime (same bundles in workerd, recorded RPC, wall time approximates CPU; not edge CPU)
| | Baseline p50 | Candidate p50 |
|---|---|---|
| Deposit | 13.5 ms | 11.5 ms |
| Partial withdraw | 22.8 ms | 20.3 ms |
| Full redeem | 23.1 ms | 20.8 ms |

### Honest reading
- The change is real and safe but modest: roughly 2 to 5 ms per call, and the edge and local instruments disagree on the size (edge about 5 ms, local about 2 ms). Edge minute buckets are coarse, CPU fell on both cohorts over the first ten minutes (isolate warm-up), and the two cohorts ran at interleaved times, so treat the edge gap as indicative, not exact.
- **The 10 ms Free-plan CPU target is not met** by deposit (about 25 ms) or by the withdrawal position read (about 27 ms), before and after the change. No invocation was rejected (0 errors, no `exceededCpu`). That is an observation, not a guarantee.
- **Partial and full withdrawal were not measured on the edge.** No wallet the owner authorised with an existing Earn position was available and none was created. The position-read figure and the local runs are the only withdrawal evidence. A real withdrawal measurement needs an authorised wallet.
- Stage-level attribution inside the deployed Worker was not obtained: the local runtime profile came back as anonymous bundled functions with idle time mixed in.
- Cold-isolate CPU was not isolated.
- Fixed afterwards (separate change): about 6% of deposit preparations (4 of 70 in a focused run; 5 of 20 probe runs) failed with `SIMULATION_FAILED` / `BlockhashNotFound` because the blockhash is fetched at `confirmed` on one node and simulated on another. `MainnetRpc.simulateSerializedRetrying` now re-simulates the identical bytes with identical parameters (up to 3 tries, 400 ms apart) ONLY when the error is exactly `BlockhashNotFound`; every other error returns immediately and persistent failure is still reported as a failure. Tests: tests/earn-cpu.test.ts. Not yet re-measured in production at volume.
- Fixed afterwards (separate change): `validateEarnMessage` now decodes the lending instruction (`checkLendInstruction`): Anchor discriminator per action (deposit/withdraw/redeem, re-derived from sha256 in tests), exact u64 amount or share count against the intent, 17/18 account layout, signer = owner, the owner's own USDC/fToken ATAs in the correct roles, asset and fToken mints, token/associated-token/system programs, and exactly one lending instruction. Protocol PDAs are deliberately not pinned. Tests: tests/earn-semantic.test.ts (11). Not exercised against the Surfpool fork suite (no broadcasting).

### Reproduce
`npx vitest run tests/pda-cache.test.ts tests/earn-cpu.test.ts`; `npx tsx scripts/bench-earn-cpu.ts`; `PDA_CACHE=1 REPLAY=<recorded.json> OWNER=<addr> npx tsx scripts/profile-earn-sdk.mjs`; probe runs with `scripts/earn-cpu-probe.mjs` against a dedicated preview Worker, CPU read with `scripts/cf-worker-cpu.mjs`, combined by `scripts/earn-cpu-aggregate.mjs`.
