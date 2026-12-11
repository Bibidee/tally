# Progress

## Current status (documentation audit, supersedes older notes below)
Offline 373, live 11, fork 7, responsive 50/50, production API 13/13, goals-and-alerts 12/12, monitor probe passed; six finalized mainnet transactions (`docs/EVIDENCE.md`). Older entries below are history: statements such as "Level D remains absent", "first real mainnet payment not verified", "signed-in UI journeys not exercised", or older test counts are **superseded**. Still open: CPU targets, owner security actions, Phantom review, non-SOL mainnet swaps, cross-device automated signing.

---

Final state of `main` (see git log for the exact commit). Evidence levels are defined in `docs/EVIDENCE.md`: A offline, B mainnet simulation, C Surfpool fork execution, D real mainnet settlement.

## Done and verified
- [x] Monorepo: engine (integer money math), adapters, adversarial transaction validator, reconciliation, Worker API + D1, Next.js app
- [x] Atomic invoice reservation before broadcast (single conditional UPDATE, migration 0002); stale attempts rejected after cancel, expiry, settlement or another submission; concurrency tests
- [x] Accessible value split into direct USDC, independently quoted proceeds, unassessed assets and actionable capacity; unavailable quotes never counted
- [x] Stored bill allocations feed Plan (earmarks, no double counting)
- [x] Financial assertions: token debits separated from SOL fees and rent; exact amounts; simulated post-state effects checked before signing; signed-transaction integrity
- [x] Fraud and eligibility controls: invoice limits, first-time recipient and new-account warnings with acknowledgement, self-pay and no-SOL checks, error recovery UX
- [x] Privy signer selection (embedded and external wallets) with JWT and signing-path tests; CI Privy app id fixed
- [x] CI green on 807e3f9 (offline 176 tests, build, typecheck)
- [x] Live provider tests (10) and Surfpool fork tests (7) pass; evidence in `evidence/`
- [x] Production Worker CPU measured (`docs/CPU.md`, `evidence/prod-worker-cpu.json`); free plan kept
- [x] Desktop and mobile responsive e2e (10 views x 5 widths) passing locally; CoinGecko intelligence surfaced as "Why the numbers differ" and per-asset evidence
- [x] Merged to `main` by fast-forward; Vercel production deploy from `main` READY at https://the-tally-app.vercel.app; Worker redeployed (version 483479b8) https://tally-api.tally-fin-9677b8c0.workers.dev, `/v1/health` ok

## Earn CPU review (2026-12-10)
- [x] Reviewed and applied the supplied CPU patches on `review/earn-cpu` after checking source hashes; profiled the pinned Jupiter Lend SDK; added a bounded, proven-equivalent program-address cache; 198 offline tests pass
- [x] Measured on Cloudflare Free with isolated preview Workers (since deleted): deposit CPU p50 30.1 ms to 24.8 ms; withdrawal position read 30.2 ms to 27.5 ms. Details and caveats in `docs/CPU.md`, raw data in `evidence/earn-cpu/`
- [ ] Deposit and withdrawal still exceed the 10 ms Free-plan CPU target; partial and full withdrawal not measured on the edge (no authorised wallet with an Earn position); BlockhashNotFound simulation flake (~6%) now retried on identical bytes, and the Earn validator now decodes the lend instruction (both need production re-measurement; fork suite not rerun)

