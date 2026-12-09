'use client';
import { baseToDisplay, fiat, microUsdToDisplay, short } from '@/lib/format';
import { Confidence } from './ui';

const FLAG: Record<string, string> = { no_reference_price: 'No CoinGecko price', no_route: 'No swap route found', thin_liquidity: 'Thin liquidity', wide_quote_gap: 'Wide gap vs. market price', concentrated_holders: 'Concentrated holders', high_volatility: 'Volatile this week', stale_price: 'Price is stale', low_volume: 'Low trading volume' };
const STATUS: Record<string, [string, string]> = { quoted: ['ok', 'Convertible'], direct: ['ok', 'Already USDC'], unquoted: ['warn', 'Reference only'], unpriced: ['bad', 'Unpriced'], dust: ['', 'Dust'] };

export default function Portfolio({ v, cur }: { v: any; cur: string }) {
  const s = v.summary; const f = (minor: string | null) => (minor === null ? 'n/a' : fiat(minor, cur));
  const gap = BigInt(s.quoteGapMicroUsd ?? '0');
  return (<>
    <div className="grid g3">
      <div className="card stat"><div className="muted small">Market reference value</div><div className="big">{f(s.referenceTotalFiatMinor)}</div><p className="hint">CoinGecko price × balance, in {cur.toUpperCase()}. What an ordinary wallet shows.</p></div>
      <div className="card stat dark"><div className="muted small">Accessible as USDC today</div><div className="big">{f(s.accessibleFiatMinor)}</div><p className="hint">What live Jupiter routes would actually deliver after slippage protection.</p></div>
      <div className="card stat"><div className="muted small">Gap you may not expect</div><div className="big">{gap > 0n ? f(s.quoteGapFiatMinor) : 'n/a'}</div><p className="hint">{gap > 0n ? 'Difference between reference value and quoted exit.' : 'No quoted gap found.'}</p></div>
    </div>
    {!v.fiatPerUsd && <div className="banner warn" role="alert">CoinGecko’s {cur.toUpperCase()} rate is unavailable right now, so fiat totals are hidden rather than guessed. USD values below are still shown.</div>}
    {BigInt(s.unquotedReferenceMicroUsd ?? '0') > 0n && <div className="banner info">{microUsdToDisplay(s.unquotedReferenceMicroUsd)} of holdings have a market price but no live quote in this refresh. They are shown as reference only and are not counted as spendable.</div>}
    {s.unpricedCount > 0 && <div className="banner warn">{s.unpricedCount} asset(s) have no CoinGecko price and are not valued.</div>}
    {!v.feeReserveOk && <div className="banner warn">This wallet holds less SOL than the network-fee reserve (0.005 SOL). Some payments may not be possible until it is topped up.</div>}
    <div className="card tablewrap"><table><caption className="sr" style={{ position: 'absolute', left: -999 }}>Holdings with reference value, accessible value and risk</caption>
      <thead><tr><th>Asset</th><th className="num">Balance</th><th className="num">Reference</th><th className="num">Accessible</th><th>Status</th></tr></thead>
      <tbody>{v.holdings.length === 0 && <tr><td colSpan={5} className="muted">No token balances found for this address.</td></tr>}
        {v.holdings.map((h: any) => { const [k, l] = STATUS[h.status] ?? ['', h.status]; return (
          <tr key={h.mint}><td><strong>{h.symbol}</strong><div className="mono small muted">{short(h.mint)}</div></td>
            <td className="num">{baseToDisplay(h.balanceBase, h.decimals)}</td>
            <td className="num">{microUsdToDisplay(h.referenceMicroUsd)}</td><td className="num">{h.quotedMicroUsd === null ? 'n/a' : microUsdToDisplay(h.quotedMicroUsd)}</td>
            <td><span className={`badge ${k}`}>{l}</span>
              {h.flags?.length > 0 && <div className="small" style={{ marginTop: 4 }}>{h.flags.map((x: string) => FLAG[x] ?? x).join(' · ')}</div>}
              <details><summary className="small">Why?</summary><p className="small">{h.explanation}</p>
                {h.evidence && <dl className="kv small">
                  {h.evidence.poolLiquidityUsd !== undefined && <><dt>Pool liquidity</dt><dd>${Math.round(Number(h.evidence.poolLiquidityUsd)).toLocaleString()}</dd></>}
                  {h.evidence.volume24hUsd !== undefined && <><dt>24h volume</dt><dd>${Math.round(Number(h.evidence.volume24hUsd)).toLocaleString()}</dd></>}
                  {h.evidence.top10HolderPct !== undefined && <><dt>Top-10 holders</dt><dd>{Number(h.evidence.top10HolderPct).toFixed(1)}%</dd></>}
                  {h.evidence.rangeBps7d !== undefined && <><dt>7-day range</dt><dd>{(Number(h.evidence.rangeBps7d) / 100).toFixed(1)}%</dd></>}
                  {h.evidence.change24hPct !== undefined && <><dt>24h change</dt><dd>{Number(h.evidence.change24hPct).toFixed(2)}%</dd></>}</dl>}
              </details></td></tr>); })}</tbody></table></div>
    {v.restricted?.length > 0 && <p className="small muted">{v.restricted.length} token account(s) with Token-2022 transfer restrictions are excluded because TALLY cannot safely swap or transfer them.</p>}
    <p className="small">Data confidence: {v.provenance.map((p: any, i: number) => <span key={i} style={{ marginRight: 6 }}><Confidence c={p.confidence} at={p.fetchedAt} label={`${p.source}`} /></span>)}</p>
    <p className="cg">Prices, liquidity and holder data by CoinGecko. Quotes by Jupiter. Balances by Helius. Wallet as of {new Date(v.asOf).toLocaleTimeString()}.</p>
  </>);
}
