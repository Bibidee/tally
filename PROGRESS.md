# Engineering log

A dated record of what was built, what was verified and at which evidence level, and what remains limited. Evidence levels are defined in [docs/EVIDENCE.md](docs/EVIDENCE.md): A offline, B live provider or production API or simulation, C Surfpool fork (local, not mainnet), D finalized mainnet settlement, M manual testing reported by the maintainer.

## Current status
- **Tests:** offline 373, live provider 11, Surfpool fork 7, responsive browser checks on production 50/50, production API journey 13/13, goals-and-alerts production journey 12/12, scheduled-monitor probe passed.
- **Mainnet:** six finalized transactions (direct payment, SOL-funded swap payment, two Earn deposits, one full and one partial Earn withdrawal), each re-read independently from RPC ([docs/EVIDENCE.md](docs/EVIDENCE.md)).
- **Genuine limitations:** the Phantom "dApp could be malicious" warning, which was intermittent, is reported cleared after Phantom's review (maintainer-reported, root cause unknown); edge CPU on heavy routes exceeds the 10 ms Free-plan target and the internal p50 5 ms / p99 8 ms goal was not met; swap payments funded by tokens other than SOL are verified only on a fork; cross-device testing is manual with no automated wallet or browser matrix; no third-party security audit. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Milestones

### Foundation
- Monorepo: engine (integer money math, valuation, planner, goals, gap alerts, adversarial transaction validator, reconciliation), provider adapters (CoinGecko, Jupiter, Helius, Privy), Cloudflare Worker API on D1, Next.js app.
- Accessible value split into direct USDC, independently quoted proceeds, unassessed assets and actionable capacity; unavailable quotes are never counted. Stored bill allocations feed Plan without double counting.
- Fraud and eligibility controls: invoice limits, first-time-recipient and new-account warnings with acknowledgement, self-pay and no-SOL checks.
- Privy signer selection (embedded and external wallets) with JWT and signing-path tests.

### Execution safety
- Invoice reservation and attempt transition are one atomic D1 batch. A network refusal does not release the invoice, because the signed bytes may still land; release happens only after the blockhash can no longer land and the signature is absent. Orphan-reservation recovery fails closed. Receipt finality is monotonic.
- Wallet-modified transactions: blockhash bound to the review, extra instructions limited to read-only guards validated by discriminator, account count, size and privilege rules, modified bytes re-simulated before reservation. Earn validator decodes the lend instruction.
- Earn reconciliation: exact asset and share deltas, full redemption must leave zero shares, exchange-rate bounds, no other mint may move.
- Wallet-appended guard assertions after the settlement transfer, and large wallet-guarded Earn deposits, were found in manual testing and handled by narrowing the validator rule (settlement must be the last financial instruction) and deriving the guard bound from the transaction. Regression fixtures use the real guard shapes (`tests/fixtures/`).
- Simulation retries only on exactly `BlockhashNotFound` against identical bytes; lag-only failures say so instead of blaming the wallet.

### Intelligence and product
- CoinGecko drives market value, liquidity, concentration, volatility and local-currency conversion; one shared price resolver (main feed, then on-chain fallback for unlisted mints) serves portfolio, affordability and payment preparation. Unknown values stay unknown, never zero or a loss.
- Affordability for an exact amount from live Jupiter quotes; conversion estimates are labelled estimates, not guaranteed proceeds.
- Plan: recurring bills with a 30-day timeline, token earmarks, savings goals, gap alerts, a pre-payment impact preview and a bounded Cloudflare Cron monitor ([docs/GOALS_ALERTS.md](docs/GOALS_ALERTS.md)). Migration 0005 applied to production D1.
- Token logos by mint, auto-refresh after settlement, authenticated CSV statement export (formula-injection safe), jlUSDC treated as an Earn position and rejected as a payment funding asset.

### Verification
- Mainnet: direct 0.1 USDC payment, SOL-funded swap payment, Earn deposit 0.1 USDC and full withdrawal, Earn deposit 0.5 USDC and partial withdrawal 0.25 USDC. Details and Solscan links in [docs/EVIDENCE.md](docs/EVIDENCE.md).
- Production Worker CPU measured and published, including the cases where targets were not met ([docs/CPU.md](docs/CPU.md)). The Free plan was kept.
- Production API journeys, a Privy test-account sign-in, a scheduled-monitor probe and a responsive browser suite are recorded in [`evidence/`](evidence).
- Jupiter support statements (ExactOut not recommended, mainnet-only, no restriction on Cloudflare Workers) are recorded as provider statements, not independently verified.

## Known open items
- Phantom warning reported cleared after review (maintainer-reported); cause never established; review pack kept for reference ([docs/PHANTOM_REVIEW.md](docs/PHANTOM_REVIEW.md)).
- CPU targets not met; withdrawal CPU bounded, not isolated per request.
- Concurrency tests rely on D1's atomic conditional UPDATE; the local shim serialises calls, so those tests do not prove true parallelism.
- Embedded-wallet signing, ordinary email delivery and an automated cross-device matrix are untested.
- Authenticated Plan, goals and alerts screenshots are not included.