## Hardening pass (2026-12-10, main 320494c, Worker 3930253b)
- [x] Invoice reservation and attempt transition are one atomic D1 batch; a network refusal no longer releases the invoice (the signed bytes may still land); release only after blockhash expiry with no landing; orphan-reservation recovery; fair cron rotation; duplicate confirmed payments recorded as exceptions; interruption and concurrent-reconciliation tests (`tests/recovery.test.ts`)
- [x] Wallet-modified transactions: blockhash bound to the review, guard instructions limited to read-only unsigned, modified bytes re-simulated before reservation; Earn validator decodes the lend instruction
- [x] Earn reconciliation: exact asset and share deltas, full redemption must leave zero shares, exchange-rate bounds, no other mint may move; confirmed attempts tracked to finalized
- [x] `POST /v1/affordability` (live Jupiter quotes for the exact amount, CoinGecko reference cost, effect on bills due in 30 days) and pay-page options; recurring bills roll forward (migration 0003); Plan shows every due date in 30 days and an earmark editor; accessible-value wording says estimate, not combined capacity
- [x] Suites on the final code: offline 257, live 10, Surfpool fork 7 (Surfpool 1.9.0, settlement on a local fork, not mainnet); production smoke after deploy; BlockhashNotFound 0 of 60 failed
- [ ] CPU targets (p50 below 5 ms, p99 below 8 ms) NOT met; edge p50 about 18 ms after this release (see `docs/CPU.md`). Partial and full withdrawal edge CPU still needs an authorised wallet with an Earn position
- [ ] Owner actions that cannot be done from here: rotate the credentials pasted in chat, delete the Cloudflare `tally-deploy` token, remove stale Privy origins; eligibility review for any jurisdiction is the team's decision and no geographic restriction has been circumvented

## Final release-readiness pass (2026-12-10)
- [x] Receipt finality is monotonic (SQL `CASE` upsert + guarded state updates; a stale confirmed reconciler cannot overwrite finalized); orphan recovery fails closed when blockhash lifetime or chain height is unknown; recovery tested across RPC lag, timeouts, forks and concurrent reconcilers
- [x] The "about two minutes" lock claim is gone. `/v1/pay/:id` returns `recovery` (why locked, chain-derived release height, labelled estimate, rechecked on every refresh and every 5 minutes) and the pay page shows it
- [x] Measured on the edge: wallet analysis p50 7.6 ms, plan 28 ms, affordability 10 to 11 ms, 0 errors; local subrequest counts for submission, reconciliation, affordability, planning (`docs/CPU.md`). No fallback justified
- [x] Production API journey 13 of 13 (external-wallet sign-in, recurring bills, 30-day calendar, earmarks, rollover, invoice, affordability, first-time-recipient warning, Earn reads, cleanup); production responsive e2e 50 of 50; demo rehearsed (`evidence/demo-rehearsal.json`)
- [x] Jupiter support confirmations recorded (ExactOut not recommended; mainnet-only; no restriction for Nigerian users or Cloudflare Workers). Architecture unchanged
- [ ] NOT verified (needs your hands, see `docs/OWNER_ACTIONS.md`): signed-in UI journeys with the embedded and external wallets on desktop and phones, wallet signing, first-time-recipient UI with a real signed-in browser, partial/full Earn withdrawal CPU, credential rotation, first real mainnet payment

## Outstanding (not claimed)
- [x] Level D exists for ONE direct 0.1 USDC payment (finalized, slot 480327355, exact amount; `evidence/mainnet-payment-verification.json`). Swap payments and Earn are still simulated and fork-tested only
- [x] Privy sign-in automated on production with a Privy test account (`npm run test:e2e:login`): modal, code step, authenticated Worker calls (200), embedded wallet address shown. Signing and external wallets are still not automated
- [ ] First-time-recipient acknowledgement UI not visually verified in a real signed-in browser
- [ ] Earn withdraw construction CPU not measured; heavy calls exceed the documented 10 ms free-plan CPU in measurements though no invocation failed
- [x] Production browser e2e run against the live URL: 50/50 pass (10 views x 5 widths); the expected 404 for an unknown invoice is ignored
- [ ] Credentials pasted in chat must be rotated by the owner: create new keys at each provider, run `scripts/rotate-secrets.sh`, revoke old keys, delete the Cloudflare `tally-deploy` token, remove stale Privy origins
- [ ] Concurrency tests rely on D1's atomic conditional UPDATE; the local shim serialises calls, so they do not prove true parallelism

## Submission pass (2026-12-10)
* README rewritten with genuine production screenshots (`docs/img/`, sample-data views labelled; no Plan screenshot because it needs sign-in).
* Recovery wording corrected: a network-refused payment now says it has most likely not been charged but cannot be confirmed until the final check finishes (was "Nothing has been charged"). Worker redeployed, version 02a13728-514f-4e74-99f0-6dc086e39956.
* Demo rehearsal Earn extraction fixed (`markets[0]`); regenerated evidence shows onChainVerified true, 326 bps. Level D (mainnet settlement) remains absent.
* Verified counts: offline 263, live 10, Surfpool fork 7 (local fork, not mainnet), probe 7, production journey 13/13, production responsive e2e 50/50.

