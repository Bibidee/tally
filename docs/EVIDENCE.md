# What each piece of evidence actually proves

TALLY keeps five different kinds of verification apart. They are never interchangeable, and nothing here is presented as more than it is.

| Level | What happened | Where | Mainnet settlement? |
|---|---|---|---|
| **A. Offline automated** | Deterministic tests: money math, validator, reconciliation, invoice reservation, risk rules, Privy token handling, goals and alerts. Local fake RPC node, local keypairs, a deterministic mock market. | `npm test`: **373 passing** | No |
| **B. Live provider and production API checks** | Real providers and the real production Worker. Transactions are *built, validated and simulated* against mainnet state; production API journeys use throwaway keypairs with no funds. Nothing is signed by a funded wallet or broadcast. | `npm run test:live`: **11 passing**; production API journey **13/13**; goals-and-alerts journey **12/12**; scheduled-monitor probe; responsive browser run **50/50** | No. A simulation does not guarantee execution |
| **C. Fork execution** | Real signed transactions executed on a **local Surfpool fork** of mainnet state (real Jupiter routes, real Lend programs). | `npm run test:fork`: **7 passing** (Surfpool 1.9.0), `evidence/surfpool-fork.json` | No. Settlement happened on a local fork |
| **D. Finalized mainnet settlement** | Real transactions prepared by TALLY, signed by a real wallet, finalized on Solana mainnet, then re-read independently from an RPC node. | **Six transactions**, below | **Yes, for those six only** |
| **M. Manual testing (maintainer-reported)** | The maintainer exercised the production app by hand on a phone with an external wallet. No automated artifact exists for these steps other than the on-chain transactions they produced. | Listed below, with exactly what is and is not backed by an artifact | Only where it produced a level D transaction |

## Level D: six finalized mainnet transactions

All six were prepared by TALLY through the production app, signed by the project's test wallet (`5asemAh4QzQSEKbY6Zm24hZ6fWv6T8Kiiin2P7DcFkqP`) and finalized with `err: null`. Each was re-read from an RPC node by a script in this repository (`scripts/verify-mainnet-payment.mjs`, `scripts/verify-mainnet-swap-payment.mjs`, `scripts/verify-mainnet-earn.mjs`; each takes a signature, so anyone can re-run it). The index is [`evidence/mainnet-transactions.json`](../evidence/mainnet-transactions.json).

