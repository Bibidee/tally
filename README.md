<p align="center">
  <img src="docs/img/landing-desktop.webp" alt="TALLY landing page" width="900">
</p>

<h1 align="center">TALLY</h1>
<p align="center"><b>What your on-chain money is really worth.</b><br>
Personal finance for Solana: see what you can actually spend, plan around it, get paid, pay exactly, and earn, all signed by you.</p>

<p align="center">
  <a href="https://the-tally-app.vercel.app"><b>Live app</b></a> ·
  <a href="https://the-tally-app.vercel.app/demo?v=money"><b>Demo (sample data)</b></a> ·
  <a href="https://tally-api.tally-fin-9677b8c0.workers.dev/v1/health">API health</a> ·
  <a href="docs/DEMO.md">Demo script</a>
</p>

---

## The problem

A wallet shows a number: your balances multiplied by market prices. That number is not what you can spend. Selling a thinly traded token moves its price, a token with no live route cannot be sold at all, and a bill due in naira or euros is paid from the dollars you can really raise, not the ones on the screen. People find the gap at the worst moment: at checkout, or when a payment fails.

## What TALLY does differently

A conventional wallet answers "what is the market price of what I hold?". TALLY answers **"what can I actually spend, and when?"**

| Conventional wallet | TALLY |
|---|---|
| One headline balance at market price | Two numbers: market reference value, and estimated accessible value as USDC after live routes and slippage protection |
| Hides the difference | Shows the **gap** and explains it per asset (thin liquidity, no route, concentration, volatility) |
| Swap, then hope | Checks a specific amount before you pay: which assets can cover it, at what worst-case cost |
| You must hold the exact token | You pay in any covered asset; the recipient receives **exactly** the requested USDC |
| Bills live in a notes app | Recurring bills, a 30-day timeline and earmarks that show which bills are covered |
| Yield is a separate app | Earn (Jupiter Lend) shown separately from spendable money, with exact reconciliation after each action |

Unknown is never shown as zero. If a price or route is missing or stale, the figure is hidden and labelled rather than guessed.

## Screens

Screens below are captured from the production deployment. The `/demo` views use **sample data** and are labelled that way in the app; they are not a real wallet.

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

Plan (bills, earmarks, 30-day timeline) requires sign-in and has no public sample view, so no screenshot is included rather than a staged one.

## Walkthrough

- **My Money.** Market reference value next to estimated accessible USDC, with the gap and the reason for each asset. Any public Solana address can be explored read-only at `/explore/<address>`. Small tokens that were not quoted are reported as *not checked* (separately from measured conversion loss) and can be checked on demand; tokens missing from CoinGecko's main price feed fall back to its on-chain price (labelled as a rough reference); unknown stays unknown; an Earn deposit (jlUSDC) is shown as *In Earn, not spendable*.
- **Pay.** Enter an amount; TALLY returns which assets can cover it from live Jupiter quotes, then builds one atomic transaction (swap, if needed, plus exact USDC transfer). You review the validated effects, then sign in your wallet.
- **Plan.** Savings goals and gap alerts sit beside bills (see `docs/GOALS_ALERTS.md`): bills are served first, goals share what is left, and alerts are in-app warnings that never lock or block anything. Recurring bills, a 30-day timeline, and earmarks that set assets aside (planning only, nothing is locked) so coverage is computed against what is really free.
- **Get Paid.** Create a payment request with a reference amount in your currency. It is settled and detected on-chain, can be paid once, and a second payment is refused or flagged.
- **Earn.** Deposit or withdraw USDC on Jupiter Lend. Rates and liquidity are read live and cross-checked on-chain; the position is shown apart from spendable money.
- **Activity.** Every action with its evidence level. "Prepared" means nothing was sent; only transactions verified on-chain become receipts, and finality never regresses. Balances, Earn positions and Activity refresh by themselves after a verified settlement. **Export statement** downloads a CSV of every verified record in a date range (not just the latest 100), with fees, signatures and Solscan links, safe against spreadsheet formula injection.

## CoinGecko: the intelligence layer

Without CoinGecko, TALLY would be a swap button. CoinGecko supplies the judgement about whether a number can be trusted.