## Payment submission fix: wallet guards after the settlement (2026-12-11)
* Cause: funded-wallet mobile testing showed wallets append read-only Lighthouse guard assertions AFTER the settlement transfer; the validator required the transfer to be the absolute last instruction (`TRANSFER_ORDER`).
* Fix (`packages/engine/src/txvalidator.ts`): the settlement must be the last FINANCIAL instruction; only Lighthouse guards (read-only, no signer, bounded count and size, accepted only on the signed-bytes path) may follow. Any other instruction after it is still refused. Core-digest binding, recipient/amount/accounts, signer, fee cap, blockhash binding and re-simulation of modified bytes are unchanged.
* Messages: validator refusals now return plain-language, actionable text (nothing was sent or charged); the pay page maps them to a "Get a fresh quote" action.
* Quote expiry: the review card shows a live countdown, switches to "Get a fresh quote" when expired, and never opens the wallet with an expired quote.
* Tests: offline 274 (new: prepended, appended and both-sides guards, direct USDC with new recipient token account, swap and SOL wrap paths, unsafe guards, malicious trailing instructions incl. drain transfer/approve/set-authority/unknown program, digest check, submit-route no-broadcast and invoice stays payable); live 10; Surfpool fork 7 (local fork, not mainnet).
* Not exercised on-chain: real wallet-generated Lighthouse bytes (tests use synthetic read-only guard instructions of the same shape). First manual funded-wallet retest after deploy is the confirmation.

## Lighthouse semantics, token logos, friendly labels (2026-12-11)
* Production blocker: a 0.1 USDC Earn deposit failed with `LIGHTHOUSE_SHAPE` because the validator rejected any guard whose accounts show as signer/writable, but roles are transaction-wide. Guards are now validated by discriminator (2..17 read-only `Assert*`), exact account count, bounded size and privilege rule (no new signer/writable accounts); `MemoryWrite`/`MemoryClose`/unknown are refused. See `docs/SECURITY.md`.
* Coverage: direct USDC, swap, SOL wrap, Earn deposit, partial withdrawal, full redemption, with fixtures laid out like lighthouse-sdk 3.0.0; submit-route tests confirm nothing is broadcast on refusal and the invoice stays payable.
* Token logos from CoinGecko by mint address (batched, cached, https CoinGecko hosts only) on My Money, Explore, Pay, Plan, Earn; initials remain the fallback. Raw labels such as `direct_usdc` now read "Ready to spend", and raw exception codes on Activity are shown in plain language.
* Offline tests: 291. Financial logic unchanged.

## Mainnet payment verified; Earn guard diagnostics; token icon (2026-12-11)
* A real 0.1 USDC direct payment settled and finalized on mainnet (signature 2K4iekqNe18R92AnsuCJu1J7ioGp2NPPBse67b9CNSbpgkksuJpbVkhtxHRR6KYmVD3mRQ35L6JqMCQNjBpuSg3J, slot 480327355). Independently verified by RPC read: exact recipient delta 100000 base units, finalized, no swap. This verifies direct USDC only; swap and Earn remain unverified on mainnet.
* The wallet's two real guard instructions (AssertAccountInfoMulti, disc 6, 26 bytes, 1 account; AssertTokenAccountMulti, disc 10, 27 bytes, 1 account; both appended after the transfer) are now regression fixtures (`tests/fixtures/lighthouse-mainnet-payment.json`) and are accepted for direct, swap and all Earn flows by the validator.
* Earn deposit still refused with `LIGHTHOUSE_SHAPE` on a real wallet. The reviewed production Earn message plus wallet-style guards built from the genuine bytes validates, so the failing guard shape is not yet known. The audit log now records safe diagnostics on every refusal (reason, instruction index, discriminator, data length, account count, guard count and per-guard summary; never bytes or keys) so the next attempt identifies the exact condition. No limit was raised and no check loosened.
* TokenIcon is a perfect circle everywhere (1:1, `border-radius:50%`, `flex-shrink:0`, no shadow, `object-fit:cover`); affordability results wrap inside their column with no horizontal overflow (`tests/e2e/token-icon.e2e.mjs` at 360/768/1280 px).

