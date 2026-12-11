import { loadChecks, saveCheck, MAX_MINTS_PER_CHECK } from './convcheck';
import { classifyQuoteError } from '@tally/adapters';
import { buildStatement } from './statement';
import { cachedWallet, storeWallet, invalidateWallet } from './walletcache';
import { Hono } from 'hono';
import { z } from 'zod';
import { PublicKey } from '@solana/web3.js';
import { BillInput, GoalInput, MAX_ACTIVE_GOALS, InvoiceInput, QuoteRequest, SubmitRequest, EarnIntentRequest, MAINNET, COINGECKO_ATTRIBUTION, SOL_FEE_RESERVE_LAMPORTS, base58 } from '@tally/contracts';
import { analysePortfolio, readUsdcMarket, readPosition } from '@tally/adapters';
import { enforceInvoiceCreation } from './risk';
import { planCoverage, planGoals, allocationConflicts, daysBetween, nextDueDate, occurrencesWithin, fiatMinorToMicroUsdUp, microUsdToFiatMinor, TxRejected, earmarkValuesMicroUsd, type PlanBill, type PlanGoal, type WatchItem, type Confidence, type EarmarkRow, type MintCapacity } from '@tally/engine';
import { Env, HttpError, allowedOrigins, assertFlow, audit, json, nowIso, addSeconds, randomId, randomReference, rateLimit, services } from './lib';
import { authenticate, requireAuth, syncPrivyWallets, createChallenge, verifyChallenge, type Principal } from './auth';
import { createPaymentQuote, createEarnIntent, submitSigned, reconcileAttempt, resolveRequirement, recoveryStatus } from './attempts';
import { affordabilityFor } from './affordability';
import { syncAlerts, listAlerts, monitorCoverage } from './gapalerts';
import { scanInvoiceReference, reconcileOpenWork } from './reconcile';

const app = new Hono<{ Bindings: Env }>();

