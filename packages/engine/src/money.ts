/**
 * Integer / fixed-point money math. No floating point is used for balances, prices or fiat amounts.
 * Prices are carried as `Decimal` = { v: bigint, s: scale } meaning v / 10^s.
 */
export interface Decimal { v: bigint; s: number }

export const PRICE_SCALE = 18;
const pow10 = (n: number): bigint => 10n ** BigInt(n);

/** Parse a decimal string or JS number (incl. scientific notation like 1.95e-6) into exact fixed-point. */
export function parseDecimal(input: string | number, scale = PRICE_SCALE): Decimal {
  let t = typeof input === 'number' ? numberToPlainString(input) : input.trim();
  if (!/^-?\d*\.?\d+(e[+-]?\d+)?$|^-?\d+\.?\d*(e[+-]?\d+)?$/i.test(t)) throw new Error(`invalid decimal: ${String(input)}`);
  let neg = false;
  if (t.startsWith('-')) { neg = true; t = t.slice(1); }
  let exp = 0;
  const m = /e([+-]?\d+)$/i.exec(t);
  if (m) { exp = parseInt(m[1]!, 10); t = t.slice(0, m.index); }
  const [ip = '0', fp = ''] = t.split('.');
  let digits = (ip + fp).replace(/^0+(?=\d)/, '');
  let fracLen = fp.length - exp; // value = digits / 10^fracLen
  let v = BigInt(digits || '0');
  if (fracLen < 0) { v *= pow10(-fracLen); fracLen = 0; }
  // rescale to target scale (truncate toward zero)
  if (fracLen > scale) v /= pow10(fracLen - scale);
  else v *= pow10(scale - fracLen);
  return { v: neg ? -v : v, s: scale };
}

function numberToPlainString(n: number): string {
  if (!Number.isFinite(n)) throw new Error('non-finite number');
  return n.toString(); // may be scientific; parseDecimal handles it
}

/** token base units × price (USD per whole token) → USD in micro-dollars (1e-6), rounded down. */
export function valueMicroUsd(balanceBase: bigint, decimals: number, priceUsd: Decimal): bigint {
  // balance/10^dec * v/10^s * 10^6
  return (balanceBase * priceUsd.v * 1_000_000n) / (pow10(decimals) * pow10(priceUsd.s));
}

/** USD micro → token base units, rounded UP (conservative when computing required input). */
export function microUsdToBaseUp(microUsd: bigint, decimals: number, priceUsd: Decimal): bigint {
  if (priceUsd.v <= 0n) throw new Error('non-positive price');
  const num = microUsd * pow10(decimals) * pow10(priceUsd.s);
  const den = 1_000_000n * priceUsd.v;
  return (num + den - 1n) / den;
}

/** USD micro → fiat minor units (×100) using fiat-per-USD rate, rounded down. */
export function microUsdToFiatMinor(microUsd: bigint, fiatPerUsd: Decimal): bigint {
  return (microUsd * fiatPerUsd.v * 100n) / (1_000_000n * pow10(fiatPerUsd.s));
}

/** fiat minor → USD micro, rounded UP (conservative when sizing a USDC requirement). */
export function fiatMinorToMicroUsdUp(fiatMinor: bigint, fiatPerUsd: Decimal): bigint {
  if (fiatPerUsd.v <= 0n) throw new Error('non-positive fx rate');
  const num = fiatMinor * 1_000_000n * pow10(fiatPerUsd.s);
  const den = fiatPerUsd.v * 100n;
  return (num + den - 1n) / den;
}

/** USDC has 6 decimals, so micro-USD == USDC base units at par; use for reference sizing only. */
export const microUsdToUsdcBaseAtPar = (m: bigint): bigint => m;

export function formatUnits(base: bigint, decimals: number, maxFrac = decimals): string {
  const neg = base < 0n; const a = neg ? -base : base;
  const whole = a / pow10(decimals);
  let frac = (a % pow10(decimals)).toString().padStart(decimals, '0').slice(0, maxFrac).replace(/0+$/, '');
  return `${neg ? '-' : ''}${whole.toString()}${frac ? '.' + frac : ''}`;
}

export function parseUnits(s: string, decimals: number): bigint {
  const d = parseDecimal(s, decimals);
  return d.v;
}

export function bpsDiff(a: bigint, b: bigint): number {
  if (b === 0n) return Infinity;
  return Number(((a - b) * 10_000n) / b);
}

export function minBig(a: bigint, b: bigint) { return a < b ? a : b; }
export function maxBig(a: bigint, b: bigint) { return a > b ? a : b; }

export const U64_MAX = 18446744073709551615n;
export function assertU64(x: bigint, label = 'amount'): bigint {
  if (x < 0n || x > U64_MAX) throw new Error(`${label} outside u64 range`);
  return x;
}
