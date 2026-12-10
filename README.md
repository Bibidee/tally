# TALLY, personal finance for on-chain money

TALLY shows what your Solana assets are *really* worth in your own currency, lets you plan bills against money you can actually
spend, get paid in USDC, pay exactly, and earn on idle USDC, with every transaction signed by you on Solana mainnet.

* **CoinGecko is the financial-intelligence layer.** Mint-keyed prices, FX (NGN and 10+ currencies), pool liquidity, 24h volume,
  top-holder concentration and 7-day range turn raw balances into a *reference value*, a quote-verified *accessible value*, and
  plain-language risk flags. Every figure carries provenance (live / cached / stale / unavailable). With CoinGecko disabled the product
  visibly degrades (non-USDC holdings become "unpriced", fiat/NGN totals and risk flags disappear, Plan coverage becomes "unknown");
  see `tests/live/api.live.ts`.
* **Solana is the execution layer.** Atomic Jupiter swap + exact USDC transfer in one transaction (ExactIn solved so the *enforced*
  minimum output covers the exact requirement, ExactOut is never assumed, and Jupiter support has confirmed it is not recommended), Jupiter Lend (Earn) deposit/withdraw, reconciliation against
  chain state (a signature alone is never a receipt).

Stack: Next.js (Vercel) · Cloudflare Workers + D1 · Jupiter Swap V2 + Earn · Helius RPC · Privy (email embedded wallets + external Solana wallets).

## Layout
```
apps/web          Next.js frontend (App Router, no secrets; only NEXT_PUBLIC_PRIVY_APP_ID / NEXT_PUBLIC_API_URL)
apps/api          Cloudflare Worker (Hono) + D1; dev/ holds a Node harness with a node:sqlite D1 shim
packages/contracts  shared constants + zod schemas      packages/engine   pure money/valuation/planner/validator/reconcile logic
packages/adapters   CoinGecko, Helius, Jupiter, Earn, Privy      migrations/  D1 schema      evidence/  machine-written test evidence
```

## Run locally
```bash
npm install                     # .npmrc sets legacy-peer-deps (the Jupiter Lend SDK has conflicting peer ranges)
cp .env.example apps/api/.dev.vars   # fill in provider keys (git-ignored)
npm run dev:api                 # Worker via wrangler (needs outbound internet for providers)
npm run dev:web                 # http://localhost:3000
```
In restricted sandboxes where `workerd` cannot reach the internet, run the same Hono app in Node:
`NODE_USE_ENV_PROXY=1 npx tsx apps/api/dev/node-server.ts`.

## Tests
| Command | What it proves | Count |
|---|---|---|
| `npm test` | Offline: money math, valuation, planner (earmarks), adversarial transaction validator, post-state assertions, reconciliation, invoice reservation races, submit path, Privy, fraud rules, API, adapters | 176 |
| `npm run test:live` | Live read-only: real CoinGecko/Helius/Jupiter; mainnet **simulation** of a payment (nothing broadcast) | 10 |
| `npm run test:fork` | **Surfpool mainnet fork** execution with local keypairs through the real API (see evidence below) | 7 |
| `npm run validate:providers` | Live provider/key validation → `evidence/provider-validation.json` |, |
| `npm run test:e2e` | Playwright responsive/a11y smoke at 320/390/768/1024/1440 against a running web+API |, |

## What is and is not proven (read this)
See [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) and [`docs/EVIDENCE.md`](docs/EVIDENCE.md) (offline vs mainnet simulation vs fork execution vs mainnet settlement). In short: swap-plus-settlement, Earn and rollback were executed on a **Surfpool fork of
mainnet state**, not on mainnet. No real-funds mainnet transaction has been made by this build. Browser Privy login/signing and the
production deployments are listed with their exact status in [`PROGRESS.md`](PROGRESS.md).

## Status
`main` holds the complete application. CI green (176 offline tests); 10 live and 7 fork tests pass. Web: https://the-tally-app.vercel.app. API: https://tally-api.tally-fin-9677b8c0.workers.dev. No real mainnet settlement yet; outstanding items are in [`PROGRESS.md`](PROGRESS.md).

## Docs
[ARCHITECTURE](docs/ARCHITECTURE.md) · [EVIDENCE](docs/EVIDENCE.md) · [CPU](docs/CPU.md) · [SECURITY](docs/SECURITY.md) · [COINGECKO](docs/COINGECKO.md) · [TESTING](docs/TESTING.md) · [DEPLOYMENT](docs/DEPLOYMENT.md) · [LIMITATIONS](docs/LIMITATIONS.md)

Market data by [CoinGecko](https://www.coingecko.com/en/api). Not financial advice; values are estimates, rates are variable, Earn is not insured.
