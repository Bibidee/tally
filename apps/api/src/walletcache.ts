// Per-isolate cache of wallet analyses. A cached entry is never served across a verified settlement: reconciliation drops the
// owner's entries, and a client that has just seen a settlement asks for data newer than that moment (`since`).
type Entry = { at: number; v: unknown };
const cache = new Map<string, Entry>();
const TTL_MS = 20_000, MIN_REFETCH_MS = 3_000, MAX_ENTRIES = 200;
export function cachedWallet<T>(key: string, since = 0, now = Date.now()): T | null {
  const hit = cache.get(key); if (!hit) return null; const age = now - hit.at;
  if (age >= TTL_MS) return null;
  // `since` is clamped to now and cannot force more than one refetch per MIN_REFETCH_MS, so it cannot be used to bypass the provider budget.
  if (since > 0 && hit.at < Math.min(since, now) && age >= MIN_REFETCH_MS) return null;
  return hit.v as T;
}
export function storeWallet(key: string, v: unknown, now = Date.now()) { cache.set(key, { at: now, v }); if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!); }
export function invalidateWallet(address: string) { for (const k of [...cache.keys()]) if (k.startsWith(`${address}:`)) cache.delete(k); }
export function _clearWalletCache() { cache.clear(); }
