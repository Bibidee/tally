import { MAINNET, SOL_FEE_RESERVE_LAMPORTS, type Provenance } from '@tally/contracts';
import { valueHolding, summarize, valueMicroUsd, parseDecimal, microUsdToFiatMinor, type Holding, type Decimal } from '@tally/engine';
import { CoinGeckoClient, type TokenEvidence, type TokenMeta } from './coingecko';
import { MainnetRpc } from './helius';
import { JupiterClient } from './jupiter';

export interface PortfolioDeps { cg: CoinGeckoClient; rpc: MainnetRpc; jup: JupiterClient; now?: () => Date }
export interface PortfolioView {
  address: string; asOf: string; currency: string; fiatPerUsd: { rate: string; updatedAt: string | null } | null;
  /** All amounts are decimal strings (JSON-safe, exact). Micro-USD = 1e-6 USD; fiat is in minor units (x100). */
  summary: { referenceTotalMicroUsd: string; accessibleMicroUsd: string; directUsdcMicroUsd: string; independentlyQuotedMicroUsd: string; unassessedReferenceMicroUsd: string; unassessedCount: number; completeness: 'complete' | 'partial'; independentlyQuotedFiatMinor: string | null; quoteGapMicroUsd: string; unquotedReferenceMicroUsd: string; unpricedCount: number; feeReserveMicroUsd: string;
    referenceTotalFiatMinor: string | null; accessibleFiatMinor: string | null; quoteGapFiatMinor: string | null };
  holdings: Array<ReturnType<typeof serialiseHolding>>;
  restricted: { mint: string; reason: string }[];
  solLamports: string; feeReserveOk: boolean;
  provenance: Provenance[];
  naiveSpotMicroUsd: string;   // what an ordinary wallet shows
}

const DUST_USD_MICRO = 500_000n; // do not spend quote calls on < $0.50 positions
// quote budget per load: the Jupiter gateway is rate limited
const MAX_QUOTED = 5; const MAX_EVIDENCE = 6;

function serialiseHolding(h: ReturnType<typeof summarize>['holdings'][number], ev?: TokenEvidence, meta?: TokenMeta) {
  const s = (b: bigint | null) => (b === null ? null : b.toString());
  return { mint: h.mint, symbol: h.symbol, decimals: h.decimals, balanceBase: h.balanceBase.toString(), referenceMicroUsd: s(h.referenceMicroUsd), quotedMicroUsd: s(h.quotedMicroUsd),
    gapMicroUsd: s(h.gapMicroUsd), gapBps: h.gapBps, status: h.status, counted: h.counted, countedReason: h.countedReason, flags: h.flags, explanation: h.explanation, evidence: ev ?? null,
    /** CoinGecko logo resolved by mint address; null when unavailable (the UI shows initials). */ imageUrl: meta?.imageUrl ?? ev?.imageUrl ?? null };
}

