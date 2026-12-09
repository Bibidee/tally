# Limitations and honest status

| Area | Status |
|---|---|
| Provider keys (CoinGecko, Helius, Jupiter, Privy) | **Validated live** (`evidence/provider-validation.json`) |
| Valuation / CoinGecko intelligence on real wallets | **Live, verified in browser and API** |
| Mainnet payment | Built + **simulated live** against mainnet; **not broadcast** by this build |
| Swap + settlement, Earn, rollback, adversarial | **Executed on a Surfpool fork** of mainnet — *not* mainnet settlement |
| Privy email onboarding, wallet creation, in-browser signing | Implemented per Privy docs; **not exercised end-to-end** here (sandbox blocks Privy iframe/WalletConnect hosts) |
| Cloudflare Worker + Vercel production deployment | See PROGRESS.md for current status |
| Worker free-plan CPU limit | Unverified for payment preparation |
| Mobile-network (Nigeria) latency | Not measured |
| Legal / eligibility review, third-party security audit | Not done. Real-funds access should be gated per jurisdiction before opening broadly |
| Official hackathon deadline | Unverified (14 Dec was the working assumption) |
| Surfpool venues | Fork tests restrict Jupiter to deterministic AMMs (Raydium CLMM, Orca Whirlpool, Meteora DLMM) because price-feed-driven venues need a live slot |

Reference-currency amounts are denominations only — recipients always receive USDC. Earn rates are variable and not guaranteed.
