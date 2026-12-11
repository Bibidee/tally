import { parseDecimal, Decimal } from '@tally/engine';
import type { Provenance, DataConfidence } from '@tally/contracts';

export interface Provided<T> { data: T | null; provenance: Provenance }

export interface CgConfig {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** TTLs in ms */
  priceTtl?: number; evidenceTtl?: number; staleGrace?: number;
  now?: () => number;
}

interface CacheEntry { at: number; value: unknown }

/** Server-only CoinGecko Analyst client: caches, dedupes in-flight requests, backs off on 429 and never throws to callers. */
export class CoinGeckoClient {
  private base: string; private f: typeof fetch; private cache = new Map<string, CacheEntry>(); private inflight = new Map<string, Promise<unknown>>();
  private priceTtl: number; private evTtl: number; private grace: number; private now: () => number;
  private meta = new Map<string, { at: number; v: TokenMeta | null }>();
  private blockedUntil = 0; public stats = { calls: 0, cacheHits: 0, rateLimited: 0, errors: 0 };
  /** Test switch: proves the product visibly degrades without CoinGecko. */
  public disabled = false;

  constructor(private cfg: CgConfig) {
    this.base = cfg.baseUrl ?? 'https://pro-api.coingecko.com/api/v3'; this.f = cfg.fetchImpl ?? fetch.bind(globalThis);
    this.priceTtl = cfg.priceTtl ?? 30_000; this.evTtl = cfg.evidenceTtl ?? 10 * 60_000; this.grace = cfg.staleGrace ?? 6 * 3600_000; this.now = cfg.now ?? Date.now;
  }

  private prov(endpoint: string, conf: DataConfidence, at: number, note?: string): Provenance {
    return { source: 'coingecko', endpoint, fetchedAt: new Date(at).toISOString(), confidence: conf, note };
  }

  private async get<T>(path: string, ttl: number): Promise<Provided<T>> {
    const ep = path.split('?')[0]!;
    if (this.disabled) return { data: null, provenance: this.prov(ep, 'unavailable', this.now(), 'CoinGecko adapter disabled') };
    const hit = this.cache.get(path); const t = this.now();
    if (hit && t - hit.at < ttl) { this.stats.cacheHits++; return { data: hit.value as T, provenance: this.prov(ep, 'cached', hit.at) }; }
    if (t < this.blockedUntil) return this.fallback<T>(path, ep, hit, 'rate limited; backing off');
    let p = this.inflight.get(path) as Promise<Provided<T>> | undefined;
    if (!p) {
      p = this.fetchJson<T>(path, ep, hit).finally(() => this.inflight.delete(path)); this.inflight.set(path, p);
    }
    return p;
  }

  private fallback<T>(path: string, ep: string, hit: CacheEntry | undefined, why: string): Provided<T> {
    if (hit && this.now() - hit.at < this.grace) return { data: hit.value as T, provenance: this.prov(ep, 'stale', hit.at, `serving last good value: ${why}`) };
    return { data: null, provenance: this.prov(ep, 'unavailable', this.now(), why) };
  }

  private async fetchJson<T>(path: string, ep: string, hit: CacheEntry | undefined): Promise<Provided<T>> {
    this.stats.calls++;
    try {
      const r = await this.f(`${this.base}${path}`, { headers: { 'x-cg-pro-api-key': this.cfg.apiKey, accept: 'application/json' } });
      if (r.status === 429) {
        this.stats.rateLimited++; const ra = Number(r.headers.get('retry-after') ?? '30'); this.blockedUntil = this.now() + Math.min(Math.max(ra, 5), 120) * 1000;
        return this.fallback<T>(path, ep, hit, 'CoinGecko rate limit reached');
      }
      if (!r.ok) { this.stats.errors++; return this.fallback<T>(path, ep, hit, `CoinGecko HTTP ${r.status}`); }
      const json = (await r.json()) as T; const at = this.now(); this.cache.set(path, { at, value: json });
      return { data: json, provenance: this.prov(ep, 'live', at) };
    } catch (e) { this.stats.errors++; return this.fallback<T>(path, ep, hit, `network error: ${(e as Error).message}`); }
  }