// ---- security headers + exact-origin CORS (bearer tokens, no cookies) ----
app.use('*', async (c, next) => {
  const origin = c.req.header('origin');
  if (c.req.method === 'OPTIONS') {
    const ok = origin && allowedOrigins(c.env).includes(origin);
    return new Response(null, { status: ok ? 204 : 403, headers: ok ? { 'access-control-allow-origin': origin!, 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,PUT,OPTIONS', 'access-control-allow-headers': 'authorization,content-type', 'access-control-max-age': '600', vary: 'origin' } : {} });
  }
  await next();
  if (origin && allowedOrigins(c.env).includes(origin)) { c.res.headers.set('access-control-allow-origin', origin); c.res.headers.set('vary', 'origin'); }
  c.res.headers.set('x-content-type-options', 'nosniff'); c.res.headers.set('cache-control', 'no-store'); c.res.headers.set('referrer-policy', 'no-referrer');
});

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: { code: err.code, message: err.message } }, err.status as 400);
  if (err instanceof z.ZodError) return c.json({ error: { code: 'BAD_REQUEST', message: err.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; ') } }, 400);
  if (err instanceof TxRejected) return c.json({ error: { code: err.code, message: err.message } }, 422);
  console.error('unhandled', err instanceof Error ? err.message.replace(/api-key=[^&\s]+/g, 'api-key=<redacted>') : 'unknown');
  return c.json({ error: { code: 'INTERNAL', message: 'Something went wrong. No transaction was sent.' } }, 500);
});

const ip = (c: { req: { header: (n: string) => string | undefined } }) => c.req.header('cf-connecting-ip') ?? 'local';
const limited = async (c: any, name: string, limit: number) => { if (!(await rateLimit(c.env, `${name}:${ip(c)}`, limit))) throw new HttpError(429, 'RATE_LIMITED', 'Too many requests; slow down briefly.'); };
const parseAddr = (a: string) => { try { return new PublicKey(a).toBase58(); } catch { throw new HttpError(400, 'BAD_ADDRESS', 'Invalid Solana address.'); } };
const currencyOf = (c: any) => { const v = (c.req.query('currency') ?? 'usd').toLowerCase(); if (!/^[a-z]{3,5}$/.test(v)) throw new HttpError(400, 'BAD_CURRENCY', 'Invalid currency.'); return v; };

// ---- health & provenance ----
app.get('/v1/health', async c => {
  const { cg, rpc, jup } = services(c.env);
  const [slot, usage] = await Promise.allSettled([rpc.health(), cg.keyUsage()]);
  return c.json({ ok: true, network: MAINNET.network, time: nowIso(), helius: slot.status === 'fulfilled' ? { ok: true, slot: slot.value.slot } : { ok: false },
    coingecko: usage.status === 'fulfilled' && usage.value.data ? { ok: true, remainingCalls: usage.value.data.remaining, monthlyCalls: usage.value.data.monthly } : { ok: false },
    jupiterGate: jup.stats, coingeckoStats: cg.stats, attribution: COINGECKO_ATTRIBUTION,
    flows: { pay: c.env.FLOW_PAY !== 'off' && c.env.EMERGENCY_STOP_PAY !== '1', earnDeposit: c.env.FLOW_EARN_DEPOSIT !== 'off' && c.env.EMERGENCY_STOP_EARN_DEPOSIT !== '1', earnWithdraw: c.env.FLOW_EARN_WITHDRAW !== 'off' && c.env.EMERGENCY_STOP_EARN_WITHDRAW !== '1' } });
});

// ---- market intelligence (attributed, quota-limited) ----
app.get('/v1/market/fx', async c => { await limited(c, 'mkt', 120); const cur = currencyOf(c); const r = await services(c.env).cg.fiatPerUsd(cur);
  return c.json({ currency: cur, fiatPerUsd: r.data ? { rate: `${r.data.rate.v}e-${r.data.rate.s}`, updatedAt: r.data.updatedAt } : null, provenance: r.provenance, attribution: COINGECKO_ATTRIBUTION }); });
app.get('/v1/market/currencies', async c => { const r = await services(c.env).cg.supportedCurrencies(); return c.json({ currencies: r.data ?? ['usd'], provenance: r.provenance }); });
app.get('/v1/market/token/:mint', async c => { await limited(c, 'mkt', 60); const mint = parseAddr(c.req.param('mint')); const { cg } = services(c.env);
  const [ev, px] = await Promise.all([cg.tokenEvidence(mint), cg.tokenPrices([mint])]);
  return c.json({ mint, evidence: ev.data, price: px.data?.get(mint) ? { usd: `${px.data.get(mint)!.priceUsd.v}e-${px.data.get(mint)!.priceUsd.s}`, updatedAt: px.data.get(mint)!.updatedAt, change24hPct: px.data.get(mint)!.change24hPct } : null,
    provenance: [ev.provenance, px.provenance], attribution: COINGECKO_ATTRIBUTION }); });

// ---- public address analysis (read-only exploration; never exposes private records) ----
const sinceOf = (c: { req: { query: (k: string) => string | undefined } }) => Math.min(Number(c.req.query('since')) || 0, Date.now());
async function walletView(env: Env, address: string, currency: string, since = 0) {
  const k = `${address}:${currency}`; const hit = cachedWallet<Awaited<ReturnType<typeof analysePortfolio>>>(k, since); if (hit) return hit;
  const s = services(env); const checked = await loadChecks(env, address).catch(() => undefined); const v = await analysePortfolio({ cg: s.cg, rpc: s.rpc, jup: s.jup }, address, currency, { checked });
  storeWallet(k, v); return v;
}
app.get('/v1/wallet/:address', async c => { await limited(c, 'wallet', 20); const a = parseAddr(c.req.param('address')); const v = await walletView(c.env, a, currencyOf(c), sinceOf(c)); c.header('cache-control', 'no-store'); return c.json({ ...v, attribution: COINGECKO_ATTRIBUTION }); });

/** On-demand "Check conversion value": one live full-balance Jupiter quote for up to 3 tokens the automatic pass skipped. Cached for 5 minutes per exact balance, rate limited, public-address safe (read-only). */
app.post('/v1/wallet/:address/check', async c => { await limited(c, 'check', 10); const a = parseAddr(c.req.param('address')); const cur = currencyOf(c);
  const b = z.object({ mints: z.array(base58).min(1).max(MAX_MINTS_PER_CHECK) }).parse(await c.req.json());
  const view = await walletView(c.env, a, cur); const existing = await loadChecks(c.env, a).catch(() => new Map()); const s = services(c.env);
  const results: { mint: string; outcome: 'checked' | 'cached' | 'not_eligible'; reason?: string }[] = [];
  const todo: { mint: string; amount: bigint }[] = [];
  for (const mint of [...new Set(b.mints)]) {
    const h = view.holdings.find(x => x.mint === mint);
    if (!h) { results.push({ mint, outcome: 'not_eligible', reason: 'This token is not in the wallet right now.' }); continue; }
    if (mint === MAINNET.usdc.mint) { results.push({ mint, outcome: 'not_eligible', reason: 'USDC needs no conversion.' }); continue; }
    if (mint === MAINNET.earnUsdcFToken) { results.push({ mint, outcome: 'not_eligible', reason: 'This is an Earn deposit. Withdraw it on the Earn page.' }); continue; }
    if (h.status === 'unpriced') { results.push({ mint, outcome: 'not_eligible', reason: 'There is no price for this token, so a conversion value cannot be shown.' }); continue; }
    const amount = BigInt(h.balanceBase); const ex = existing.get(mint);
    if (ex && ex.balanceBase === amount) { results.push({ mint, outcome: 'cached' }); continue; }
    todo.push({ mint, amount });
  }
  await Promise.all(todo.map(async ({ mint, amount }) => {
    try { const q = await s.jup.build({ inputMint: mint, outputMint: MAINNET.usdc.mint, amount, taker: a, slippageBps: 50 }); await saveCheck(c.env, a, mint, amount, { out: BigInt(q.otherAmountThreshold) }); }
    catch (e) { await saveCheck(c.env, a, mint, amount, { kind: classifyQuoteError(e), detail: (e as Error).message }); }
    results.push({ mint, outcome: 'checked' });
  }));
  invalidateWallet(a); const fresh = await walletView(c.env, a, cur); c.header('cache-control', 'no-store');
  return c.json({ results, view: { ...fresh, attribution: COINGECKO_ATTRIBUTION } }); });

// ---- auth ----
app.post('/v1/auth/challenge', async c => { await limited(c, 'auth', 20); const b = z.object({ address: base58 }).parse(await c.req.json()); return c.json(await createChallenge(c.env, c.req.raw, b.address)); });
app.post('/v1/auth/verify', async c => { await limited(c, 'auth', 20); const b = z.object({ nonce: z.string().min(8).max(64), address: base58, signature: z.string().min(64).max(200) }).parse(await c.req.json()); return c.json(await verifyChallenge(c.env, c.req.raw, b)); });
app.post('/v1/auth/privy', async c => { await limited(c, 'auth', 30); const p = await requireAuth(c.env, c.req.raw); const addresses = await syncPrivyWallets(c.env, p); await audit(c.env, p.id, 'auth.privy_sync'); return c.json({ userId: p.id, addresses }); });
app.get('/v1/me', async c => { const p = await requireAuth(c.env, c.req.raw); const pref = await c.env.DB.prepare('SELECT currency FROM preferences WHERE user_id=?').bind(p.id).first<{ currency: string }>(); return c.json({ userId: p.id, kind: p.kind, addresses: p.addresses, currency: pref?.currency ?? 'usd' }); });
app.put('/v1/me/preferences', async c => { const p = await requireAuth(c.env, c.req.raw); const b = z.object({ currency: z.string().regex(/^[a-z]{3,5}$/) }).parse(await c.req.json());
  await c.env.DB.prepare('INSERT INTO preferences (user_id, currency, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET currency=excluded.currency, updated_at=excluded.updated_at').bind(p.id, b.currency, nowIso()).run(); return c.json({ currency: b.currency }); });
app.delete('/v1/me', async c => { const p = await requireAuth(c.env, c.req.raw); await c.env.DB.prepare('DELETE FROM users WHERE id=?').bind(p.id).run(); await audit(c.env, null, 'account.deleted'); return c.json({ deleted: true }); });

// ---- bills & plan (private) ----
const billOut = (r: any) => ({ id: r.id, title: r.title, amountMinor: r.amount_minor, currency: r.currency, dueDate: r.due_date, priority: r.priority, recurrence: r.recurrence, payTo: r.pay_to, paidAt: r.paid_at, archivedAt: r.archived_at });
app.get('/v1/bills', async c => { const p = await requireAuth(c.env, c.req.raw); const r = await c.env.DB.prepare('SELECT * FROM bills WHERE user_id=? AND archived_at IS NULL ORDER BY due_date, priority').bind(p.id).all(); return c.json({ bills: r.results.map(billOut) }); });
app.post('/v1/bills', async c => { const p = await requireAuth(c.env, c.req.raw); const b = BillInput.parse(await c.req.json()); const id = randomId(12); const t = nowIso();
  await c.env.DB.prepare('INSERT INTO bills (id, user_id, title, amount_minor, currency, due_date, anchor_date, priority, recurrence, pay_to, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, p.id, b.title, b.amountMinor, b.currency, b.dueDate, b.dueDate, b.priority, b.recurrence, b.payTo ?? null, t, t).run();
  return c.json({ id }, 201); });
app.patch('/v1/bills/:id', async c => { const p = await requireAuth(c.env, c.req.raw); const b = BillInput.partial().parse(await c.req.json()); const id = c.req.param('id');
  const cur = await c.env.DB.prepare('SELECT * FROM bills WHERE id=? AND user_id=?').bind(id, p.id).first<any>(); if (!cur) throw new HttpError(404, 'NOT_FOUND', 'Bill not found.');
  await c.env.DB.prepare('UPDATE bills SET title=?, amount_minor=?, currency=?, due_date=?, anchor_date=?, priority=?, recurrence=?, pay_to=?, updated_at=? WHERE id=? AND user_id=?')
    .bind(b.title ?? cur.title, b.amountMinor ?? cur.amount_minor, b.currency ?? cur.currency, b.dueDate ?? cur.due_date, b.dueDate ?? cur.anchor_date ?? cur.due_date, b.priority ?? cur.priority, b.recurrence ?? cur.recurrence, b.payTo ?? cur.pay_to, nowIso(), id, p.id).run(); return c.json({ ok: true }); });
app.post('/v1/bills/:id/paid', async c => {
  const p = await requireAuth(c.env, c.req.raw); const id = c.req.param('id'); const body = z.object({ expectedDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(await c.req.json().catch(() => ({})));
  const cur = await c.env.DB.prepare('SELECT * FROM bills WHERE id=? AND user_id=? AND archived_at IS NULL').bind(id, p.id).first<any>(); if (!cur) throw new HttpError(404, 'NOT_FOUND', 'Bill not found.');
  if (body.expectedDueDate && body.expectedDueDate !== cur.due_date) throw new HttpError(409, 'STALE_BILL', 'This bill changed (it may already be marked paid). Refresh and check again.');
  const t = nowIso(); const next = nextDueDate(cur.anchor_date ?? cur.due_date, cur.recurrence, cur.due_date);
  if (next) { // recurring: this period is paid; roll to the next due date, release this period's earmarks, and stay unpaid for the new period
    const r = await c.env.DB.batch([c.env.DB.prepare('UPDATE bills SET due_date=?, paid_at=NULL, updated_at=? WHERE id=? AND user_id=? AND due_date=?').bind(next, t, id, p.id, cur.due_date), c.env.DB.prepare('DELETE FROM bill_allocations WHERE bill_id=? AND EXISTS (SELECT 1 FROM bills WHERE id=? AND due_date=?)').bind(id, id, next)]);
    if (!r[0]!.meta.changes) throw new HttpError(409, 'STALE_BILL', 'This bill changed; refresh and check again.');
    return c.json({ ok: true, recurring: true, nextDueDate: next });
  }
  await c.env.DB.prepare('UPDATE bills SET paid_at=?, updated_at=? WHERE id=? AND user_id=? AND paid_at IS NULL').bind(t, t, id, p.id).run(); return c.json({ ok: true, recurring: false });
});
app.delete('/v1/bills/:id', async c => { const p = await requireAuth(c.env, c.req.raw); await c.env.DB.prepare('UPDATE bills SET archived_at=?, updated_at=? WHERE id=? AND user_id=?').bind(nowIso(), nowIso(), c.req.param('id'), p.id).run(); return c.json({ ok: true }); });
app.put('/v1/bills/:id/allocations', async c => { const p = await requireAuth(c.env, c.req.raw); const id = c.req.param('id');
  const own = await c.env.DB.prepare('SELECT id FROM bills WHERE id=? AND user_id=?').bind(id, p.id).first(); if (!own) throw new HttpError(404, 'NOT_FOUND', 'Bill not found.');
  const b = z.object({ items: z.array(z.object({ mint: base58, amountBase: z.string().regex(/^[0-9]{1,24}$/), note: z.string().max(80).optional() })).max(20) }).parse(await c.req.json());
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM bill_allocations WHERE bill_id=?').bind(id), ...b.items.map(i => c.env.DB.prepare('INSERT INTO bill_allocations (bill_id, mint, amount_base, note, updated_at) VALUES (?,?,?,?,?)').bind(id, i.mint, i.amountBase, i.note ?? null, nowIso()))]);
  return c.json({ ok: true, note: 'Allocations are non-binding planning records; they do not lock or restrict spending.' }); });
app.get('/v1/bills/:id/allocations', async c => { const p = await requireAuth(c.env, c.req.raw); const own = await c.env.DB.prepare('SELECT id FROM bills WHERE id=? AND user_id=?').bind(c.req.param('id'), p.id).first(); if (!own) throw new HttpError(404, 'NOT_FOUND', 'Bill not found.');
  const r = await c.env.DB.prepare('SELECT mint, amount_base, note FROM bill_allocations WHERE bill_id=?').bind(c.req.param('id')).all(); return c.json({ items: r.results }); });

async function planFor(env: Env, p: Principal, currency: string, since = 0, opts: { spendMicroUsd?: bigint; evaluate?: boolean } = {}) {
  const s = services(env); const evaluate = opts.evaluate ?? opts.spendMicroUsd === undefined; // a hypothetical payment never writes alerts
  const rows = (await env.DB.prepare('SELECT * FROM bills WHERE user_id=? AND archived_at IS NULL').bind(p.id).all<any>()).results;
  const goalRows = (await env.DB.prepare("SELECT * FROM goals WHERE user_id=? AND state='active'").bind(p.id).all<any>()).results;
  const views = await Promise.all(p.addresses.slice(0, 3).map(a => walletView(env, a, currency, since)));
  const fx = await s.cg.fiatPerUsd(currency);
  let accessible: bigint | null = null;
  if (views.length && fx.data) accessible = views.reduce((a, v) => a + BigInt(v.summary.accessibleFiatMinor ?? '0'), 0n);
  else if (views.length === 0) accessible = 0n;
  const dataComplete = views.every(v => v.summary.completeness === 'complete');
  const incompleteNote = dataComplete ? null : 'Some assets could not be priced or quoted. They are not counted and not treated as zero, so any shortfall shown may be overstated; coverage shown as covered is reliable.';
  const allHoldings = views.flatMap(v => v.holdings as any[]);
  // earmarks: only ACTIONABLE value counts, each token only once across bills AND goals (bills first), and the earmarked value leaves the shared pool exactly once
  const capacity = new Map<string, MintCapacity>(); const held = new Map<string, bigint>();
  for (const h of allHoldings) {
    held.set(h.mint, (held.get(h.mint) ?? 0n) + BigInt(h.balanceBase));
    if (['direct', 'largest', 'safe'].includes(h.counted) && h.quotedMicroUsd !== null) { const c = capacity.get(h.mint) ?? { balanceBase: 0n, actionableMicroUsd: 0n }; capacity.set(h.mint, { balanceBase: c.balanceBase + BigInt(h.balanceBase), actionableMicroUsd: c.actionableMicroUsd + BigInt(h.quotedMicroUsd) }); }
  }
  const emRows: EarmarkRow[] = rows.length ? (await env.DB.prepare(`SELECT a.bill_id, a.mint, a.amount_base FROM bill_allocations a JOIN bills b ON b.id=a.bill_id WHERE b.user_id=? AND b.archived_at IS NULL AND b.paid_at IS NULL`).bind(p.id).all<any>()).results.map(r => ({ billId: r.bill_id, mint: r.mint, amountBase: BigInt(r.amount_base) })) : [];
  const goalEm: EarmarkRow[] = goalRows.length ? (await env.DB.prepare(`SELECT a.goal_id, a.mint, a.amount_base FROM goal_allocations a JOIN goals g ON g.id=a.goal_id WHERE g.user_id=? AND g.state='active'`).bind(p.id).all<any>()).results.map(r => ({ billId: r.goal_id, mint: r.mint, amountBase: BigInt(r.amount_base) })) : [];
  const bills: PlanBill[] = []; const billFxFailures: string[] = [];
  for (const r of rows) {
    let minor = BigInt(r.amount_minor);
    if (r.currency !== currency) {
      const bfx = await s.cg.fiatPerUsd(r.currency);
      if (!bfx.data || !fx.data) { billFxFailures.push(r.id); continue; }
      minor = microUsdToFiatMinor(fiatMinorToMicroUsdUp(minor, bfx.data.rate), fx.data.rate);
    }
    bills.push({ id: r.id, title: r.title, amountMinor: minor, dueDate: r.due_date, priority: r.priority, paid: !!r.paid_at });
  }
  const goals: PlanGoal[] = [];
  for (const g of goalRows) {
    let minor: bigint | null = BigInt(g.target_minor);
    if (g.currency !== currency) { const gfx = await s.cg.fiatPerUsd(g.currency); minor = gfx.data && fx.data ? microUsdToFiatMinor(fiatMinorToMicroUsdUp(minor, gfx.data.rate), fx.data.rate) : null; }
    goals.push({ id: g.id, name: g.name, deadline: g.deadline, priority: g.priority, targetMinor: minor });
  }
  const billOrder = bills.filter(b => !b.paid).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.priority - b.priority || a.id.localeCompare(b.id)).map(b => b.id);
  const goalOrder = [...goals].sort((a, b) => a.priority - b.priority || a.deadline.localeCompare(b.deadline) || a.id.localeCompare(b.id)).map(g => g.id);
  // bills are served before discretionary goals, so a token earmarked for both is consumed by the bill first
  const emMicro = earmarkValuesMicroUsd([...billOrder, ...goalOrder], [...emRows, ...goalEm], capacity);
  if (fx.data) { for (const b of bills) { const m = emMicro.get(b.id) ?? 0n; if (m > 0n) b.earmarkedMinor = microUsdToFiatMinor(m, fx.data.rate); } for (const g of goals) { const m = emMicro.get(g.id) ?? 0n; if (m > 0n) g.earmarkedMinor = microUsdToFiatMinor(m, fx.data.rate); } }
  // earmark transparency: which tokens an item set aside are NOT counted (Earn, unassessed, no route), and where one token is promised past what is held
  const sym = new Map(allHoldings.map(h => [h.mint, h]));
  const reasonFor = (mint: string) => { const h = sym.get(mint); if (!h) return 'Not held right now'; if (h.status === 'earn_position') return 'Earn position, kept separate'; if (['not_checked', 'not_checked_budget'].includes(h.conversion)) return 'Not assessed yet'; if (h.status === 'unpriced') return 'No market price'; if (h.conversion === 'no_route') return 'No conversion route'; if (h.conversion === 'quote_provider_error') return 'Conversion check failed temporarily'; return 'Not counted as immediately spendable'; };
  const notCounted = (id: string) => [...emRows, ...goalEm].filter(r => r.billId === id && !capacity.has(r.mint)).map(r => ({ mint: r.mint, symbol: sym.get(r.mint)?.symbol ?? null, reason: reasonFor(r.mint) }));
  const conflicts = allocationConflicts([...emRows, ...goalEm].map(r => ({ ownerId: r.billId, mint: r.mint, amountBase: r.amountBase })), held);
  const conflictOwners = new Set(conflicts.flatMap(c => c.ownerIds));
  // next-30-days calendar: every occurrence inside the window (a weekly bill appears ~4-5 times), overdue unpaid bills flagged separately
  const today = nowIso().slice(0, 10); const timeline: { billId: string; title: string; date: string; amountMinor: string; overdue: boolean; status: string }[] = []; let upcoming30: bigint | null = 0n;
  for (const r of rows) {
    if (r.paid_at) continue; const b = bills.find(x => x.id === r.id); if (!b) { upcoming30 = null; continue; }
    const dates = [...(r.due_date < today ? [r.due_date] : []), ...occurrencesWithin(r.anchor_date ?? r.due_date, r.recurrence, today, 30)];
    for (const d of [...new Set(dates)]) { timeline.push({ billId: r.id, title: r.title, date: d, amountMinor: b.amountMinor.toString(), overdue: d < today, status: '' }); if (upcoming30 !== null) upcoming30 += b.amountMinor; }
  }
  timeline.sort((a, b) => a.date.localeCompare(b.date));
  // ONE coverage computation used for the live plan and, if asked, for a hypothetical payment: bills first, then goals from what bills leave
  const compute = (acc: bigint | null) => { const plan = planCoverage(bills, billFxFailures.length ? null : acc, currency.toUpperCase()); return { plan, goals: planGoals(goals, plan.dataKnown ? plan.availableAfterBillsMinor : null, today) }; };
  const { plan, goals: goalPlan } = compute(accessible);
  for (const t of timeline) t.status = plan.bills.find(x => x.id === t.billId)?.status ?? 'unknown';
  if (incompleteNote) for (const b of plan.bills) if (b.status === 'at_risk') b.explanation += ' Some of your assets were not assessed, so this may be overstated.';
  // trust in the numbers: missing, stale or partial market data is never read as a confirmed shortfall
  const staleFx = !!fx.data?.updatedAt && Date.now() - Date.parse(fx.data.updatedAt) > 30 * 60_000;
  const staleHolding = allHoldings.some(h => h.counted !== 'excluded' && h.referenceMicroUsd !== null && (h.flags ?? []).includes('stale_price'));
  const confidence: Confidence = accessible === null || billFxFailures.length || views.length === 0 ? 'unavailable' : (staleFx || staleHolding) ? 'stale' : dataComplete ? 'ok' : 'partial';
  const money = (m: bigint) => fiatMoney(m, currency);
  const watch: WatchItem[] = [
    ...plan.bills.filter(b => b.status !== 'paid').map<WatchItem>(b => ({ type: 'bill', id: b.id, title: b.title, status: b.status, ratioBps: b.amountMinor > 0n ? Number((b.allocatedMinor * 10_000n) / b.amountMinor) : 10_000, shortfallMinor: b.shortfallMinor, daysLeft: daysBetween(today, b.dueDate) })),
    ...goalPlan.goals.map<WatchItem>(g => ({ type: 'goal', id: g.id, title: g.name, status: g.status, ratioBps: g.progressBps, shortfallMinor: g.remainingMinor ?? 0n, daysLeft: g.daysLeft })),
  ];
  let impact: any = null;
  if (opts.spendMicroUsd !== undefined) {
    if (accessible === null || !fx.data) impact = { known: false, reason: 'Market data is unavailable, so the effect cannot be estimated. Unknown is not zero.' };
    else {
      const spend = microUsdToFiatMinor(opts.spendMicroUsd, fx.data.rate); const after = compute(accessible > spend ? accessible - spend : 0n);
      const changes: any[] = [];
      for (const b of plan.bills.filter(x => x.status !== 'paid')) { const a = after.plan.bills.find(x => x.id === b.id); if (a && (a.status !== b.status || a.shortfallMinor !== b.shortfallMinor)) changes.push({ type: 'bill', id: b.id, title: b.title, from: b.status, to: a.status, shortfallBeforeMinor: b.shortfallMinor.toString(), shortfallAfterMinor: a.shortfallMinor.toString() }); }
      for (const g of goalPlan.goals) { const a = after.goals.goals.find(x => x.id === g.id); if (a && (a.status !== g.status || a.remainingMinor !== g.remainingMinor)) changes.push({ type: 'goal', id: g.id, title: g.name, from: g.status, to: a.status, shortfallBeforeMinor: (g.remainingMinor ?? 0n).toString(), shortfallAfterMinor: (a.remainingMinor ?? 0n).toString() }); }
      const worse = (c: any) => c.to === 'at_risk' || c.to === 'partial' || c.to === 'unfunded' || BigInt(c.shortfallAfterMinor) > BigInt(c.shortfallBeforeMinor);
      impact = { known: true, confidence, spendFiatMinor: spend.toString(), billsAtRiskBefore: plan.bills.filter(b => b.status === 'at_risk').length, billsAtRiskAfter: after.plan.bills.filter(b => b.status === 'at_risk').length,
        changes, worsened: changes.filter(worse).length, headlineBefore: plan.headline, headlineAfter: after.plan.headline,
        note: 'An estimate for planning only. It never blocks or changes the payment, and nothing is locked.' };
    }
  }
  const tracked = new Set<string>([...rows.filter(r => !r.paid_at).map(r => `bill:${r.id}`), ...goalRows.map(g => `goal:${g.id}`)]);
  let alerts: unknown[] = [];
  if (evaluate) {
    await syncAlerts(env, p.id, { confidence, items: watch, tracked, money }).catch(e => console.error('alert sync failed', (e as Error).message));
    alerts = await listAlerts(env, p.id).catch(() => []);
  }
  const pending = (await env.DB.prepare("SELECT id, title, mode, usdc_base, fiat_amount_minor, fiat_currency FROM invoices WHERE user_id=? AND state IN ('pending','quoted','submitted') AND expires_at > ?").bind(p.id, nowIso()).all<any>()).results;
  const earn = await Promise.all(p.addresses.slice(0, 3).map(a => readPosition(s.connection, a).catch(() => null)));
  const lastObs = await env.DB.prepare('SELECT observed_at FROM market_observations WHERE user_id=? ORDER BY id DESC LIMIT 1').bind(p.id).first<{ observed_at: string }>();
  if (views[0] && evaluate && (!lastObs || Date.parse(lastObs.observed_at) < Date.now() - 30 * 60_000)) {
    await env.DB.prepare('INSERT INTO market_observations (user_id, address, currency, observed_at, reference_total_micro_usd, accessible_micro_usd, fiat_per_usd, summary_json) VALUES (?,?,?,?,?,?,?,?)')
      .bind(p.id, views[0].address, currency, nowIso(), views[0].summary.referenceTotalMicroUsd.toString(), views[0].summary.accessibleMicroUsd.toString(), views[0].fiatPerUsd?.rate ?? null, JSON.stringify({ unquoted: views[0].summary.unquotedReferenceMicroUsd.toString(), gap: views[0].summary.quoteGapMicroUsd.toString() })).run();
  }
  const goalOut = goalPlan.goals.map(g => ({ ...g, targetMinor: g.targetMinor?.toString() ?? null, allocatedMinor: g.allocatedMinor?.toString() ?? null, earmarkedMinor: g.earmarkedMinor.toString(), fromPoolMinor: g.fromPoolMinor.toString(), remainingMinor: g.remainingMinor?.toString() ?? null,
    earmarkNotCounted: notCounted(g.id), earmarkConflict: conflictOwners.has(g.id), sourceCurrency: goalRows.find(x => x.id === g.id)?.currency }));
  return { currency, confidence, plan: { ...plan, bills: plan.bills.map(b => ({ ...b, amountMinor: b.amountMinor.toString(), allocatedMinor: b.allocatedMinor.toString(), shortfallMinor: b.shortfallMinor.toString(), earmarkedMinor: b.earmarkedMinor.toString(), fromPoolMinor: b.fromPoolMinor.toString(), earmarkNotCounted: notCounted(b.id), earmarkConflict: conflictOwners.has(b.id) })), availableAfterBillsMinor: plan.availableAfterBillsMinor.toString(), totalShortfallMinor: plan.totalShortfallMinor.toString(), earmarkHonouredMinor: plan.earmarkHonouredMinor.toString(), earmarkReleasedMinor: plan.earmarkReleasedMinor.toString(), dataComplete, incompleteNote },
    goals: { items: goalOut, allocatedTotalMinor: goalPlan.allocatedTotalMinor.toString(), remainingPoolMinor: goalPlan.remainingPoolMinor.toString(), dataKnown: goalPlan.dataKnown, note: 'Goals are planning records. They are funded after upcoming bills, never lock money, and Earn positions, pending income and unassessed assets are never counted.' },
    conflicts: conflicts.map(c => ({ mint: c.mint, symbol: sym.get(c.mint)?.symbol ?? null, heldBase: c.heldBase.toString(), requestedBase: c.requestedBase.toString(), shortBase: c.shortBase.toString(), ownerIds: c.ownerIds })),
    alerts, impact,
    accessibleFiatMinor: accessible?.toString() ?? null, timeline30: timeline, upcoming30Minor: billFxFailures.length ? null : upcoming30?.toString() ?? null, views, fx: fx.data ? { rate: `${fx.data.rate.v}e-${fx.data.rate.s}`, updatedAt: fx.data.updatedAt } : null,
    pendingIncome: pending, earnPositions: earn.filter(Boolean), note: 'Pending invoices and Earn positions are shown separately and never increase spendable balance.', attribution: COINGECKO_ATTRIBUTION };
}
const fiatMoney = (minor: bigint, cur: string) => { const w = minor / 100n; const c = (minor % 100n).toString().padStart(2, '0'); return `${cur.toUpperCase()} ${w.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${c}`; };
// ---- savings goals (private, non-binding planning records: they never lock funds, restrict spending or ask for a signature) ----
const goalOut = (r: any) => ({ id: r.id, name: r.name, targetMinor: r.target_minor, currency: r.currency, deadline: r.deadline, priority: r.priority, state: r.state, completedAt: r.completed_at, archivedAt: r.archived_at });
const ownGoal = async (env: Env, id: string, userId: string) => { const g = await env.DB.prepare('SELECT * FROM goals WHERE id=? AND user_id=?').bind(id, userId).first<any>(); if (!g || g.state === 'archived') throw new HttpError(404, 'NOT_FOUND', 'Goal not found.'); return g; };
app.get('/v1/goals', async c => { const p = await requireAuth(c.env, c.req.raw); const r = await c.env.DB.prepare("SELECT * FROM goals WHERE user_id=? AND state<>'archived' ORDER BY state, priority, deadline").bind(p.id).all(); return c.json({ goals: r.results.map(goalOut) }); });
app.post('/v1/goals', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'goal', 30); const b = GoalInput.parse(await c.req.json());
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM goals WHERE user_id=? AND state='active'").bind(p.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= MAX_ACTIVE_GOALS) throw new HttpError(422, 'TOO_MANY_GOALS', `You can keep up to ${MAX_ACTIVE_GOALS} active goals. Complete or archive one first.`);
  const id = randomId(12); const t = nowIso();
  await c.env.DB.prepare('INSERT INTO goals (id, user_id, name, target_minor, currency, deadline, priority, state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id, p.id, b.name, b.targetMinor, b.currency, b.deadline, b.priority, 'active', t, t).run();
  await audit(c.env, p.id, 'goal.create', id); return c.json({ id }, 201); });
app.patch('/v1/goals/:id', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'goal', 30); const b = GoalInput.partial().parse(await c.req.json()); const g = await ownGoal(c.env, c.req.param('id'), p.id);
  await c.env.DB.prepare('UPDATE goals SET name=?, target_minor=?, currency=?, deadline=?, priority=?, updated_at=? WHERE id=? AND user_id=?').bind(b.name ?? g.name, b.targetMinor ?? g.target_minor, b.currency ?? g.currency, b.deadline ?? g.deadline, b.priority ?? g.priority, nowIso(), g.id, p.id).run();
  await audit(c.env, p.id, 'goal.update', g.id); return c.json({ ok: true }); });
// completing or archiving releases the goal's earmarks from the plan (they are rows, never locks); the user's tokens are untouched
app.post('/v1/goals/:id/complete', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'goal', 30); const g = await ownGoal(c.env, c.req.param('id'), p.id); const t = nowIso();
  await c.env.DB.prepare("UPDATE goals SET state='completed', completed_at=?, updated_at=? WHERE id=? AND user_id=? AND state='active'").bind(t, t, g.id, p.id).run(); await audit(c.env, p.id, 'goal.complete', g.id); return c.json({ ok: true }); });
