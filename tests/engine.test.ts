import { describe, it, expect } from 'vitest';
import {
  parseDecimal, valueMicroUsd, microUsdToBaseUp, microUsdToFiatMinor, fiatMinorToMicroUsdUp, formatUnits, parseUnits,
  solveExactInForMinOut, valueHolding, summarize, planCoverage, rankFunding, initialInputGuess, attributeChange, Holding,
} from '@tally/engine';
import { MAINNET } from '@tally/contracts';

const USDC = MAINNET.usdc.mint;

describe('money math', () => {
  it('parses scientific notation exactly', () => {
    expect(parseDecimal('1.9513844170742426e-06').v).toBe(1951384417074n);
    expect(parseDecimal(1.95e-6).v).toBe(1950000000000n);
    expect(parseDecimal('1500').v).toBe(1500n * 10n ** 18n);
  });
  it('rejects garbage', () => { expect(() => parseDecimal('abc')).toThrow(); expect(() => parseDecimal('1,5')).toThrow(); });
  it('units round trip', () => { expect(formatUnits(1472470n, 6)).toBe('1.47247'); expect(parseUnits('0.4', 6)).toBe(400000n); });
  it('required input rounds UP so thresholds are never under-covered', () => {
    const p = parseDecimal('300'); // SOL=$300
    const base = microUsdToBaseUp(1_000_000n, 9, p); // $1
    expect(valueMicroUsd(base, 9, p)).toBeGreaterThanOrEqual(1_000_000n);
  });
  it('fiat conversion is conservative in both directions', () => {
    const fx = parseDecimal('1500');
    expect(microUsdToFiatMinor(710_000_000n, fx)).toBe(106_500_000n); // NGN 1,065,000.00
    const need = fiatMinorToMicroUsdUp(100_000_00n, fx); // NGN 100,000
    expect(microUsdToFiatMinor(need, fx)).toBeGreaterThanOrEqual(100_000_00n);
  });
});

describe('section 04 fixture (labeled fixture, not observation)', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const fresh = new Date(now.getTime() - 60_000).toISOString();
  const holdings: Holding[] = [
    { mint: USDC, symbol: 'USDC', decimals: 6, balanceBase: 350_000_000n, evidence: {} },
    { mint: 'SOLX', symbol: 'SOL', decimals: 9, balanceBase: 1_000_000_000n, evidence: { priceUsd: parseDecimal('300'), priceUpdatedAt: fresh, poolLiquidityUsd: 5e8 }, fullQuoteUsdcBase: 298_000_000n },
    { mint: 'THIN', symbol: 'THIN', decimals: 6, balanceBase: 1_000_000n, evidence: { priceUsd: parseDecimal('350'), priceUpdatedAt: fresh, poolLiquidityUsd: 4000, top10HolderPct: 80 }, fullQuoteUsdcBase: 62_000_000n },
    { mint: 'DARK', symbol: 'DARK', decimals: 6, balanceBase: 1_000_000n, evidence: { priceUsd: parseDecimal('240'), priceUpdatedAt: fresh } },
  ];
  const valued = holdings.map(h => valueHolding(h, now, USDC));
  const sum = summarize(valued, 0n);
  it('reference total is 1,240, indicative accessible 710, gap 290 (SOL 2 + thin 288), unquoted 240', () => {
    expect(sum.referenceTotalMicroUsd).toBe(1_240_000_000n);
    expect(sum.accessibleMicroUsd).toBe(710_000_000n);
    expect(sum.unquotedReferenceMicroUsd).toBe(240_000_000n);
    expect(sum.quoteGapMicroUsd).toBe(290_000_000n); // SOL 2 + thin 288; the 240 unquoted is separate
  });
  it('gap is expressed as a share of reference value (thin asset loses 82.3%)', () => {
    const t = valued.find(v => v.mint === 'THIN')!; expect(t.gapBps).toBe(8228);
  });
  it('unquoted asset is separate, flagged, and never zero-valued', () => {
    const d = valued.find(v => v.mint === 'DARK')!;
    expect(d.status).toBe('unquoted'); expect(d.flags).toContain('no_route'); expect(d.referenceMicroUsd).toBe(240_000_000n);
  });
  it('thin asset carries CoinGecko-derived liquidity and concentration flags', () => {
    const t = valued.find(v => v.mint === 'THIN')!;
    expect(t.flags).toEqual(expect.arrayContaining(['wide_quote_gap', 'thin_liquidity', 'concentrated_holders']));
  });
  it('NGN conversion at 1500/USD gives 1,065,000', () => {
    expect(microUsdToFiatMinor(sum.accessibleMicroUsd, parseDecimal('1500'))).toBe(106_500_000n);
  });
});

