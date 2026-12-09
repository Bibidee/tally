# Security model

* **Keys:** provider keys exist only as Worker secrets / git-ignored `.dev.vars`; the web bundle contains only `NEXT_PUBLIC_PRIVY_APP_ID`
  and `NEXT_PUBLIC_API_URL`. Logs redact `api-key=`. `.gitignore` excludes env files; commits are scanned for known key prefixes.
* **User custody:** Privy embedded wallet or external wallet; every transaction is user-signed. No spending delegation, no sponsored tx.
* **Transaction validator** (adversarial-tested, 52 cases): fee payer = only signer; program allowlist (ComputeBudget, System, ATA, Token,
  Jupiter v6, Lend); System transfer only into the payer's wSOL ATA; ATA creation only for canonical addresses; token ops limited to
  SyncNative/CloseAccount(payer wSOL)/one final exact `TransferChecked` with the single reference account; exactly one swap before the
  transfer; priority-fee cap; wrap ≤ disclosed max input; lookup tables resolved from chain; post-state balance deltas checked.
* **Replay/double-pay:** single atomic state transition, idempotent resubmit returns the same signature, a settled invoice refuses new quotes,
  an in-flight submission blocks a second.
* **Limits:** 10,000 USDC per payment, quote TTL, D1 rate limits per IP, exact-origin CORS (no cookies), `no-store`, security headers.
* **Kill switches:** `FLOW_PAY`, `FLOW_EARN_DEPOSIT`, `FLOW_EARN_WITHDRAW` and `EMERGENCY_STOP_*` pause one flow without affecting others.
* **Known gaps:** no third-party audit; Worker free-plan CPU limit unverified for web3.js-heavy paths; see LIMITATIONS.
