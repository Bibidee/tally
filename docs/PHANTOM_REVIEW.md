# Phantom "This dApp could be malicious" warning: investigation and review pack

Status: **reported cleared after review (maintainer-reported).** The project applied to Phantom's review; the maintainer reports the warning no longer appears and the app was allowlisted or the warning lifted. Phantom's exact action and the root cause were not recorded, so the hypotheses below remain unconfirmed. We never resolved it ourselves: the warning is produced inside Phantom. TALLY does not, and will never, try to suppress, bypass or hide it, and no transaction check was loosened.

## What Phantom says (official sources)
* Phantom shows the warning when it **cannot accurately simulate a transaction** before it is sent, and also for domains on its blocklist. For transaction warnings Phantom's developer docs say there is usually no action required; **if the warning stays for more than a week, the dApp team submits Phantom's domain/transaction review form** with project details and a **Solscan link to a completed transaction**. The form must come from the dApp's team. ([Domain and transaction warnings](https://docs.phantom.com/developer-powertools/domain-and-transaction-warnings), [Blocklist](https://docs.phantom.com/developer-powertools/blocklist), [help article](https://help.phantom.com/hc/en-us/articles/43483612411411-Why-am-I-seeing-This-dApp-could-be-malicious-when-interacting-with-an-app))
* Recommended pattern: have the wallet **`signTransaction`**, then submit the signed bytes through your own RPC with **preflight enabled**; keep transactions small and simulatable; use address lookup tables or split requests when near the 1,232-byte limit.
* Phantom adds **Lighthouse "guard" assertion instructions** to transactions it proposes ([announcement](https://phantom.com/learn/blog/anti-spoofing-security)). TALLY already validates those (docs/SECURITY.md) and re-simulates the modified bytes before broadcast.

## How TALLY compares with that guidance (verified in the repository)
| Guidance | TALLY |
|---|---|
| Use `signTransaction`, submit yourself | Yes: `apps/web/lib/session.tsx` calls `signTransaction` (chain `solana:mainnet`); the Worker validates and broadcasts the signed bytes |
| Preflight on | Yes: `sendTransaction` with `skipPreflight: false` (`packages/adapters/src/helius.ts`) |
| Simulatable transactions | Every transaction is simulated by TALLY against mainnet before it is offered; modified bytes are re-simulated before broadcast |
| One signer, standard programs | One signer (the user); only System, Token, Associated Token, Compute Budget, Jupiter and Jupiter Lend programs; Lighthouse guards accepted only after semantic validation |
| Size limits | Retries with tighter account limits; lookup tables used for swaps |

## Production evidence
`audit_events` rows of `submit.resim_failed` since launch: **one**, 2026-12-11T20:45:50Z, `BlockhashNotFound`, 32 s after the quote (attempt created 20:45:18Z, so the blockhash had not expired). Nothing was sent; the next quote (20:46:23Z) succeeded and finalized. This is the same provider-lag class we measured earlier at about 6% of simulations, where a node has not yet seen a blockhash fetched from another node at `confirmed` commitment. Changes made: the re-simulation now waits longer (5 tries over about 3 s instead of 3 over 0.8 s, same bytes, same parameters), a lag-only failure returns `NETWORK_LAG` with an honest message instead of "your wallet modified the transaction", and the audit row now records the quote age and whether it was lag, so the next occurrence can be classified with certainty. No validation was relaxed.

## Possible causes of the intermittent warning (hypotheses, not findings)
1. **Phantom's own simulation hits the same blockhash-propagation lag** (our blockhash is read at `confirmed`). Consistent with "intermittent" and with the one `BlockhashNotFound` above. Unconfirmed: we cannot see Phantom's simulator.
2. **Domain reputation**: the app is served from a `*.vercel.app` hostname that is new to Phantom. A custom domain and a completed review usually address this.
3. Earn transactions touch protocol accounts Phantom may not model well.

We deliberately did **not** change the blockhash commitment: `finalized` blockhashes are about 13 s older, which would cut the 60 s quote window, and nothing shows that is the cause.

## Next steps (historical; review since submitted)
1. Next time the warning appears, capture: screenshot with the exact wording, the time (UTC), the wallet and extension version, and whether it was a payment, swap or Earn action.
2. Submit Phantom's review form as the dApp team (link in the first source above), with the pack below.
3. Optionally move to a custom domain you own.

## Review pack (copy into the form)
* **Project:** TALLY, a personal-finance app for on-chain money on Solana mainnet: see what you can actually spend, pay exactly, earn on USDC. Non-custodial: TALLY never holds keys or funds; the user's wallet signs every transaction.
* **URL:** https://the-tally-app.vercel.app (API: https://tally-api.tally-fin-9677b8c0.workers.dev). Source: https://github.com/Bibidee/tally
* **Contact:** via the repository (https://github.com/Bibidee/tally)
* **Programs used:** System, SPL Token, Associated Token, Compute Budget, Jupiter v6 (`JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4`), Jupiter Lend (`jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9`), Lighthouse guards added by Phantom itself.
* **Safety properties:** simulate-before-sign; exact recipient and amount enforced on-chain (minimum output covers the request); wallet-added instructions validated and re-simulated; no unreviewed SOL transfers or tips; documented in docs/SECURITY.md.
* **Completed mainnet transactions (all finalized, independently verified, `evidence/mainnet-transactions.json`):**
  1. Direct USDC payment: https://solscan.io/tx/2K4iekqNe18R92AnsuCJu1J7ioGp2NPPBse67b9CNSbpgkksuJpbVkhtxHRR6KYmVD3mRQ35L6JqMCQNjBpuSg3J
  2. SOL-funded swap and payment: https://solscan.io/tx/4kNeADk8juBFzwtCJ4sQHDHbeNv9yQVrfktwCTTjzkxEJYnMcgWtSzdL6LcYrsjZnHQa6Zsixr9qQ2r3y2KAexoB
  3. Earn deposit: https://solscan.io/tx/2Bttvm2dYWJsGkLkLy1hcy6zDPP3FyWaEwkTrBv2WKrWAyEfcXvHgEzi9DcCQFmC8NRoAj6N9647wcRHd6D4aUYP
  4. Earn full withdrawal: https://solscan.io/tx/YPCopPpLPrRGLo2kw1PAgryQN3NTauKb6o8boqSLBS2uCaQ55rHtEmztySVutYRpdyX39tbEDsa9yz6Ga3FSjBD
  5. Earn deposit (0.5 USDC): https://solscan.io/tx/3kBeQxmPsNjmUGVi7vLZFAP9Lysf7GV97NGfUDuaH9LtmnH3C3G2M773vf5ytRijZU19XKxSBm8ytR4HxutbY6TQ
  6. Earn partial withdrawal (0.25 USDC): https://solscan.io/tx/3sHgWYdiCoKh37vSX4hVxwBJAHGkR3crJ8PCSj3eT4CWAsHFpAB4AeWedA2m2tY9tNBKvBK5qT5oF7pe8dZ4nMaA