describe('planner scenarios from section 06', () => {
  const bills = [
    { id: 'a', title: 'Rent', amountMinor: 300_000_00n, dueDate: '2026-12-28', priority: 1 },
    { id: 'b', title: 'School fees', amountMinor: 250_000_00n, dueDate: '2027-01-05', priority: 1 },
    { id: 'c', title: 'Family expenses', amountMinor: 200_000_00n, dueDate: '2027-01-10', priority: 2 },
  ];
  it('base case leaves NGN 315,000', () => {
    const r = planCoverage(bills, 1_065_000_00n, 'NGN');
    expect(r.availableAfterBillsMinor).toBe(315_000_00n); expect(r.totalShortfallMinor).toBe(0n); expect(r.coveredCount).toBe(3);
  });
  it('stress case: NGN 150,000 short and third bill gets only 50,000', () => {
    const r = planCoverage(bills, 600_000_00n, 'NGN');
    expect(r.totalShortfallMinor).toBe(150_000_00n);
    expect(r.bills[2]!.allocatedMinor).toBe(50_000_00n); expect(r.bills[2]!.status).toBe('at_risk');
    expect(r.headline).toBe('Two of three bills are covered; NGN 150,000 short.');
  });
  it('each unit allocated once (sum of allocations ≤ accessible)', () => {
    const r = planCoverage(bills, 600_000_00n, 'NGN'); const total = r.bills.reduce((a, b) => a + b.allocatedMinor, 0n);
    expect(total).toBeLessThanOrEqual(600_000_00n);
  });
  it('unknown market data yields unknown, not zero', () => {
    const r = planCoverage(bills, null, 'NGN'); expect(r.dataKnown).toBe(false); expect(r.bills.every(b => b.status === 'unknown')).toBe(true);
  });
  it('paid bills are excluded from allocation', () => {
    const r = planCoverage([{ ...bills[0]!, paid: true }, bills[1]!], 250_000_00n, 'NGN'); expect(r.availableAfterBillsMinor).toBe(0n); expect(r.coveredCount).toBe(1);
  });
});

describe('ExactIn solver (ExactOut is never assumed)', () => {
  // fake AMM: out = in * rate (rate: 2.0 base USDC per base input), threshold = out * 0.995
  const mk = (rate: number, cap = 10n ** 18n) => async (i: bigint) => {
    if (i > cap) throw new Error('route fails at this size');
    const out = (i * BigInt(Math.round(rate * 1000))) / 1000n; return { inAmount: i, outAmount: out, minOut: (out * 995n) / 1000n };
  };
  it('converges to a minOut ≥ required with bounded overshoot', async () => {
    const r = await solveExactInForMinOut({ requiredOut: 1_000_000n, initialIn: 100_000n, maxIn: 10n ** 12n, quote: mk(2) });
    expect(r.ok).toBe(true); if (r.ok) { expect(r.quote.minOut >= 1_000_000n).toBe(true); expect(r.overshootBps).toBeLessThanOrEqual(300); }
  });
  it('never returns a quote whose enforced minimum is below the requirement', async () => {
    const r = await solveExactInForMinOut({ requiredOut: 5_000_000n, initialIn: 1n, maxIn: 10n ** 12n, quote: mk(0.7), maxIterations: 6 });
    if (r.ok) expect(r.quote.minOut >= 5_000_000n).toBe(true);
  });
  it('reports insufficient balance when the cap cannot fund it', async () => {
    const r = await solveExactInForMinOut({ requiredOut: 1_000_000n, initialIn: 10n, maxIn: 100n, quote: mk(2) });
    expect(r).toMatchObject({ ok: false, reason: 'insufficient_balance' });
  });
  it('quote failure at large size is reported (V1 1,000 USDC ZeroAmountSpecified class)', async () => {
    const r = await solveExactInForMinOut({ requiredOut: 1_000_000_000n, initialIn: 10n ** 9n, maxIn: 10n ** 12n, quote: mk(2, 100n) });
    expect(r).toMatchObject({ ok: false, reason: 'quote_failed' });
  });
});

