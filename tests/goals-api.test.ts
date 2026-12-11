import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519';
import { Keypair } from '@solana/web3.js';
import { createHarness } from '../apps/api/dev/harness';
import worker, { MONITOR_CRON } from '../apps/api/src/index';
import { resetServices } from '../apps/api/src/lib';
import { _clearWalletCache } from '../apps/api/src/walletcache';
import { MONITOR_USERS_PER_TICK } from '../apps/api/src/gapalerts';
import { MAINNET } from '@tally/contracts';

const USDC = MAINNET.usdc.mint, JL = MAINNET.earnUsdcFToken, SMALL = 'SmaLL1111111111111111111111111111111111111';
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const acct = (mint: string, amount: string, decimals: number) => ({ pubkey: `acct-${mint.slice(0, 4)}`, account: { data: { parsed: { info: { mint, state: 'initialized', tokenAmount: { amount, decimals } } } } } });
type H = Awaited<ReturnType<typeof createHarness>>;
const realFetch = globalThis.fetch;

/** A tiny deterministic world: per-address balances, a SMALL token whose price we control, and switchable provider failure. */
const world = { bal: new Map<string, { usdc: number; small: number; jl: number }>(), smallUsd: 5, cgDown: false, cgThrow: false };
const setBal = (addr: string, b: Partial<{ usdc: number; small: number; jl: number }>) => { world.bal.set(addr, { usdc: 0, small: 0, jl: 0, ...world.bal.get(addr), ...b }); fresh(); };
const fresh = () => { resetServices(); _clearWalletCache(); };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const usd = (n: number) => String(Math.round(n * 100));

beforeAll(() => {
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = String(typeof input === 'string' ? input : input.url ?? input);
    if (u.includes('mainnet') || u.includes('helius') || u.includes('127.0.0.1')) {
      const b = JSON.parse(init.body); const addr = b.params?.[0]; const w = world.bal.get(addr) ?? { usdc: 0, small: 0, jl: 0 };
      const tokens = [w.usdc > 0 && acct(USDC, String(Math.round(w.usdc * 1e6)), 6), w.small > 0 && acct(SMALL, String(Math.round(w.small * 1e6)), 6), w.jl > 0 && acct(JL, String(Math.round(w.jl * 1e6)), 6)].filter(Boolean);
      return json({ jsonrpc: '2.0', id: b.id, result: b.method === 'getBalance' ? { value: 0 } : b.method === 'getTokenAccountsByOwner' ? { value: b.params[1].programId.startsWith('Tokenkeg') ? tokens : [] } : null });
    }
    if (world.cgThrow && u.includes('coingecko')) throw new Error('network down');
    if (u.includes('/onchain/simple/')) return json({ data: { attributes: { token_prices: {}, total_reserve_in_usd: {}, h24_volume_usd: {} } } });
    if (u.includes('/simple/token_price/solana')) return world.cgDown ? json({}, 500) : json({ [SMALL]: { usd: world.smallUsd, last_updated_at: Math.floor(Date.now() / 1000) }, [JL]: { usd: 1.07, last_updated_at: Math.floor(Date.now() / 1000) }, [USDC]: { usd: 1, last_updated_at: Math.floor(Date.now() / 1000) } });
    if (u.includes('/swap/v2/build')) { const q = new URL(u).searchParams; const inAmt = Number(q.get('amount')); const out = Math.floor(inAmt * world.smallUsd * 0.99); return json({ inAmount: String(inAmt), outAmount: String(out), otherAmountThreshold: String(Math.floor(out * 0.99)), swapMode: 'ExactIn' }); }
    return json({ data: [] });
  }) as any; fresh();
});
afterAll(() => { globalThis.fetch = realFetch; resetServices(); });

