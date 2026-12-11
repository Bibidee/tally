import { describe, it, expect } from 'vitest';
import { baseToFull, baseToDisplay } from '../apps/web/lib/format';
describe('maximum input is shown with full token precision', () => {
  it('SOL keeps all nine decimals (the 6-place display used to cut 0.001809844 to 0.001809)', () => {
    expect(baseToFull('1809844', 9)).toBe('0.001809844'); expect(baseToDisplay('1809844', 9, 6)).toBe('0.001809');
    expect(baseToFull('1000000000', 9)).toBe('1'); expect(baseToFull('100000', 6)).toBe('0.1'); expect(baseToFull('12345678901', 9)).toBe('12.345678901');
  });
});
