# Testing and evidence

* **Offline (373, rerun 2026-12-11 before the deploy):** `npm test`. Engine math, valuation (independent vs actionable value, unassessed assets), planner with earmarks, validator/effects/reconcile cases
  (token vs SOL debits separated), adapters, API, invoice reservation (25-way race), submit path with real signed bytes and a local fake RPC, Privy token and wallet-link handling, fraud/eligibility rules.
* **Live (10, rerun 2026-12-11, all pass):** `npm run test:live`. Real providers; a payment is *simulated* against mainnet (≈1.1 KB, 4 lookup tables, ≈265k CU). Nothing broadcast.
* **Surfpool fork (7, rerun 2026-12-11 with Surfpool 1.9.0, all pass; settlement on a local fork, not mainnet):** `npm run test:fork` → `evidence/surfpool-fork.json`. Fresh local keypairs; real API; real Jupiter routes (venue allowlist),
  CoinGecko prices and Lend programs on forked mainnet state:
  direct USDC; SOL, USDT and BONK swap + exact USDC settlement (recipient delta equals the request exactly; input spent ≤ disclosed max;
  second payment to a settled request refused); tampered/unsigned submissions rejected, honest signature still settles, replay idempotent;
  payer drained after quote → nothing credited; Earn deposit and withdraw-all.
* **Bugs found by these runs and fixed:** submit response lacked the attempt id; full Earn exit used a rounded-down asset amount.
* **Production measurement:** `scripts/prod-cpu.mjs` and `scripts/cf-cpu.sh` against the deployed Worker; see `docs/CPU.md`.
* **Evidence levels:** see `docs/EVIDENCE.md` (offline vs mainnet simulation vs fork execution vs mainnet settlement).
* **E2E:** `npm run test:e2e` (Playwright, responsive + landmarks + no horizontal overflow). CI runs lint/typecheck/offline tests/build.

## Automated Privy sign-in
`npm run test:e2e:login` signs in on the live app with a Privy test account (fixed email and code, no inbox). Turn on "Enable test accounts" in the Privy dashboard (User management > Authentication > Advanced), which shows `test-XXXX@privy.io` and a 6-digit code, then set `TALLY_TEST_EMAIL`, `TALLY_TEST_OTP` and `WEB_URL`. It checks the modal, the code step, an authenticated Worker call and the embedded wallet address. It does not sign or send payments. Without the variables it exits 2 (skipped).

* **Production API journey (13 steps):** `scripts/prod-journey.mjs` → `evidence/production-journey.json` (throwaway keypair, no funds, nothing broadcast, cleans up).
* **Production responsive e2e (50):** `WEB_URL=https://the-tally-app.vercel.app node tests/e2e/responsive.e2e.mjs` (signed-out and demo views, mobile and desktop widths). Signed-in UI journeys are NOT automated: `docs/OWNER_ACTIONS.md`.
* **Demo rehearsal:** `scripts/demo-rehearsal.mjs` → `evidence/demo-rehearsal.json` (claims tagged A/B/C/D; D is the verified direct USDC payment only).
* **Ops measurement:** `scripts/measure-ops.ts`, `scripts/prod-ops-window.mjs` (see `docs/CPU.md`).

* **Mainnet payment verification (level D, direct USDC only):** `scripts/verify-mainnet-payment.mjs` reads a finalized transaction by signature and checks slot, commitment, exact recipient delta and instruction set → `evidence/mainnet-payment-verification.json`.
* **Token icon layout:** `node tests/e2e/token-icon.e2e.mjs` (circular, equal width/height, no distortion, no overflow at 360, 768 and 1280 px).

## Savings goals and gap alerts (44 offline tests, `tests/goals-engine.test.ts`, `tests/goals-api.test.ts`)
* **Engine (19):** bills served before goals even when a goal is more urgent; goals share the leftover pool once, by priority then deadline; earmarks counted once, capped at the target and at what bills left; unknown is not zero; earmark conflicts across bills and goals; days left and overdue; every alert rule (previously covered becomes underfunded, never-covered does not claim it, deadline windows, declining coverage, thin buffer, dedupe while open, resolution on recovery); missing, stale and partial data never raise or resolve a shortfall; alerts for removed subjects end.
* **API on the real app and a real SQL engine, with a deterministic mock market (25):** goal create/edit/complete/reopen/archive and strict validation; the 20-goal cap; **user isolation** (another user gets 404 on every goal route, sees no alerts or plan data); bills-before-goals through the live plan; an earmark conflict between a bill and a goal (the bill gets its tokens, the goal the remainder, nothing counted twice); an Earn position earmarked for a goal adds nothing and says why; pending income never funds a goal; progress follows a price drop and recovery with no manual step; completed goals leave the plan; a recurring bill rolls forward and its calendar stays correct; covered to underfunded raises one alert per subject across repeated reads, with in-app notifications reused, then recovery resolves them and marks the notifications resolved; a price move alone raises and clears an alert; a quick relapse reopens without a second notification; provider outage raises nothing and does not clear an open alert; paid and rolled-forward bills end their deadline alerts; the impact preview is hypothetical and writes nothing; non-custodial checks (quotes unaffected by goals/earmarks, no signing or transaction columns in the new tables); account deletion cascades.
* **Scheduled monitoring:** background tick raises alerts with nobody on the page and does not duplicate on a second pass; at most 2 users per tick with fair rotation and a minimum re-check interval; only active users with something to monitor; the monitor tick does not reconcile and the reconcile tick does not monitor (an expired invoice is the probe), and a provider failure in the monitor never throws; `PLAN_MONITOR=off` disables it.
* **Production scheduled run:** `scripts/prod-monitor-probe.mjs` → `evidence/production-monitor-probe.json`: the 22:18 UTC Cron tick raised the alert for a user who never opened Plan.
* **Production (level B, throwaway keypairs, no funds):** `scripts/prod-goals-journey.mjs` → `evidence/production-goals-alerts-journey.json` (12 of 12 steps).
