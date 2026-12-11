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

## Second pass: hardening and re-measurement (2026-12-10, main 320494c, Worker 3930253b)

**Targets set for this pass: CPU p50 below 5 ms and p99 below 8 ms. They are NOT met, and no sound route to them was found.** Nothing was weakened to chase them.

### What was measured
- **Anchor `Program`/`BorshCoder` rebuild.** The SDK's own `getLendingProgram` (the function that builds `new Program(idl, {connection})`) costs about **1.0 ms warm** and **4 ms on its first call** in Node. A deposit build calls it a few times, so full reuse would save roughly 2 to 3 ms warm. It cannot be reused safely from outside: the SDK builds it internally from a module-private IDL and a per-call `connection` provider, with no injection point. Patching or aliasing the bundled SDK chunk would mean maintaining a fork of a dependency that signs money-moving instructions, so it was not done. Immutable pieces (the IDL object, discriminators, program ids) are already shared by the SDK itself; mutable state (positions, balances, exchange rates, blockhashes) is never cached by TALLY.
- **Production edge CPU after this release** (Cloudflare `workersInvocationsAdaptive`, 3 one-minute buckets, 53 unsigned deposit preparations, 0 errors): request-weighted **p50 17.6 ms, p99 67 ms** (`evidence/after-hardening/cf-invocation-cpu-after.json`). This is the real Worker with its cron and other traffic, on a different day and placement than the earlier preview A/B (24.8 ms / 43.6 ms), so it must not be read as a further improvement; the p99 is per-minute over about 18 requests, i.e. close to the maximum, and includes cold isolates. Cold and warm isolates cannot be separated from this API.
- **Not measured on the edge:** partial withdrawal and full redemption. No wallet that you have authorised and that holds an Earn position exists, and none may be created by broadcasting. The Earn withdrawal path was exercised on a Surfpool fork instead (full redemption), and with recorded real-SDK instructions offline. Provide such an address and `scripts/earn-cpu-probe.mjs` (`PHASE=partial|full`) plus `scripts/cf-worker-cpu.mjs` will produce the numbers.

### BlockhashNotFound retry, re-measured
60 unsigned deposit preparations against production after the change: **60 of 60 simulated successfully** (0 failures). Before: 4 of 70 (focused run) and 5 of 20 (probe runs) failed, about 6%. At a 6% rate the chance of zero failures in 60 is about 2.4%, so this supports the fix; it does not prove it (the probe does not report how many retries each request used) (`evidence/after-hardening/blockhash-retry-probe.json`).

### Verification of the strengthened Earn validator
`tests/earn-semantic.test.ts` (11) builds genuine deposit, withdraw and redeem instructions with the pinned Jupiter SDK from recorded mainnet reads and requires them to be accepted, then tampers each (amount, share count, kind, destination, mint, token program, extra data, missing account, duplicate or absent lend instruction, mint discriminator) and requires rejection. The Surfpool fork suite (real SDK, real programs, forked mainnet state) also passes with the stricter validator: Earn deposit and withdraw-all settle.

### PDA cache regression beyond Earn
`tests/pda-regression.test.ts` (4): associated-token-account derivation for 220 owners (on and off curve, both token programs) and a direct-USDC payment message are byte-identical with the cache off, cold and warm; invalid derivations still throw and are never cached; `createProgramAddressSync` and `isOnCurve` are untouched.

### Verdict
The CPU problem is **not resolved**. Free-plan CPU (10 ms) is exceeded by deposit and withdrawal preparation, before and after. Railway is not adopted: nothing has been shown that requires leaving Cloudflare Free for correctness, and no invocation has been rejected for exceeding CPU in any measurement.

## Final release-readiness measurements (2026-12-10, Worker 38ad2fb9)

No SDK modification was pursued. Jupiter developer support has confirmed ExactOut is not recommended, their protocols are mainnet-only, and there is no restriction for Nigerian users or Cloudflare Workers (provider statement relayed by the owner); the architecture already matched and did not change.

### Edge CPU on Cloudflare Free (production, throwaway user, no funds, nothing broadcast)
Each operation was driven alone for 14 requests (`scripts/prod-ops-window.mjs`) and read back from Cloudflare's per-minute analytics (`evidence/cf-ops-windows.json`; request windows in `evidence/cf-ops-windows-requests.jsonl`). Minute buckets also contain a few sign-in and cleanup calls, so read them as approximate; p99 over about 15 requests is close to the maximum and includes cold isolates. 0 errors, 0 rejected invocations, every request returned 200.