  /** Mint-keyed prices (never symbol-matched). Batches of 100 addresses. */
  async tokenPrices(mints: string[]): Promise<Provided<Map<string, { priceUsd: Decimal; updatedAt: string | null; change24hPct?: number }>>> {
    const out = new Map<string, { priceUsd: Decimal; updatedAt: string | null; change24hPct?: number }>();
    let worst: Provenance | null = null; let any = false;
    for (let i = 0; i < mints.length; i += 100) {
      const batch = mints.slice(i, i + 100);
      const r = await this.get<Record<string, { usd?: number; usd_24h_change?: number; last_updated_at?: number }>>(
        `/simple/token_price/solana?contract_addresses=${batch.join(',')}&vs_currencies=usd&include_last_updated_at=true&include_24hr_change=true&precision=full`, this.priceTtl);
      if (!worst || rank(r.provenance.confidence) > rank(worst.confidence)) worst = r.provenance;
      if (!r.data) continue; any = true;
      for (const [mint, v] of Object.entries(r.data)) if (typeof v.usd === 'number') out.set(mint, { priceUsd: parseDecimal(v.usd), updatedAt: v.last_updated_at ? new Date(v.last_updated_at * 1000).toISOString() : null, change24hPct: v.usd_24h_change });
    }
    return { data: any ? out : null, provenance: worst ?? this.prov('/simple/token_price/solana', 'unavailable', this.now(), 'no mints') };
  }

  /**
   * Fallback for long-tail tokens the main price feed does not list: CoinGecko's on-chain (DEX-derived) price, mint-keyed, up to 30 mints per call.
   * Carries pool reserve and volume, but NO price timestamp (so it is never presented as fresh) and is labelled by the caller as a rough reference.
   * A mint missing from the answer stays unpriced; nothing is invented.
   */
  async onchainPrices(mints: string[]): Promise<Provided<Map<string, { priceUsd: Decimal; liquidityUsd?: number; volume24hUsd?: number }>>> {
    const out = new Map<string, { priceUsd: Decimal; liquidityUsd?: number; volume24hUsd?: number }>(); let worst: Provenance | null = null; let any = false;
    for (let i = 0; i < mints.length; i += 30) {
      const batch = mints.slice(i, i + 30);
      const r = await this.get<{ data?: { attributes?: { token_prices?: Record<string, string | null>; h24_volume_usd?: Record<string, string | null>; total_reserve_in_usd?: Record<string, string | null> } } }>(
        `/onchain/simple/networks/solana/token_price/${batch.join(',')}?include_24hr_vol=true&include_total_reserve_in_usd=true`, this.priceTtl);
      if (!worst || rank(r.provenance.confidence) > rank(worst.confidence)) worst = r.provenance;
      const a = r.data?.data?.attributes; if (!a?.token_prices) continue; any = true;
      for (const [mint, p] of Object.entries(a.token_prices)) {
        if (!p || !/^\d*\.?\d+(e-?\d+)?$/i.test(p) || Number(p) <= 0) continue; // unparseable or non-positive: unknown, not zero
        const num = (x?: string | null) => (x && Number.isFinite(Number(x)) ? Number(x) : undefined);
        out.set(mint, { priceUsd: parseDecimal(Number(p)), liquidityUsd: num(a.total_reserve_in_usd?.[mint]), volume24hUsd: num(a.h24_volume_usd?.[mint]) });
      }
    }
    return { data: any ? out : null, provenance: worst ?? this.prov('/onchain/simple/networks/solana/token_price', 'unavailable', this.now(), 'no mints') };
  }

  /**
   * THE price resolver (portfolio, affordability and payment preparation all use it): the main mint-keyed feed first, then CoinGecko's on-chain (DEX)
   * price for mints the main feed does not list (one batched call, 30 max). Each price is tagged with its source; on-chain prices carry no timestamp.
   * `failed` is true when a provider call failed, so callers can tell "not listed" from "provider down". Unknown stays unknown, never zero.
   */
  async resolvePrices(mints: string[], opts: { skip?: (m: string) => boolean } = {}): Promise<{
    prices: Map<string, { priceUsd: Decimal; updatedAt: string | null; change24hPct?: number; source: 'simple' | 'onchain'; liquidityUsd?: number; volume24hUsd?: number }>;
    provenance: Provenance[]; failed: boolean;
  }> {
    const prices = new Map<string, { priceUsd: Decimal; updatedAt: string | null; change24hPct?: number; source: 'simple' | 'onchain'; liquidityUsd?: number; volume24hUsd?: number }>();
    const provenance: Provenance[] = []; if (!mints.length) return { prices, provenance, failed: false };
    const main = await this.tokenPrices(mints); provenance.push(main.provenance);
    let failed = main.provenance.confidence === 'unavailable' || !!this.disabled;
    for (const [m, v] of main.data ?? []) prices.set(m, { ...v, source: 'simple' });
    const missing = mints.filter(m => !prices.has(m) && !(opts.skip?.(m))).slice(0, 30);
    if (missing.length && !this.disabled) {
      const oc = await this.onchainPrices(missing); provenance.push(oc.provenance);
      if (oc.provenance.confidence === 'unavailable') failed = true;
      for (const [m, v] of oc.data ?? []) prices.set(m, { priceUsd: v.priceUsd, updatedAt: null, source: 'onchain', liquidityUsd: v.liquidityUsd, volume24hUsd: v.volume24hUsd });
    }
    return { prices, provenance, failed };
  }