async function login(h: H) {
  const kp = Keypair.generate(); const address = kp.publicKey.toBase58();
  const ch = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address } })).json() as any;
  const sig = Buffer.from(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))).toString('base64');
  const body = await (await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address, signature: sig } })).json() as any;
  return { address, auth: { authorization: `Bearer ${body.token}` } };
}
type U = Awaited<ReturnType<typeof login>>;
const bill = (h: H, u: U, title: string, amount: number, due: string, extra: object = {}) => h.call('/v1/bills', { method: 'POST', headers: u.auth, json: { title, amountMinor: usd(amount), currency: 'usd', dueDate: due, priority: 1, recurrence: 'none', ...extra } }).then(r => r.json() as Promise<any>).then(b => b.id as string);
const goal = (h: H, u: U, name: string, target: number, deadline: string, priority = 3) => h.call('/v1/goals', { method: 'POST', headers: u.auth, json: { name, targetMinor: usd(target), currency: 'usd', deadline, priority } }).then(r => r.json() as Promise<any>).then(b => b.id as string);
const plan = (h: H, u: U) => { fresh(); return h.call('/v1/plan/coverage?currency=usd', { headers: u.auth }).then(r => r.json() as Promise<any>); };
const notes = (h: H, u: U) => h.call('/v1/notifications', { headers: u.auth }).then(r => r.json() as Promise<any>).then(b => b.notifications as any[]);
const alerts = (h: H, u: U) => h.call('/v1/alerts', { headers: u.auth }).then(r => r.json() as Promise<any>).then(b => b.alerts as any[]);

describe('savings goals: records, validation, isolation', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  it('create, edit, complete, reopen and archive; validation is strict', async () => {
    const u = await login(h); const id = await goal(h, u, 'Laptop', 800, day(60), 2);
    expect(((await (await h.call('/v1/goals', { headers: u.auth })).json()) as any).goals[0]).toMatchObject({ name: 'Laptop', targetMinor: '80000', priority: 2, state: 'active' });
    expect((await h.call(`/v1/goals/${id}`, { method: 'PATCH', headers: u.auth, json: { name: 'Laptop Pro', targetMinor: usd(900) } })).status).toBe(200);
    expect((await h.call(`/v1/goals/${id}/complete`, { method: 'POST', headers: u.auth })).status).toBe(200);
    expect(((await (await h.call('/v1/goals', { headers: u.auth })).json()) as any).goals[0]).toMatchObject({ name: 'Laptop Pro', state: 'completed' });
    expect((await h.call(`/v1/goals/${id}/reopen`, { method: 'POST', headers: u.auth })).status).toBe(200);
    expect((await h.call(`/v1/goals/${id}`, { method: 'DELETE', headers: u.auth })).status).toBe(200);
    expect(((await (await h.call('/v1/goals', { headers: u.auth })).json()) as any).goals).toEqual([]);
    for (const bad of [{ name: '', targetMinor: '100', currency: 'usd', deadline: day(5) }, { name: 'x', targetMinor: '0', currency: 'usd', deadline: day(5) }, { name: 'x', targetMinor: '100', currency: 'usd', deadline: '2026-02-31' }, { name: 'x', targetMinor: '-5', currency: 'usd', deadline: day(5) }, { name: 'x', targetMinor: '100', currency: 'usd', deadline: day(5), priority: 9 }])
      expect((await h.call('/v1/goals', { method: 'POST', headers: u.auth, json: bad })).status).toBe(400);
    expect((await h.call('/v1/goals', { method: 'POST', json: { name: 'x', targetMinor: '100', currency: 'usd', deadline: day(5) } })).status).toBe(401);
  });
  it('caps active goals so monitoring work stays bounded', async () => {
    await h.DB.prepare('DELETE FROM rate_limits').run(); const u = await login(h); for (let i = 0; i < 20; i++) { if (i % 10 === 9) await h.DB.prepare('DELETE FROM rate_limits').run(); await goal(h, u, `g${i}`, 10, day(30)); } await h.DB.prepare('DELETE FROM rate_limits').run();
    const r = await h.call('/v1/goals', { method: 'POST', headers: u.auth, json: { name: 'one more', targetMinor: '100', currency: 'usd', deadline: day(30) } }); expect(r.status).toBe(422); expect(((await r.json()) as any).error.code).toBe('TOO_MANY_GOALS');
  });
  it("user isolation: nobody can read, change, earmark, complete or archive another person's goal, and alerts/plan never leak", async () => {
    await h.DB.prepare('DELETE FROM rate_limits').run(); const a = await login(h), b = await login(h); setBal(a.address, { usdc: 1000 }); setBal(b.address, { usdc: 1000 });
    const gid = await goal(h, a, 'Secret goal', 100, day(20)); const bid = await bill(h, a, 'Secret rent', 300, day(3));
    for (const [m, path, body] of [['PATCH', `/v1/goals/${gid}`, { name: 'hacked' }], ['POST', `/v1/goals/${gid}/complete`, undefined], ['DELETE', `/v1/goals/${gid}`, undefined], ['PUT', `/v1/goals/${gid}/allocations`, { items: [] }], ['GET', `/v1/goals/${gid}/allocations`, undefined]] as const) {
      const r = await h.call(path, { method: m, headers: b.auth, json: body }); expect(r.status, `${m} ${path}`).toBe(404);
    }
    expect(((await (await h.call('/v1/goals', { headers: b.auth })).json()) as any).goals).toEqual([]);
    setBal(a.address, { usdc: 100 }); await plan(h, a); // A's plan changes; B must see none of it
    const pb = await plan(h, b); expect(JSON.stringify(pb)).not.toMatch(/Secret/); expect(pb.goals.items).toEqual([]); expect(await alerts(h, b)).toEqual([]); expect(await notes(h, b)).toEqual([]);
    expect((await h.call(`/v1/goals/${gid}`, { headers: a.auth, method: 'PATCH', json: { name: 'Still mine' } })).status).toBe(200); void bid;
  });
});

