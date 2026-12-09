import { Decimal, valueMicroUsd } from './money';

/** Evidence CoinGecko supplies for one mint (all optional: unknown is never zero). */
export interface CgEvidence {
  priceUsd?: Decimal;
  priceUpdatedAt?: string;
  /** Sum of reserve USD across top pools. */
  poolLiquidityUsd?: number;
  topPoolLiquidityUsd?: number;
  poolCount?: number;
  volume24hUsd?: number;
  /** Share of supply held by the top 10 holders, 0..100. */
  top10HolderPct?: number;
  /** (high-low)/low over the OHLCV window, as bps. */
  rangeBps7d?: number;
  /** Percent change 24h. */
  change24hPct?: number;
}

export interface Holding {
  mint: string;
  symbol: string;
  decimals: number;
  balanceBase: bigint;
  evidence: CgEvidence;
  /** Executable quote of the FULL balance into USDC (Jupiter), if one exists. */
  fullQuoteUsdcBase?: bigint;
  quoteError?: string;
}

export type RiskFlag =
  | 'no_reference_price' | 'no_route' | 'thin_liquidity' | 'wide_quote_gap' | 'concentrated_holders'
  | 'high_volatility' | 'stale_price' | 'low_volume';

export interface ValuedHolding {
  mint: string; symbol: string; decimals: number; balanceBase: bigint;
  referenceMicroUsd: bigint | null;     // balance × CoinGecko price; null = unknown
  quotedMicroUsd: bigint | null;        // executable USDC proceeds for the full balance; null = no quote
  gapMicroUsd: bigint | null;           // reference − quoted
  gapBps: number | null;
  status: 'direct_usdc' | 'quoted' | 'unquoted' | 'unpriced';
  flags: RiskFlag[];
  explanation: string[];
}

export const STALE_PRICE_SECONDS = 15 * 60;

export function valueHolding(h: Holding, now: Date, usdcMint: string): ValuedHolding {
  const flags: RiskFlag[] = []; const why: string[] = [];
  if (h.mint === usdcMint) {
    return { mint: h.mint, symbol: h.symbol, decimals: h.decimals, balanceBase: h.balanceBase,
      referenceMicroUsd: h.balanceBase, quotedMicroUsd: h.balanceBase, gapMicroUsd: 0n, gapBps: 0, status: 'direct_usdc', flags,
      explanation: ['Spendable USDC counts at face value; no conversion needed.'] };
  }
  const e = h.evidence;
  const ref = e.priceUsd ? valueMicroUsd(h.balanceBase, h.decimals, e.priceUsd) : null;
  if (ref === null) { flags.push('no_reference_price'); why.push('CoinGecko has no price for this mint, so it is left unvalued (unknown is not zero).'); }
  if (e.priceUpdatedAt && (now.getTime() - Date.parse(e.priceUpdatedAt)) / 1000 > STALE_PRICE_SECONDS) {
    flags.push('stale_price'); why.push('CoinGecko price is older than 15 minutes.');
  }
  const quoted = h.fullQuoteUsdcBase !== undefined ? h.fullQuoteUsdcBase : null;
  if (quoted === null) { flags.push('no_route'); why.push(h.quoteError ? `No executable route found for the full balance (${h.quoteError}).` : 'No executable route found for the full balance.'); }
  let gap: bigint | null = null; let gapBps: number | null = null;
  if (ref !== null && quoted !== null) {
    gap = ref - quoted; gapBps = ref > 0n ? Number((gap * 10_000n) / ref) : 0; // share of reference value lost at this size
    if (ref > 0n && gap * 10_000n / ref > 300n) { flags.push('wide_quote_gap'); why.push(`Selling the whole balance returns ${(Number(gap * 10_000n / (ref || 1n)) / 100).toFixed(1)}% less than the reference value because pool depth is limited at this size.`); }
  }
  if (e.poolLiquidityUsd !== undefined && ref !== null && Number(ref) / 1e6 > e.poolLiquidityUsd * 0.02) {
    flags.push('thin_liquidity'); why.push('Your position is large relative to CoinGecko-reported pool liquidity; selling moves the price.');
  }
  if (e.volume24hUsd !== undefined && ref !== null && Number(ref) / 1e6 > e.volume24hUsd * 0.05) { flags.push('low_volume'); why.push('Your position is large relative to 24h trading volume.'); }
  if (e.top10HolderPct !== undefined && e.top10HolderPct > 60) { flags.push('concentrated_holders'); why.push(`Top 10 holders control ${e.top10HolderPct.toFixed(0)}% of supply (a context flag, not proof of fraud).`); }
  if (e.rangeBps7d !== undefined && e.rangeBps7d > 4000) { flags.push('high_volatility'); why.push(`Price ranged ${(e.rangeBps7d / 100).toFixed(0)}% over 7 days, so coverage can change quickly.`); }
  const status: ValuedHolding['status'] = ref === null ? 'unpriced' : quoted === null ? 'unquoted' : 'quoted';
  return { mint: h.mint, symbol: h.symbol, decimals: h.decimals, balanceBase: h.balanceBase, referenceMicroUsd: ref, quotedMicroUsd: quoted, gapMicroUsd: gap, gapBps, status, flags, explanation: why };
}