  /** Fiat per 1 USD using USDC's CoinGecko prices (reference FX, not bank FX). Timestamped. */
  async fiatPerUsd(currency: string): Promise<Provided<{ rate: Decimal; updatedAt: string | null }>> {
    const c = currency.toLowerCase();
    if (c === 'usd') return { data: { rate: parseDecimal('1'), updatedAt: new Date(this.now()).toISOString() }, provenance: this.prov('identity', 'live', this.now()) };
    const r = await this.get<Record<string, Record<string, number>>>(`/simple/price?ids=usd-coin&vs_currencies=usd,${c}&include_last_updated_at=true&precision=full`, this.priceTtl);
    const v = r.data?.['usd-coin']; if (!v || typeof v[c] !== 'number' || typeof v['usd'] !== 'number') return { data: null, provenance: r.provenance };
    const rate = divDecimal(parseDecimal(v[c]!), parseDecimal(v['usd']!));
    return { data: { rate, updatedAt: v['last_updated_at'] ? new Date(v['last_updated_at']! * 1000).toISOString() : null }, provenance: r.provenance };
  }

  async supportedCurrencies(): Promise<Provided<string[]>> { return this.get<string[]>('/simple/supported_vs_currencies', 24 * 3600_000); }


  /**
   * Token name, symbol and logo by MINT ADDRESS (never by symbol). One batched call per 30 uncached mints; every mint is then served from the
   * metadata cache for 24 h (1 h when CoinGecko has no usable image), and tokenEvidence() seeds the same cache from its token-info response,
   * so a mint that already had its evidence fetched costs no extra call. Missing or unsafe image URLs are dropped (the UI falls back to initials).
   */
  async tokenMeta(mints: string[]): Promise<Provided<Map<string, TokenMeta>>> {
    const out = new Map<string, TokenMeta>(); const t = this.now(); const want = [...new Set(mints)];
    const missing = want.filter(m => { const e = this.meta.get(m); if (e && t - e.at < (e.v?.imageUrl ? META_TTL : META_NEG_TTL)) { if (e.v) out.set(m, e.v); return false; } return true; });
    let prov = this.prov('/onchain/networks/solana/tokens/multi', 'cached', t);
    for (let i = 0; i < missing.length && i < MAX_META_FETCH; i += 30) {
      const batch = missing.slice(i, i + 30);
      const r = await this.get<{ data?: { attributes?: Record<string, unknown> }[] }>(`/onchain/networks/solana/tokens/multi/${batch.join(',')}`, 0);
      prov = r.provenance; if (!r.data) { for (const m of batch) { const e = this.meta.get(m); if (e?.v) out.set(m, e.v); } continue; }
      const seen = new Set<string>();
      for (const d of r.data.data ?? []) {
        const a = d.attributes ?? {}; const mint = typeof a['address'] === 'string' ? (a['address'] as string) : ''; if (!batch.includes(mint)) continue; seen.add(mint);
        const v: TokenMeta = { mint, name: str(a['name']), symbol: str(a['symbol']), imageUrl: safeImageUrl(a['image_url']) };
        this.meta.set(mint, { at: t, v }); out.set(mint, v);
      }
      for (const m of batch) if (!seen.has(m)) this.meta.set(m, { at: t, v: null });
    }
    return { data: out, provenance: prov };
  }

