# Limitations and honest status

| Area | Status |
|---|---|
| Provider keys (CoinGecko, Helius, Jupiter, Privy) | **Validated live** (`evidence/provider-validation.json`) |
| Valuation / CoinGecko intelligence on real wallets | **Live, verified in browser and API** |
| Mainnet payment | Built + **simulated live** against mainnet; **not broadcast** by this build |
| Swap + settlement, Earn, rollback, adversarial | **Executed on a Surfpool fork** of mainnet, *not* mainnet settlement |
| Privy onboarding | Server side **tested** (ES256 tokens against a local JWKS, embedded vs external wallet linking, audience/issuer/expiry/foreign-key rejection). The Privy iframe, email OTP and in-browser signing UI are **not automated** (sandbox blocks Privy hosts); a human sign-in on the production site worked during development |
| Cloudflare Worker + Vercel production deployment | Deployed from `main`; see PROGRESS.md |
| Worker free-plan CPU | **Measured on production** (`docs/CPU.md`): heavy calls run 26 to 44 ms CPU at p50/p99, above the documented 10 ms, yet no invocation was rejected in about 130 observed. Retained on the free plan; not guaranteed. Earn withdraw construction not measured (no position) |
| Mobile-network (Nigeria) latency | Not measured. Jupiter support has confirmed no restriction for Nigerian users or Cloudflare Workers (provider statement, relayed by the owner) |
| Legal / eligibility review, third-party security audit | Not done. Real-funds access should be gated per jurisdiction before opening broadly |
| Official hackathon deadline | Unverified (14 Dec was the working assumption) |
| Surfpool venues | Fork tests restrict Jupiter to deterministic AMMs (Raydium CLMM, Orca Whirlpool, Meteora DLMM) because price-feed-driven venues need a live slot |

Reference-currency amounts are denominations only, recipients always receive USDC. Earn rates are variable and not guaranteed.
