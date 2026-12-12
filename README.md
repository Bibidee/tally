<p align="center">
  <img src="docs/img/landing-desktop.webp" alt="TALLY landing page" width="900">
</p>

<h1 align="center">TALLY</h1>
<p align="center"><b>What can your on-chain money actually pay for?</b><br>
Personal finance for Solana: see what you can really spend, plan bills and savings goals around it, check the effect of a payment before you sign, get paid, pay exactly, and earn. You sign everything; TALLY never holds keys.</p>

<p align="center">
  <a href="https://the-tally-app.vercel.app"><b>Live app</b></a> ·
  <a href="https://the-tally-app.vercel.app/demo?v=money"><b>Sample-data demo</b></a> ·
  <a href="https://tally-api.tally-fin-9677b8c0.workers.dev/v1/health">API health</a> ·
  <a href="docs/DEMO.md">3-minute demo script</a> ·
  <a href="#genuine-mainnet-evidence"><b>Six mainnet transactions</b></a> ·
  <a href="docs/EVIDENCE.md">Evidence</a>
</p>

<p align="center"><sub>Built for the CoinGecko × Superteam Long Tail Consumer Apps track. Price and market data provided by <a href="https://www.coingecko.com">CoinGecko</a>.</sub></p>

---

## Explore it in two minutes, no wallet and no funds

A judge never needs to fund or connect anything:

