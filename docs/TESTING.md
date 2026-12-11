# Testing and evidence

* **Offline (295, rerun 2026-12-11 before the deploy):** `npm test`. Engine math, valuation (independent vs actionable value, unassessed assets), planner with earmarks, validator/effects/reconcile cases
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