## Earn deposit refusal: root cause and fix (2026-12-11)
* Evidence (production `audit_events`, two real 1 USDC Earn deposit attempts, 20:24 and 20:25 UTC): `reason: too_many_guards, count: 9, max: 8`; 15 instructions, 11 Lighthouse guards (8 before and 3 after the original ATA creation and Jupiter Lend deposit), every guard discriminator 6 or 10, 1 account, 13 to 52 bytes, program set {ComputeBudget, Lighthouse, AssociatedToken, Jupiter Lend}.
* Root cause: the fixed constant `MAX_LIGHTHOUSE_IX = 8` (mine) refused a legitimate wallet-guarded deposit that touches 18 accounts. Every other check (discriminator, account count, size, privileges) was satisfied: all guards were writable transaction-wide, which a read-only assertion cannot cause, so each targets an account the deposit already writes.
* Fix: the guard bound is derived from the transaction (distinct accounts touched by the reviewed instructions; floor 8, ceiling 32). Payments are unchanged (a direct payment still allows 8). Reproduced first: the real reviewed production message plus the audited layout fails on the old code with `LIGHTHOUSE_SHAPE: too many wallet-injected guard instructions` and passes now; mutation and privilege-escalation guards inside the same layout are still refused.
* Not verified: an Earn transaction on mainnet (the wallet bytes are not stored, so the test uses the recorded discriminators, lengths and positions with filler bodies).
* Offline tests: 295 (299 after the rent/format tests below).

## Mainnet Earn verification (2026-12-11)
* The 0.1 USDC Earn deposit and the full withdrawal both finalized on mainnet through TALLY. Re-read independently from RPC (`scripts/verify-mainnet-earn.mjs`, `evidence/mainnet-earn-verification.json`): deposit slot 480337997, wallet USDC -100000, shares +93211, fee 80000 lamports, 101,827 CU; withdrawal slot 480338381, shares -93211 (0 left), USDC +99998, fee 80000 lamports, 66,377 CU. Both err null, finalized. The 2 base-unit shortfall is redemption rounding as far as the chain data shows.
* Level D now covers: one direct payment, one Earn deposit and full withdrawal. Swap payments, partial withdrawals and other wallets remain unverified on mainnet.
* Withdrawal edge CPU: bounded at 36.7 ms (max of the production minute holding it; p50 5.4 ms), not isolated per request.
* No code changed. Demo rehearsal regenerated with a scoped level-D Earn claim.

## SOL swap payment on mainnet and review-screen accuracy (2026-12-11)
* Verified from RPC (`scripts/verify-mainnet-swap-payment.mjs`, `evidence/mainnet-swap-payment-verification.json`): slot 480339731, finalized, err null. 0.001809844 SOL in; 101399 USDC base units out of liquidity venues; recipient +100000 exactly (100000 to 200000 = 0.20 USDC); payer +1399 retained; fee 11677 lamports; payer SOL change -1821521 = input + fee, so no account rent. Three CreateIdempotent instructions were no-ops. Index of all four mainnet transactions: `evidence/mainnet-transactions.json`.
* Presentation fixes (no execution logic changed; validator and builders untouched): (1) a chosen asset always appears in the payment selector (the "Use X" action adds it); (2) rent shown from on-chain account existence at quote time, split into recipient rent (not refunded), the payer's own new account (kept, reclaimable) and none; the recipient warning appears only if the recipient account is really missing (the message always carries idempotent creates, which cost nothing when the account exists); (3) "Possible extra USDC to recipient" replaced by "Conversion surplus (stays with you)", since the recipient receives exactly the request; (4) maximum input is shown with full token precision and symbol (the old 6-place display cut 0.001809844 SOL to 0.001809).
* Still unverified on mainnet: swaps funded by tokens other than SOL. (Partial Earn withdrawal: verified later, see the next section.)