app.post('/v1/goals/:id/reopen', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'goal', 30); const g = await ownGoal(c.env, c.req.param('id'), p.id);
  const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM goals WHERE user_id=? AND state='active'").bind(p.id).first<{ n: number }>(); if ((n?.n ?? 0) >= MAX_ACTIVE_GOALS) throw new HttpError(422, 'TOO_MANY_GOALS', `You can keep up to ${MAX_ACTIVE_GOALS} active goals.`);
  await c.env.DB.prepare("UPDATE goals SET state='active', completed_at=NULL, updated_at=? WHERE id=? AND user_id=? AND state='completed'").bind(nowIso(), g.id, p.id).run(); return c.json({ ok: true }); });
app.delete('/v1/goals/:id', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'goal', 30); const g = await ownGoal(c.env, c.req.param('id'), p.id); const t = nowIso();
  await c.env.DB.batch([c.env.DB.prepare("UPDATE goals SET state='archived', archived_at=?, updated_at=? WHERE id=? AND user_id=?").bind(t, t, g.id, p.id), c.env.DB.prepare('DELETE FROM goal_allocations WHERE goal_id=?').bind(g.id)]); await audit(c.env, p.id, 'goal.archive', g.id); return c.json({ ok: true }); });
app.put('/v1/goals/:id/allocations', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'goal', 30); const g = await ownGoal(c.env, c.req.param('id'), p.id);
  if (g.state !== 'active') throw new HttpError(409, 'GOAL_NOT_ACTIVE', 'Reopen this goal to earmark tokens for it.');
  const b = z.object({ items: z.array(z.object({ mint: base58, amountBase: z.string().regex(/^[0-9]{1,24}$/) })).max(20) }).parse(await c.req.json());
  if (new Set(b.items.map(i => i.mint)).size !== b.items.length) throw new HttpError(400, 'DUPLICATE_MINT', 'Each token can appear once per goal.');
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM goal_allocations WHERE goal_id=?').bind(g.id), ...b.items.map(i => c.env.DB.prepare('INSERT INTO goal_allocations (goal_id, mint, amount_base, updated_at) VALUES (?,?,?,?)').bind(g.id, i.mint, i.amountBase, nowIso()))]);
  return c.json({ ok: true, note: 'Allocations are non-binding planning records; they do not lock or restrict spending.' }); });
