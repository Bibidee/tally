# Architecture

```
Browser (Next.js, Privy)  ──Bearer Privy JWT──▶  Cloudflare Worker (Hono, /v1)  ──▶  D1
   │ signTransaction (wallet)                         │  CoinGecko Pro · Helius RPC · Jupiter Swap V2/Lend
   └─ signed bytes ───────────────────────────────────┘  (provider keys exist only here)
```

## Pay (atomic swap + exact transfer)
1. `POST /v1/quotes` — price the input with CoinGecko, solve an **ExactIn** amount so the enforced `otherAmountThreshold` ≥ exact USDC
   required (`solveExactInForMinOut`), build via Jupiter `/swap/v2/build` (retry ladder on `maxAccounts` for packet size), append one
   `TransferChecked` (exact amount, exact recipient ATA, invoice reference key), then **validate** (`txvalidator.ts`) and **simulate**.
2. The server stores the reviewed message + digest. The user signs with their own wallet (`signTransaction`, never sign-and-send).
3. `POST /v1/transactions/submit` — `checkSignedMatchesReview` binds the signed bytes to the reviewed message (only wallet-injected
   Lighthouse or compute-budget changes tolerated, then re-validated); atomic `UPDATE … WHERE state='simulated'` prevents double submit;
   a definitive RPC rejection marks the attempt failed, an unknown outcome stays `submitted` and is reconciled by signature (no auto-resend).
4. Reconciliation (`reconcile.ts`, also on a 5-minute cron): pending → confirmed/finalized, or **exception** for under/over-payment,
   wrong mint/recipient; duplicate signatures and additional payments are classified, never silently double-counted.

## Earn
Jupiter Lend USDC (fToken `9BEc…2D`). Rates and withdrawable liquidity from the Jupiter Earn API, cross-checked on-chain via the SDK.
Deposit by amount; **full exit redeems all shares** (fork test found that withdrawing the rounded-down asset amount can exceed held shares).

## Data model (D1, 15 tables)
users, wallet_links, preferences, auth_challenges, sessions, bills, bill_allocations, invoices, quote_snapshots, payment_attempts,
transaction_receipts, invoice_exceptions, market_observations, notification_events, audit_events, rate_limits (`migrations/0001_init.sql`).

## Auth
Privy users: RS/ES256 JWT verified locally against the app JWKS; linked Solana wallets read server-side with the app secret.
External-wallet fallback: single-use signed challenge (Ed25519, Web Crypto) → opaque origin-bound D1 session (SHA-256 token hash).
No delegated signing; TALLY never holds keys.
