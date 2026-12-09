# Security model

* **Keys:** provider keys exist only as Worker secrets / git-ignored `.dev.vars`; the web bundle contains only `NEXT_PUBLIC_PRIVY_APP_ID`
  and `NEXT_PUBLIC_API_URL`. Logs redact `api-key=`. `.gitignore` excludes env files; commits are scanned for known key prefixes.
* **User custody:** Privy embedded wallet or external wallet; every transaction is user-signed. No spending delegation, no sponsored tx.
* **Transaction validator** (adversarial-tested, 52 cases): fee payer = only signer; program allowlist (ComputeBudget, System, ATA, Token,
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
