# Testing and evidence

Verified on 2026-12-11 against the current code (commit history in git). Every count below was re-run for this audit unless it is marked "recorded".

## Summary matrix

| Kind | Command | Result | Level | Notes |
|---|---|---|---|---|
| Offline automated | `npm test` | **373 passing** (26 files) | A | Includes 44 goals and gap-alert tests |
| Live providers | `npm run test:live` | **11 passing** | B | Real CoinGecko, Jupiter, Helius; a payment is *simulated* against mainnet, nothing broadcast |
| Surfpool fork | `npm run test:fork` | **7 passing** (Surfpool 1.9.0) | C | Settlement on a **local fork**, not mainnet |
| Responsive browser | `WEB_URL=https://the-tally-app.vercel.app node tests/e2e/responsive.e2e.mjs` | **50 / 50** on production | B | Signed-out and sample-data views at 5 widths; signed-in screens are not covered |
| Token icon layout | `node tests/e2e/token-icon.e2e.mjs` | recorded, passing | B | 360, 768, 1280 px |
| Production API journey | `scripts/prod-journey.mjs` | **13 / 13** (re-run) | B | Throwaway key, no funds, nothing broadcast |
| Goals and alerts journey | `scripts/prod-goals-journey.mjs` | **12 / 12** | B | Two throwaway users, includes isolation |
| Scheduled monitor probe | `scripts/prod-monitor-probe.mjs` | alert raised by Cron at 22:18:23Z | B | Plan never opened by the user |
| Privy test-account sign-in | `npm run test:e2e:login` | passed when run (no artifact kept) | B | Modal, code step, authenticated Worker calls (200), embedded wallet address detected. **No** financial signing, **no** ordinary email delivery |
| Mainnet transactions | `scripts/verify-mainnet-*.mjs <signature>` | **6 finalized** | D | See [EVIDENCE.md](EVIDENCE.md) |
| Manual desktop and mobile testing | by hand: external-wallet interaction, payment-request QR scanning across devices, desktop usability | maintainer-reported | M | See [EVIDENCE.md](EVIDENCE.md); only the mainnet transactions leave an artifact. This is **not** a comprehensive automated cross-device suite: browsers, OS versions and devices were not recorded |
| Earn CPU probe | `scripts/earn-cpu-probe.test.mjs` | 7 passing (recorded) | - | Measurement harness |

CI (`.github/workflows/ci.yml`) runs typecheck, the offline suite, a Worker dry-run build, the web build and the documentation link check (`npm run check:docs`). The live and fork suites need provider secrets and the Surfpool binary, so they are run by hand and reported above.

## What the suites cover

* **Offline (373):** engine math, valuation (independent vs actionable value, unassessed assets), planner with earmarks, validator/effects/reconcile cases (token vs SOL debits separated), adapters, API, invoice reservation (25-way race), submit path with real signed bytes and a local fake RPC, Privy token and wallet-link handling, fraud/eligibility rules, wallet cache, CSV statement export, portfolio analysis and conversion checks, rent disclosure, the shared CoinGecko price resolver, the backend rejection of jlUSDC as a funding asset, and savings goals and gap alerts (below). Concurrency tests rely on D1's conditional UPDATE semantics; the local SQL shim serialises calls, so they do not prove true parallelism.
* **Live (11):** real providers; a payment is simulated against mainnet (about 1.1 KB, 4 lookup tables, about 265k CU); CoinGecko is shown to be indispensable (valuation degrades visibly with the adapter off); the on-chain price endpoint. Nothing broadcast.
* **Surfpool fork (7):** direct USDC; SOL, USDT and BONK swap plus exact USDC settlement (recipient delta equals the request exactly; input spent at most the disclosed max; a second payment to a settled request refused); tampered or unsigned submissions rejected, honest signature still settles, replay idempotent; payer drained after quote credits nothing; Earn deposit and withdraw-all. Jupiter is restricted to deterministic AMMs because price-feed venues need a live slot.
* **Bugs found by these runs and fixed:** submit response lacked the attempt id; full Earn exit used a rounded-down asset amount; the validator required the settlement to be the last instruction (wallets append guards); the guard count was a fixed constant instead of derived; a stale wallet cache after settlement; a duplicate SOL fee-reserve deduction in affordability.


## Automated Privy sign-in
`npm run test:e2e:login` signs in on the live app with a Privy test account (fixed email and code, no inbox). Turn on "Enable test accounts" in the Privy dashboard (User management > Authentication > Advanced), which shows `test-XXXX@privy.io` and a 6-digit code, then set `TALLY_TEST_EMAIL`, `TALLY_TEST_OTP` and `WEB_URL`. It checks the modal, the code step, an authenticated Worker call and the embedded wallet address. It never signs or sends a payment, and a test account cannot exercise real email delivery.

## Savings goals and gap alerts (44 offline tests: `tests/goals-engine.test.ts` 19, `tests/goals-api.test.ts` 25)
* **Engine (19):** bills served before goals even when a goal is more urgent; goals share the leftover pool once, by priority then deadline; earmarks counted once, capped at the target and at what bills left; unknown is not zero; earmark conflicts across bills and goals; days left and overdue; every alert rule (previously covered becomes underfunded, never-covered does not claim it, deadline windows, declining coverage, thin buffer, dedupe while open, resolution on recovery); missing, stale and partial data never raise or resolve a shortfall; alerts for removed subjects end.
* **API on the real app and a real SQL engine, with a deterministic mock market (25):** goal create/edit/complete/reopen/archive and strict validation; the 20-goal cap; **user isolation** (another user gets 404 on every goal route, sees no alerts or plan data); bills-before-goals through the live plan; an earmark conflict between a bill and a goal; an Earn position earmarked for a goal adds nothing and says why; pending income never funds a goal; progress follows a price drop and recovery; completed goals leave the plan; a recurring bill rolls forward; covered to underfunded raises one alert per subject across repeated reads, with notifications reused, then recovery resolves them; a price move alone raises and clears an alert; a quick relapse reopens without a second notification; provider outage raises nothing and does not clear an open alert; the impact preview is hypothetical and writes nothing; non-custodial checks; account deletion cascades.
* **Scheduled monitoring:** a background tick raises alerts with nobody on the page and does not duplicate on a second pass; at most 2 users per tick with fair rotation and a minimum re-check interval; only active users with something to monitor; the monitor tick does not reconcile and the reconcile tick does not monitor; a provider failure in the monitor never throws; `PLAN_MONITOR=off` disables it.

## Other scripts
* **Production measurement:** `scripts/prod-cpu.mjs`, `scripts/cf-cpu.sh`, `scripts/measure-ops.ts`, `scripts/prod-ops-window.mjs` (see [CPU.md](CPU.md)).
* **Demo rehearsal:** `scripts/demo-rehearsal.mjs` → `evidence/demo-rehearsal.json` (claims tagged A/B/C/D).
* **Documentation consistency:** `npm run check:docs` checks that every relative link and every backticked repository path in the Markdown resolves, and that no stale test count remains.
