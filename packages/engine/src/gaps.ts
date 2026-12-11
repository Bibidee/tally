/**
 * Gap alerts: a pure decision function. Given how each bill and goal is covered NOW, what was reliably true BEFORE, and which alerts are open,
 * it says which alerts to raise, keep and resolve. It performs no I/O and never touches funds.
 *
 * Rule that matters most: missing, stale or partial market data is NEVER read as a confirmed shortfall.
 *  - unavailable / stale: nothing is raised, nothing is resolved because of coverage, baselines are untouched.
 *  - partial (some assets not assessed): coverage that looks fine is reliable, a shortfall may be overstated, so nothing is raised.
 */
export type Confidence = 'ok' | 'partial' | 'stale' | 'unavailable';
export type AlertKind = 'underfunded' | 'deadline' | 'declining' | 'buffer';
export interface WatchItem {
  type: 'bill' | 'goal'; id: string; title: string;
  /** bills: covered|tight|at_risk|unknown ; goals: funded|partial|unfunded|unknown */
  status: string; ratioBps: number | null; shortfallMinor: bigint; daysLeft: number | null;
}
export interface Baseline { status: string; refRatioBps: number | null }
export interface OpenAlert { dedupeKey: string; kind: AlertKind; data: { fromBps?: number } | null }
export interface AlertSpec { dedupeKey: string; kind: AlertKind; subjectType: 'bill' | 'goal' | 'plan'; subjectId: string | null; severity: 'info' | 'warning' | 'critical'; title: string; body: string; data: { fromBps?: number } }
export interface Decision {
  skipped: string | null; raise: AlertSpec[]; resolve: { dedupeKey: string; reason: string }[]; baselines: Map<string, Baseline>;
}
export const BILL_DEADLINE_DAYS = 7; export const GOAL_DEADLINE_DAYS = 14; export const DECLINE_BPS = 1500; export const DECLINE_RECOVERY_BPS = 500;

const GOOD = new Set(['covered', 'tight', 'funded']);
const isBad = (i: WatchItem) => (i.type === 'bill' ? i.status === 'at_risk' : i.status === 'partial' || i.status === 'unfunded');
const key = (i: { type: string; id: string }) => `${i.type}:${i.id}`;
export const alertKey = (i: { type: string; id: string }, kind: AlertKind) => `${key(i)}:${kind}`;