app.get('/v1/goals/:id/allocations', async c => { const p = await requireAuth(c.env, c.req.raw); const g = await ownGoal(c.env, c.req.param('id'), p.id);
  const r = await c.env.DB.prepare('SELECT mint, amount_base FROM goal_allocations WHERE goal_id=?').bind(g.id).all(); return c.json({ items: r.results }); });
app.get('/v1/alerts', async c => { const p = await requireAuth(c.env, c.req.raw); return c.json({ alerts: await listAlerts(c.env, p.id) }); });
// "what would paying this do to my bills and goals?" Hypothetical only: reads the plan, writes nothing, never blocks or alters a payment.
app.post('/v1/plan/impact', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'plan', 30);
  const b = z.object({ requiredUsdcBase: z.string().regex(/^[0-9]{1,15}$/) }).parse(await c.req.json()); const pl = await planFor(c.env, p, currencyOf(c), sinceOf(c), { spendMicroUsd: BigInt(b.requiredUsdcBase) });
  c.header('cache-control', 'no-store'); return c.json({ currency: pl.currency, confidence: pl.confidence, impact: pl.impact }); });
app.get('/v1/plan/coverage', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'plan', 30); return c.json(await planFor(c.env, p, currencyOf(c), sinceOf(c))); });
app.get('/v1/home', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'plan', 30); const pl = await planFor(c.env, p, currencyOf(c), sinceOf(c)); const notes = await c.env.DB.prepare('SELECT id, kind, title, body, created_at, read_at FROM notification_events WHERE user_id=? ORDER BY created_at DESC LIMIT 10').bind(p.id).all(); return c.json({ ...pl, notifications: notes.results }); });
app.get('/v1/notifications', async c => { const p = await requireAuth(c.env, c.req.raw); const r = await c.env.DB.prepare('SELECT * FROM notification_events WHERE user_id=? ORDER BY created_at DESC LIMIT 50').bind(p.id).all(); return c.json({ notifications: r.results }); });

