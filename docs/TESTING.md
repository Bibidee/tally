# Testing and evidence

* **Offline (109):** `npm test`. Engine math, valuation flags, planner, 52 validator/effects/reconcile cases, adapters (Jupiter gate,
  CoinGecko degradation, Privy verification), 18 API tests.
* **Live (10):** `npm run test:live`. Real providers; a payment is *simulated* against mainnet (≈1.1 KB, 4 lookup tables, ≈265k CU). Nothing broadcast.
* **Surfpool fork (7):** `npm run test:fork` → `evidence/surfpool-fork.json`. Fresh local keypairs; real API; real Jupiter routes (venue allowlist),
  CoinGecko prices and Lend programs on forked mainnet state:
  direct USDC; SOL, USDT and BONK swap + exact USDC settlement (recipient delta equals the request exactly; input spent ≤ disclosed max;
  second payment to a settled request refused); tampered/unsigned submissions rejected, honest signature still settles, replay idempotent;
  payer drained after quote → nothing credited; Earn deposit and withdraw-all.
* **Bugs found by these runs and fixed:** submit response lacked the attempt id; full Earn exit used a rounded-down asset amount.
* **E2E:** `npm run test:e2e` (Playwright, responsive + landmarks + no horizontal overflow). CI runs lint/typecheck/offline tests/build.
