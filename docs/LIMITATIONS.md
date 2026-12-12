# Limitations and honest status

| Area | Status |
|---|---|
| Provider keys (CoinGecko, Helius, Jupiter, Privy) | **Validated live** (`evidence/provider-validation.json`) |
| Valuation / CoinGecko intelligence on real wallets | **Live, verified in browser and API** |
| Mainnet payment | Direct USDC payment **settled and finalized on mainnet** (level D); six finalized transactions in total, see `docs/EVIDENCE.md` |
| SOL-funded swap + settlement (0.1 USDC) | **Settled and finalized on mainnet** (level D, `evidence/mainnet-swap-payment-verification.json`) |
| Swaps from other tokens, rollback, adversarial | **Executed on a Surfpool fork** of mainnet, *not* mainnet settlement |
| Earn deposit and full withdrawal (0.1 USDC); deposit 0.5 USDC and partial withdrawal 0.25 USDC | **Settled and finalized on mainnet** (level D, `evidence/mainnet-earn-verification.json`). Other amounts and wallets are not verified |
| Phantom "dApp could be malicious" warning | Was intermittent; after applying to Phantom's review the maintainer reports it no longer appears (allowlisted or lifted). Maintainer-reported only: Phantom's action and the root cause were not recorded, and other wallet versions are untested. Nothing was bypassed; see `docs/PHANTOM_REVIEW.md` |
| Conversion value of tokens under $0.50 | Not requested automatically; available on demand ("Check conversion value", cached 5 min). Tokens neither CoinGecko feed prices stay unvalued |
| Privy onboarding | Server side **tested**; an automated Privy test-account sign-in passed (authenticated Worker calls, embedded-wallet detection). **Not tested:** automated financial signing, embedded-wallet signing, ordinary email delivery |
| Cloudflare Worker + Vercel production deployment | Deployed from `main`; see PROGRESS.md |
| Worker free-plan CPU | **Measured on production** (`docs/CPU.md`): heavy calls run 26 to 44 ms CPU at p50/p99, above the documented 10 ms, yet no invocation was rejected in about 130 observed. Retained on the free plan; not guaranteed. Earn withdrawal CPU bounded by one production minute (max 36.7 ms, p50 5.4 ms), not isolated per request |
| Mobile-network (Nigeria) latency | Not measured. Jupiter support has confirmed no restriction for Nigerian users or Cloudflare Workers (provider statement, not independently verified) |
| Legal / eligibility review, third-party security audit | Not done. Real-funds access should be gated per jurisdiction before opening broadly |
| Surfpool venues | Fork tests restrict Jupiter to deterministic AMMs (Raydium CLMM, Orca Whirlpool, Meteora DLMM) because price-feed-driven venues need a live slot |

Reference-currency amounts are denominations only, recipients always receive USDC. Earn rates are variable and not guaranteed.

* **Goals and gap alerts:** planning only. Progress uses the same conservative accessible value as bills (each asset quoted on its own, not a guaranteed combined amount) and is recalculated on read; the Worker has no per-user history of progress. A bill or goal that was never reliably covered gets a deadline warning when due soon, but not a "became underfunded" alert. Alerts are in-app only (no push or email). The scheduled monitor checks at most 2 recently active users per 15-minute tick (about 190 user-checks a day on the free tier), so with many users an alert can lag by hours until the user opens Plan, which evaluates immediately. Monitoring is skipped for a user whose market data is unavailable or stale; it never turns missing data into an alert. Earn deposits are not yet included in the pre-sign impact preview (Pay only).

## Additional honest limits (documentation audit)
* **Manual desktop and mobile testing is maintainer-reported** (including payment-request QR scanning across devices); specific browsers, OS versions and devices were not recorded.
* **Mobile checks (maintainer-reported):** Signing, payments, Earn, partial and full withdrawal, affordability, recipient warnings, portfolio analysis, currency switching and CSV download were tested by hand with an external wallet. Only on-chain transactions leave a checkable artifact.
* **Automated cross-device signing coverage: none.** Cross-device use is verified manually only; there is no automated iOS/Android wallet matrix.
* **Swap payments funded by non-SOL tokens** are verified on a fork only, not on mainnet.
* **Phantom warning** reported cleared after review (maintainer-reported, not independently verified); root cause unknown.
* **Cloudflare CPU** above the 10 ms Free target on heavy routes; internal p50 5 ms / p99 8 ms goal not met.
* **Monitor capacity:** about 190 user-checks a day (2 users x 96 ticks); alerts may lag when many users are active.
* **Authenticated Plan/goals/alerts screenshots** are not included; no sign-in test credentials were available here, and none were staged.