| # | Transaction | Signature | Slot | Independently verified effect |
|---|---|---|---|---|
| 1 | Direct USDC payment (0.1 USDC) | [`2K4iekqNe1…puSg3J`](https://solscan.io/tx/2K4iekqNe18R92AnsuCJu1J7ioGp2NPPBse67b9CNSbpgkksuJpbVkhtxHRR6KYmVD3mRQ35L6JqMCQNjBpuSg3J) | 480327355 | recipient +100000 base units, exact; two wallet-added Lighthouse guards; no swap |
| 2 | SOL-funded atomic swap and settlement | [`4kNeADk8ju…KAexoB`](https://solscan.io/tx/4kNeADk8juBFzwtCJ4sQHDHbeNv9yQVrfktwCTTjzkxEJYnMcgWtSzdL6LcYrsjZnHQa6Zsixr9qQ2r3y2KAexoB) | 480339731 | 0.001809844 SOL in, 101399 USDC base units out; recipient +100000 exact; payer kept +1399; fee 11677 lamports; no rent paid |
| 3 | Earn deposit (0.1 USDC) | [`2Bttvm2dYW…D4aUYP`](https://solscan.io/tx/2Bttvm2dYWJsGkLkLy1hcy6zDPP3FyWaEwkTrBv2WKrWAyEfcXvHgEzi9DcCQFmC8NRoAj6N9647wcRHd6D4aUYP) | 480337997 | wallet USDC -100000, shares +93211, fee 80000 lamports; 11 wallet-added guards |
| 4 | Earn full withdrawal | [`YPCopPpLPr…3FSjBD`](https://solscan.io/tx/YPCopPpLPrRGLo2kw1PAgryQN3NTauKb6o8boqSLBS2uCaQ55rHtEmztySVutYRpdyX39tbEDsa9yz6Ga3FSjBD) | 480338381 | shares -93211 (none left), USDC +99998; the 2 base units not returned are rounding over a ~84 s hold, not a yield result |
| 5 | Earn deposit (0.5 USDC) | [`3kBeQxmPsN…tbY6TQ`](https://solscan.io/tx/3kBeQxmPsNjmUGVi7vLZFAP9Lysf7GV97NGfUDuaH9LtmnH3C3G2M773vf5ytRijZU19XKxSBm8ytR4HxutbY6TQ) | 480341529 | wallet USDC -500000, shares +466059, fee 80000 lamports |
| 6 | Earn partial withdrawal (0.25 USDC) | [`3sHgWYdiCo…Z4nMaA`](https://solscan.io/tx/3sHgWYdiCoKh37vSX4hVxwBJAHGkR3crJ8PCSj3eT4CWAsHFpAB4AeWedA2m2tY9tNBKvBK5qT5oF7pe8dZ4nMaA) | 480341853 | wallet USDC +250000 exactly, shares -233031; 233028 shares remain, redeemable for 249998 base units |

Per-transaction detail: [`mainnet-payment-verification.json`](../evidence/mainnet-payment-verification.json), [`mainnet-swap-payment-verification.json`](../evidence/mainnet-swap-payment-verification.json), [`mainnet-earn-verification.json`](../evidence/mainnet-earn-verification.json) (the second Earn cycle is under `additionalPair`). The recipient wallet `DJ9GEBf2vi27hnLsXyMCCg5ZAeC6u6UN9Fokua1nRBZJ` held 0.20 USDC after payments 1 and 2.

**Not verified on mainnet:** swap payments funded by tokens other than SOL (those are level C only), and any wallet or amount beyond the six above. A fork result or a simulation is never presented as settlement.

## Automated browser and sign-in evidence

* **Privy test-account sign-in (automated, production):** `npm run test:e2e:login` signs in on the live app with a Privy *test account* (fixed email and code, no inbox). It was run successfully: the modal opened, the code step was accepted, authenticated calls to the Worker returned 200, and the embedded Solana wallet address was detected. **No artifact file was retained for this run** (it prints pass/fail and exits); the script is in `tests/e2e/privy-login.e2e.mjs` and needs Privy test-account credentials (not stored in the repository) to re-run. **What this does not cover:** automated financial signing with the embedded wallet, and delivery of ordinary (non-test) sign-in emails. Neither has been comprehensively tested.
* **Responsive browser checks (production, re-run 2026-12-11):** `WEB_URL=https://the-tally-app.vercel.app node tests/e2e/responsive.e2e.mjs`: **50 of 50** (10 signed-out and sample-data views at 5 widths: no horizontal overflow, landmarks, one h1, no console errors). Signed-in screens are not covered by this suite. `tests/e2e/token-icon.e2e.mjs` checks circular token icons at 360, 768 and 1280 px.

## Production API and scheduled-run evidence (level B)

| File | What it shows |
|---|---|
| [`production-journey.json`](../evidence/production-journey.json) | **13/13**, re-run 2026-12-11 against the current Worker: external-wallet sign-in by signed challenge, weekly and monthly bills with the 30-day calendar, earmarks, recurring rollover and its stale guard, invoice, pay page, affordability for a public funded address, an unsigned quote carrying the first-time-recipient warning, Earn reads, cleanup. Throwaway key, nothing broadcast. (The 2026-12-10 run used a 5 USDC invoice; it was lowered to 1 USDC because the public test address now holds 3.65 USDC and a larger quote is correctly refused.) |
| [`production-goals-alerts-journey.json`](../evidence/production-goals-alerts-journey.json) | **12/12**: goal create, edit, earmark, complete, reopen, archive; goal beside bill in the plan; an empty wallet is never shown as funded; one deduplicated deadline alert; impact preview writes nothing; user isolation between two throwaway users; cleanup. |
| [`production-monitor-probe.json`](../evidence/production-monitor-probe.json) | The Cloudflare Cron monitor raised a deadline alert at 22:18:23Z for a throwaway user whose Plan was never opened (one notification). Proves the scheduled path ran on production. |
| [`demo-rehearsal.json`](../evidence/demo-rehearsal.json) | Each demo claim tagged with its level and rehearsed against production. |
| [`provider-validation.json`](../evidence/provider-validation.json) | Provider keys validated live. |
| [`prod-worker-cpu.json`](../evidence/prod-worker-cpu.json), [`ops-measurement.json`](../evidence/ops-measurement.json), [`cf-ops-windows.json`](../evidence/cf-ops-windows.json), [`earn-cpu/`](../evidence/earn-cpu), [`after-hardening/`](../evidence/after-hardening) | CPU and subrequest measurements and the BlockhashNotFound retry probe; see [CPU](CPU.md). Not a pass: several routes exceed the 10 ms Free-plan CPU target. |
| [`surfpool-fork.json`](../evidence/surfpool-fork.json) | Fork execution (level C). It says in its own header that it is not mainnet. |

## Manual desktop and mobile testing (maintainer-reported, level M)

The maintainer additionally confirms that TALLY was tested by hand on **both desktop and mobile**, and that the **payment-request QR code scanning flow was exercised successfully across devices**. The specific browsers, operating systems, wallet apps and device models were not recorded, so no coverage of any particular one is claimed. No artifact exists for these checks.

The maintainer reports having completed, by hand on a phone with an external wallet against production: wallet signing, payments, Earn deposits, partial withdrawals, full redemption, the affordability check, first-time-recipient warnings, portfolio analysis, currency switching and CSV statement downloads. The six finalized transactions above are the artifact for signing, payments and Earn. For the others (affordability, recipient warnings, portfolio analysis, currency switching, CSV download) there is **no recorded artifact**: they are reported results, not evidence this repository can re-check. What has *not* been tested: embedded-wallet financial signing, the iOS and Android coverage matrix with several wallets, and email delivery for ordinary users.

## Reading rules

* Reconciliation treats a signature as a receipt only after trusted RPC shows matching balance deltas; that logic is exercised at levels A, C and D.
* A quote or a conversion estimate is an estimate at the moment it was fetched. It is not guaranteed proceeds, and a token whose value could not be determined is unknown, not a loss.
* The Phantom "this dApp could be malicious" warning is documented in [PHANTOM_REVIEW.md](PHANTOM_REVIEW.md). The maintainer reports Phantom lifted it following the project's application; no artifact in this repository records or verifies that.

## Final audit run (2026-12-12)

Re-run against the production deployment and the repository at the time of the audit: offline 373 passing; live provider suite 11 passing; Surfpool fork 7 passing (needs provider keys; a run without keys fails the three swap tests with `NO_REFERENCE_PRICE`, which is by design); production API journey 13/13; goals-and-alerts production journey 12/12; production responsive checks 50/50; typechecks clean; `npm run check:docs` clean. All six mainnet signatures were re-queried from an RPC node and are `finalized` with `err: null` at the recorded slots. A scan of the full Git history found none of the project's provider secrets. Links to third-party explorers (Solscan) and coingecko.com could not be opened from the audit environment, so those were verified by signature lookup and by string comparison against `evidence/mainnet-transactions.json`, not by loading the pages.
