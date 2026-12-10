import { PublicKey } from '@solana/web3.js';

/**
 * Bounded memoization of `PublicKey.findProgramAddressSync`.
 *
 * Why: profiling the pinned Jupiter Lend SDK (see docs/CPU.md) shows most steady-state CPU is ed25519 `isOnCurve` inside
 * program-address derivation. The SDK derives ~15 addresses per instruction build, and for the fixed USDC market and a
 * returning owner they are identical on every call.
 *
 * Why this is financially equivalent: derivation is a pure function of (seed bytes, program id). The cache key is a
 * length-prefixed encoding of exactly those inputs (stricter than needed, since Solana hashes the concatenated seeds), so a hit is only
 * returned for inputs that derive the same address. A hit
 * returns a fresh PublicKey with the same bytes and the same bump, exactly as the original would. Anything unusual
 * (non-bytes seeds, a seed over 32 bytes, too many seeds, an exception) is passed straight to the original, and errors
 * are never cached. Nothing here caches balances, positions, liquidity, blockhashes, transactions or validation results.
 */
const MAX_ENTRIES = 512;
const cache = new Map<string, { bytes: Uint8Array; bump: number }>();
type Find = typeof PublicKey.findProgramAddressSync;
let original: Find | null = null;

function keyOf(seeds: Array<Buffer | Uint8Array>, programId: PublicKey): string | null {
  if (!Array.isArray(seeds) || seeds.length === 0 || seeds.length > 16) return null;
  let total = 0;
  for (const s of seeds) { if (!(s instanceof Uint8Array) || s.length > 32) return null; total += s.length + 1; }
  const out = new Uint8Array(total + 32);
  let o = 0;
  for (const s of seeds) { out[o++] = s.length; out.set(s, o); o += s.length; }
  out.set(programId.toBytes(), o);
  return Buffer.from(out).toString('base64');
}

export function installPdaCache(): void {
  if (original) return;
  const raw = PublicKey.findProgramAddressSync; original = raw; const orig: Find = (seeds, programId) => raw.call(PublicKey, seeds, programId);
  PublicKey.findProgramAddressSync = ((seeds: Array<Buffer | Uint8Array>, programId: PublicKey) => {
    const k = programId instanceof PublicKey ? keyOf(seeds, programId) : null;
    if (k === null) return orig(seeds, programId);
    const hit = cache.get(k);
    if (hit) return [new PublicKey(hit.bytes), hit.bump] as [PublicKey, number];
    const [addr, bump] = orig(seeds, programId);
    if (cache.size >= MAX_ENTRIES) cache.clear();
    cache.set(k, { bytes: addr.toBytes(), bump });
    return [addr, bump] as [PublicKey, number];
  }) as Find;
}

/** Test and diagnostic hooks. */
export function uninstallPdaCache(): void { if (original) { PublicKey.findProgramAddressSync = original as Find; original = null; } cache.clear(); }
export function pdaCacheSize(): number { return cache.size; }
