import { describe, it, expect } from 'vitest';
import { planCoverage, planGoals, allocationConflicts, decideAlerts, type WatchItem, type Baseline, type OpenAlert, type PlanBill, type PlanGoal } from '@tally/engine';

const usd = (n: number) => BigInt(Math.round(n * 100));
const money = (m: bigint) => `USD ${Number(m) / 100}`;
const bill = (id: string, amt: number, due: string, priority = 3, em = 0): PlanBill => ({ id, title: id, amountMinor: usd(amt), dueDate: due, priority, earmarkedMinor: usd(em) });
const goal = (id: string, target: number, deadline: string, priority = 3, em = 0): PlanGoal => ({ id, name: id, targetMinor: usd(target), deadline, priority, earmarkedMinor: usd(em) });
const TODAY = '2026-12-11';

describe('goals are served AFTER bills and never double-count money', () => {
  it('bills take the pool first; a goal only gets what bills leave', () => {
    const p = planCoverage([bill('rent', 400, '2026-12-20')], usd(500), 'USD');
    const g = planGoals([goal('laptop', 300, '2026-12-15', 1)], p.availableAfterBillsMinor, TODAY);
    expect(p.availableAfterBillsMinor).toBe(usd(100)); expect(g.goals[0]).toMatchObject({ allocatedMinor: usd(100), remainingMinor: usd(200), status: 'partial' });
  });
  it('a goal can never push a bill into shortfall, however urgent the goal is', () => {
    const p = planCoverage([bill('rent', 500, '2026-12-30')], usd(500), 'USD');
    const g = planGoals([goal('trip', 100, '2026-12-12', 1)], p.availableAfterBillsMinor, TODAY);
    expect(p.bills[0]!.status).not.toBe('at_risk'); expect(g.goals[0]).toMatchObject({ allocatedMinor: 0n, status: 'unfunded' });
  });
  it('goals share what is left once: total allocated never exceeds the pool; order is priority then deadline', () => {
    const g = planGoals([goal('b', 300, '2026-12-20', 2), goal('a', 300, '2027-01-20', 1), goal('c', 300, '2026-12-14', 2)], usd(500), TODAY);
    const by = Object.fromEntries(g.goals.map(x => [x.id, x]));
    expect(by.a!.allocatedMinor).toBe(usd(300)); expect(by.c!.allocatedMinor).toBe(usd(200)); expect(by.b!.allocatedMinor).toBe(0n);
    expect(g.allocatedTotalMinor).toBe(usd(500)); expect(g.remainingPoolMinor).toBe(0n);
  });
  it('an earmark counts once, is capped at the target, and is limited by what bills left', () => {
    const g = planGoals([goal('a', 100, '2027-01-01', 1, 400), goal('b', 100, '2027-01-02', 1, 100)], usd(150), TODAY);
    expect(g.goals[0]).toMatchObject({ earmarkedMinor: usd(100), allocatedMinor: usd(100), status: 'funded' });
    expect(g.goals[1]).toMatchObject({ earmarkedMinor: usd(50), allocatedMinor: usd(50), status: 'partial' });
  });
  it('unknown stays unknown: no market data means no progress number, never zero', () => {
    const g = planGoals([goal('a', 100, '2027-01-01')], null, TODAY);
    expect(g.dataKnown).toBe(false); expect(g.goals[0]).toMatchObject({ status: 'unknown', allocatedMinor: null, progressBps: null, remainingMinor: null });
    const missingFx = planGoals([{ ...goal('a', 100, '2027-01-01'), targetMinor: null }], usd(500), TODAY); expect(missingFx.goals[0]!.status).toBe('unknown');
  });
  it('reports a token earmarked for more than is held across bills and goals', () => {
    const c = allocationConflicts([{ ownerId: 'bill1', mint: 'M', amountBase: 80n }, { ownerId: 'goal1', mint: 'M', amountBase: 80n }, { ownerId: 'goal1', mint: 'N', amountBase: 5n }], new Map([['M', 100n], ['N', 5n]]));
    expect(c).toEqual([{ mint: 'M', heldBase: 100n, requestedBase: 160n, shortBase: 60n, ownerIds: ['bill1', 'goal1'] }]);
  });
  it('days left is calendar days, negative once overdue', () => {
    expect(planGoals([goal('a', 10, '2026-12-11')], usd(100), TODAY).goals[0]!.daysLeft).toBe(0); expect(planGoals([goal('a', 10, '2026-12-09')], usd(100), TODAY).goals[0]!.daysLeft).toBe(-2);
  });
});