  /** Pool depth, volume, holders concentration, 7d range and token identity for ONE mint (≈4 calls, cached). */
  async tokenEvidence(mint: string): Promise<Provided<TokenEvidence>> {
    const id = `/onchain/networks/solana/tokens/${mint}`;
    const [pools, info, ohlcv] = await Promise.all([
      this.get<any>(`${id}/pools?page=1`, this.evTtl), this.get<any>(`${id}/info`, this.evTtl), this.get<any>(`${id}/ohlcv/day?limit=7`, this.evTtl)]);
    const prov = [pools.provenance, info.provenance, ohlcv.provenance].sort((a, b) => rank(b.confidence) - rank(a.confidence))[0]!;
    if (!pools.data && !info.data && !ohlcv.data) return { data: null, provenance: prov };
    const ev: TokenEvidence = { mint };
    const pl: any[] = pools.data?.data ?? [];
    if (pl.length) {
      const reserves = pl.map(p => Number(p.attributes?.reserve_in_usd ?? 0)); ev.poolLiquidityUsd = reserves.reduce((a, b) => a + b, 0);
      ev.topPoolLiquidityUsd = Math.max(...reserves); ev.poolCount = pl.length;
      ev.volume24hUsd = pl.reduce((a, p) => a + Number(p.attributes?.volume_usd?.h24 ?? 0), 0);
      ev.poolNames = pl.slice(0, 3).map(p => String(p.attributes?.name ?? ''));
    }
    const ia = info.data?.data?.attributes;
    if (ia) {
      ev.name = ia.name; ev.symbol = ia.symbol; ev.decimals = ia.decimals; ev.gtScore = ia.gt_score ?? undefined; ev.isHoneypot = ia.is_honeypot;
      const t10 = Number(ia.holders?.distribution_percentage?.top_10); if (Number.isFinite(t10)) ev.top10HolderPct = t10;
      ev.holderCount = ia.holders?.count;
      ev.imageUrl = safeImageUrl(ia.image_url ?? ia.image?.large ?? ia.image?.small);
      this.meta.set(mint, { at: this.now(), v: { mint, name: str(ia.name), symbol: str(ia.symbol), imageUrl: ev.imageUrl } });
    }
    const list: number[][] = ohlcv.data?.data?.attributes?.ohlcv_list ?? [];
    if (list.length) {
      const hi = Math.max(...list.map(r => r[2]!)); const lo = Math.min(...list.map(r => r[3]!));
      if (lo > 0) ev.rangeBps7d = Math.round(((hi - lo) / lo) * 10_000);
    }
    return { data: ev, provenance: prov };
  }

  /** Historical price window for change attribution (market chart by contract). */
  async priceHistory(mint: string, days: number): Promise<Provided<[number, number][]>> {
    const r = await this.get<{ prices: [number, number][] }>(`/coins/solana/contract/${mint}/market_chart?vs_currency=usd&days=${days}`, this.evTtl);
    return { data: r.data?.prices ?? null, provenance: r.provenance };
  }

  /** Account usage for quota logging. */
  async keyUsage(): Promise<Provided<{ remaining: number; monthly: number; rpm: number }>> {
    const r = await this.get<any>('/key', 60_000);
    return { data: r.data ? { remaining: r.data.current_remaining_monthly_calls, monthly: r.data.monthly_call_credit, rpm: r.data.rate_limit_request_per_minute } : null, provenance: r.provenance };
  }
}

export interface TokenMeta { mint: string; name?: string; symbol?: string; imageUrl?: string }
const META_TTL = 24 * 3600_000; const META_NEG_TTL = 3600_000; const MAX_META_FETCH = 60;
const str = (v: unknown) => (typeof v === 'string' && v.length <= 64 ? v : undefined);
/** Only https images served from CoinGecko / GeckoTerminal CDNs; anything else (including 'missing.png') is dropped. */
export function safeImageUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > 300) return undefined;
  try { const u = new URL(v); const h = u.hostname.toLowerCase(); if (u.protocol !== 'https:' || !(h === 'coingecko.com' || h.endsWith('.coingecko.com') || h === 'geckoterminal.com' || h.endsWith('.geckoterminal.com'))) return undefined; return u.toString(); } catch { return undefined; }
}

export interface TokenEvidence {
  mint: string; name?: string; symbol?: string; decimals?: number; gtScore?: number; isHoneypot?: string | boolean;
  poolLiquidityUsd?: number; topPoolLiquidityUsd?: number; poolCount?: number; volume24hUsd?: number; poolNames?: string[];
  top10HolderPct?: number; holderCount?: number; rangeBps7d?: number; imageUrl?: string;
}

const rank = (c: DataConfidence) => ({ live: 0, cached: 1, stale: 2, unavailable: 3 }[c]);

function divDecimal(a: Decimal, b: Decimal): Decimal {
  if (b.v === 0n) throw new Error('division by zero'); return { v: (a.v * 10n ** BigInt(b.s)) / b.v, s: a.s };
}
