/** Exact display helpers over decimal strings (no float money math). */
export const CURRENCIES = ['usd', 'ngn', 'eur', 'gbp', 'ghs', 'kes', 'zar', 'inr', 'brl', 'cad', 'aud'] as const;

function group(int: string) { return int.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
/** minor units (x100) as a string -> "1,234.50" */
export function minorToDisplay(minor: string | bigint | null | undefined): string {
  if (minor === null || minor === undefined) return 'n/a';
  const v = BigInt(minor); const neg = v < 0n; const a = neg ? -v : v;
  return `${neg ? '-' : ''}${group((a / 100n).toString())}.${(a % 100n).toString().padStart(2, '0')}`;
}
export function fiat(minor: string | bigint | null | undefined, cur: string): string {
  if (minor === null || minor === undefined) return 'n/a';
  return `${cur.toUpperCase()} ${minorToDisplay(minor)}`;
}
/** base units -> decimal string trimmed to `maxFrac` places */
export function baseToDisplay(base: string | bigint, decimals: number, maxFrac = 6): string {
  const v = BigInt(base); const d = 10n ** BigInt(decimals);
  const whole = v / d; let frac = (v % d).toString().padStart(decimals, '0').slice(0, maxFrac).replace(/0+$/, '');
  return group(whole.toString()) + (frac ? '.' + frac : '');
}
/** Every digit the token has: a maximum input is never shown rounded or cut short. */
export function baseToFull(base: string | bigint, decimals: number): string { return baseToDisplay(base, decimals, decimals); }
export function microUsdToDisplay(m: string | bigint | null | undefined) { return m === null || m === undefined ? 'n/a' : '$' + minorToDisplay(BigInt(m) / 10_000n); }
/** "12.5" -> base units, exact; null when invalid */
export function parseUnits(s: string, decimals: number): bigint | null {
  const t = s.trim().replace(/,/g, ''); if (!/^\d*\.?\d*$/.test(t) || t === '' || t === '.') return null;
  const [w, f = ''] = t.split('.'); if (f.length > decimals) return null;
  return BigInt(w || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
export const parseMinor = (s: string) => parseUnits(s, 2);
export const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
export function ago(iso: string | null | undefined): string {
  if (!iso) return 'unknown'; const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`; return `${Math.floor(s / 86400)} d ago`;
}
export function b64ToBytes(b: string) { const s = atob(b); const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; }
export function bytesToB64(u: Uint8Array) { let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s); }
