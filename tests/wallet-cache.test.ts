import { describe, it, expect, beforeEach } from 'vitest';
import { cachedWallet, storeWallet, invalidateWallet, _clearWalletCache } from '../apps/api/src/walletcache';
beforeEach(() => _clearWalletCache());
describe('wallet cache never serves a pre-settlement answer after a settlement', () => {
  it('serves a fresh entry, expires after 20 s', () => { storeWallet('A:usd', { n: 1 }, 1000); expect(cachedWallet('A:usd', 0, 5000)).toEqual({ n: 1 }); expect(cachedWallet('A:usd', 0, 21_001)).toBeNull(); });
  it('verified settlement drops that owner\'s entries only (every currency)', () => {
    storeWallet('A:usd', 1); storeWallet('A:ngn', 2); storeWallet('B:usd', 3); invalidateWallet('A');
    expect(cachedWallet('A:usd')).toBeNull(); expect(cachedWallet('A:ngn')).toBeNull(); expect(cachedWallet('B:usd')).toBe(3);
  });
  it('a client that saw a settlement at T gets nothing cached before T (when older than 3 s), but data fetched after T is served', () => {
    storeWallet('A:usd', 'old', 10_000);
    expect(cachedWallet('A:usd', 12_000, 16_000)).toBeNull();      // fetched before the settlement, 6 s old: refetch
    storeWallet('A:usd', 'new', 14_000); expect(cachedWallet('A:usd', 12_000, 16_000)).toBe('new'); // fetched after the settlement
  });
  it('since cannot be used to hammer providers: an entry under 3 s old is served even with a newer since; a future since is clamped', () => {
    storeWallet('A:usd', 'v', 10_000); expect(cachedWallet('A:usd', 11_500, 11_900)).toBe('v'); expect(cachedWallet('A:usd', 9e15, 11_900)).toBe('v');
  });
});
