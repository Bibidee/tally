/** Deterministic bill allocation. Allocations are non-binding planning records, never locks. */
export interface PlanBill {
  id: string; title: string; amountMinor: bigint; dueDate: string; priority: number; paid?: boolean;
  /** Value (fiat minor units, already priced from ACTIONABLE holdings) the user earmarked for THIS bill. Counts once, never also from the shared pool. */
  earmarkedMinor?: bigint;
}
export type CoverageStatus = 'covered' | 'tight' | 'at_risk' | 'unknown' | 'paid';
export interface BillCoverage {
  id: string; title: string; dueDate: string; amountMinor: bigint; allocatedMinor: bigint; shortfallMinor: bigint;
  /** Portion covered by this bill's own earmark, and portion drawn from the unearmarked pool. allocated = earmarked + fromPool. */
  earmarkedMinor: bigint; fromPoolMinor: bigint;
  status: CoverageStatus; explanation: string;
}
export interface PlanResult {
  bills: BillCoverage[]; availableAfterBillsMinor: bigint; totalShortfallMinor: bigint;
  coveredCount: number; billCount: number; headline: string; dataKnown: boolean;
  /** Earmark value actually honoured, and earmark value released to the pool (paid bill, over-earmarked, or more than is held). */
  earmarkHonouredMinor: bigint; earmarkReleasedMinor: bigint;
}

/**
 * accessibleMinor: indicative accessible value in fiat minor units, ALREADY net of fee reserve.
 * Pending invoices and Earn positions must NOT be included by callers (they are not spendable).
 * Each unit is consumed once: bills are served by due date, then priority (1 = highest), then id.
 */
export function planCoverage(bills: PlanBill[], accessibleMinor: bigint | null, currencyLabel: string, tightBps = 1000): PlanResult {
  const open = bills.filter(b => !b.paid)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.priority - b.priority || a.id.localeCompare(b.id));
  const paidRows: BillCoverage[] = bills.filter(b => b.paid).map(b => ({ id: b.id, title: b.title, dueDate: b.dueDate, amountMinor: b.amountMinor,
    allocatedMinor: 0n, shortfallMinor: 0n, earmarkedMinor: 0n, fromPoolMinor: 0n, status: 'paid', explanation: 'Marked paid. Any earmark on it is released.' }));
  if (accessibleMinor === null) {
    const rows = open.map<BillCoverage>(b => ({ id: b.id, title: b.title, dueDate: b.dueDate, amountMinor: b.amountMinor, allocatedMinor: 0n, shortfallMinor: 0n, earmarkedMinor: 0n, fromPoolMinor: 0n,
      status: 'unknown', explanation: 'Market data is unavailable, so coverage cannot be calculated. Unknown is not zero.' }));
    return { bills: [...rows, ...paidRows], availableAfterBillsMinor: 0n, totalShortfallMinor: 0n, coveredCount: 0, billCount: open.length, headline: 'Coverage unavailable until market data returns.', dataKnown: false, earmarkHonouredMinor: 0n, earmarkReleasedMinor: 0n };
  }
  // Pass 1: honour earmarks (each capped at its bill's amount, and in total at what is actually accessible), removing them from the shared pool once.
  const total = accessibleMinor; let honoured = 0n; let requested = 0n; const earmark = new Map<string, bigint>();
  for (const b of open) {
    const want = b.earmarkedMinor && b.earmarkedMinor > 0n ? b.earmarkedMinor : 0n; requested += want;
    const use = [want, b.amountMinor, total - honoured].reduce((m, x) => (x < m ? x : m)); earmark.set(b.id, use < 0n ? 0n : use); honoured += use < 0n ? 0n : use;
  }
  for (const b of bills.filter(x => x.paid)) requested += b.earmarkedMinor ?? 0n; // earmarks on paid bills are released
  let pool = total - honoured; let short = 0n; let covered = 0;
  const rows: BillCoverage[] = [];
  for (const b of open) {
    const em = earmark.get(b.id) ?? 0n; const need = b.amountMinor - em; const fromPool = pool >= need ? need : pool; pool -= fromPool;
    const alloc = em + fromPool; const shortfall = b.amountMinor - alloc; short += shortfall;
    let status: CoverageStatus; let explanation: string;
    if (shortfall > 0n) { status = 'at_risk'; explanation = alloc > 0n ? `Only ${fmt(alloc)} of ${fmt(b.amountMinor)} ${currencyLabel} can be set aside; ${fmt(shortfall)} short.` : `Nothing left to set aside; ${fmt(shortfall)} ${currencyLabel} short.`; }
    else {
      covered++;
      const margin = total > 0n ? (pool * 10_000n) / total : 0n;
      if (margin < BigInt(tightBps)) { status = 'tight'; explanation = 'Covered, but little buffer remains if prices move.'; }
      else { status = 'covered'; explanation = em > 0n && fromPool === 0n ? 'Covered by the assets you earmarked for it.' : 'Fully covered by currently accessible funds.'; }
    }
    rows.push({ id: b.id, title: b.title, dueDate: b.dueDate, amountMinor: b.amountMinor, allocatedMinor: alloc, shortfallMinor: shortfall, earmarkedMinor: em, fromPoolMinor: fromPool, status, explanation });
  }
  const remaining = pool;
  const headline = open.length === 0 ? 'No upcoming bills.'
    : short === 0n ? `All ${open.length} bill${open.length > 1 ? 's are' : ' is'} covered.`
    : `${wordNum(covered)} of ${wordNum(open.length).toLowerCase()} bill${open.length > 1 ? 's are' : ' is'} covered; ${currencyLabel} ${fmt(short)} short.`;
  return { bills: [...rows, ...paidRows], availableAfterBillsMinor: remaining, totalShortfallMinor: short, coveredCount: covered, billCount: open.length, headline, dataKnown: true, earmarkHonouredMinor: honoured, earmarkReleasedMinor: requested > honoured ? requested - honoured : 0n };
}

const fmt = (minor: bigint): string => { const w = minor / 100n; return w.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
const wordNum = (n: number) => (['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] ?? String(n));

/** A stored earmark: "this much of this token is meant for this bill". Non-binding; it only influences the plan. */
export interface EarmarkRow { billId: string; mint: string; amountBase: bigint }
/** What can really be counted for a mint across the user's wallets: held balance and the ACTIONABLE proceeds of that balance. */
export interface MintCapacity { balanceBase: bigint; actionableMicroUsd: bigint }

/**
 * Value each bill's earmarks in micro-USD. A mint can only be earmarked up to what is held (bills are served in plan order,
 * so the same token is never promised twice), and only actionable value counts: an earmark on an asset the plan cannot rely on is worth 0 here.
 */
export function earmarkValuesMicroUsd(billOrder: string[], rows: EarmarkRow[], capacity: Map<string, MintCapacity>): Map<string, bigint> {
  const left = new Map([...capacity].map(([m, c]) => [m, c.balanceBase] as const)); const out = new Map<string, bigint>();
  for (const id of billOrder) {
    let v = 0n;
    for (const r of rows.filter(x => x.billId === id)) {
      const cap = capacity.get(r.mint); const avail = left.get(r.mint) ?? 0n;
      if (!cap || cap.balanceBase <= 0n || avail <= 0n) continue;
      const use = r.amountBase < avail ? r.amountBase : avail; left.set(r.mint, avail - use);
      v += (cap.actionableMicroUsd * use) / cap.balanceBase;
    }
    out.set(id, v);
  }
  return out;
}