export function decideAlerts(a: {
  confidence: Confidence; items: WatchItem[]; /** every subject the user still tracks (open bills, active goals), independent of whether it could be evaluated */ tracked: Set<string>;
  open: OpenAlert[]; baselines: Map<string, Baseline>; money: (minor: bigint) => string;
}): Decision {
  const out: Decision = { skipped: null, raise: [], resolve: [], baselines: new Map() };
  const openMap = new Map(a.open.map(o => [o.dedupeKey, o]));
  // Alerts about subjects that no longer exist (paid, completed, archived, deleted) end regardless of data quality.
  for (const o of a.open) { const subj = o.dedupeKey.split(':').slice(0, 2).join(':'); if (subj !== 'plan:buffer' && !a.tracked.has(subj)) out.resolve.push({ dedupeKey: o.dedupeKey, reason: 'no_longer_tracked' }); }
  if (a.confidence === 'unavailable' || a.confidence === 'stale') { out.skipped = a.confidence; return out; }
  const sure = a.confidence === 'ok'; const desired = new Map<string, AlertSpec>(); const evaluated = new Set<string>();

  for (const i of a.items) {
    if (!a.tracked.has(key(i)) || i.status === 'unknown') continue; evaluated.add(key(i));
    const prev = a.baselines.get(key(i)); const bad = isBad(i); const noun = i.type === 'bill' ? 'bill' : 'goal';
    const name = i.title; const near = i.daysLeft !== null && i.daysLeft <= (i.type === 'bill' ? BILL_DEADLINE_DAYS : GOAL_DEADLINE_DAYS);
    const kU = alertKey(i, 'underfunded'); const kD = alertKey(i, 'deadline'); const kC = alertKey(i, 'declining');
    let underfunded = false;
    if (sure && bad && ((prev && GOOD.has(prev.status)) || openMap.has(kU))) {
      underfunded = true;
      desired.set(kU, { dedupeKey: kU, kind: 'underfunded', subjectType: i.type, subjectId: i.id, severity: i.type === 'bill' && near ? 'critical' : 'warning',
        title: `${name} is no longer fully covered`, body: `This ${noun} was covered before and is now ${a.money(i.shortfallMinor)} short. This is a planning warning only: nothing is locked and you can still spend or pay as you wish.`, data: {} });
    }
    if (sure && bad && near && i.daysLeft !== null) {
      const when = i.daysLeft < 0 ? `${-i.daysLeft} day${i.daysLeft === -1 ? '' : 's'} overdue` : i.daysLeft === 0 ? 'due today' : `due in ${i.daysLeft} day${i.daysLeft === 1 ? '' : 's'}`;
      desired.set(kD, { dedupeKey: kD, kind: 'deadline', subjectType: i.type, subjectId: i.id, severity: i.daysLeft <= 2 ? 'critical' : 'warning',
        title: `${name} is ${when} and not fully covered`, body: `${a.money(i.shortfallMinor)} short of what you can spend today. You can set money aside, adjust the ${noun}, or ignore this: nothing is locked.`, data: {} });
    }
    // declining coverage: only for items still short, and not when the underfunded alert already says it
    const ratio = i.ratioBps; const ref = prev?.refRatioBps ?? null; const openC = openMap.get(kC);
    if (sure && bad && !underfunded && ratio !== null) {
      if (openC) { const from = openC.data?.fromBps ?? ref ?? 0; if (ratio < from - DECLINE_RECOVERY_BPS) desired.set(kC, { dedupeKey: kC, kind: 'declining', subjectType: i.type, subjectId: i.id, severity: 'warning', title: `${name}: coverage is falling`, body: `Coverage fell from ${Math.round(from / 100)}% to ${Math.round(ratio / 100)}%. Prices or balances moved.`, data: { fromBps: from } }); }
      else if (ref !== null && ref - ratio >= DECLINE_BPS) desired.set(kC, { dedupeKey: kC, kind: 'declining', subjectType: i.type, subjectId: i.id, severity: 'warning', title: `${name}: coverage is falling`, body: `Coverage fell from ${Math.round(ref / 100)}% to ${Math.round(ratio / 100)}%. Prices or balances moved.`, data: { fromBps: ref } });
    }
    // baseline: a good state is always reliable; a bad state is only recorded when the data is complete
    if (GOOD.has(i.status)) out.baselines.set(key(i), { status: i.status, refRatioBps: Math.max(ratio ?? 0, prev?.refRatioBps ?? 0) });
    else if (sure) { const raisedDecline = desired.has(kC) && !openC; out.baselines.set(key(i), { status: i.status, refRatioBps: raisedDecline || (ref !== null && ratio !== null && ratio > ref) ? (ratio ?? ref) : (ref ?? ratio) }); }
  }
  // spending buffer: every bill covered, but at least one only just
  const bills = a.items.filter(i => i.type === 'bill' && i.status !== 'unknown');
  const bufferKey = 'plan:buffer:buffer'; const anyBad = bills.some(isBad); const tight = bills.filter(b => b.status === 'tight');
  if (sure && bills.length > 0 && !anyBad && tight.length > 0) desired.set(bufferKey, { dedupeKey: bufferKey, kind: 'buffer', subjectType: 'plan', subjectId: null, severity: 'info',
    title: 'Your spending buffer is thin', body: `${tight.length === 1 ? tight[0]!.title : `${tight.length} bills`} covered, but little is left after upcoming bills. A price move could tip it. You can ignore this: nothing is locked.`, data: {} });

  for (const [k, spec] of desired) out.raise.push(spec);
  // resolution: an open alert that is no longer warranted ends, but only on evidence that is reliable
  for (const o of a.open) {
    if (desired.has(o.dedupeKey) || out.resolve.some(r => r.dedupeKey === o.dedupeKey)) continue;
    if (o.dedupeKey === bufferKey) { if (sure || (bills.length > 0 && bills.every(b => b.status === 'covered'))) out.resolve.push({ dedupeKey: o.dedupeKey, reason: 'coverage_recovered' }); continue; }
    const subj = o.dedupeKey.split(':').slice(0, 2).join(':'); const it = a.items.find(x => key(x) === subj); if (!it || it.status === 'unknown') continue;
    if (sure || GOOD.has(it.status)) out.resolve.push({ dedupeKey: o.dedupeKey, reason: 'coverage_recovered' });
  }
  return out;
}