export interface PortfolioSummary {
  referenceTotalMicroUsd: bigint;      // naive spot valuation (what an ordinary wallet shows)
  accessibleMicroUsd: bigint;          // direct USDC + executable quoted proceeds, net of fee reserve
  quoteGapMicroUsd: bigint;
  unquotedReferenceMicroUsd: bigint;   // priced but no executable route
  unpricedCount: number;
  feeReserveMicroUsd: bigint;
  holdings: ValuedHolding[];
}

export function summarize(holdings: ValuedHolding[], feeReserveMicroUsd: bigint): PortfolioSummary {
  let ref = 0n, acc = 0n, gap = 0n, unq = 0n, unp = 0;
  for (const h of holdings) {
    if (h.referenceMicroUsd !== null) ref += h.referenceMicroUsd; else unp++;
    if (h.quotedMicroUsd !== null) acc += h.quotedMicroUsd;
    if (h.status === 'quoted' && h.gapMicroUsd !== null) gap += h.gapMicroUsd;
    if (h.status === 'unquoted' && h.referenceMicroUsd !== null) unq += h.referenceMicroUsd;
  }
  const net = acc > feeReserveMicroUsd ? acc - feeReserveMicroUsd : 0n;
  return { referenceTotalMicroUsd: ref, accessibleMicroUsd: net, quoteGapMicroUsd: gap, unquotedReferenceMicroUsd: unq, unpricedCount: unp, feeReserveMicroUsd, holdings };
}

/** Change attribution between two observations (price vs holding vs FX), never reconstructing historic liquidity. */
export interface Observation { atIso: string; balanceBase: bigint; decimals: number; priceUsd: Decimal; fiatPerUsd: Decimal }
export function attributeChange(prev: Observation, cur: Observation) {
  const prevUsd = valueMicroUsd(prev.balanceBase, prev.decimals, prev.priceUsd);
  const priceOnlyUsd = valueMicroUsd(prev.balanceBase, prev.decimals, cur.priceUsd);
  const curUsd = valueMicroUsd(cur.balanceBase, cur.decimals, cur.priceUsd);
  return {
    priceEffectMicroUsd: priceOnlyUsd - prevUsd,
    holdingEffectMicroUsd: curUsd - priceOnlyUsd,
    totalMicroUsd: curUsd - prevUsd,
    fxChanged: prev.fiatPerUsd.v !== cur.fiatPerUsd.v,
    note: 'Price and holding effects use CoinGecko spot at both timestamps; executable liquidity at the earlier time is not reconstructed.',
  };
}
