'use client';
// Sample-data views used only to produce labelled product screenshots for the landing page. No real wallet.
import { use, useEffect } from 'react';
import Portfolio from '@/components/Portfolio';
import { Avatar, Banner } from '@/components/ui';

const M = 1_000_000;
const SAMPLE: any = {
  address: 'DemoSampleWallet1111111111111111111111111111', asOf: '2026-01-01T12:00:00Z', currency: 'usd', fiatPerUsd: { rate: '1', updatedAt: '2026-01-01T12:00:00Z' },
  summary: { referenceTotalMicroUsd: String(1240 * M), accessibleMicroUsd: String(968.4 * M), quoteGapMicroUsd: String(271.6 * M), unquotedReferenceMicroUsd: '0', unpricedCount: 0, feeReserveMicroUsd: '0', referenceTotalFiatMinor: '124000', accessibleFiatMinor: '96840', quoteGapFiatMinor: '27160' },
  feeReserveOk: true, restricted: [], provenance: [],
  holdings: [
    { mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL', decimals: 9, balanceBase: '4200000000', referenceMicroUsd: String(630 * M), quotedMicroUsd: String(618 * M), status: 'quoted', flags: [], explanation: ['Deep liquidity: a quote is available close to the market price.'], evidence: { poolLiquidityUsd: 6935965040, volume24hUsd: 177312388, top10HolderPct: 18.2, rangeBps7d: 620, change24hPct: 1.35 } },
    { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', decimals: 6, balanceBase: String(240 * M), referenceMicroUsd: String(240 * M), quotedMicroUsd: String(240 * M), status: 'direct', flags: [], explanation: [] },
    { mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', decimals: 6, balanceBase: String(900 * M), referenceMicroUsd: String(270 * M), quotedMicroUsd: String(110.4 * M), status: 'quoted', flags: ['wide_quote_gap', 'thin_liquidity'], explanation: ['Selling this whole balance returns 59% less than the reference value because pool depth is limited at this size.', 'Your position is large relative to reported pool liquidity.'], evidence: { poolLiquidityUsd: 412000, volume24hUsd: 96000, top10HolderPct: 63.4, rangeBps7d: 1840, change24hPct: -4.2 } },
    { mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK', decimals: 5, balanceBase: '90000000000', referenceMicroUsd: String(100 * M), quotedMicroUsd: null, status: 'unquoted', flags: ['concentrated_holders'], explanation: ['Priced by CoinGecko but no live route was returned.'] },
  ],
};

export default function Demo({ searchParams }: { searchParams: Promise<{ v?: string }> }) {
  const { v = 'money' } = use(searchParams);
  useEffect(() => { document.querySelectorAll('article.asset').forEach(a => { if (a.textContent?.includes('JUP')) a.querySelector('details')?.setAttribute('open', ''); }); });
  if (v === 'money') return (<><h1>My Money</h1><Banner kind="info">Sample data for illustration. Not a real wallet.</Banner><Portfolio v={SAMPLE} cur="usd" /></>);
  if (v === 'pay') return (<><h1>Can I afford it?</h1><p className="muted">Start with the amount. TALLY shows which of your assets can actually cover it.</p>
    <div className="card"><label>Amount to pay (USDC)</label><input readOnly value="25.00" /></div>
    <Banner kind="ok">3 of your assets can cover 25.00 USDC.</Banner>
    <div className="assets">{[['USDC', '240', '$240.00', 100, 'ok', 'Pay directly'], ['SOL', '4.2', '$618.00', 100, 'ok', 'Can fund (indicative)'], ['JUP', '900', '$110.40', 100, 'ok', 'Can fund (indicative)'], ['BONK', '900,000', 'n/a', 0, 'warn', 'Reference only']].map(([sym, bal, acc, pct, k, l]) => <article className={`asset ${k}`} key={String(sym)}>
      <div className="a-top"><Avatar sym={String(sym)} /><div className="a-id"><strong>{sym}</strong><span className="small muted">{k === 'ok' ? 'Can cover this payment' : 'Not confirmed by a live quote'}</span></div><div className="a-bal"><span className="small muted">Balance</span><b>{bal}</b></div><span className={`badge withdot ${k}`}>{l}</span></div>
      <div className="a-vals"><div><span className="small muted">Accessible</span><b>{acc}</b></div><div><span className="small muted">Needed</span><b>25.00 USDC</b></div><div className="a-meter"><div className="track"><i style={{ width: `${pct}%` }} className={Number(pct) >= 100 ? 'full' : 'low'} /></div><span className="small muted">{Number(pct) ? 'Covers 100% of the amount' : 'No live quote'}</span></div></div></article>)}</div></>);
  if (v === 'review') return (<><h1>Review payment</h1><Banner kind="info">Sample data for illustration.</Banner>
    <div className="card"><dl className="kv"><dt>You pay</dt><dd><b>0.1842 SOL</b> (max)</dd><dt>Recipient receives</dt><dd><b>25.00 USDC</b> exactly</dd><dt>Route</dt><dd>SOL → USDC via Jupiter</dd><dt>Guaranteed minimum</dt><dd>25.00 USDC</dd><dt>Network fee</dt><dd>~0.000005 SOL</dd><dt>Transaction</dt><dd>1 swap + 1 exact transfer, atomic</dd></dl>
      <div className="banner ok">Checked before you sign: allowed programs only, exact transfer is last, recipient matches.</div>
      <div className="row actions" style={{ marginTop: '.8rem' }}><button className="btn">Sign in your wallet</button></div></div></>);
  if (v === 'activity') return (<><h1>Activity</h1><Banner kind="info">Sample data for illustration.</Banner>
    <ol className="timeline">{[['Paid 25.00 USDC', 'Finalized · 2 min ago', 'ok'], ['Deposited 100.00 USDC to Earn', 'Confirmed · 1 hr ago', 'ok'], ['Invoice #1042 · 3.00 USDC', 'Finalized · yesterday', 'ok'], ['Paid 12.50 USDC', 'Pending · just now', 'warn']].map(([t, m, k]) => <li key={t} className={`tl ${k}`}><span className="tl-dot" /><div className="tl-card"><div className="row between"><div><strong>{t}</strong><div className="small muted">{m}</div></div><span className={`badge withdot ${k}`}>{String(m).split(' ')[0]}</span></div></div></li>)}</ol></>);
  return null;
}
