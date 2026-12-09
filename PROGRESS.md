# Progress

- [x] Monorepo, engine (integer money math), adapters, adversarial transaction validator, reconciliation (109 offline tests)
- [x] Worker API + D1 schema (applied to remote D1 `tally`)
- [x] Live provider validation; live mainnet payment **simulation**
- [x] Next.js frontend: landing, explore, Home, My Money, Pay (amount-first), checkout, Plan, Get Paid, Earn, Activity, Account — responsive 320→1440, no overflow
- [x] Surfpool mainnet-fork execution tests (7) incl. adversarial + rollback; 2 real bugs found and fixed
- [x] Cloudflare Worker deployed: https://tally-api.tally-fin-9677b8c0.workers.dev (D1 `tally` migrated; secrets set; free-plan health/wallet calls 0.6s/1.4s; payment-prep CPU still unmeasured)
- [x] Vercel deployment: https://the-tally-app.vercel.app (also https://tally-app-bibidees-projects.vercel.app)
- [ ] Privy dashboard: add `https://the-tally-app.vercel.app` (and the second alias) under Allowed origins; then browser login + signing smoke test
- [ ] First real mainnet transaction with a funded, eligible user after the security/eligibility gates (not claimed)
- [ ] Rotate keys that were pasted in chat (Helius, Jupiter, CoinGecko, Privy secret)