| CoinGecko signal | What TALLY does with it |
|---|---|
| Mint-keyed token prices | Market reference value of every holding |
| USDC price ratio to local currency | NGN, EUR, GBP and other display currencies, bill and invoice reference amounts |
| On-chain pool liquidity, 24h volume, pool count | Flags thin or low-volume assets and sizes the quote gap |
| Token info: top-10 holder share, GT score | Concentration risk flag |
| 7-day on-chain OHLCV | Volatility flag and "why did it change" attribution |

The headline feature, **reference value minus quote-verified accessible value**, only exists because CoinGecko gives an independent view to compare against Jupiter's executable quotes. Each number carries provenance and confidence; stale or missing data hides the figure. Calls use a TTL cache, in-flight de-duplication, 429 back-off and a bounded fan-out per load. Details: [docs/COINGECKO.md](docs/COINGECKO.md).

## Solana: where it matters

- **Atomic settlement.** Swap and transfer are one transaction. The recipient's USDC delta equals the request exactly or nothing happens. TALLY uses an exact-in solver with an enforced minimum output (ExactOut is never used, matching Jupiter's guidance).
- **Self-custody.** TALLY never holds keys or funds and never signs. Privy provides sign-in and an embedded or linked wallet; the user signs every transaction.
- **Verification, not trust.** Before signing, the exact transaction is checked against the reviewed effects (programs, accounts, amounts, blockhash, any wallet-added instruction). Before sending it is simulated again.
- **Lending.** Earn uses Jupiter Lend with on-chain verification of rates and exact balance deltas.
- **Recovery that cannot double charge.** If the network refuses a submission, the request stays locked until the blockhash can no longer land and the signature is absent; only then is it released. While locked, the page says the payment has most likely not been charged but that this cannot be confirmed until the final check finishes.

## Architecture

```mermaid
flowchart LR
  U[User and wallet] --> W[Next.js app on Vercel]
  W -->|"/v1 API"| A[Cloudflare Worker, Hono]
  A --> D[(D1: requests, attempts, receipts, bills, goals, alerts)]
  A --> CG[CoinGecko: prices, liquidity, risk, FX]
  A --> J[Jupiter: quotes, swap build, Lend]
  A --> H[Helius RPC: balances, simulation, status]
  W --> P[Privy: sign-in, wallet]
  A --> V{{Validator and reconciler}}
  V -->|"checks signed bytes"| H
  C[Cron: reconcile every 5 min; coverage monitor every 15 min] --> A
```

`packages/engine` holds pure logic (money math, valuation, planner, validator, reconciliation); `packages/adapters` wraps providers; `apps/api` is the Worker; `apps/web` is the app; `packages/contracts` defines shared types. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Evidence and testing

| Suite | Result | What it proves |
|---|---|---|
| Offline (`npm test`) | 373 passing | Math, validator, reservation races, recovery, reconciliation, API; evidence level A |
| Live (`npm run test:live`) | 11 passing | Real providers, payment **simulated** against mainnet, nothing broadcast; level B |
| Surfpool fork (`npm run test:fork`) | 7 passing, Surfpool 1.9.0 | Settlement on a **local fork of mainnet state**; not mainnet; level C |
| Earn CPU probe | 7 passing | Measurement harness |
| Production journey | 13/13 | Throwaway keypair, no funds, nothing broadcast |
| Production responsive e2e | 50/50 | Signed-out and demo views, mobile and desktop |

**Level D (mainnet settlement): six finalized mainnet transactions, all prepared by TALLY and independently re-read from an RPC node** (`evidence/mainnet-transactions.json`):

| # | Transaction | Slot | Verified effect |
|---|---|---|---|
| 1 | Direct USDC payment `2K4iek…puSg3J` | 480327355 | recipient +100000 base units (0.1 USDC), exact |
| 2 | SOL-funded atomic swap and settlement `4kNeAD…KexoB` | 480339731 | 0.001809844 SOL swapped into 101399 base units of USDC: recipient +100000 exact, **payer kept the 1399 surplus**, network fee 11677 lamports, no rent paid; recipient balance 0.2 USDC afterwards |
| 3 | Earn deposit `2Bttvm…D4aUYP` | 480337997 | wallet USDC -100000, shares +93211, fee 80000 lamports |
| 4 | Earn full withdrawal `YPCopP…3FSjBD` | 480338381 | shares -93211 (0 left), USDC +99998, fee 80000 lamports |
| 5 | Earn deposit, 0.5 USDC `3kBeQx…tbY6TQ` | 480341529 | wallet USDC -500000, shares +466059, fee 80000 lamports |
| 6 | Earn **partial** withdrawal, 0.25 USDC `3sHgWY…ZdnMaA` | 480341853 | wallet USDC +250000 exactly, shares -233031; 233028 shares remain, redeemable for 249998 base units (0.249998 USDC) |