| Operation | CPU p50 (ms) | CPU p99 (ms) | Wall p50 (ms) |
|---|---|---|---|
| Wallet analysis (`/v1/wallet`, CoinGecko valuation + Jupiter quotes) | 7.6 | 108 (one cold minute) | ~280 |
| Plan coverage, one linked wallet (`/v1/plan/coverage`) | 28 | 56 | ~390 |
| Affordability (`/v1/affordability`, live quotes) | 10 to 11 | 17 to 39 | ~540 |
| Earn deposit preparation (earlier, same Worker family) | about 18 | about 67 | not recorded |

Plan coverage with **three** linked wallets could not be measured on the edge (linking more wallets needs a signature from each). Locally it ran at roughly twice the single-wallet cost.

### Submission validation, scheduled reconciliation, multi-wallet planning (local, reproducible)
`scripts/measure-ops.ts` (`evidence/ops-measurement.json`). Local Node CPU is a PROXY: it includes the in-process D1 shim and TLS through the sandbox proxy, which Workers do not bill as CPU, so these numbers overstate Worker CPU for network-heavy operations. Their reliable use is **subrequest counts** and relative cost.

| Operation | Local CPU warm median | Subrequests per run |
|---|---|---|
| Submission validation (real signed bytes, signature check, atomic reservation, local fake RPC) | 11.3 ms | 2 (block height, broadcast) |
| Scheduled reconciliation, 8 landed payments | 19.7 ms | 16 (2 per attempt); finality tracking adds at most 4 attempts, orphan recovery at most 5 invoices, so the worst tick is about 35, under the Free limit of 50 |
| Affordability (wallet analysis + sized candidates, real providers) | 167 ms (mostly TLS and the D1 shim) | 6 with warm provider caches |
| Multi-wallet planning, 3 wallets (real providers) | 311 ms (same caveat) | 7 with warm caches |

**Subrequest risk, stated plainly:** the measured counts above are with warm CoinGecko and wallet caches. A cold plan with three heavily-held wallets is bounded by design (3 wallets, 5 quotes and 6 evidence reads per wallet, one position read each) but the analytic worst case can approach or exceed the Free limit of 50. It has not been observed to fail. If it ever does, the fix is to reduce the per-wallet quote budget for multi-wallet plans, not to add infrastructure.

### Zero-budget fallback decision
**Not justified, nothing added.** Across every production window in this work, no invocation errored or was rejected for CPU, and wall time is dominated by upstream providers. A fallback (for example Railway) would be a new moving part holding the same secrets and would not fix upstream latency. Revisit only if Cloudflare starts returning CPU-limit errors (error 1102) or subrequest-limit errors, which are logged by the Worker.

### Earn withdrawal, from the real production transactions (2026-12-11)
A funded wallet completed a 0.1 USDC deposit (20:34:00Z) and a full withdrawal (20:35:23Z) through the production Worker. Cloudflare's per-minute analytics for those minutes (`evidence/mainnet-earn-verification.json`, `workerCpu`): 20:34 had 7 requests, CPU p50 16.4 ms, max 25.5 ms; 20:35 had 7 requests, p50 5.4 ms, p75 17.3 ms, **max 36.7 ms**, 26 subrequests. The withdrawal preparation is the heaviest call in the 20:35 minute, so 36.7 ms is an **upper bound** for it, not a measurement of it: the analytics have no per-route or per-request breakdown and the minute also holds wallet, position and status reads. Every request succeeded and none were rejected for CPU, although these invocations exceeded the 10 ms Free target. On-chain compute units are separate: deposit 101,827 (simulated 109,360), withdrawal 66,377 (simulated 66,377).

### Still not measured
Per-request edge CPU for the withdrawal alone and for a partial withdrawal; a clean isolated figure needs a repeat with one withdrawal per minute window, which needs a funded wallet (see `docs/OWNER_ACTIONS.md` section 3). Cold versus warm isolate CPU cannot be separated with the analytics API.


_Note:_ the earlier statement that partial and full withdrawal were not measured on the edge is superseded: they were later bounded (production minute max 36.7 ms, p50 5.4 ms; not isolated per route).
