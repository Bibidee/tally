/**
 * Recurring-bill calendar maths on plain ISO dates (YYYY-MM-DD, UTC). No time zones, no floats.
 * Monthly/yearly recurrences clamp to the last day of a shorter month and RETURN to the anchor day afterwards
 * (31 Jan → 28 Feb → 31 Mar), because the next date is always derived from the original anchor, never from the clamped one.
 */
export type Recurrence = 'none' | 'weekly' | 'monthly' | 'yearly';
const DAY = 86_400_000;
const parse = (d: string) => { const [y, m, dd] = d.split('-').map(Number) as [number, number, number]; return { y, m, d: dd }; };
const fmt = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** The k-th occurrence (k ≥ 0) of a bill anchored at `anchor`. */
export function occurrence(anchor: string, rec: Recurrence, k: number): string {
  if (rec === 'none') return k === 0 ? anchor : (() => { throw new Error('non-recurring bill has one occurrence'); })();
  if (rec === 'weekly') return addDays(anchor, 7 * k);
  const a = parse(anchor); const months = rec === 'monthly' ? k : 12 * k;
  const total = a.y * 12 + (a.m - 1) + months; const y = Math.floor(total / 12); const m = (total % 12) + 1;
  return fmt(y, m, Math.min(a.d, dim(y, m)));
}

/** The next due date strictly after `current`, given the bill's ORIGINAL anchor date (so month-end clamping does not drift). */
export function nextDueDate(anchor: string, rec: Recurrence, current: string): string | null {
  if (rec === 'none') return null;
  for (let k = 0; k < 20_000; k++) { const o = occurrence(anchor, rec, k); if (o > current) return o; }
  return null;
}

/** Every due date in [from, from+days]. Overdue (before `from`) occurrences are not listed here; the current unpaid date is handled by the caller. */
export function occurrencesWithin(anchor: string, rec: Recurrence, from: string, days: number): string[] {
  const end = addDays(from, days); const out: string[] = [];
  if (rec === 'none') return anchor >= from && anchor <= end ? [anchor] : [];
  for (let k = 0; k < 20_000; k++) { const o = occurrence(anchor, rec, k); if (o > end) break; if (o >= from) out.push(o); }
  return out;
}