// ---- Get Paid: invoices ----
const invoiceOut = (r: any) => ({ id: r.id, title: r.title, memo: r.memo, recipient: r.recipient, mint: r.mint, mode: r.mode, usdcBase: r.usdc_base, fiatAmountMinor: r.fiat_amount_minor, fiatCurrency: r.fiat_currency, reference: r.reference, state: r.state, settledSignature: r.settled_signature, expiresAt: r.expires_at, createdAt: r.created_at });
app.post('/v1/invoices', async c => { const p = await requireAuth(c.env, c.req.raw); const b = InvoiceInput.parse(await c.req.json());
  if (!p.addresses.includes(b.recipient)) throw new HttpError(403, 'RECIPIENT_NOT_VERIFIED', 'The recipient must be a wallet you have verified ownership of (sign in with it first).');
  if (b.mode === 'usdc_fixed' && !b.usdcBase) throw new HttpError(400, 'BAD_REQUEST', 'usdcBase is required for fixed USDC requests.');
  if (b.mode === 'fiat_reference' && (!b.fiatAmountMinor || !b.fiatCurrency)) throw new HttpError(400, 'BAD_REQUEST', 'fiatAmountMinor and fiatCurrency are required for reference-currency requests.');
  if (b.usdcBase && (BigInt(b.usdcBase) <= 0n || BigInt(b.usdcBase) > 10_000_000_000n)) throw new HttpError(400, 'AMOUNT_CAP', 'Amount outside the permitted range.');
  const clean = await enforceInvoiceCreation(c.env, p.id, { title: b.title, memo: b.memo, usdcBase: b.usdcBase, expiresInSeconds: b.expiresInSeconds });
  const id = randomId(24); const t = nowIso();
  await c.env.DB.prepare('INSERT INTO invoices (id, user_id, title, memo, recipient, mint, mode, usdc_base, fiat_amount_minor, fiat_currency, reference, expires_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, p.id, clean.title, clean.memo, b.recipient, MAINNET.usdc.mint, b.mode, b.usdcBase ?? null, b.fiatAmountMinor ?? null, b.fiatCurrency ?? null, randomReference(), addSeconds(b.expiresInSeconds), t, t).run();
  await audit(c.env, p.id, 'invoice.created', id); return c.json({ id, url: `${c.env.APP_URL}/pay/${id}` }, 201); });
app.get('/v1/invoices', async c => { const p = await requireAuth(c.env, c.req.raw); const r = await c.env.DB.prepare('SELECT * FROM invoices WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(p.id).all(); return c.json({ invoices: r.results.map(invoiceOut) }); });
app.get('/v1/invoices/:id', async c => { const p = await requireAuth(c.env, c.req.raw); const r = await c.env.DB.prepare('SELECT * FROM invoices WHERE id=? AND user_id=?').bind(c.req.param('id'), p.id).first<any>(); if (!r) throw new HttpError(404, 'NOT_FOUND', 'Not found.');
  await scanInvoiceReference(c.env, r).catch(() => undefined);
  const fresh = await c.env.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(r.id).first<any>(); const ex = await c.env.DB.prepare('SELECT signature, reason, recipient_delta_base, observed_at FROM invoice_exceptions WHERE invoice_id=?').bind(r.id).all();
  const rc = fresh.settled_signature ? await c.env.DB.prepare('SELECT * FROM transaction_receipts WHERE signature=?').bind(fresh.settled_signature).first() : null;
  return c.json({ ...invoiceOut(fresh), exceptions: ex.results, receipt: rc }); });
app.post('/v1/invoices/:id/cancel', async c => { const p = await requireAuth(c.env, c.req.raw); const r = await c.env.DB.prepare("UPDATE invoices SET state='cancelled', cancelled_at=?, updated_at=? WHERE id=? AND user_id=? AND state IN ('pending','quoted')").bind(nowIso(), nowIso(), c.req.param('id'), p.id).run();
  if (!r.meta.changes) throw new HttpError(409, 'CANNOT_CANCEL', 'Only unsettled requests can be cancelled; confirmed transfers are never erased.'); return c.json({ ok: true }); });
// public checkout view: only what a payer needs; no private bills, emails or unrelated wallet data
const payChecked = new Map<string, number>();
app.get('/v1/pay/:id', async c => { await limited(c, 'pay', 120); let r = await c.env.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(c.req.param('id')).first<any>(); if (!r) throw new HttpError(404, 'NOT_FOUND', 'Payment request not found.');
  if (r.state === 'submitted' && r.reserved_attempt_id) { const last = payChecked.get(r.reserved_attempt_id) ?? 0; if (Date.now() - last > 3_000) { payChecked.set(r.reserved_attempt_id, Date.now()); if (payChecked.size > 500) payChecked.delete(payChecked.keys().next().value!); await reconcileAttempt(c.env, r.reserved_attempt_id).catch(() => undefined); r = (await c.env.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(r.id).first<any>()) ?? r; } }
  let state = r.state; if (['pending', 'quoted'].includes(state) && r.expires_at < nowIso()) { state = 'expired'; await c.env.DB.prepare("UPDATE invoices SET state='expired', updated_at=? WHERE id=? AND state IN ('pending','quoted')").bind(nowIso(), r.id).run(); }
  const rc = r.settled_signature ? await c.env.DB.prepare('SELECT signature, commitment, slot, block_time, fee_lamports, recipient_delta_base FROM transaction_receipts WHERE signature=?').bind(r.settled_signature).first<any>() : null;
  let terms: unknown = null;
  if (r.mode === 'fiat_reference' && ['pending', 'quoted'].includes(state)) { const fx = await services(c.env).cg.fiatPerUsd(r.fiat_currency); terms = { indicativeUsdcBase: fx.data ? fiatMinorToMicroUsdUp(BigInt(r.fiat_amount_minor), fx.data.rate).toString() : null, fxUpdatedAt: fx.data?.updatedAt ?? null, note: 'Reference currency amount; the exact USDC amount is fixed in a short-lived quote at checkout. The recipient receives USDC, not fiat.' }; }
  return c.json({ id: r.id, title: r.title, memo: r.memo, recipient: r.recipient, mint: r.mint, usdcMint: MAINNET.usdc.mint, mode: r.mode, usdcBase: r.usdc_base, fiatAmountMinor: r.fiat_amount_minor, fiatCurrency: r.fiat_currency, state, expiresAt: r.expires_at, reference: r.reference,
    receipt: rc ? { signature: rc.signature, commitment: rc.commitment, slot: rc.slot, blockTime: rc.block_time, feeLamports: rc.fee_lamports, explorer: MAINNET.explorer(rc.signature), network: MAINNET.network } : null, terms, recovery: state === 'submitted' ? await recoveryStatus(c.env, r.id).catch(() => null) : null, notice: 'NGN or any reference currency is a denomination only. The recipient receives USDC on Solana mainnet; no fiat payout is promised.' }); });


// ---- amount-specific affordability for one payment (public inputs; commitments only when signed in) ----
app.post('/v1/affordability', async c => {
  await limited(c, 'quote', 20);
  const b = z.object({ invoiceId: z.string().min(1).max(64), payer: base58, slippageBps: z.number().int().min(10).max(500).default(100) }).parse(await c.req.json());
  const payer = parseAddr(b.payer); const inv = await c.env.DB.prepare('SELECT * FROM invoices WHERE id=?').bind(b.invoiceId).first<any>();
  if (!inv) throw new HttpError(404, 'NOT_FOUND', 'Payment request not found.');
  if (!['pending', 'quoted'].includes(inv.state) || inv.expires_at < nowIso()) throw new HttpError(409, 'NOT_PAYABLE', 'This request can no longer take a payment.');
  const { usdcBase } = await resolveRequirement(c.env, inv); const s = services(c.env); const currency = currencyOf(c);
  const view = await walletView(c.env, payer, currency);
  let commitments: bigint | null = null;
  const principal = await authenticate(c.env, c.req.raw).catch(() => null);
  if (principal) {
    const horizon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const today = nowIso().slice(0, 10); void horizon;
    const bills = (await c.env.DB.prepare('SELECT amount_minor, currency, due_date, anchor_date, recurrence FROM bills WHERE user_id=? AND archived_at IS NULL AND paid_at IS NULL').bind(principal.id).all<any>()).results;
    commitments = 0n; for (const bl of bills) { const n = (bl.due_date < today ? 1 : 0) + occurrencesWithin(bl.anchor_date ?? bl.due_date, bl.recurrence, today, 30).length; if (!n) continue; const fx = await s.cg.fiatPerUsd(bl.currency); if (!fx.data) { commitments = null; break; } commitments += fiatMinorToMicroUsdUp(BigInt(bl.amount_minor), fx.data.rate) * BigInt(n); }
  }
  const out = await affordabilityFor({ cg: s.cg, jup: s.jup, view: view as any }, { payer, requiredUsdcBase: usdcBase, slippageBps: b.slippageBps, upcomingCommitmentsMicroUsd: commitments });
  return c.json({ ...out, attribution: COINGECKO_ATTRIBUTION });
});

// ---- quotes, simulate, submit, status ----
app.post('/v1/quotes', async c => { await limited(c, 'quote', 20); const b = QuoteRequest.parse(await c.req.json()); return c.json(await createPaymentQuote(c.env, { invoiceId: b.invoiceId, payer: parseAddr(b.payer), inputMint: parseAddr(b.inputMint), slippageBps: b.slippageBps })); });
app.post('/v1/simulate', async c => { await limited(c, 'quote', 20); const b = QuoteRequest.parse(await c.req.json()); const q = await createPaymentQuote(c.env, { invoiceId: b.invoiceId, payer: parseAddr(b.payer), inputMint: parseAddr(b.inputMint), slippageBps: b.slippageBps }); return c.json({ simulation: q.simulation, disclosure: q.disclosure, note: 'Simulation only: nothing was signed or sent.' }); });
app.post('/v1/transactions/submit', async c => { await limited(c, 'submit', 20); const b = SubmitRequest.parse(await c.req.json()); return c.json(await submitSigned(c.env, { intentId: b.intentId, signedTransaction: b.signedTransaction, principalAddresses: [] })); });
app.get('/v1/transactions/:id', async c => { await limited(c, 'tx', 120); const id = c.req.param('id');
  let a: any = await c.env.DB.prepare('SELECT * FROM payment_attempts WHERE id=?').bind(id).first(); if (!a) throw new HttpError(404, 'NOT_FOUND', 'Unknown transaction.'); if (a.state === 'submitted' || a.state === 'confirmed') a = (await reconcileAttempt(c.env, id)) ?? a;
  const rc = a.signature ? await c.env.DB.prepare('SELECT * FROM transaction_receipts WHERE signature=?').bind(a.signature).first<any>() : null;
  return c.json({ id: a.id, kind: a.kind, state: a.state, signature: a.signature, explorer: a.signature ? MAINNET.explorer(a.signature) : null, reason: a.exception_reason, expiresAt: a.expires_at,
    receipt: rc ? { commitment: rc.commitment, slot: rc.slot, blockTime: rc.block_time, feeLamports: rc.fee_lamports, recipientDeltaBase: rc.recipient_delta_base, assetDeltaBase: rc.asset_delta_base, shareDeltaBase: rc.share_delta_base, network: MAINNET.network } : null,
    meaning: { simulated: 'Prepared and simulated. No funds moved; this is not a receipt.', submitted: 'Submitted to the network; verifying. Refresh status instead of paying again.', confirmed: 'Verified on mainnet by RPC.', finalized: 'Verified and finalized on mainnet.', failed: 'Did not execute; the network may still have charged a fee.', expired: 'Expired before landing.', exception: 'Landed but did not match the agreed terms; investigate.' }[a.state as string] }); });
app.get('/v1/activity/export', async c => { const p = await requireAuth(c.env, c.req.raw); await limited(c, 'export', 20);
  const { csv, rows } = await buildStatement(c.env, p, { from: c.req.query('from'), to: c.req.query('to'), kind: c.req.query('kind'), status: c.req.query('status') });
  await audit(c.env, p.id, 'statement.export', undefined, { rows, from: c.req.query('from') ?? null, to: c.req.query('to') ?? null });
  return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="tally-statement-${(c.req.query('from') ?? 'start')}_${(c.req.query('to') ?? 'today')}.csv"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-tally-rows': String(rows) }); });
app.get('/v1/activity', async c => { const p = await requireAuth(c.env, c.req.raw); if (!p.addresses.length) return c.json({ items: [] });
  const ph = p.addresses.map(() => '?').join(',');
  const r = await c.env.DB.prepare(`SELECT a.id, a.kind, a.state, a.signature, a.created_at, a.exception_reason, i.title AS invoice_title, rc.commitment, rc.fee_lamports, rc.recipient_delta_base, rc.asset_delta_base, rc.share_delta_base FROM payment_attempts a LEFT JOIN invoices i ON i.id=a.invoice_id LEFT JOIN transaction_receipts rc ON rc.signature=a.signature WHERE a.payer IN (${ph}) OR i.user_id=? ORDER BY a.created_at DESC LIMIT 100`).bind(...p.addresses, p.id).all<any>();
  return c.json({ items: r.results.map(x => ({ ...x, explorer: x.signature ? MAINNET.explorer(x.signature) : null, label: x.state === 'confirmed' || x.state === 'finalized' ? 'Confirmed on mainnet' : x.state === 'simulated' ? 'Prepared (not sent)' : x.state })) }); });

// ---- Earn ----
app.get('/v1/earn/markets', async c => { await limited(c, 'earn', 60); const s = services(c.env); const [m, meta] = await Promise.all([readUsdcMarket(s.connection, s.jup), s.cg.tokenMeta([MAINNET.usdc.mint])]);
  return c.json({ asset: { mint: MAINNET.usdc.mint, symbol: 'USDC', imageUrl: meta.data?.get(MAINNET.usdc.mint)?.imageUrl ?? null }, markets: [m], risk: ['Rates are variable and not guaranteed.', 'Withdrawal availability depends on protocol liquidity.', 'Smart-contract, borrower and stablecoin risks apply.', 'Not insured savings; no guaranteed yield.'], flows: { deposit: c.env.EMERGENCY_STOP_EARN_DEPOSIT !== '1', withdraw: c.env.EMERGENCY_STOP_EARN_WITHDRAW !== '1' } }); });
app.get('/v1/earn/positions', async c => { await limited(c, 'earn', 60); const owner = parseAddr(c.req.query('owner') ?? ''); const pos = await readPosition(services(c.env).connection, owner); return c.json({ owner, position: pos, note: 'Shares are raw units, not fiat. Only confirmed on-chain positions are shown.' }); });
app.post('/v1/earn/intents', async c => { await limited(c, 'quote', 20); const b = EarnIntentRequest.parse(await c.req.json()); return c.json(await createEarnIntent(c.env, { action: b.action, owner: parseAddr(b.owner), amountBase: BigInt(b.amountBase), full: b.full })); });

app.notFound(c => c.json({ error: { code: 'NOT_FOUND', message: 'No such route.' } }, 404));

export const MONITOR_CRON = '3,18,33,48 * * * *';
export default {
  fetch: app.fetch,
  // Two independent schedules. Reconciliation (every 5 min) is never delayed or affected by coverage monitoring (offset, every 15 min, own error handling).
  async scheduled(e: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (e.cron === MONITOR_CRON) ctx.waitUntil(monitorCoverage(env, (uid, addresses, cur) => planFor(env, { id: uid, kind: uid.startsWith('privy:') ? 'privy' : 'wallet', addresses }, cur, 0)).catch(err => console.error('coverage monitor failed', (err as Error).message)));
    else ctx.waitUntil(reconcileOpenWork(env));
  },
};
export { app, authenticate };