describe('affordability: amount-first ranking', () => {
  it('separates direct, fundable, insufficient, unknown; never forces conversion of the highest-value asset', () => {
    const now = new Date(); const fresh = new Date(now.getTime() - 1000).toISOString();
    const hs: Holding[] = [
      { mint: USDC, symbol: 'USDC', decimals: 6, balanceBase: 10_000_000n, evidence: {} },
      { mint: 'SOLX', symbol: 'SOL', decimals: 9, balanceBase: 1_000_000_000n, evidence: { priceUsd: parseDecimal('300'), priceUpdatedAt: fresh }, fullQuoteUsdcBase: 298_000_000n },
      { mint: 'THIN', symbol: 'THIN', decimals: 6, balanceBase: 1_000_000n, evidence: { priceUsd: parseDecimal('350'), priceUpdatedAt: fresh }, fullQuoteUsdcBase: 62_000_000n },
      { mint: 'DARK', symbol: 'DARK', decimals: 6, balanceBase: 1_000_000n, evidence: { priceUsd: parseDecimal('240'), priceUpdatedAt: fresh } },
    ];
    const valued = hs.map(h => valueHolding(h, now, USDC)); const sum = summarize(valued, 0n);
    const quotes = new Map([['SOLX', { mint: 'SOLX', maxInputBase: 340_000_000n, minOutUsdcBase: 100_000_000n }],
                            ['THIN', { mint: 'THIN', maxInputBase: 2_000_000n, minOutUsdcBase: 100_000_000n }]]);
    const prices = new Map([['SOLX', parseDecimal('300')], ['THIN', parseDecimal('350')]]);
    const r = rankFunding({ requiredUsdcBase: 100_000_000n, usdcBalanceBase: 10_000_000n, holdings: valued, quotes, prices,
      accessibleMicroUsd: sum.accessibleMicroUsd, upcomingCommitmentsMicroUsd: 0n, solFeeReserveOk: true });
    const by = Object.fromEntries(r.candidates.map(c => [c.symbol, c.class]));
    expect(by).toMatchObject({ USDC: 'insufficient', SOL: 'individually_fundable', THIN: 'insufficient', DARK: 'unknown' });
    expect(r.fundableCount).toBe(1);
  });
  it('initial guess is padded above par', () => {
    const g = initialInputGuess(1_000_000n, 9, parseDecimal('300')); expect(valueMicroUsd(g, 9, parseDecimal('300'))).toBeGreaterThan(1_000_000n);
  });
});

describe('change attribution', () => {
  it('splits price and holding effects', () => {
    const a = attributeChange({ atIso: 'a', balanceBase: 1_000_000_000n, decimals: 9, priceUsd: parseDecimal('300'), fiatPerUsd: parseDecimal('1500') },
                              { atIso: 'b', balanceBase: 2_000_000_000n, decimals: 9, priceUsd: parseDecimal('330'), fiatPerUsd: parseDecimal('1500') });
    expect(a.priceEffectMicroUsd).toBe(30_000_000n); expect(a.holdingEffectMicroUsd).toBe(330_000_000n); expect(a.totalMicroUsd).toBe(360_000_000n);
  });
});
