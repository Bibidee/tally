# Progress

- [x] Monorepo, engine (integer money math), adapters, adversarial transaction validator, reconciliation (109 offline tests)
- [x] Worker API + D1 schema (applied to remote D1 `tally`)
- [x] Live provider validation; live mainnet payment **simulation**
- [x] Next.js frontend: landing, explore, Home, My Money, Pay (amount-first), checkout, Plan, Get Paid, Earn, Activity, Account — responsive 320→1440, no overflow
- [x] Surfpool mainnet-fork execution tests (7) incl. adversarial + rollback; 2 real bugs found and fixed
- [ ] Cloudflare Worker deployment — **blocked on a scoped `CLOUDFLARE_API_TOKEN` + account id** (bundle verified: 1.86 MB)
- [ ] Vercel deployment — waits on the Worker URL
- [ ] Privy dashboard: add the Vercel origin; browser login + signing smoke test
- [ ] First real mainnet transaction with a funded, eligible user after the security/eligibility gates (not claimed)
- [ ] Rotate keys that were pasted in chat (Helius, Jupiter, CoinGecko, Privy secret)