const item = (type: 'bill' | 'goal', id: string, status: string, ratio: number | null, short = 0, daysLeft: number | null = 30): WatchItem => ({ type, id, title: id, status, ratioBps: ratio, shortfallMinor: usd(short), daysLeft });
const run = (a: { confidence?: any; items: WatchItem[]; open?: OpenAlert[]; base?: Record<string, Baseline>; tracked?: string[] }) =>
  decideAlerts({ confidence: a.confidence ?? 'ok', items: a.items, tracked: new Set(a.tracked ?? a.items.map(i => `${i.type}:${i.id}`)), open: a.open ?? [], baselines: new Map(Object.entries(a.base ?? {})), money });
const GOODBASE = (k: string): Record<string, Baseline> => ({ [k]: { status: k.startsWith('goal') ? 'funded' : 'covered', refRatioBps: 10_000 } });

describe('gap alerts: decisions', () => {
  it('a previously covered bill that becomes underfunded raises exactly one underfunded alert', () => {
    const d = run({ items: [item('bill', 'rent', 'at_risk', 7500, 100)], base: GOODBASE('bill:rent') });
    expect(d.raise.map(r => r.dedupeKey)).toEqual(['bill:rent:underfunded']); expect(d.raise[0]!.body).toContain('USD 100'); expect(d.raise[0]!.body).toMatch(/nothing is locked/);
  });
  it('a previously covered goal that becomes underfunded is detected too', () => {
    const d = run({ items: [item('goal', 'trip', 'partial', 4000, 300)], base: GOODBASE('goal:trip') }); expect(d.raise.map(r => r.dedupeKey)).toContain('goal:trip:underfunded');
  });
  it('an item that was never covered does not claim "became underfunded"', () => {
    expect(run({ items: [item('bill', 'rent', 'at_risk', 2000, 300)] }).raise).toEqual([]);
  });
  it('an alert that is already open is not raised again, and stays desired while the shortfall lasts', () => {
    const open: OpenAlert[] = [{ dedupeKey: 'bill:rent:underfunded', kind: 'underfunded', data: {} }];
    const d = run({ items: [item('bill', 'rent', 'at_risk', 6000, 160)], open, base: { 'bill:rent': { status: 'at_risk', refRatioBps: 10_000 } } });
    expect(d.raise.map(r => r.dedupeKey)).toEqual(['bill:rent:underfunded']); expect(d.resolve).toEqual([]);
  });
  it('resolves when coverage recovers', () => {
    const open: OpenAlert[] = [{ dedupeKey: 'bill:rent:underfunded', kind: 'underfunded', data: {} }, { dedupeKey: 'bill:rent:deadline', kind: 'deadline', data: {} }];
    const d = run({ items: [item('bill', 'rent', 'covered', 10_000, 0, 2)], open });
    expect(d.resolve.map(r => r.dedupeKey).sort()).toEqual(['bill:rent:deadline', 'bill:rent:underfunded']); expect(d.raise).toEqual([]);
  });
  it('approaching deadline: bills inside 7 days, goals inside 14, only while not fully covered; overdue says so', () => {
    expect(run({ items: [item('bill', 'rent', 'at_risk', 5000, 200, 6)] }).raise.map(r => r.kind)).toEqual(['deadline']);
    expect(run({ items: [item('bill', 'rent', 'at_risk', 5000, 200, 8)] }).raise).toEqual([]);
    expect(run({ items: [item('goal', 'g', 'partial', 5000, 200, 13)] }).raise.map(r => r.kind)).toEqual(['deadline']);
    expect(run({ items: [item('goal', 'g', 'partial', 5000, 200, 15)] }).raise).toEqual([]);
    expect(run({ items: [item('bill', 'rent', 'covered', 10_000, 0, 1)] }).raise).toEqual([]);
    const o = run({ items: [item('bill', 'rent', 'at_risk', 5000, 200, -3)] }).raise[0]!; expect(o.title).toContain('3 days overdue'); expect(o.severity).toBe('critical');
  });
  it('declining coverage: a further drop of 15 points while still short; not duplicated with the underfunded alert', () => {
    const base = { 'bill:rent': { status: 'at_risk', refRatioBps: 9000 } };
    const d = run({ items: [item('bill', 'rent', 'at_risk', 7000, 300)], base }); expect(d.raise.map(r => r.kind)).toEqual(['declining']); expect(d.raise[0]!.data.fromBps).toBe(9000);
    expect(run({ items: [item('bill', 'rent', 'at_risk', 8000, 200)], base }).raise).toEqual([]); // only 10 points
    const both = run({ items: [item('bill', 'rent', 'at_risk', 3000, 700)], base: GOODBASE('bill:rent') }); expect(both.raise.map(r => r.kind)).toEqual(['underfunded']);
  });
  it('thin spending buffer: all bills covered but one only just; resolves once the buffer returns', () => {
    const d = run({ items: [item('bill', 'a', 'covered', 10_000), item('bill', 'b', 'tight', 10_000)] }); expect(d.raise.map(r => r.dedupeKey)).toEqual(['plan:buffer:buffer']);
    expect(run({ items: [item('bill', 'a', 'covered', 10_000)], open: [{ dedupeKey: 'plan:buffer:buffer', kind: 'buffer', data: null }] }).resolve.map(r => r.dedupeKey)).toEqual(['plan:buffer:buffer']);
    expect(run({ items: [item('bill', 'a', 'at_risk', 5000, 10), item('bill', 'b', 'tight', 10_000)] }).raise.map(r => r.kind)).not.toContain('buffer'); // a real shortfall outranks a thin buffer
  });
  it('MISSING or STALE data never becomes a shortfall: nothing is raised, resolved or re-baselined', () => {
    const open: OpenAlert[] = [{ dedupeKey: 'bill:rent:underfunded', kind: 'underfunded', data: {} }];
    for (const confidence of ['unavailable', 'stale'] as const) {
      const d = run({ confidence, items: [item('bill', 'rent', 'at_risk', 0, 400, 1)], base: GOODBASE('bill:rent'), open });
      expect(d.raise).toEqual([]); expect(d.resolve).toEqual([]); expect(d.baselines.size).toBe(0); expect(d.skipped).toBe(confidence);
    }
  });
  it('unknown-status items are ignored entirely', () => {
    const d = run({ items: [item('bill', 'rent', 'unknown', null, 0, 1)], base: GOODBASE('bill:rent') }); expect(d.raise).toEqual([]); expect(d.baselines.size).toBe(0);
  });
  it('PARTIAL data (some assets unassessed): a shortfall may be overstated so nothing is raised, and the "was covered" memory is kept; real recovery still resolves', () => {
    const open: OpenAlert[] = [{ dedupeKey: 'bill:rent:underfunded', kind: 'underfunded', data: {} }];
    const bad = run({ confidence: 'partial', items: [item('bill', 'rent', 'at_risk', 5000, 200, 1)], base: GOODBASE('bill:rent') }); expect(bad.raise).toEqual([]); expect(bad.baselines.size).toBe(0);
    const stillOpen = run({ confidence: 'partial', items: [item('bill', 'rent', 'at_risk', 5000, 200, 1)], open }); expect(stillOpen.resolve).toEqual([]);
    const ok = run({ confidence: 'partial', items: [item('bill', 'rent', 'covered', 10_000)], open }); expect(ok.resolve.map(r => r.dedupeKey)).toEqual(['bill:rent:underfunded']); expect(ok.baselines.get('bill:rent')!.status).toBe('covered');
  });
  it('alerts for a paid, completed or deleted subject end even when market data is unavailable', () => {
    const open: OpenAlert[] = [{ dedupeKey: 'goal:gone:underfunded', kind: 'underfunded', data: {} }, { dedupeKey: 'plan:buffer:buffer', kind: 'buffer', data: null }];
    const d = run({ confidence: 'unavailable', items: [], tracked: [], open }); expect(d.resolve).toEqual([{ dedupeKey: 'goal:gone:underfunded', reason: 'no_longer_tracked' }]);
  });
});