## Second Earn cycle, Phantom investigation, refresh, CSV statement, portfolio analysis (2026-12-11)
* **Mainnet evidence (RPC re-read, finalized):** 0.5 USDC deposit `3kBeQx…` slot 480341529 (USDC -500000, shares +466059, fee 80000 lamports, 56,331 CU) and a 0.25 USDC partial withdrawal `3sHgWY…` slot 480341853 (USDC +250000 exactly, shares -233031, 233028 remain = 249998 base units redeemable per the position read). Index: `evidence/mainnet-transactions.json` (six transactions). Neither transaction carried wallet guards.
* **resim_failed:** exactly one production row: `BlockhashNotFound` 32 s after the quote (not expiry). Same provider-lag class as the known ~6% simulation flake. Re-simulation now retries 5x over about 3 s (same bytes), lag-only failures return `NETWORK_LAG` ("slow to recognise this quote, nothing charged") instead of blaming the wallet, and the audit row records quote age and `lag`. Nothing was relaxed.
* **Phantom warning:** investigated against Phantom's developer docs; TALLY already follows the recommended `signTransaction` + own RPC + preflight pattern. Cause cannot be established from here (hypotheses in `docs/PHANTOM_REVIEW.md`); the review pack with six Solscan links is ready for the owner to submit. Nothing bypassed.
* **Refresh:** after a verified settlement the web app re-reads wallet, home, plan, Earn positions and Activity three times (now, +5 s, +20 s) and asks the Worker for data newer than the settlement (`since`); the Worker also drops the owner's cached analyses at the moment it records the receipt. Cause of the stale reads: a 20 s per-isolate wallet cache that could be served right after a settlement.
* **CSV statement:** `GET /v1/activity/export` (authenticated, rate limited, 20,000-row cap with a clear message) pages through ALL verified records in a date range (inclusive end day) filtered by type; optional `status=all`; neutralises spreadsheet formulas (invoice titles are written by other people).
* **Portfolio analysis:** conversion states replace the raw `not_assessed` label; on-demand "Check conversion value" (cached 5 min per exact balance in D1, 3 tokens per call, 10 calls/min); CoinGecko on-chain price fallback for unlisted long-tail tokens (one batched call, labelled as a rough DEX-based price, never fresh-dated); jlUSDC identified as an Earn position and excluded from spendable funds and from payment funding; SOL fee reserve was deducted twice in affordability (once in the wallet view, again when sizing): now once.
* Tests: 329 offline, live 11/11 (new on-chain price endpoint test).
* Review follow-up: one shared CoinGecko price resolver (`CoinGeckoClient.resolvePrices`: main feed, then on-chain fallback for unlisted mints, source-tagged, unknown stays unknown) now serves portfolio analysis, affordability and payment preparation. The backend rejects jlUSDC as a payment funding asset (`EARN_POSITION_NOT_SPENDABLE`, 422) in the quote/simulate path before any pricing or RPC. Mainnet evidence index wording corrected to six transactions. Offline 329, live 11/11, fork 7/7.

## Savings goals and gap alerts (final feature)
* Goals extend Plan: create, edit, complete, reopen, archive; name, target, currency, deadline, priority; token earmarks. Bills are served first, goals share what bills leave once, so nothing is counted twice; Earn, pending income and unassessed assets are separate and never counted. Conflicts between earmarks are reported.
* Gap alerts: underfunded (was covered), approaching deadline, declining coverage, thin buffer; deduplicated, resolved on recovery, in-app via `notification_events`; missing, stale or partial data never becomes a shortfall.
* Pre-sign impact preview on Pay (`POST /v1/plan/impact`, hypothetical, writes nothing).
* Bounded Cloudflare Cron monitor (every 15 min, 2 users per tick, separate from the 5-minute reconciliation tick). Placeholder removed from Plan and the landing roadmap.
* Migration `0005_goals_alerts.sql` applied to production D1. Offline 373 (44 new), production journey 12/12. Details: `docs/GOALS_ALERTS.md`.
