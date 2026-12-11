# What each piece of evidence actually proves

Three different levels of evidence exist in this repository. They are never interchangeable.

| Level | What happened | Where | Is it mainnet settlement? |
|---|---|---|---|
| **A. Offline** | Deterministic unit and integration tests: money math, validator, reconciliation, invoice reservation, risk rules, Privy token handling. Local fake JSON-RPC node, local keypairs. | `npm test` (176) | No |
| **B. Mainnet simulation** | A transaction is built, validated and *simulated* against live mainnet state (`simulateTransaction`). Nothing is signed by a user or broadcast. Post-state is asserted. Includes the production Worker measurement. | `npm run test:live` (10), `evidence/prod-worker-cpu.json`, `scripts/prod-cpu.mjs` | No. Simulation does not guarantee execution |
| **C. Fork execution** | Real signed transactions executed on a **local Surfpool fork** of mainnet state, with Jupiter quotes and Lend programs real. | `npm run test:fork` (7), `evidence/surfpool-fork.json` | No. Settlement happened on a local fork |
| **D. Mainnet settlement** | A real transaction, signed by a real wallet, confirmed on mainnet and reconciled. | none | **Not done by this build. No such transaction exists.** |

`evidence/surfpool-fork.json` says in its own header that settlement occurred on a fork. `evidence/prod-worker-cpu.json` says nothing was broadcast.
Reconciliation code treats a signature as a receipt only after trusted RPC shows matching balance deltas; that logic is exercised at levels A and C only.


## Evidence added in the final pass (2026-12-10)
`evidence/production-journey.json` (level B/A: production API journey, throwaway key, nothing broadcast), `evidence/demo-rehearsal.json` (each demo claim tagged with its level; level D scoped to the verified direct payment), `evidence/ops-measurement.json` and `evidence/cf-ops-windows*.json` (CPU and subrequests, `docs/CPU.md`), `evidence/after-hardening/` (BlockhashNotFound retry probe and CPU). `evidence/mainnet-payment-verification.json` (**level D, direct USDC only**: signature 2K4iekqNe18R92AnsuCJu1J7ioGp2NPPBse67b9CNSbpgkksuJpbVkhtxHRR6KYmVD3mRQ35L6JqMCQNjBpuSg3J, finalized at slot 480327355, recipient delta exactly 100000 base units, independently re-read from an RPC node; the transaction contains two wallet-added Lighthouse guards and no swap or Earn). `evidence/mainnet-earn-verification.json` (**level D, Earn**: deposit 2Bttvm2dYWJsGkLkLy1hcy6zDPP3FyWaEwkTrBv2WKrWAyEfcXvHgEzi9DcCQFmC8NRoAj6N9647wcRHd6D4aUYP at slot 480337997, wallet USDC -100000, shares +93211; full withdrawal YPCopPpLPrRGLo2kw1PAgryQN3NTauKb6o8boqSLBS2uCaQ55rHtEmztySVutYRpdyX39tbEDsa9yz6Ga3FSjBD at slot 480338381, shares -93211 leaving 0, USDC +99998; fee 80000 lamports each; both finalized with err null; script `scripts/verify-mainnet-earn.mjs`; the deposit carries 11 wallet-added guards, the withdrawal none). Swap-and-settle payments have NOT settled on mainnet through TALLY. The deployed Worker is version 02a13728 (CPU measurements in docs/CPU.md were taken on 38ad2fb9; the later change is wording only) and corresponds to main at the commit that contains this note; the fork evidence was regenerated with Surfpool 1.9.0 and says it is not mainnet.