| What | Where |
|---|---|
| Landing page and product overview | https://the-tally-app.vercel.app |
| My Money on **sample data** (labelled) | [/demo?v=money](https://the-tally-app.vercel.app/demo?v=money) |
| Other sample-data screens | [pay](https://the-tally-app.vercel.app/demo?v=pay) · [review](https://the-tally-app.vercel.app/demo?v=review) · [get paid](https://the-tally-app.vercel.app/demo?v=getpaid) · [earn](https://the-tally-app.vercel.app/demo?v=earn) · [activity](https://the-tally-app.vercel.app/demo?v=activity) · [home](https://the-tally-app.vercel.app/demo?v=home) |
| **Real CoinGecko-driven analysis of a real mainnet wallet**, read-only, no sign-in | [/explore/5asemAh4QzQSEKbY6Zm24hZ6fWv6T8Kiiin2P7DcFkqP](https://the-tally-app.vercel.app/explore/5asemAh4QzQSEKbY6Zm24hZ6fWv6T8Kiiin2P7DcFkqP) (the public test wallet behind the mainnet evidence); paste any other public address on the landing page |
| Live service health, providers and enabled flows | [/v1/health](https://tally-api.tally-fin-9677b8c0.workers.dev/v1/health) |
| Proof of real settlement | [six finalized mainnet transactions](#genuine-mainnet-evidence) with explorer links |
| Reproduce the tests without keys | `npm install && npm test` (373 offline tests) |

Signed-in features (Pay, Get Paid, Earn, Plan, goals and alerts) need an email or wallet sign-in; they were exercised by production API journeys with throwaway keys and by manual testing with real funds, as described below.

## The problem

A wallet shows one number: balances multiplied by market prices. That number is not what you can spend. Selling a thinly traded token moves its price, a token with no live route cannot be sold at all, and a bill due in naira or euros is paid from the dollars you can actually raise, not the ones on the screen. People find the gap at the worst moment: at checkout, or when a payment fails.

## What is different

A conventional wallet answers "what is the market price of what I hold?". TALLY answers **"what can I spend, what is it already promised to, and what happens if I pay this?"**

| Conventional wallet | TALLY |
|---|---|
| One headline balance at market price | Two numbers: market reference value, and **estimated** accessible value as USDC after live routes and slippage protection |
| Hides the difference | Shows the **gap** and explains it per asset (thin liquidity, no route, concentration, volatility). Quotes are estimates, never guaranteed proceeds |
| Unknown tokens look like zero or like a loss | Unknown stays **unknown**: no price, not checked and no route are reported as exactly that, never as a loss |
| Swap, then hope | Checks a specific amount first: which assets can cover it, at what worst-case cost, and what it does to your bills and goals |
| Bills in a notes app | Recurring bills, **savings goals** and a 30-day timeline against the same spendable money, bills first, nothing counted twice |
| Silence until it fails | In-app **gap alerts** when coverage slips, deduplicated, resolved on recovery, and never raised from missing or stale data |
| You must hold the exact token | You pay in any covered asset; the recipient receives **exactly** the requested USDC |
| Yield is a separate app | Earn (Jupiter Lend) shown separately from spendable money, with exact reconciliation after each action |

Goals, earmarks and alerts are **planning records**. They never lock funds, never restrict spending, never trigger a transaction and never ask for a signature.

## The connected decision

One flow, one set of numbers (details in [docs/DEMO.md](docs/DEMO.md)):

1. **Market value** of every holding (CoinGecko, by mint address).
2. **Accessible funds**: what live Jupiter quotes say each asset could become in USDC, net of a fee reserve; Earn deposits, pending income and unassessed assets kept apart.
3. **Upcoming commitments**: recurring bills, served first by due date and priority.
4. **Savings goals**: funded only from what bills leave, by priority and deadline; token earmarks counted once.
5. **Spending impact**: before signing, the Pay screen shows which bills and goals a payment would change.
6. **Actual settlement**: one atomic transaction, validated against what you reviewed, signed in your wallet, then reconciled from chain data.

## CoinGecko: the intelligence layer

Without CoinGecko, TALLY would be a swap button. CoinGecko supplies the judgement about whether a number can be trusted, and one shared price resolver feeds portfolio analysis, affordability and payment preparation.

| CoinGecko signal | What TALLY does with it |
|---|---|
| Mint-keyed token prices | Market reference value of every holding |
| **On-chain (DEX) token prices, as a fallback** | Long-tail tokens the main feed does not list get a rough, clearly labelled price (no timestamp, never shown as fresh). Still no price means unknown, not zero |
| USDC price ratio to local currency | NGN, EUR, GBP and other display currencies; bill, goal and invoice reference amounts |
| On-chain pool liquidity, 24h volume, pool count | Thin or low-volume flags and the size of the quote gap |
| Token info: top-10 holder share, GT score | Concentration risk flag |
| 7-day on-chain OHLCV | Volatility flag and "why did it change" attribution |
| Token info images | Logos resolved by mint address |

CoinGecko is not decoration: a live test (`tests/live/api.live.ts`, "CoinGecko is indispensable") disables the CoinGecko adapter and checks that valuation, risk flags and planning visibly degrade (provenance reports CoinGecko as unavailable) while Solana ownership data stays intact. Affordability cannot size a conversion without a CoinGecko reference price: it refuses with `NO_REFERENCE_PRICE` instead of guessing, and payment preparation, bills and goals use the same resolver.

The headline figure, **reference value minus quote-verified accessible value**, only exists because CoinGecko gives an independent view to compare against Jupiter's executable quotes. Each number carries provenance and confidence; stale or missing data hides the figure. Calls use a TTL cache, in-flight de-duplication, 429 back-off and bounded fan-out. Details: [docs/COINGECKO.md](docs/COINGECKO.md).

## Solana: where execution matters

- **Atomic settlement.** Swap and transfer are one transaction. The recipient's USDC delta equals the request exactly or nothing happens. TALLY solves an exact-in amount with an enforced minimum output (ExactOut is never used, matching Jupiter's guidance).
- **Self-custody.** TALLY never holds keys or funds and never signs. The user signs every transaction in their own wallet.
- **Verification, not trust.** The signed bytes are checked against the reviewed effects (programs, accounts, amounts, blockhash, any wallet-added instruction) and re-simulated before broadcast. Receipts exist only after trusted RPC shows matching balance deltas.
- **Lending.** Earn uses Jupiter Lend with on-chain verification of rates and exact asset and share deltas.
- **Recovery that cannot double charge.** A refused submission stays locked until the blockhash can no longer land and the signature is absent; only then is it released.

## Genuine mainnet evidence

There are **six finalized mainnet transactions**, prepared by TALLY, signed by a real wallet and independently re-read from an RPC node (index: [`evidence/mainnet-transactions.json`](evidence/mainnet-transactions.json)):

| # | Transaction | Signature | Slot | Verified effect |
|---|---|---|---|---|
| 1 | Direct USDC payment | [`2K4iek…puSg3J`](https://solscan.io/tx/2K4iekqNe18R92AnsuCJu1J7ioGp2NPPBse67b9CNSbpgkksuJpbVkhtxHRR6KYmVD3mRQ35L6JqMCQNjBpuSg3J) | 480327355 | recipient +100000 base units (0.1 USDC), exact |
| 2 | SOL-funded atomic swap and settlement | [`4kNeAD…KAexoB`](https://solscan.io/tx/4kNeADk8juBFzwtCJ4sQHDHbeNv9yQVrfktwCTTjzkxEJYnMcgWtSzdL6LcYrsjZnHQa6Zsixr9qQ2r3y2KAexoB) | 480339731 | 0.001809844 SOL swapped into 101399 base units of USDC: recipient +100000 exact, **payer kept the 1399 surplus**, fee 11677 lamports, no rent paid |
| 3 | Earn deposit, 0.1 USDC | [`2Bttvm…D4aUYP`](https://solscan.io/tx/2Bttvm2dYWJsGkLkLy1hcy6zDPP3FyWaEwkTrBv2WKrWAyEfcXvHgEzi9DcCQFmC8NRoAj6N9647wcRHd6D4aUYP) | 480337997 | wallet USDC -100000, shares +93211 |
| 4 | Earn full withdrawal | [`YPCopP…3FSjBD`](https://solscan.io/tx/YPCopPpLPrRGLo2kw1PAgryQN3NTauKb6o8boqSLBS2uCaQ55rHtEmztySVutYRpdyX39tbEDsa9yz6Ga3FSjBD) | 480338381 | shares -93211 (none left), USDC +99998 |
| 5 | Earn deposit, 0.5 USDC | [`3kBeQx…tbY6TQ`](https://solscan.io/tx/3kBeQxmPsNjmUGVi7vLZFAP9Lysf7GV97NGfUDuaH9LtmnH3C3G2M773vf5ytRijZU19XKxSBm8ytR4HxutbY6TQ) | 480341529 | wallet USDC -500000, shares +466059 |
| 6 | Earn **partial** withdrawal, 0.25 USDC | [`3sHgWY…Z4nMaA`](https://solscan.io/tx/3sHgWYdiCoKh37vSX4hVxwBJAHGkR3crJ8PCSj3eT4CWAsHFpAB4AeWedA2m2tY9tNBKvBK5qT5oF7pe8dZ4nMaA) | 480341853 | wallet USDC +250000 exactly, shares -233031; 233028 remain, redeemable for 249998 base units |

Re-check any of them yourself: `node scripts/verify-mainnet-payment.mjs <signature>` (also `verify-mainnet-swap-payment.mjs`, `verify-mainnet-earn.mjs`). **Not verified on mainnet:** swap payments funded by tokens other than SOL, and other wallets or amounts. Fork execution and simulation are never presented as settlement.

The maintainer also confirms manual testing on both desktop and mobile, including the payment-request QR scanning flow across devices, and with an external wallet on mobile (signing, payments, Earn deposits, partial withdrawal, full redemption, affordability, first-time-recipient warnings, portfolio analysis, currency switching, CSV download). Only the on-chain transactions above leave a checkable artifact; the rest is reported, not recorded. See [docs/EVIDENCE.md](docs/EVIDENCE.md).

## Try it

- **Live app:** https://the-tally-app.vercel.app (sign in with email or a Solana wallet).
- **No sign-in:** open `/explore/<any Solana address>` for a read-only analysis of any public wallet, or the labelled sample-data views at `/demo`.
- **Plan, goals and alerts** need sign-in and have no public view, so **no authenticated Plan screenshot is included**: a staged one would be fabricated evidence. The production journeys that exercise them are in [`evidence/`](evidence) (see below).

## Screens

Captured from the production deployment. The `/demo` views use **sample data** and are labelled that way in the app; they are not a real wallet.

<p align="center">
  <img src="docs/img/money-desktop.webp" alt="My Money, desktop" width="62%">
  <img src="docs/img/money-mobile.webp" alt="My Money, mobile" width="22%">
</p>

| | Desktop | Mobile |
|---|---|---|
| Pay (can I afford it?) | <img src="docs/img/pay-desktop.webp" width="360"> | <img src="docs/img/pay-mobile.webp" width="120"> |
| Review before signing | <img src="docs/img/review-desktop.webp" width="360"> | <img src="docs/img/review-mobile.webp" width="120"> |
| Get Paid | <img src="docs/img/getpaid-desktop.webp" width="360"> | <img src="docs/img/getpaid-mobile.webp" width="120"> |
| Earn | <img src="docs/img/earn-desktop.webp" width="360"> | <img src="docs/img/earn-mobile.webp" width="120"> |
| Activity | <img src="docs/img/activity-desktop.webp" width="360"> | <img src="docs/img/activity-mobile.webp" width="120"> |

## What each screen does

- **My Money.** Market reference value beside estimated accessible USDC, with the gap and the reason per asset. Small tokens that were not quoted are *not checked* (separate from measured quote gap) and can be checked on demand; tokens missing from CoinGecko's main feed fall back to its on-chain price, labelled as a rough reference; tokens with no price stay *unknown*. A Jupiter Lend deposit (jlUSDC) shows as an Earn position, never as spendable.
- **Pay.** Enter an amount; live Jupiter quotes show which assets can cover it, and your plan shows what the payment would change. Then one atomic transaction (swap if needed plus the exact USDC transfer); you review the validated effects and sign.
- **Plan.** Recurring bills, a 30-day timeline, **savings goals** with deadlines and priorities, token earmarks (planning only, nothing locked) and **gap alerts**. Bills are served first; goals share what is left; Earn, pending income and unassessed assets are never counted. See [docs/GOALS_ALERTS.md](docs/GOALS_ALERTS.md).
- **Get Paid.** Payment requests with a reference amount in your currency; settled and detected on-chain, payable once; extra payments are flagged, not double counted.
- **Earn.** Deposit or withdraw USDC on Jupiter Lend, shown apart from spendable money. Rates are variable and not guaranteed.
- **Activity.** Every action with its evidence level; only verified transactions become receipts. **Export statement** downloads a CSV of every verified record in a date range, safe against spreadsheet formula injection.

## Architecture

```mermaid
flowchart LR
  U[User and wallet] --> W[Next.js app on Vercel]
  W -->|"/v1 API"| A[Cloudflare Worker, Hono]
  A --> D[(D1: requests, attempts, receipts, bills, goals, alerts)]
  A --> CG[CoinGecko: prices, on-chain prices, liquidity, risk, FX]
  A --> J[Jupiter: quotes, swap build, Lend]
  A --> H[Helius RPC: balances, simulation, status]
  W --> P[Privy: sign-in, wallet]
  A --> V{{Validator and reconciler}}
  V -->|"checks signed bytes"| H
  C1[Cron every 5 min: reconcile] --> A
  C2[Cron every 15 min: bounded coverage monitor] --> A
```

`packages/engine` holds pure logic (money math, valuation, planner, goals, gap alerts, validator, reconciliation); `packages/adapters` wraps providers; `apps/api` is the Worker; `apps/web` is the app; `packages/contracts` defines shared types. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Evidence and testing

Each kind of verification is reported separately and never as another.

| Kind | Result | Level |
|---|---|---|
| Offline automated (`npm test`) | **373 passing** | A |
| Live provider tests (`npm run test:live`) | **11 passing**: real providers, payment *simulated* against mainnet, nothing broadcast | B |
| Production API journey (`scripts/prod-journey.mjs`) | **13/13**, throwaway key, no funds, nothing broadcast | B |
| Goals-and-alerts production journey | **12/12**, two throwaway users incl. isolation | B |
| Scheduled monitor probe | Cloudflare Cron raised a deadline alert for a user who never opened Plan | B |
| Responsive browser checks on production | **50/50** (signed-out and sample-data views, 5 widths) | B |
| Surfpool fork (`npm run test:fork`) | **7 passing**, local fork of mainnet state, **not mainnet** | C |
| Privy test-account sign-in (automated) | Passed: authenticated Worker calls and embedded wallet detection. No automated financial signing; ordinary email delivery untested | B |
| Finalized mainnet settlement | **Six** transactions, independently re-read from RPC | D |
| Manual desktop and mobile testing | Maintainer-reported: external-wallet interaction (no Phantom warning observed after review), payment-request QR scanning across devices, desktop usability. Specific browsers, OS versions and devices not recorded | M |

Details and exact scope: [docs/TESTING.md](docs/TESTING.md), [docs/EVIDENCE.md](docs/EVIDENCE.md).

## Reproduce it

Requirements: Node 22 or newer.

```bash
git clone https://github.com/Bibidee/tally && cd tally
npm install                          # .npmrc sets legacy-peer-deps
cp .env.example apps/api/.dev.vars   # fill in your own keys; never commit
npm run dev:api                      # Worker on localhost
npm run dev:web                      # Next.js app
npm test                             # offline suite, no keys needed (373)
npm run typecheck
npm run check:docs                   # every doc link, path and headline figure
node scripts/verify-mainnet-payment.mjs <signature>   # re-read a finalized transaction from RPC
```

Server-side keys (Worker secrets or `apps/api/.dev.vars`): `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `HELIUS_API_KEY`, `PRIVY_APP_SECRET`, `PRIVY_APP_ID`. The web app receives only `NEXT_PUBLIC_PRIVY_APP_ID` and `NEXT_PUBLIC_API_URL`. Run the offline tests in a clean environment (no provider keys exported). The live suite needs provider keys; the fork suite also needs provider keys and the Surfpool binary. Deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Security model

- Non-custodial: no private keys on the server; every transaction is signed by the user.
- Provider keys are server-side only; the browser sees two public variables.
- The signed transaction is validated against the reviewed one (core digest, blockhash, wallet-added instructions, lend instructions) and re-simulated before send.
- Invoice reservation and attempt state change in one atomic D1 batch; rate limits, a per-transaction cap (10,000 USDC) and eligibility rules apply.
- Goals, earmarks and alerts are planning rows with no path to signing, submission or funds.
- Details and threat notes: [docs/SECURITY.md](docs/SECURITY.md).

## Honest limitations

- **Phantom warning: lifted after review; cause never established.** Phantom had intermittently shown "this dApp could be malicious" for TALLY. Following the project's application to Phantom, the maintainer reports that Phantom lifted the warning and it no longer appears. This is a maintainer report: Phantom's exact action was not recorded, there is no automated check for it, and other wallet versions were not tested. Nothing in TALLY was changed to hide or bypass the warning. Background: [docs/PHANTOM_REVIEW.md](docs/PHANTOM_REVIEW.md).
- **Mainnet scope.** Settlement is verified for six transactions from one wallet. Swap payments funded by tokens other than SOL are verified only on a local fork (level C).
- **Cross-device testing is manual, not automated.** The maintainer reports successful manual desktop and mobile testing, external-wallet signing and QR scanning across devices. There is no comprehensive automated cross-device suite: no automated financial signing, no embedded-wallet signing test, no recorded browser, OS or wallet-app matrix, and ordinary email delivery has not been tested.
- **Cloudflare CPU.** Measured edge CPU for heavy routes (for example Earn deposit preparation, production p50 17.6 ms and p99 67 ms) exceeds the 10 ms Free-plan target, and the internal p50 5 ms / p99 8 ms goal was not met. No invocation was rejected in the observed windows, but that is not a guarantee. Withdrawal CPU is bounded, not isolated (one production minute peaked at 36.7 ms). See [docs/CPU.md](docs/CPU.md).
- **Estimates, not promises.** Accessible value is an estimate from quotes at one moment, each asset quoted on its own, not a guaranteed combined amount.
- **Scheduled monitoring capacity.** The Cron monitor checks at most 2 recently active users every 15 minutes (about 190 checks a day on the free tier); with many users an alert can lag until the user opens Plan.
- **No third-party audit or legal review.** The security model is documented in [docs/SECURITY.md](docs/SECURITY.md) but has not been independently audited, and eligibility rules for any jurisdiction have not been reviewed.
- Mainnet only; assets with no live Jupiter route are shown as reference only. Surfpool results are a local fork, not mainnet.

All limitations: [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Goals and alerts](docs/GOALS_ALERTS.md) · [CoinGecko](docs/COINGECKO.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Evidence](docs/EVIDENCE.md) · [CPU](docs/CPU.md) · [Limitations](docs/LIMITATIONS.md) · [Deployment](docs/DEPLOYMENT.md) · [Demo](docs/DEMO.md) · [Submission checklist](docs/SUBMISSION.md) · [Phantom review](docs/PHANTOM_REVIEW.md) · [Engineering log](PROGRESS.md)

Price data by CoinGecko.
