# Demo script (3 minutes)

One idea: **a wallet shows market value; TALLY shows what you can actually spend, what it is promised to, and what happens when you pay.** Evidence tags: A offline, B live/production, D finalized mainnet. The `/demo` views use labelled sample data; never present them as a real wallet.

| Time | Step | Say | Show |
|---|---|---|---|
| 0:00 | **Market value** | "This is what a normal wallet shows." | My Money: market reference value (CoinGecko, by mint) |
| 0:25 | **Accessible funds** | "Here is what live Jupiter quotes say it can become in USDC. The gap is an estimate, not a guarantee, and unknown tokens are unknown, not losses." | Estimated accessible value, gap and per-asset reasons; Earn shown apart (B) |
| 1:00 | **Upcoming commitments** | "Bills are served first." | Plan timeline and bills |
| 1:25 | **Savings goals** | "Goals share only what bills leave. Nothing is locked; it is planning." | Goal progress, earmarks, a gap alert (B: production Cron probe) |
| 1:55 | **Spending impact** | "Before I sign, I see which bills and goals this payment would change." | Pay: affordability, then the impact panel |
| 2:25 | **Actual settlement** | "One atomic transaction, validated against what I reviewed, signed in my own wallet." | Review screen; then the Solscan link for a real finalized payment (D, `evidence/mainnet-transactions.json`) |
| 2:50 | **Close** | "Nothing custodial, nothing hidden: six finalized mainnet transactions, every claim tagged with its evidence level." | Evidence table in README |

Rules: do not broadcast a live transaction on stage; show the finalized ones. If asked about the earlier Phantom warning: it was lifted by Phantom after the project's application (maintainer-reported); see `docs/PHANTOM_REVIEW.md`. Authenticated Plan screens need a signed-in session; use your own account for the live run.
