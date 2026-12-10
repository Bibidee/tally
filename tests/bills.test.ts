import { describe, it, expect } from 'vitest';
import { occurrence, nextDueDate, occurrencesWithin, addDays } from '@tally/engine';

describe('recurring bills calendar', () => {
  it('monthly clamps to month end and returns to the anchor day (no drift)', () => {
    expect([0, 1, 2, 3, 12].map(k => occurrence('2026-01-31', 'monthly', k))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2027-01-31']);
    expect(occurrence('2028-01-31', 'monthly', 1)).toBe('2028-02-29'); // leap year
  });
  it('yearly handles 29 Feb', () => { expect(occurrence('2028-02-29', 'yearly', 1)).toBe('2029-02-28'); expect(occurrence('2028-02-29', 'yearly', 4)).toBe('2032-02-29'); });
  it('next due date is strictly after the current one, derived from the anchor', () => {
    expect(nextDueDate('2026-01-31', 'monthly', '2026-02-28')).toBe('2026-03-31'); expect(nextDueDate('2026-01-31', 'monthly', '2026-01-31')).toBe('2026-02-28');
    expect(nextDueDate('2026-01-05', 'weekly', '2026-01-05')).toBe('2026-01-12'); expect(nextDueDate('2026-01-05', 'none', '2026-01-05')).toBeNull();
  });
  it('a weekly bill appears about four or five times in a 30-day window; a one-off appears once or not at all', () => {
    expect(occurrencesWithin('2026-12-01', 'weekly', '2026-12-10', 30)).toEqual(['2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26', '2027-02-02', '2027-02-09'].filter(d => d <= '2027-01-09'));
    expect(occurrencesWithin('2026-12-20', 'none', '2026-12-10', 30)).toEqual(['2026-12-20']); expect(occurrencesWithin('2027-03-01', 'none', '2026-12-10', 30)).toEqual([]);
    expect(occurrencesWithin('2026-01-15', 'monthly', '2026-12-10', 30)).toEqual(['2026-12-15', '2027-01-15'].filter(d => d <= '2027-01-09'));
  });
  it('window boundaries are inclusive and day arithmetic crosses year ends', () => { expect(addDays('2026-12-31', 1)).toBe('2027-01-01'); expect(occurrencesWithin('2026-12-10', 'none', '2026-12-10', 30)).toEqual(['2026-12-10']); expect(occurrencesWithin('2027-01-09', 'none', '2026-12-10', 30)).toEqual(['2027-01-09']); });
});
