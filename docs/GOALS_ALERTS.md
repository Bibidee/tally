# Savings goals and gap alerts

Both live inside the existing **Plan** module and use the same coverage engine as bills. There is no second financial system.

## Non-custodial guarantee

Goals, earmarks and alerts are **planning records**. They are rows in D1 and nothing else.

* They never lock, reserve or restrict funds, never initiate a transaction and never ask for a wallet signature. No goal or alert code path touches `payment_attempts`, quotes, signing or submission (a regression test quotes a payment against a wallet whose whole balance is earmarked and fully "owed" to a goal, and the quote is unaffected).
* A warning never blocks anything. Every alert text says so, and the pre-sign impact preview is read-only.
* In-app only. No push, email or other external service was added. Alerts reuse `notification_events`.

## How a goal is funded (no double counting)

1. The plan takes the user's **accessible** value (CoinGecko prices plus Jupiter conversion quotes, net of the SOL fee reserve), exactly as for bills.
2. **Bills are served first** (due date, then priority). Whatever they leave is the only pool goals can use, so a goal can never push a bill into shortfall, however urgent the goal is.
3. Goals share that pool once, by priority (1 = highest), then deadline, then id. Each unit of value is promised to exactly one bill or goal.
4. **Earmarks**: tokens a person sets aside for a goal count only for their *actionable* value (the Jupiter-quoted proceeds), capped at the target, and are taken in plan order (bills, then goals). If one token is earmarked for more than is held across bills and goals, the earlier item gets it, the later one gets what is left, and the plan reports a **conflict**.
5. Never counted: **Earn positions** (jlUSDC), **pending income** (unpaid invoices), and **unassessed or unpriced assets**. An earmark on such a token is kept but shows "Earmarked but not counted" with the reason (`Earn position, kept separate`, `Not assessed yet`, `No market price`, `No conversion route`, `Conversion check failed temporarily`, `Not held right now`).
6. Unknown is not zero: if market data is unavailable, progress is `unknown` and no percentage is shown. A goal in another currency is converted with CoinGecko's reference rate; if that rate is missing the goal is `unknown`.

Progress is recalculated on every read, so it follows balances, prices and earmarks with no manual step. Completing or archiving a goal removes it (and its earmarks) from the plan; the user's tokens are untouched.

## Gap alerts

Decided by one pure function (`packages/engine/src/gaps.ts`), applied by `apps/api/src/gapalerts.ts`.

| Alert | Raised when | Resolved when |
|---|---|---|
| `underfunded` | a bill or goal that was **reliably covered before** is now short | it is covered again |
| `deadline` | a bill is due within 7 days (goal: 14), or overdue, and is not fully covered | covered, paid, completed, or the date passes the window |
| `declining` | coverage fell 15+ points since the last good reading and the item is still short (not duplicated with `underfunded`) | coverage recovers to within 5 points, or it is covered |
| `buffer` | every bill is covered but at least one only just (under 10% margin) | the buffer returns |

* **Deduplicated**: one row per (user, dedupe key); an open alert is updated in place and never notifies twice. Concurrent evaluations (page load and cron) cannot double-notify because only the writer whose upsert changed a row creates the notification.
* **Resolved** alerts stay visible for 7 days and the original notification is marked resolved. A relapse within 2 hours reopens the same alert silently (no notification spam from price flicker).
* **Missing, stale or partial data is never a confirmed shortfall.** `unavailable` and `stale` (rate older than 30 minutes, or a stale holding price): nothing is raised and nothing is resolved because of coverage. `partial` (some assets unassessed, so a shortfall may be overstated): nothing is raised, an open alert is left alone, but real recovery still resolves it. The "was covered" memory (`plan_baselines`) is only updated by reliable readings.
* Alerts for a bill that is paid, a goal that is completed or archived, or a deleted record, end even if market data is down.

## Impact of a payment, before signing

`POST /v1/plan/impact {requiredUsdcBase}` re-runs the same plan with that much value removed from the accessible pool and returns which bills and goals would change status or shortfall. It is hypothetical: it writes no alert, notification or baseline, and it never blocks or alters the payment. It is shown on the Pay page (amount-first) and in the review card before the wallet opens.

## Scheduled monitoring (Cloudflare Cron, free tier)

* `crons = ["*/5 * * * *", "3,18,33,48 * * * *"]`. The first is the unchanged reconciliation tick. The second is the monitor: a separate invocation, offset from the first, with its own error handling (a failing monitor logs and returns; reconciliation never waits on it and does no monitoring).
* **Bounded**: at most 2 users per tick, only users seen in the last 14 days who have an open bill or an active goal, no user re-checked within 25 minutes, oldest-checked first (fair rotation; the rotation row is written before the work so a failing user cannot starve others). At most 20 active goals per user. The monitor calls the same `planFor` the page uses, so it reuses the wallet analysis, CoinGecko price cache (including the on-chain fallback), stored conversion checks and Jupiter budgets; it adds no provider calls of its own.
* Switch off with `PLAN_MONITOR = "off"`; alerts still update when someone opens Plan.
* Capacity at the free tier: 96 monitor ticks a day × 2 users = up to 192 user checks a day, each costing what one Plan page load costs. Recorded in `docs/LIMITATIONS.md`.

## Endpoints

`GET/POST /v1/goals`, `PATCH/DELETE /v1/goals/:id` (DELETE archives), `POST /v1/goals/:id/complete`, `POST /v1/goals/:id/reopen`, `GET/PUT /v1/goals/:id/allocations`, `GET /v1/alerts`, `POST /v1/plan/impact`. `GET /v1/plan/coverage` and `/v1/home` now also return `goals`, `conflicts`, `alerts` and `confidence`. All are authenticated and scoped by `user_id`; another user's goal returns 404. Account deletion removes goals, earmarks, alerts, baselines and monitor rows (foreign-key cascade, tested). Migration: `migrations/0005_goals_alerts.sql`.
