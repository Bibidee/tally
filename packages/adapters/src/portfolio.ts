import { MAINNET, SOL_FEE_RESERVE_LAMPORTS, type Provenance } from '@tally/contracts';
import { valueHolding, summarize, valueMicroUsd, parseDecimal, microUsdToFiatMinor, type Holding, type Decimal } from '@tally/engine';
import { CoinGeckoClient, type TokenEvidence, type TokenMeta } from './coingecko';
import { MainnetRpc } from './helius';
import { JupiterClient, classifyQuoteError } from './jupiter';

/** Full-balance quotes the person asked for on demand ("Check conversion value"), already obtained and cached by the API for this exact balance. */
export type CheckedQuotes = Map<string, { balanceBase: bigint; out?: bigint; err?: string; kind?: 'no_route' | 'temporary' }>;
export interface PortfolioOptions { checked?: CheckedQuotes }
export const DUST_THRESHOLD_MICRO_USD = 500_000n;
export interface PortfolioDeps { cg: CoinGeckoClient; rpc: MainnetRpc; jup: JupiterClient; now?: () => Date }
export interface PortfolioView {
  address: string; asOf: string; currency: string; fiatPerUsd: { rate: string; updatedAt: string | null } | null;
  /** All amounts are decimal strings (JSON-safe, exact). Micro-USD = 1e-6 USD; fiat is in minor units (x100). */
  summary: { referenceTotalMicroUsd: string; accessibleMicroUsd: string; directUsdcMicroUsd: string; independentlyQuotedMicroUsd: string; unassessedReferenceMicroUsd: string; earnReferenceMicroUsd: string; unassessedCount: number; completeness: 'complete' | 'partial'; independentlyQuotedFiatMinor: string | null; quoteGapMicroUsd: string; unquotedReferenceMicroUsd: string; unpricedCount: number; feeReserveMicroUsd: string;
    referenceTotalFiatMinor: string | null; accessibleFiatMinor: string | null; quoteGapFiatMinor: string | null };
  holdings: Array<ReturnType<typeof serialiseHolding>>;
  restricted: { mint: string; reason: string }[];
  solLamports: string; feeReserveOk: boolean;
  provenance: Provenance[];
  naiveSpotMicroUsd: string;   // what an ordinary wallet shows
}

const DUST_USD_MICRO = DUST_THRESHOLD_MICRO_USD; // do not spend quote calls on < $0.50 positions unless the person asks (on-demand check)
// quote budget per load: the Jupiter gateway is rate limited
const MAX_QUOTED = 5; const MAX_EVIDENCE = 6;

function serialiseHolding(h: ReturnType<typeof summarize>['holdings'][number], ev?: TokenEvidence, meta?: TokenMeta) {
  const s = (b: bigint | null) => (b === null ? null : b.toString());
  return { mint: h.mint, symbol: h.symbol, decimals: h.decimals, balanceBase: h.balanceBase.toString(), referenceMicroUsd: s(h.referenceMicroUsd), quotedMicroUsd: s(h.quotedMicroUsd),
    gapMicroUsd: s(h.gapMicroUsd), gapBps: h.gapBps, status: h.status, conversion: h.conversion, counted: h.counted, countedReason: h.countedReason, flags: h.flags, explanation: h.explanation, evidence: ev ?? null,
    /** CoinGecko logo resolved by mint address; null when unavailable (the UI shows initials). */ imageUrl: meta?.imageUrl ?? ev?.imageUrl ?? null };
}