Per-transaction detail: `evidence/mainnet-payment-verification.json`, `evidence/mainnet-swap-payment-verification.json`, `evidence/mainnet-earn-verification.json`. **Not verified on mainnet:** swap payments funded by tokens other than SOL, and other wallets or amounts. Fork execution and simulation are never presented as settlement. See [docs/EVIDENCE.md](docs/EVIDENCE.md), [docs/TESTING.md](docs/TESTING.md) and `evidence/`.

## Run it locally

Requirements: Node 22 or newer.

```bash
git clone https://github.com/Bibidee/tally && cd tally
npm install                       # .npmrc sets legacy-peer-deps
cp .env.example apps/api/.dev.vars   # fill in your own keys; never commit
npm run dev:api                   # Worker on localhost
npm run dev:web                   # Next.js app
npm test                          # offline suite, no keys needed
npm run typecheck
```

Server-side keys (Worker secrets or `apps/api/.dev.vars`): `COINGECKO_API_KEY`, `JUPITER_API_KEY`, `HELIUS_API_KEY`, `PRIVY_APP_SECRET`, `PRIVY_APP_ID`. The web app receives only `NEXT_PUBLIC_PRIVY_APP_ID` and `NEXT_PUBLIC_API_URL`. Run the offline tests in a clean environment (no provider keys exported). Live and fork suites need provider keys; the fork suite needs the Surfpool binary. Deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Security model

- Non-custodial: no private keys on the server; every transaction is signed by the user.
- Provider keys are server-side only; the browser sees two public variables.
- The signed transaction is validated against the reviewed one (core digest, blockhash, wallet-added instructions, lend instructions) and re-simulated before send.
- Invoice reservation and attempt state change in one atomic D1 batch; rate limits, per-transaction cap (10,000 USDC) and eligibility rules apply.
- Details and threat notes: [docs/SECURITY.md](docs/SECURITY.md).

## Honest limitations

- Mainnet settlement is verified for six transactions from one wallet: a direct USDC payment, a SOL-funded swap payment, and two Earn cycles (0.1 USDC deposit with full withdrawal; 0.5 USDC deposit with a 0.25 USDC partial withdrawal). Swap-and-settle is verified for one SOL-funded payment only; other input tokens and other wallets or amounts are unverified. The Earn deposit refusal seen earlier was diagnosed from the production audit log (the wallet added 11 guards; a fixed cap of 8 refused it) and corrected.
- The Worker's measured edge CPU (for example wallet analysis p50 7.6 ms, Earn deposit prep p50 about 18 ms) exceeds the 10 ms Cloudflare Free target for some routes; see [docs/CPU.md](docs/CPU.md). Earn withdrawal edge CPU is bounded, not isolated: the production minute that contained the real withdrawal peaked at 36.7 ms (p50 5.4 ms, 7 requests, no errors); Cloudflare does not expose per-request CPU.
- Signed-in UI journeys were not exercised end to end in this environment; API journeys and signed-out UI were.
- Surfpool results are a local fork, not mainnet.
- Mainnet only; assets with no live Jupiter route are shown as reference only.

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Goals and alerts](docs/GOALS_ALERTS.md) · [CoinGecko](docs/COINGECKO.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Evidence](docs/EVIDENCE.md) · [CPU](docs/CPU.md) · [Limitations](docs/LIMITATIONS.md) · [Deployment](docs/DEPLOYMENT.md) · [Demo](docs/DEMO.md) · [Owner actions](docs/OWNER_ACTIONS.md) · [Progress](PROGRESS.md)

Price data by CoinGecko.