describe('goals + bills in one plan', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  beforeEach(() => { world.smallUsd = 5; world.cgDown = false; world.cgThrow = false; });
  it('upcoming bills are served before discretionary goals, even a more urgent goal', async () => {
    const u = await login(h); setBal(u.address, { usdc: 500 }); await bill(h, u, 'Rent', 400, day(20)); await goal(h, u, 'Trip', 300, day(2), 1);
    const p = await plan(h, u); expect(p.plan.bills[0]).toMatchObject({ status: expect.stringMatching(/covered|tight/) });
    expect(p.goals.items[0]).toMatchObject({ name: 'Trip', allocatedMinor: '10000', remainingMinor: '20000', status: 'partial', progressBps: 3333 });
  });
  it('a goal is never counted from money a bill already took: coverage and goals add up to what is accessible, once', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); await bill(h, u, 'Rent', 400, day(10)); await goal(h, u, 'A', 400, day(30), 1); await goal(h, u, 'B', 400, day(30), 2);
    const p = await plan(h, u); const g = Object.fromEntries(p.goals.items.map((x: any) => [x.name, x]));
    expect(g.A.status).toBe('funded'); expect(g.B).toMatchObject({ allocatedMinor: '20000', status: 'partial' });
    expect(BigInt(p.plan.availableAfterBillsMinor)).toBe(60000n); expect(BigInt(p.goals.allocatedTotalMinor)).toBe(60000n); expect(p.goals.remainingPoolMinor).toBe('0');
  });
  it('earmarks: a token promised to a bill AND a goal is consumed by the bill first; the conflict is reported, nothing is double-counted', async () => {
    const u = await login(h); setBal(u.address, { small: 100 }); // 100 SMALL at $5 ≈ $495 quoted (after slippage buffer)
    const bid = await bill(h, u, 'Rent', 300, day(10)); const gid = await goal(h, u, 'Fund', 400, day(30), 1);
    const sm = (n: number) => String(n * 1_000_000);
    await h.call(`/v1/bills/${bid}/allocations`, { method: 'PUT', headers: u.auth, json: { items: [{ mint: SMALL, amountBase: sm(80) }] } });
    expect((await h.call(`/v1/goals/${gid}/allocations`, { method: 'PUT', headers: u.auth, json: { items: [{ mint: SMALL, amountBase: sm(80) }] } })).status).toBe(200);
    const p = await plan(h, u); const b = p.plan.bills[0]; const g = p.goals.items[0];
    expect(p.conflicts).toHaveLength(1); expect(p.conflicts[0]).toMatchObject({ mint: SMALL, heldBase: sm(100), requestedBase: sm(160), shortBase: sm(60) });
    expect(b.earmarkConflict).toBe(true); expect(g.earmarkConflict).toBe(true);
    expect(BigInt(b.earmarkedMinor)).toBeGreaterThan(BigInt(g.earmarkedMinor)); // the bill got its 80 tokens, the goal only the remaining 20
    const total = BigInt(b.earmarkedMinor) + BigInt(g.earmarkedMinor); expect(total).toBeLessThanOrEqual(BigInt(p.accessibleFiatMinor));
  });
  it('Earn positions are shown separately: earmarking jlUSDC towards a goal adds nothing to progress, and says why', async () => {
    const u = await login(h); setBal(u.address, { usdc: 50, jl: 200 }); const gid = await goal(h, u, 'Savings', 100, day(30));
    await h.call(`/v1/goals/${gid}/allocations`, { method: 'PUT', headers: u.auth, json: { items: [{ mint: JL, amountBase: String(200 * 1e6) }] } });
    const g = (await plan(h, u)).goals.items[0];
    expect(g.earmarkedMinor).toBe('0'); expect(g.allocatedMinor).toBe('5000'); expect(g.status).toBe('partial'); expect(g.earmarkNotCounted).toEqual([{ mint: JL, symbol: expect.anything(), reason: 'Earn position, kept separate' }]);
  });
  it('pending income is never spendable: an unpaid invoice does not fund a goal', async () => {
    const u = await login(h); setBal(u.address, { usdc: 10 }); await goal(h, u, 'Wish', 100, day(30));
    await h.call('/v1/invoices', { method: 'POST', headers: u.auth, json: { title: 'Pending', recipient: u.address, mode: 'usdc_fixed', usdcBase: '5000000000' } });
    const p = await plan(h, u); expect(p.pendingIncome).toHaveLength(1); expect(p.goals.items[0]).toMatchObject({ allocatedMinor: '1000', status: 'partial' });
  });
  it('progress follows the market: a price drop lowers it, a recovery restores it, with no manual step', async () => {
    const u = await login(h); setBal(u.address, { small: 100 }); await goal(h, u, 'Fund', 400, day(30));
    expect((await plan(h, u)).goals.items[0].status).toBe('funded'); world.smallUsd = 2; const low = (await plan(h, u)).goals.items[0];
    expect(low.status).toBe('partial'); expect(BigInt(low.allocatedMinor)).toBeLessThan(40000n); world.smallUsd = 5; expect((await plan(h, u)).goals.items[0].status).toBe('funded');
  });
  it('completed and archived goals release their share of the plan', async () => {
    const u = await login(h); setBal(u.address, { usdc: 300 }); const a = await goal(h, u, 'A', 250, day(30), 1); await goal(h, u, 'B', 250, day(30), 2);
    expect((await plan(h, u)).goals.items.find((x: any) => x.name === 'B').status).toBe('partial');
    await h.call(`/v1/goals/${a}/complete`, { method: 'POST', headers: u.auth }); const p = await plan(h, u); expect(p.goals.items).toHaveLength(1); expect(p.goals.items[0]).toMatchObject({ name: 'B', status: 'funded' });
  });
  it('a recurring bill rolls to its next period when paid and its calendar stays correct', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); const id = await bill(h, u, 'Netflix', 20, day(3), { recurrence: 'weekly' });
    const p = await plan(h, u); expect(p.timeline30.filter((t: any) => t.billId === id).length).toBeGreaterThanOrEqual(4);
    await h.call(`/v1/bills/${id}/paid`, { method: 'POST', headers: u.auth, json: { expectedDueDate: day(3) } });
    const q = await plan(h, u); expect(q.plan.bills.find((b: any) => b.id === id).dueDate).toBe(day(10));
  });
});