/** The CoinGecko-led analysis behind My Money. Works for any public address (read-only exploration). */
export async function analysePortfolio(d: PortfolioDeps, address: string, currency = 'usd', opts: PortfolioOptions = {}): Promise<PortfolioView> {
  const now = (d.now ?? (() => new Date()))(); const prov: Provenance[] = [];
  const [{ balances, restricted }, sol] = await Promise.all([d.rpc.tokenBalances(address), d.rpc.solBalance(address)]);
  prov.push({ source: 'helius', endpoint: 'getTokenAccountsByOwner/getBalance', fetchedAt: now.toISOString(), confidence: 'live' });

  const all: { mint: string; decimals: number; amount: bigint; symbol?: string }[] = balances.map(b => ({ mint: b.mint, decimals: b.decimals, amount: b.amount }));
  const spendableSol = sol > SOL_FEE_RESERVE_LAMPORTS ? sol - SOL_FEE_RESERVE_LAMPORTS : 0n;
  if (spendableSol > 0n) all.push({ mint: MAINNET.wsol.mint, decimals: 9, amount: spendableSol, symbol: 'SOL' });

  const mints = all.filter(a => a.mint !== MAINNET.usdc.mint).map(a => a.mint);
  const prices = mints.length ? await d.cg.tokenPrices(mints) : { data: new Map(), provenance: { source: 'coingecko', endpoint: '/simple/token_price/solana', fetchedAt: now.toISOString(), confidence: 'live' } as Provenance };
  prov.push(prices.provenance);
  // Long-tail fallback: mints the main feed does not list get CoinGecko's on-chain (DEX) price, in ONE extra batched call (30 mints max). Unknown stays unknown.
  const isEarn = (m: string) => m === MAINNET.earnUsdcFToken;
  const priceSource = new Map<string, 'simple' | 'onchain'>(); const onchainExtra = new Map<string, { liquidityUsd?: number; volume24hUsd?: number }>();
  for (const m of prices.data?.keys() ?? []) priceSource.set(m, 'simple');
  const missing = mints.filter(m => !priceSource.has(m) && !isEarn(m)).slice(0, 30); let onchainFailed = false;
  if (missing.length && !d.cg.disabled) {
    const oc = await d.cg.onchainPrices(missing); prov.push(oc.provenance); onchainFailed = oc.provenance.confidence === 'unavailable';
    if (oc.data) { const merged = new Map(prices.data ?? []); for (const [m, v] of oc.data) { merged.set(m, { priceUsd: v.priceUsd, updatedAt: null }); priceSource.set(m, 'onchain'); onchainExtra.set(m, { liquidityUsd: v.liquidityUsd, volume24hUsd: v.volume24hUsd }); } (prices as { data: typeof merged | null }).data = merged; }
  }
  const priceProviderDown = prices.provenance.confidence === 'unavailable' || onchainFailed || !!d.cg.disabled;
  const fx = await d.cg.fiatPerUsd(currency); prov.push(fx.provenance);

  // rank by reference value to bound evidence + quote calls
  const ranked = all.map(a => ({ a, ref: a.mint === MAINNET.usdc.mint ? a.amount : (prices.data?.get(a.mint) ? valueMicroUsd(a.amount, a.decimals, prices.data.get(a.mint)!.priceUsd) : 0n) }))
    .sort((x, y) => (y.ref > x.ref ? 1 : y.ref < x.ref ? -1 : 0));
  const evidence = new Map<string, TokenEvidence>(); let quoted = 0; const holdings: Holding[] = []; const quoteTargets = new Set<string>();
  const evTargets = ranked.filter(r => r.a.mint !== MAINNET.usdc.mint && !isEarn(r.a.mint) && (r.ref >= DUST_USD_MICRO || opts.checked?.get(r.a.mint)?.balanceBase === r.a.amount)).slice(0, MAX_EVIDENCE);
  const evs = await Promise.all(evTargets.map(async r => ({ mint: r.a.mint, r: await d.cg.tokenEvidence(r.a.mint) })));
  for (const { mint, r } of evs) { if (r.data) evidence.set(mint, r.data); prov.push(r.provenance); }
  // logos by mint, in value order (cached 24 h; evidence responses above already seeded the cache for the top assets)
  const metaR = await d.cg.tokenMeta(ranked.map(r => r.a.mint)); const metas = metaR.data ?? new Map<string, TokenMeta>(); prov.push(metaR.provenance);
  for (const r of ranked) if (r.a.mint !== MAINNET.usdc.mint && !isEarn(r.a.mint) && r.ref >= DUST_USD_MICRO && !(opts.checked?.get(r.a.mint)?.balanceBase === r.a.amount) && quoteTargets.size < MAX_QUOTED) quoteTargets.add(r.a.mint);

  const quotes = new Map<string, { out?: bigint; err?: string; kind?: 'no_route' | 'temporary'; skipped?: 'dust' | 'budget' }>();
  for (const [mint, c] of opts.checked ?? []) if (all.some(x => x.mint === mint && x.amount === c.balanceBase)) quotes.set(mint, c.out !== undefined ? { out: c.out } : { err: c.err ?? 'check failed', kind: c.kind });
  for (const r of ranked) if (r.a.mint !== MAINNET.usdc.mint && !isEarn(r.a.mint) && r.ref >= DUST_USD_MICRO && !quoteTargets.has(r.a.mint) && !quotes.has(r.a.mint)) quotes.set(r.a.mint, { skipped: 'budget' });
  await Promise.all([...quoteTargets].map(async mint => {
    const a = all.find(x => x.mint === mint)!;
    try { const b = await d.jup.build({ inputMint: mint, outputMint: MAINNET.usdc.mint, amount: a.amount, taker: address, slippageBps: 50 }); quotes.set(mint, { out: BigInt(b.otherAmountThreshold) }); quoted++; }
    catch (e) { quotes.set(mint, { err: (e as Error).message.slice(0, 120), kind: classifyQuoteError(e) }); }
  }));
  if (quoteTargets.size) prov.push({ source: 'jupiter', endpoint: '/swap/v2/build', fetchedAt: now.toISOString(), confidence: quoted ? 'live' : 'unavailable', note: `${quoted}/${quoteTargets.size} full-balance quotes` });

  for (const { a } of ranked) {
    const p = prices.data?.get(a.mint); const ev = evidence.get(a.mint); const q = quotes.get(a.mint);
    holdings.push({ mint: a.mint, symbol: a.symbol ?? ev?.symbol ?? metas.get(a.mint)?.symbol ?? (a.mint === MAINNET.usdc.mint ? 'USDC' : a.mint.slice(0, 4) + '…'), decimals: a.decimals, balanceBase: a.amount,
      evidence: { priceUsd: p?.priceUsd, priceUpdatedAt: p?.updatedAt ?? undefined, change24hPct: p?.change24hPct, poolLiquidityUsd: ev?.poolLiquidityUsd ?? onchainExtra.get(a.mint)?.liquidityUsd, topPoolLiquidityUsd: ev?.topPoolLiquidityUsd, poolCount: ev?.poolCount,
        volume24hUsd: ev?.volume24hUsd ?? onchainExtra.get(a.mint)?.volume24hUsd, top10HolderPct: ev?.top10HolderPct, rangeBps7d: ev?.rangeBps7d },
      fullQuoteUsdcBase: q?.out, quoteError: q?.err, quoteErrorKind: q?.kind, priceSource: priceSource.get(a.mint), priceFailure: p ? undefined : (priceProviderDown ? 'provider_error' : 'not_listed'),
      earnPosition: isEarn(a.mint) || undefined, quoteSkipped: isEarn(a.mint) ? undefined : (q?.skipped ?? (a.mint !== MAINNET.usdc.mint && !q ? 'dust' : undefined)) });
  }
  const valued0 = holdings.map(h => valueHolding(h, now, MAINNET.usdc.mint));
  const sum = summarize(valued0, 0n); const valued = sum.holdings; // SOL fee reserve is already excluded from spendable SOL above
  const rate: Decimal | null = fx.data?.rate ?? null;
  const toFiat = (m: bigint) => (rate ? microUsdToFiatMinor(m, rate).toString() : null);
  const { holdings: _h, ...rest } = sum;
  return {
    address, asOf: now.toISOString(), currency, fiatPerUsd: fx.data ? { rate: fx.data.rate.v.toString() + 'e-' + fx.data.rate.s, updatedAt: fx.data.updatedAt } : null,
    summary: { referenceTotalMicroUsd: rest.referenceTotalMicroUsd.toString(), accessibleMicroUsd: rest.accessibleMicroUsd.toString(), directUsdcMicroUsd: rest.directUsdcMicroUsd.toString(), independentlyQuotedMicroUsd: rest.independentlyQuotedMicroUsd.toString(), earnReferenceMicroUsd: rest.earnReferenceMicroUsd.toString(), unassessedReferenceMicroUsd: rest.unassessedReferenceMicroUsd.toString(), unassessedCount: rest.unassessedCount, completeness: rest.completeness, independentlyQuotedFiatMinor: toFiat(sum.independentlyQuotedMicroUsd), quoteGapMicroUsd: rest.quoteGapMicroUsd.toString(),
      unquotedReferenceMicroUsd: rest.unquotedReferenceMicroUsd.toString(), unpricedCount: rest.unpricedCount, feeReserveMicroUsd: rest.feeReserveMicroUsd.toString(),
      referenceTotalFiatMinor: toFiat(sum.referenceTotalMicroUsd), accessibleFiatMinor: toFiat(sum.accessibleMicroUsd), quoteGapFiatMinor: toFiat(sum.quoteGapMicroUsd) },
    holdings: valued.map(v => serialiseHolding(v, evidence.get(v.mint), metas.get(v.mint))), restricted, solLamports: sol.toString(), feeReserveOk: sol >= SOL_FEE_RESERVE_LAMPORTS, provenance: prov,
    naiveSpotMicroUsd: sum.referenceTotalMicroUsd.toString(),
  };
}
export { parseDecimal };
