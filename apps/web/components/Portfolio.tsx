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
      <div className="card stat inverse"><div className="muted small">Accessible as USDC today</div><div className="big">{f(s.accessibleFiatMinor)}</div><p className="hint">What live Jupiter routes would actually deliver after slippage protection.</p></div>
      <div className="card stat"><div className="muted small">Gap you may not expect</div><div className="big">{gap > 0n ? f(s.quoteGapFiatMinor) : 'n/a'}</div><p className="hint">{gap > 0n ? 'Difference between reference value and quoted exit.' : 'No quoted gap found.'}</p></div>
    </div>
    {!v.fiatPerUsd && <div className="banner warn" role="alert">CoinGecko’s {cur.toUpperCase()} rate is unavailable right now, so fiat totals are hidden rather than guessed. USD values below are still shown.</div>}
    {BigInt(s.unquotedReferenceMicroUsd ?? '0') > 0n && <div className="banner info">{microUsdToDisplay(s.unquotedReferenceMicroUsd)} of holdings have a market price but no live quote in this refresh. They are shown as reference only and are not counted as spendable.</div>}
    {s.unpricedCount > 0 && <div className="banner warn">{s.unpricedCount} asset(s) have no CoinGecko price and are not valued.</div>}
    {!v.feeReserveOk && <div className="banner warn">This wallet holds less SOL than the network-fee reserve (0.005 SOL). Some payments may not be possible until it is topped up.</div>}
    <div className="assets" aria-label="Holdings with reference value, accessible value and risk">
      {v.holdings.length === 0 && <div className="card muted">No token balances found for this address.</div>}
      {v.holdings.map((h: any) => { const [k, l] = STATUS[h.status] ?? ['', h.status]; const ev = h.evidence;
        const ref = h.referenceMicroUsd === null ? null : Number(h.referenceMicroUsd); const q = h.quotedMicroUsd === null ? null : Number(h.quotedMicroUsd);
        const pct = ref && q !== null ? Math.max(2, Math.min(100, Math.round((q / ref) * 100))) : q === null ? 0 : 100;
        const hue = [...String(h.symbol)].reduce((a, c) => a + c.charCodeAt(0), 0) % 5; const expl = Array.isArray(h.explanation) ? h.explanation : [h.explanation].filter(Boolean);
        return (<article className={`asset ${k}`} key={h.mint}>
          <div className="a-top">
            <span className={`avatar h${hue}`} aria-hidden>{String(h.symbol).slice(0, 2).toUpperCase()}</span>
            <div className="a-id"><strong>{h.symbol}</strong><span className="mono small muted">{short(h.mint)}</span></div>
            <div className="a-bal"><span className="small muted">Balance</span><b>{baseToDisplay(h.balanceBase, h.decimals)}</b></div>
            <span className={`badge withdot ${k}`}>{l}</span>
          </div>
          <div className="a-vals">
            <div><span className="small muted">Reference</span><b>{microUsdToDisplay(h.referenceMicroUsd)}</b></div>
            <div><span className="small muted">Accessible</span><b>{h.quotedMicroUsd === null ? 'n/a' : microUsdToDisplay(h.quotedMicroUsd)}</b></div>
            <div className="a-meter" title={q === null ? 'No live quote' : `${pct}% of reference value is accessible`}><div className="track"><i style={{ width: `${pct}%` }} className={pct >= 95 ? 'full' : pct >= 60 ? 'mid' : 'low'} /></div><span className="small muted">{q === null ? 'No live quote' : `${pct}% accessible`}</span></div>
          </div>
          {h.flags?.length > 0 && <div className="a-flags">{h.flags.map((x: string) => <span className="flag" key={x}>{FLAG[x] ?? x}</span>)}</div>}
          {(expl.length > 0 || ev) && <details className="a-why"><summary><span>Why this number</span><i aria-hidden>+</i></summary>
            <div className="a-why-body">
              {expl.length > 0 && <ul>{expl.map((t: string, i: number) => <li key={i}>{t}</li>)}</ul>}
              {ev && <div className="evidence">
                {ev.poolLiquidityUsd !== undefined && <div className="ev"><span>Pool liquidity</span><b>${Math.round(Number(ev.poolLiquidityUsd)).toLocaleString()}</b></div>}
                {ev.volume24hUsd !== undefined && <div className="ev"><span>24h volume</span><b>${Math.round(Number(ev.volume24hUsd)).toLocaleString()}</b></div>}
                {ev.top10HolderPct !== undefined && <div className="ev"><span>Top-10 holders</span><b>{Number(ev.top10HolderPct).toFixed(1)}%</b><div className="mini"><i style={{ width: `${Math.min(100, Number(ev.top10HolderPct))}%` }} /></div></div>}
                {ev.rangeBps7d !== undefined && <div className="ev"><span>7-day range</span><b>{(Number(ev.rangeBps7d) / 100).toFixed(1)}%</b></div>}
                {ev.change24hPct !== undefined && <div className="ev"><span>24h change</span><b className={Number(ev.change24hPct) < 0 ? 'neg' : 'pos'}>{Number(ev.change24hPct) > 0 ? '+' : ''}{Number(ev.change24hPct).toFixed(2)}%</b></div>}
              </div>}
              <p className="cg">Evidence from CoinGecko. Quotes from Jupiter.</p>
            </div></details>}
        </article>); })}
    </div>
    {v.restricted?.length > 0 && <p className="small muted">{v.restricted.length} token account(s) with Token-2022 transfer restrictions are excluded because TALLY cannot safely swap or transfer them.</p>}
    <p className="small">Data confidence: {v.provenance.map((p: any, i: number) => <span key={i} style={{ marginRight: 6 }}><Confidence c={p.confidence} at={p.fetchedAt} label={`${p.source}`} /></span>)}</p>
    <p className="cg">Prices, liquidity and holder data by CoinGecko. Quotes by Jupiter. Balances by Helius. Wallet as of {new Date(v.asOf).toLocaleTimeString()}.</p>
  </>);
}