describe('gap alerts end to end', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  beforeEach(() => { world.smallUsd = 5; world.cgDown = false; world.cgThrow = false; });
  it('covered → underfunded raises ONE alert per subject (deduplicated across many reads) → recovery resolves; in-app notifications are reused', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); await bill(h, u, 'Rent', 400, day(3)); await goal(h, u, 'Laptop', 500, day(40));
    await plan(h, u); expect(await alerts(h, u)).toEqual([]);
    setBal(u.address, { usdc: 300 }); for (let i = 0; i < 4; i++) await plan(h, u); // repeated polling must not duplicate anything
    const open = (await alerts(h, u)).filter(a => a.state === 'open'); expect(open.map(a => a.kind).sort()).toEqual(['deadline', 'underfunded', 'underfunded']);
    const gaps = (await notes(h, u)).filter(n => n.kind === 'gap_alert'); expect(gaps).toHaveLength(3); expect(new Set(gaps.map(n => n.id)).size).toBe(3); expect(gaps.every(n => n.resolved_at === null)).toBe(true);
    expect(open.find(a => a.kind === 'underfunded' && a.subjectType === 'bill')!.body).toMatch(/nothing is locked/);
    setBal(u.address, { usdc: 1000 }); await plan(h, u);
    expect((await alerts(h, u)).every(a => a.state === 'resolved')).toBe(true);
    const after = (await notes(h, u)).filter(n => n.kind === 'gap_alert'); expect(after).toHaveLength(3); expect(after.every(n => n.resolved_at)).toBe(true);
  });
  it('a price move alone can raise the alert (and a recovery resolve it), with no balance change', async () => {
    const u = await login(h); setBal(u.address, { usdc: 100, small: 100 }); await bill(h, u, 'Rent', 450, day(20)); await plan(h, u); expect(await alerts(h, u)).toEqual([]);
    world.smallUsd = 2; await plan(h, u); expect((await alerts(h, u)).filter(a => a.state === 'open').map(a => a.kind)).toContain('underfunded');
    world.smallUsd = 5; await plan(h, u); expect((await alerts(h, u)).every(a => a.state === 'resolved')).toBe(true);
  });
  it('a quick relapse re-opens the same alert without a second notification (no flicker spam)', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); await bill(h, u, 'Rent', 400, day(20)); await plan(h, u);
    setBal(u.address, { usdc: 100 }); await plan(h, u); setBal(u.address, { usdc: 1000 }); await plan(h, u); setBal(u.address, { usdc: 100 }); await plan(h, u);
    const al = (await alerts(h, u)).filter(a => a.kind === 'underfunded'); expect(al).toHaveLength(1); expect(al[0].state).toBe('open');
    expect((await notes(h, u)).filter(n => n.kind === 'gap_alert')).toHaveLength(1);
  });
  it('MISSING market data is never read as a shortfall: provider down → no alert, plan marks data incomplete; alert stays untouched until data returns', async () => {
    const u = await login(h); setBal(u.address, { usdc: 100, small: 100 }); await bill(h, u, 'Rent', 450, day(2)); await plan(h, u);
    world.cgDown = true; const p = await plan(h, u); expect(p.confidence).toBe('partial'); expect(await alerts(h, u)).toEqual([]); expect((await notes(h, u)).filter(n => n.kind === 'gap_alert')).toEqual([]);
    world.cgDown = false; await plan(h, u); expect(await alerts(h, u)).toEqual([]); // data is back and the bill is still covered: nothing to say
  });
  it('an open alert is not silently cleared by missing data either', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); await bill(h, u, 'Rent', 400, day(20)); await plan(h, u); setBal(u.address, { usdc: 100 }); await plan(h, u);
    expect((await alerts(h, u)).filter(a => a.state === 'open')).toHaveLength(1);
    setBal(u.address, { usdc: 100, small: 100 }); world.cgDown = true; await plan(h, u); expect((await alerts(h, u)).filter(a => a.state === 'open')).toHaveLength(1);
  });
  it('a paid one-off bill ends its alerts; a recurring bill that rolls forward ends the deadline alert', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); const one = await bill(h, u, 'Fee', 400, day(2)); const rec = await bill(h, u, 'Gym', 400, day(2), { recurrence: 'monthly' }); await plan(h, u);
    setBal(u.address, { usdc: 100 }); await plan(h, u); expect((await alerts(h, u)).filter(a => a.state === 'open' && a.kind === 'deadline')).toHaveLength(2);
    await h.call(`/v1/bills/${one}/paid`, { method: 'POST', headers: u.auth, json: {} }); await h.call(`/v1/bills/${rec}/paid`, { method: 'POST', headers: u.auth, json: {} }); await plan(h, u);
    expect((await alerts(h, u)).filter(a => a.state === 'open' && a.kind === 'deadline')).toEqual([]);
  });
  it('the impact preview is hypothetical: it estimates the effect on bills and goals, writes no alerts or notifications, and blocks nothing', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); await bill(h, u, 'Rent', 400, day(5)); await goal(h, u, 'Laptop', 500, day(40)); await plan(h, u);
    const r = await h.call('/v1/plan/impact?currency=usd', { method: 'POST', headers: u.auth, json: { requiredUsdcBase: String(700 * 1e6) } }); expect(r.status).toBe(200); const b = await r.json() as any;
    expect(b.impact).toMatchObject({ known: true, spendFiatMinor: '70000', billsAtRiskBefore: 0, billsAtRiskAfter: 1 }); expect(b.impact.worsened).toBeGreaterThanOrEqual(2);
    expect(b.impact.changes.map((c: any) => c.type).sort()).toEqual(['bill', 'goal']); expect(b.impact.note).toMatch(/never blocks/);
    expect(await alerts(h, u)).toEqual([]); expect((await notes(h, u)).filter(n => n.kind === 'gap_alert')).toEqual([]);
    const small = await (await h.call('/v1/plan/impact?currency=usd', { method: 'POST', headers: u.auth, json: { requiredUsdcBase: String(10 * 1e6) } })).json() as any; expect(small.impact.changes).toEqual([]);
    expect((await h.call('/v1/plan/impact', { method: 'POST', json: { requiredUsdcBase: '1' } })).status).toBe(401);
  });
  it('non-custodial: goals, earmarks and alerts add no endpoint that signs, sends, locks or restricts; quotes and payments ignore them', async () => {
    const u = await login(h); setBal(u.address, { usdc: 100 }); const gid = await goal(h, u, 'Everything', 100, day(2));
    await h.call(`/v1/goals/${gid}/allocations`, { method: 'PUT', headers: u.auth, json: { items: [{ mint: USDC, amountBase: String(100 * 1e6) }] } }); await plan(h, u);
    // an invoice for MORE than the goal leaves still quotes without any goal/alert check in the way
    const inv = await (await h.call('/v1/invoices', { method: 'POST', headers: u.auth, json: { title: 'x', recipient: Keypair.generate().publicKey.toBase58(), mode: 'usdc_fixed', usdcBase: '90000000' } })).json() as any;
    const q = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: inv.id, payer: u.address, inputMint: USDC } }); expect(JSON.stringify(await q.json())).not.toMatch(/goal|alert|earmark|reserved|locked_by/i);
    const tables = (await h.DB.prepare("SELECT sql FROM sqlite_master WHERE name IN ('goals','goal_allocations','plan_alerts')").all<any>()).results.map(r => r.sql).join(' ');
    expect(tables).not.toMatch(/signature|transaction|lock|tx_|message_b64/i);
  });
  it('deleting an account removes goals, earmarks, alerts, baselines and monitor state', async () => {
    const u = await login(h); setBal(u.address, { usdc: 1000 }); const gid = await goal(h, u, 'G', 100, day(2)); await bill(h, u, 'R', 400, day(2)); await plan(h, u); setBal(u.address, { usdc: 10 }); await plan(h, u);
    await h.call(`/v1/goals/${gid}/allocations`, { method: 'PUT', headers: u.auth, json: { items: [{ mint: USDC, amountBase: '1' }] } });
    expect((await h.call('/v1/me', { method: 'DELETE', headers: u.auth })).status).toBe(200);
    for (const t of ['goals', 'goal_allocations', 'plan_alerts', 'plan_baselines']) expect(((await h.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${t === 'goal_allocations' ? 'goal_id' : t === 'goals' ? 'id' : 'user_id'}=?`).bind(t === 'goal_allocations' || t === 'goals' ? gid : `wallet:${u.address}`).first<any>())!.n)).toBe(0);
  });
});

describe('scheduled coverage monitoring', () => {
  let h: H; const run = async (cron: string) => { const ps: Promise<unknown>[] = []; await (worker as any).scheduled({ cron }, h.env, { waitUntil: (p: Promise<unknown>) => ps.push(p) }); await Promise.all(ps); };
  beforeEach(async () => { world.cgThrow = false; world.cgDown = false; h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); }); // a fresh database per test: the rotation depends on who exists
  const mk = async (usdc: number, billAmt: number) => { const u = await login(h); setBal(u.address, { usdc }); await bill(h, u, 'Rent', billAmt, day(20)); await plan(h, u); return u; };

  it('raises alerts in the background with nobody on the page, using the same plan the page uses', async () => {
    const u = await mk(1000, 400); setBal(u.address, { usdc: 100 }); await h.DB.prepare('DELETE FROM plan_monitor').run();
    await run(MONITOR_CRON); const al = await alerts(h, u); expect(al.filter(a => a.state === 'open').map(a => a.kind)).toContain('underfunded'); expect((await notes(h, u)).filter(n => n.kind === 'gap_alert')).toHaveLength(1);
    await h.DB.prepare('UPDATE plan_monitor SET last_checked_at=?').bind(new Date(Date.now() - 3600_000).toISOString()).run(); await run(MONITOR_CRON); expect((await notes(h, u)).filter(n => n.kind === 'gap_alert')).toHaveLength(1); // a second background pass does not duplicate
  });
  it('is bounded: at most N users per tick, fair rotation, no user re-checked inside the minimum interval', async () => {
    await h.DB.prepare('DELETE FROM plan_monitor').run(); const users = []; for (let i = 0; i < 5; i++) users.push(await mk(1000, 100));
    const before = (await h.DB.prepare('SELECT COUNT(*) AS n FROM plan_monitor').first<any>())!.n; await run(MONITOR_CRON);
    const rows = (await h.DB.prepare('SELECT user_id FROM plan_monitor').all<any>()).results; expect(rows.length - before).toBeLessThanOrEqual(MONITOR_USERS_PER_TICK); expect(rows.length).toBeLessThanOrEqual(MONITOR_USERS_PER_TICK);
    const first = new Set(rows.map(r => r.user_id)); await run(MONITOR_CRON); const second = (await h.DB.prepare('SELECT user_id FROM plan_monitor').all<any>()).results; // others get their turn
    expect(second.length).toBeGreaterThan(first.size); expect(second.length).toBeLessThanOrEqual(MONITOR_USERS_PER_TICK * 2);
    for (let i = 0; i < 4; i++) await run(MONITOR_CRON); expect((await h.DB.prepare('SELECT COUNT(*) AS n FROM plan_monitor').first<any>())!.n).toBeGreaterThanOrEqual(5);
    await h.DB.prepare("UPDATE plan_monitor SET last_result='marker'").run(); await run(MONITOR_CRON); // everyone was just checked: the tick has nothing to do
    expect((await h.DB.prepare("SELECT COUNT(*) AS n FROM plan_monitor WHERE last_result<>'marker'").first<any>())!.n).toBe(0);
  });
  it('only users with something to monitor, and only recently active users, are checked', async () => {
    await h.DB.prepare('DELETE FROM plan_monitor').run(); const idle = await login(h); const stale = await mk(1000, 100); const live = await mk(1000, 100); void idle;
    await h.DB.prepare('UPDATE users SET last_seen_at=? WHERE id=?').bind(new Date(Date.now() - 30 * 86_400_000).toISOString(), `wallet:${stale.address}`).run(); await run(MONITOR_CRON);
    const ids = (await h.DB.prepare('SELECT user_id FROM plan_monitor').all<any>()).results.map(r => r.user_id); expect(ids).not.toContain(`wallet:${stale.address}`); expect(ids).not.toContain(`wallet:${idle.address}`); expect(ids).toContain(`wallet:${live.address}`);
  });
  it('does not interfere with reconciliation: separate schedules, separate work; a failing monitor never throws', async () => {
    const u = await login(h); await h.DB.prepare('INSERT INTO invoices (id, user_id, title, recipient, mint, mode, usdc_base, reference, state, expires_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind('inv-exp', `wallet:${u.address}`, 't', u.address, USDC, 'usdc_fixed', '1', 'ref-exp', 'pending', '2020-01-01T00:00:00.000Z', new Date().toISOString(), new Date().toISOString()).run();
    await bill(h, u, 'R', 10, day(5)); world.cgThrow = true; await h.DB.prepare('DELETE FROM plan_monitor').run();
    await run(MONITOR_CRON); expect((await h.DB.prepare("SELECT state FROM invoices WHERE id='inv-exp'").first<any>())!.state).toBe('pending'); // the monitor tick did NOT reconcile
    const res = (await h.DB.prepare('SELECT last_result FROM plan_monitor').all<any>()).results; expect(res.length).toBeGreaterThan(0);
    await run('*/5 * * * *'); expect((await h.DB.prepare("SELECT state FROM invoices WHERE id='inv-exp'").first<any>())!.state).toBe('expired'); // the reconcile tick still does its job
    const mon = (await h.DB.prepare('SELECT COUNT(*) AS n FROM plan_monitor').first<any>())!.n; await h.DB.prepare('DELETE FROM plan_monitor').run(); await run('*/5 * * * *'); expect((await h.DB.prepare('SELECT COUNT(*) AS n FROM plan_monitor').first<any>())!.n).toBe(0); void mon; // reconcile never monitors
  });
  it('can be switched off without touching anything else', async () => {
    const off = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x', PLAN_MONITOR: 'off' } as any); const u = await login(off); await off.call('/v1/bills', { method: 'POST', headers: u.auth, json: { title: 'R', amountMinor: '1000', currency: 'usd', dueDate: day(5), priority: 1, recurrence: 'none' } });
    const ps: Promise<unknown>[] = []; await (worker as any).scheduled({ cron: MONITOR_CRON }, off.env, { waitUntil: (p: Promise<unknown>) => ps.push(p) }); await Promise.all(ps);
    expect((await off.DB.prepare('SELECT COUNT(*) AS n FROM plan_monitor').first<any>())!.n).toBe(0);
  });
});