/** The CoinGecko-led analysis behind My Money. Works for any public address (read-only exploration). */
export async function analysePortfolio(d: PortfolioDeps, address: string, currency = 'usd'): Promise<PortfolioView> {
  const now = (d.now ?? (() => new Date()))(); const prov: Provenance[] = [];
  const [{ balances, restricted }, sol] = await Promise.all([d.rpc.tokenBalances(address), d.rpc.solBalance(address)]);
  prov.push({ source: 'helius', endpoint: 'getTokenAccountsByOwner/getBalance', fetchedAt: now.toISOString(), confidence: 'live' });

  const all: { mint: string; decimals: number; amount: bigint; symbol?: string }[] = balances.map(b => ({ mint: b.mint, decimals: b.decimals, amount: b.amount }));
  const spendableSol = sol > SOL_FEE_RESERVE_LAMPORTS ? sol - SOL_FEE_RESERVE_LAMPORTS : 0n;
  if (spendableSol > 0n) all.push({ mint: MAINNET.wsol.mint, decimals: 9, amount: spendableSol, symbol: 'SOL' });

  const mints = all.filter(a => a.mint !== MAINNET.usdc.mint).map(a => a.mint);
  const prices = mints.length ? await d.cg.tokenPrices(mints) : { data: new Map(), provenance: { source: 'coingecko', endpoint: '/simple/token_price/solana', fetchedAt: now.toISOString(), confidence: 'live' } as Provenance };
  prov.push(prices.provenance);
  const fx = await d.cg.fiatPerUsd(currency); prov.push(fx.provenance);

  // rank by reference value to bound evidence + quote calls
  const ranked = all.map(a => ({ a, ref: a.mint === MAINNET.usdc.mint ? a.amount : (prices.data?.get(a.mint) ? valueMicroUsd(a.amount, a.decimals, prices.data.get(a.mint)!.priceUsd) : 0n) }))
    .sort((x, y) => (y.ref > x.ref ? 1 : y.ref < x.ref ? -1 : 0));
  const evidence = new Map<string, TokenEvidence>(); let quoted = 0; const holdings: Holding[] = []; const quoteTargets = new Set<string>();
  const evTargets = ranked.filter(r => r.a.mint !== MAINNET.usdc.mint && r.ref >= DUST_USD_MICRO).slice(0, MAX_EVIDENCE);
  const evs = await Promise.all(evTargets.map(async r => ({ mint: r.a.mint, r: await d.cg.tokenEvidence(r.a.mint) })));
  for (const { mint, r } of evs) { if (r.data) evidence.set(mint, r.data); prov.push(r.provenance); }
  // logos by mint, in value order (cached 24 h; evidence responses above already seeded the cache for the top assets)
  const metaR = await d.cg.tokenMeta(ranked.map(r => r.a.mint)); const metas = metaR.data ?? new Map<string, TokenMeta>(); prov.push(metaR.provenance);
  for (const r of ranked) if (r.a.mint !== MAINNET.usdc.mint && r.ref >= DUST_USD_MICRO && quoteTargets.size < MAX_QUOTED) quoteTargets.add(r.a.mint);

  const quotes = new Map<string, { out?: bigint; err?: string; skipped?: 'dust' | 'budget' }>();
  for (const r of ranked) if (r.a.mint !== MAINNET.usdc.mint && r.ref >= DUST_USD_MICRO && !quoteTargets.has(r.a.mint)) quotes.set(r.a.mint, { skipped: 'budget' });
  await Promise.all([...quoteTargets].map(async mint => {
    const a = all.find(x => x.mint === mint)!;
    try { const b = await d.jup.build({ inputMint: mint, outputMint: MAINNET.usdc.mint, amount: a.amount, taker: address, slippageBps: 50 }); quotes.set(mint, { out: BigInt(b.otherAmountThreshold) }); quoted++; }
    catch (e) { quotes.set(mint, { err: (e as Error).message.slice(0, 120) }); }
  }));
  if (quoteTargets.size) prov.push({ source: 'jupiter', endpoint: '/swap/v2/build', fetchedAt: now.toISOString(), confidence: quoted ? 'live' : 'unavailable', note: `${quoted}/${quoteTargets.size} full-balance quotes` });

  for (const { a } of ranked) {
    const p = prices.data?.get(a.mint); const ev = evidence.get(a.mint); const q = quotes.get(a.mint);
    holdings.push({ mint: a.mint, symbol: a.symbol ?? ev?.symbol ?? metas.get(a.mint)?.symbol ?? (a.mint === MAINNET.usdc.mint ? 'USDC' : a.mint.slice(0, 4) + '…'), decimals: a.decimals, balanceBase: a.amount,
      evidence: { priceUsd: p?.priceUsd, priceUpdatedAt: p?.updatedAt ?? undefined, change24hPct: p?.change24hPct, poolLiquidityUsd: ev?.poolLiquidityUsd, topPoolLiquidityUsd: ev?.topPoolLiquidityUsd, poolCount: ev?.poolCount,
        volume24hUsd: ev?.volume24hUsd, top10HolderPct: ev?.top10HolderPct, rangeBps7d: ev?.rangeBps7d },
      fullQuoteUsdcBase: q?.out, quoteError: q?.err, quoteSkipped: q?.skipped ?? (a.mint !== MAINNET.usdc.mint && !q ? 'dust' : undefined) });
  }
  const valued0 = holdings.map(h => valueHolding(h, now, MAINNET.usdc.mint));
  const sum = summarize(valued0, 0n); const valued = sum.holdings; // SOL fee reserve is already excluded from spendable SOL above
  const rate: Decimal | null = fx.data?.rate ?? null;
  const toFiat = (m: bigint) => (rate ? microUsdToFiatMinor(m, rate).toString() : null);
  const { holdings: _h, ...rest } = sum;
  return {
    address, asOf: now.toISOString(), currency, fiatPerUsd: fx.data ? { rate: fx.data.rate.v.toString() + 'e-' + fx.data.rate.s, updatedAt: fx.data.updatedAt } : null,
    summary: { referenceTotalMicroUsd: rest.referenceTotalMicroUsd.toString(), accessibleMicroUsd: rest.accessibleMicroUsd.toString(), directUsdcMicroUsd: rest.directUsdcMicroUsd.toString(), independentlyQuotedMicroUsd: rest.independentlyQuotedMicroUsd.toString(), unassessedReferenceMicroUsd: rest.unassessedReferenceMicroUsd.toString(), unassessedCount: rest.unassessedCount, completeness: rest.completeness, independentlyQuotedFiatMinor: toFiat(sum.independentlyQuotedMicroUsd), quoteGapMicroUsd: rest.quoteGapMicroUsd.toString(),
      unquotedReferenceMicroUsd: rest.unquotedReferenceMicroUsd.toString(), unpricedCount: rest.unpricedCount, feeReserveMicroUsd: rest.feeReserveMicroUsd.toString(),
      referenceTotalFiatMinor: toFiat(sum.referenceTotalMicroUsd), accessibleFiatMinor: toFiat(sum.accessibleMicroUsd), quoteGapFiatMinor: toFiat(sum.quoteGapMicroUsd) },
    holdings: valued.map(v => serialiseHolding(v, evidence.get(v.mint), metas.get(v.mint))), restricted, solLamports: sol.toString(), feeReserveOk: sol >= SOL_FEE_RESERVE_LAMPORTS, provenance: prov,
    naiveSpotMicroUsd: sum.referenceTotalMicroUsd.toString(),
  };
}
export { parseDecimal };
