/** Deterministic bill allocation. Allocations are non-binding planning records, never locks. */
export interface PlanBill {
  id: string; title: string; amountMinor: bigint; dueDate: string; priority: number; paid?: boolean;
}
export type CoverageStatus = 'covered' | 'tight' | 'at_risk' | 'unknown' | 'paid';
export interface BillCoverage {
  id: string; title: string; dueDate: string; amountMinor: bigint; allocatedMinor: bigint; shortfallMinor: bigint;
  status: CoverageStatus; explanation: string;
}
export interface PlanResult {
  bills: BillCoverage[]; availableAfterBillsMinor: bigint; totalShortfallMinor: bigint;
  coveredCount: number; billCount: number; headline: string; dataKnown: boolean;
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
    allocatedMinor: 0n, shortfallMinor: 0n, status: 'paid', explanation: 'Marked paid.' }));
  if (accessibleMinor === null) {
    const rows = open.map<BillCoverage>(b => ({ id: b.id, title: b.title, dueDate: b.dueDate, amountMinor: b.amountMinor, allocatedMinor: 0n, shortfallMinor: 0n,
      status: 'unknown', explanation: 'Market data is unavailable, so coverage cannot be calculated. Unknown is not zero.' }));
    return { bills: [...rows, ...paidRows], availableAfterBillsMinor: 0n, totalShortfallMinor: 0n, coveredCount: 0, billCount: open.length, headline: 'Coverage unavailable until market data returns.', dataKnown: false };
  }
  let remaining = accessibleMinor; const total = accessibleMinor; let short = 0n; let covered = 0;
  const rows: BillCoverage[] = [];
  for (const b of open) {
    const alloc = remaining >= b.amountMinor ? b.amountMinor : remaining;
    remaining -= alloc;
    const shortfall = b.amountMinor - alloc; short += shortfall;
    let status: CoverageStatus; let explanation: string;
    if (shortfall > 0n) { status = 'at_risk'; explanation = alloc > 0n ? `Only ${fmt(alloc)} of ${fmt(b.amountMinor)} ${currencyLabel} can be set aside; ${fmt(shortfall)} short.` : `Nothing left to set aside; ${fmt(shortfall)} ${currencyLabel} short.`; }
    else {
      covered++;
      const margin = total > 0n ? (remaining * 10_000n) / total : 0n;
      if (margin < BigInt(tightBps)) { status = 'tight'; explanation = 'Covered, but little buffer remains if prices move.'; }
      else { status = 'covered'; explanation = 'Fully covered by currently accessible funds.'; }
    }
    rows.push({ id: b.id, title: b.title, dueDate: b.dueDate, amountMinor: b.amountMinor, allocatedMinor: alloc, shortfallMinor: shortfall, status, explanation });
  }
  const headline = open.length === 0 ? 'No upcoming bills.'
    : short === 0n ? `All ${open.length} bill${open.length > 1 ? 's are' : ' is'} covered.`
    : `${wordNum(covered)} of ${wordNum(open.length).toLowerCase()} bill${open.length > 1 ? 's are' : ' is'} covered; ${currencyLabel} ${fmt(short)} short.`;
  return { bills: [...rows, ...paidRows], availableAfterBillsMinor: remaining, totalShortfallMinor: short, coveredCount: covered, billCount: open.length, headline, dataKnown: true };
}

const fmt = (minor: bigint): string => { const w = minor / 100n; return w.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
const wordNum = (n: number) => (['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] ?? String(n));
