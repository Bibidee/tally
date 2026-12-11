# Owner action checklist

Everything here needs your accounts or your hands. Nothing below was done by the assistant, and none of it is optional if the old keys were ever pasted into chat.

## 1. Rotate every credential that was shared in chat (about 20 minutes)
For each: create the NEW one first, deploy it, check health, then revoke the OLD one.

| # | Where | Do |
|---|---|---|
| 1 | CoinGecko dashboard, Developers, API keys | Create a new key; later delete the old one |
| 2 | Jupiter portal (portal.jup.ag), API keys | Create a new key; later delete the old one |
| 3 | Helius dashboard, API Keys | Create a new key (or regenerate); later delete the old one |
| 4 | Privy dashboard, Settings, API keys | Rotate the **app secret** (the App ID is public). In Settings, Allowed origins, remove every origin except `https://the-tally-app.vercel.app` (and `http://localhost:3000` if you still develop locally) |
| 5 | Cloudflare, My Profile, API Tokens | Create a new token with only: Workers Scripts Edit, D1 Edit, Account Analytics Read. Later delete the old `tally-deploy` token |
| 6 | Vercel, Account settings, Tokens | Revoke any token that was shared. The web app holds only the public `NEXT_PUBLIC_*` values |
| 7 | GitHub, Settings, Developer settings | Revoke any personal access token that was shared |

Then, from the repo root on your machine:
```
NEW_COINGECKO_API_KEY=... NEW_JUPITER_API_KEY=... NEW_HELIUS_API_KEY=... NEW_PRIVY_APP_SECRET=... CLOUDFLARE_API_TOKEN=<the NEW token> scripts/rotate-secrets.sh
(cd apps/api && npx wrangler deploy)
curl -s https://tally-api.tally-fin-9677b8c0.workers.dev/v1/health        # ok:true, helius.ok, coingecko.ok
```
Then re-run the read-only live suite with the new keys exported: `npm run test:live` (11 tests must pass). Only after that, revoke the old keys (rows 1 to 5).

## 2. Verify by hand what cannot be automated from the build environment
Use a fresh browser profile. Do not use a wallet holding more than you are willing to test with.

- [ ] **Embedded wallet (email sign-in) on desktop and on a phone:** sign in, `/account` shows the Solana address, `/home` loads.
- [x] **External wallet on desktop and on a phone:** done manually (owner-reported); specific wallets, browsers and OS versions were not recorded. Optional, only if you want a recorded matrix: Phantom and Solflare on iOS Safari and Android Chrome.
- [ ] **First-time recipient warning:** open a payment request created by a different wallet, press Review payment. The warning must appear and the Sign button must stay disabled until the acknowledgement box is ticked.
- [ ] **Affordability panel:** on the same payment page press "Check what can pay this exact amount". USDC shows as direct; a held token shows a maximum input, CoinGecko reference cost and overhead; the bills line appears when signed in.
- [ ] **Held-invoice recovery panel:** this only appears after a submitted or refused payment. It is covered by automated tests; to see it for real you need the first real payment (section 4).
- [ ] **Recurring bills:** add a weekly and a monthly bill on `/plan`; the 30-day list shows every repeat; "Mark paid" moves the due date forward once.
- [ ] **Earmarks:** on a wallet that really holds tokens, earmark one for a bill; Edit and Clear work; the bill's explanation changes.
- [ ] **Earn (small amount, only if you choose to):** sections 3 and 4.

## 3. Measure partial and full Earn withdrawal (needs a wallet you authorise with an existing Earn position)
Send the public address to the assistant, or run yourself:
```
API=https://tally-api.tally-fin-9677b8c0.workers.dev ORIGIN=https://the-tally-app.vercel.app OWNER=<address> ALLOW_INTENT_WRITES=1 PHASE=partial SAMPLES=10 node scripts/earn-cpu-probe.mjs
PHASE=full ... (same)   then   CLOUDFLARE_API_TOKEN=... SCRIPT=tally-api SINCE=<start> node scripts/cf-worker-cpu.mjs
```
These create unsigned, simulated intents only. Nothing is signed or sent.

## 4. First real mainnet payment (evidence level D) - the release gate
Only when you decide. Use a funded, eligible wallet and a small amount (for example 1 USDC to a wallet you control).
1. Create a request, pay it from a different wallet, sign in the wallet.
2. Record the Solscan signature and the page's receipt (commitment `confirmed`, then `finalized`).
3. **Phantom warning:** submit Phantom's dApp review form as the project team using the pack in `docs/PHANTOM_REVIEW.md` (needs your contact details; cannot be done on your behalf), and capture the exact wording and time of any new warning.
3. Add the signature to `evidence/` and `docs/EVIDENCE.md` as level D. **Done for one direct 0.1 USDC payment** (`evidence/mainnet-payment-verification.json`, run `scripts/verify-mainnet-payment.mjs` for any signature). Done for a 0.1 USDC Earn deposit and full withdrawal (`evidence/mainnet-earn-verification.json`, `scripts/verify-mainnet-earn.mjs`). Done for a SOL-funded swap payment (`evidence/mainnet-swap-payment-verification.json`, `scripts/verify-mainnet-swap-payment.mjs`). Still open for swaps funded by other tokens; until each settles, the documentation must keep saying it is unverified on mainnet.

## 5. Eligibility and compliance (your call)
Jupiter developer support has said there are no restrictions on Nigerian users or Cloudflare Workers. That is a statement from the provider, relayed by you; keep the email. TALLY adds no geographic restriction and bypasses none. Whether to restrict any jurisdiction, add terms of service, or take legal advice before real-money use is a decision for the team.

## 6. Optional hygiene
- [ ] In Cloudflare, set a billing alert even though the plan is Free.
- [ ] Rotate the Privy test-account credentials if they were shared; enable test accounts only while you run `npm run test:e2e:login`.


## Status update (documentation audit)
* **Done:** the first real mainnet payment and the Earn flows (six finalized transactions, `docs/EVIDENCE.md`). Mobile manual checks reported by the owner supersede the original manual checklist items for external-wallet signing, payments, Earn, affordability, warnings, analysis, currency switching and CSV.
* **Also done (owner-reported):** manual desktop and mobile testing, external-wallet interaction, and the payment-request QR scanning flow across devices. This is manual coverage, not an automated cross-device suite.
* **Still untested:** embedded-wallet signing, ordinary email delivery, a recorded iOS/Android browser-and-wallet matrix (an automated one does not exist).
* **Still open (owner):** submit the Phantom review form; rotate credentials that were pasted into chat; delete the old Cloudflare `tally-deploy` token; clean up stale Privy origins.
* **New:** capture genuine authenticated screenshots of Plan, goals and alerts from a signed-in session.
