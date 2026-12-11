/**
 * Savings goals: deterministic, non-binding planning. A goal never locks, reserves or restricts anything; it only describes how much of the
 * user's ACCESSIBLE money (after upcoming bills are served first) it would take, so no unit of value is promised twice.
 * Unknown stays unknown: if the money cannot be valued, goal progress is `unknown`, never zero.
 */
export interface PlanGoal {
  id: string; name: string; deadline: string; priority: number;
  /** null when the target cannot be converted into the display currency right now (missing FX). */
  targetMinor: bigint | null;
  /** Actionable value the user earmarked for THIS goal (fiat minor), already net of bill earmarks and of earlier goals' use of the same tokens. */
  earmarkedMinor?: bigint;
}
export type GoalStatus = 'funded' | 'partial' | 'unfunded' | 'unknown';
export interface GoalCoverage {
  id: string; name: string; deadline: string; daysLeft: number; priority: number;
  targetMinor: bigint | null; allocatedMinor: bigint | null; earmarkedMinor: bigint; fromPoolMinor: bigint; remainingMinor: bigint | null;
  progressBps: number | null; status: GoalStatus; explanation: string;
}
export interface GoalsResult { goals: GoalCoverage[]; allocatedTotalMinor: bigint; remainingPoolMinor: bigint; dataKnown: boolean }

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const min = (...v: bigint[]) => v.reduce((m, x) => (x < m ? x : m));

/**
 * availableAfterBillsMinor: what is left of the accessible pool AFTER every open bill took its share (bills are never starved by a discretionary goal).
 * Pass null when coverage cannot be computed. Goals are served by priority (1 = highest), then deadline, then id.
 */
export function planGoals(goals: PlanGoal[], availableAfterBillsMinor: bigint | null, today: string): GoalsResult {
  const order = [...goals].sort((a, b) => a.priority - b.priority || a.deadline.localeCompare(b.deadline) || a.id.localeCompare(b.id));
  const base = (g: PlanGoal) => ({ id: g.id, name: g.name, deadline: g.deadline, daysLeft: daysBetween(today, g.deadline), priority: g.priority, targetMinor: g.targetMinor });
  if (availableAfterBillsMinor === null || order.some(g => g.targetMinor === null)) {
    const rows = order.map<GoalCoverage>(g => ({ ...base(g), allocatedMinor: null, earmarkedMinor: 0n, fromPoolMinor: 0n, remainingMinor: null, progressBps: null, status: 'unknown',
      explanation: 'Market data is unavailable, so progress cannot be calculated. Unknown is not zero.' }));
    return { goals: rows, allocatedTotalMinor: 0n, remainingPoolMinor: 0n, dataKnown: false };
  }
  let pool = availableAfterBillsMinor < 0n ? 0n : availableAfterBillsMinor; const em = new Map<string, bigint>();
  // pass 1: earmarks are honoured first, each capped at its target and in total at what bills left over
  for (const g of order) { const use = min(g.earmarkedMinor ?? 0n, g.targetMinor!, pool); const u = use < 0n ? 0n : use; em.set(g.id, u); pool -= u; }
  const rows: GoalCoverage[] = []; let total = 0n;
  for (const g of order) {
    const e = em.get(g.id) ?? 0n; const need = g.targetMinor! - e; const fromPool = min(pool, need < 0n ? 0n : need); pool -= fromPool;
    const alloc = e + fromPool; total += alloc; const remaining = g.targetMinor! - alloc;
    const bps = g.targetMinor! > 0n ? Number((alloc * 10_000n) / g.targetMinor!) : 10_000;
    const status: GoalStatus = remaining <= 0n ? 'funded' : alloc > 0n ? 'partial' : 'unfunded';
    const explanation = status === 'funded' ? (e >= g.targetMinor! ? 'Fully covered by the tokens you earmarked for it.' : 'Fully covered by money you can spend after upcoming bills.')
      : status === 'partial' ? 'Part of the target is covered by money you can spend after upcoming bills.' : 'Nothing is left to put towards this after upcoming bills.';
    rows.push({ ...base(g), allocatedMinor: alloc, earmarkedMinor: e, fromPoolMinor: fromPool, remainingMinor: remaining < 0n ? 0n : remaining, progressBps: Math.min(bps, 10_000), status, explanation });
  }
  return { goals: rows, allocatedTotalMinor: total, remainingPoolMinor: pool, dataKnown: true };
}

/** A mint earmarked for more than is held, across every bill and goal in plan order (bills first). */
export interface AllocationConflict { mint: string; heldBase: bigint; requestedBase: bigint; shortBase: bigint; ownerIds: string[] }
export function allocationConflicts(rows: { ownerId: string; mint: string; amountBase: bigint }[], held: Map<string, bigint>): AllocationConflict[] {
  const by = new Map<string, { requested: bigint; owners: string[] }>();
  for (const r of rows) { const c = by.get(r.mint) ?? { requested: 0n, owners: [] }; c.requested += r.amountBase; if (!c.owners.includes(r.ownerId)) c.owners.push(r.ownerId); by.set(r.mint, c); }
  const out: AllocationConflict[] = [];
  for (const [mint, c] of by) { const h = held.get(mint) ?? 0n; if (c.requested > h) out.push({ mint, heldBase: h, requestedBase: c.requested, shortBase: c.requested - h, ownerIds: c.owners }); }
  return out;
}
