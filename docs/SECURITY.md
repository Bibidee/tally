# Security model

* **Keys:** provider keys exist only as Worker secrets / git-ignored `.dev.vars`; the web bundle contains only `NEXT_PUBLIC_PRIVY_APP_ID`
  and `NEXT_PUBLIC_API_URL`. Logs redact `api-key=`. `.gitignore` excludes env files. A one-off scan of the full Git history for secrets (exact values of every provider key, key blocks and common token prefixes) found none.
* **User custody:** Privy embedded wallet or external wallet; every transaction is user-signed. No spending delegation, no sponsored tx.
* **Transaction validator** (adversarial-tested): fee payer = only signer; program allowlist (ComputeBudget, System, ATA, Token,
  Jupiter v6, Lend); System transfer only into the payer's wSOL ATA; ATA creation only for canonical addresses; token ops limited to
  SyncNative/CloseAccount(payer wSOL)/one final exact `TransferChecked` with the single reference account; exactly one swap before the
  transfer; priority-fee cap; wrap ≤ disclosed max input; lookup tables resolved from chain; post-state balance deltas checked.
* **Replay/double-pay:** an invoice is *atomically reserved* by one conditional UPDATE (`reserved_attempt_id`, only while open, unexpired,
  uncancelled and unsettled) before anything is broadcast, so of any number of prepared attempts exactly one can be sent; the rest get a
  409 (`PAYMENT_IN_FLIGHT`, `CANCELLED`, `EXPIRED`, `ALREADY_PAID`) and are never broadcast. The reservation is released only by its holder, and only on a
  definitive failure. Tests: `tests/concurrency.test.ts`, `tests/submit.test.ts` (real signed bytes through `/v1/transactions/submit`, local fake RPC; mutation-checked).
* **Financial assertions:** token movements and SOL movements are checked separately. Before signing, the simulated post-state must show the recipient
  gaining exactly the agreed USDC, the payer's input debit within the disclosed maximum, and the payer's SOL falling by no more than fee + rent
  (+ the swap input only when SOL funds it). After landing, reconciliation re-checks both sides and turns any over-debit into an exception.
* **Fraud controls:** hidden/bidi characters stripped from titles and memos, dust and 30-day-plus requests refused, open-request and per-hour creation caps,
  payer eligibility (self payment, restricted Token-2022 assets, no SOL for fees) before any quote, and review-time warnings (first-time recipient, new recipient
  account, large or very large payment, brand-new requester, links in the request text) with an acknowledgement before the wallet prompt.
* **Limits:** 10,000 USDC per payment, quote TTL, D1 rate limits per IP, exact-origin CORS (no cookies), `no-store`, security headers.
* **Kill switches:** `FLOW_PAY`, `FLOW_EARN_DEPOSIT`, `FLOW_EARN_WITHDRAW` and `EMERGENCY_STOP_*` pause one flow without affecting others.
* **Known gaps:** no third-party audit; Worker CPU on the free plan is measured but above the documented 10 ms for heavy calls (docs/CPU.md); see LIMITATIONS.


## Wallet-injected Lighthouse guards (policy)
Mobile wallets add Lighthouse (`L2TExMFK...`) assertion instructions before and after the reviewed instructions. They are accepted only on the signed-bytes path, and only when each one is a read-only assertion:
* **Discriminator:** the first data byte must be an `Assert*` instruction (2 to 17, taken from the published lighthouse-sdk 3.0.0 enum) with exactly the account count the program defines, a log-level/body byte and bounded length. `MemoryWrite` (0), `MemoryClose` (1) and unknown discriminators are refused (`LIGHTHOUSE_MUTATION`, `LIGHTHOUSE_UNKNOWN`) because they can create, write or close memory accounts funded by the payer.
* **Privileges:** Solana account roles are transaction-wide, so an assertion on the payer or a payer token account legitimately appears as signer/writable. A guard may only reference a signer or writable account that the reviewed instructions already use with that role (`LIGHTHOUSE_PRIVILEGE` otherwise). A guard that flips a role on an account the reviewed instructions use also changes those instructions' own account flags, which the core digest binds (`MESSAGE_SUBSTITUTED`).
* **Count:** the number of guards is bounded by the accounts the reviewed instructions touch (floor 8, hard ceiling 32), not by a fixed constant. A plain transfer touches 8 accounts; a Jupiter Lend deposit touches 18, and a real wallet added 11 guards to it (production audit event, see `tests/earn-wallet-guards.test.ts`). A fixed cap of 8 had refused that legitimate deposit.
* **Position:** guards may precede or follow the reviewed instructions. For payments the settlement must remain the last financial instruction; any non-guard instruction after it is refused (`TRANSFER_ORDER`).
* **Statement export (CSV):** authenticated, owner-scoped (the user's own payer addresses and invoices only), rate limited, capped at 20,000 rows, and every text cell is neutralised against spreadsheet formula injection (leading `= + - @ | %`, also after whitespace or hidden characters, is prefixed with an apostrophe). Invoice titles are written by other people, so this is a real attack surface. Tests: `tests/statement.test.ts`.
* **Wallet cache:** analyses are cached 20 s per isolate; a verified settlement drops the owner's entries, and clients that just saw a settlement ask for data newer than it (`since`, clamped, at most one forced refetch per 3 s so it cannot be used to exhaust provider budgets). Tests: `tests/wallet-cache.test.ts`.
* **On-demand conversion check:** read-only, 3 tokens per call, 10 calls per minute, never for USDC or Earn deposits, valid only for the exact balance measured and for 5 minutes. It uses the same Jupiter build endpoint as the automatic pass and signs and sends nothing.
* **Everything else is unchanged:** recipient, amount, accounts, single signer, fee cap, blockhash binding, and a fresh simulation of the exact signed bytes before reservation and broadcast. Applies to payments, swap payments, Earn deposits, partial withdrawals and full redemption.
* **Caveat:** assertion bodies are not interpreted (an assertion cannot change state; a failing one only fails the transaction, which the re-simulation catches). Tests use fixtures laid out like the SDK encoders; real wallet bytes have not been exercised on-chain here.

* **Goals and gap alerts are non-binding.** New tables hold only planning data (`goals`, `goal_allocations`, `plan_alerts`, `plan_baselines`, `plan_monitor`); none references an attempt, signature or transaction, and no code path from them reaches signing, submission or fund movement. Every goal/alert route is authenticated and filtered by `user_id` (cross-user access returns 404, tested). The impact preview is read-only. The scheduled monitor is a separate cron invocation from reconciliation, bounded to 2 users per tick, and swallows its own errors.
