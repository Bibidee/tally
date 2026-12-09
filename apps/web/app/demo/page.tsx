'use client';
// Sample-data views used only to produce labelled product screenshots for the landing page. No real wallet.
import { use, useEffect } from 'react';
import Portfolio from '@/components/Portfolio';
import { Banner } from '@/components/ui';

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
    <div className="card tablewrap"><table><thead><tr><th>Asset</th><th className="num">Balance</th><th className="num">Accessible</th><th>Verdict</th></tr></thead><tbody>
      <tr><td><strong>USDC</strong></td><td className="num">240.00</td><td className="num">$240.00</td><td><span className="badge ok">Pay directly</span></td></tr>
      <tr><td><strong>SOL</strong></td><td className="num">4.2</td><td className="num">$618.00</td><td><span className="badge ok">Can fund (indicative)</span></td></tr>
      <tr><td><strong>JUP</strong></td><td className="num">900</td><td className="num">$110.40</td><td><span className="badge ok">Can fund (indicative)</span></td></tr>
      <tr><td><strong>BONK</strong></td><td className="num">900,000</td><td className="num">n/a</td><td><span className="badge warn">Reference only</span></td></tr></tbody></table></div></>);
  if (v === 'review') return (<><h1>Review payment</h1><Banner kind="info">Sample data for illustration.</Banner>
    <div className="card"><dl className="kv"><dt>You pay</dt><dd><b>0.1842 SOL</b> (max)</dd><dt>Recipient receives</dt><dd><b>25.00 USDC</b> exactly</dd><dt>Route</dt><dd>SOL → USDC via Jupiter</dd><dt>Guaranteed minimum</dt><dd>25.00 USDC</dd><dt>Network fee</dt><dd>~0.000005 SOL</dd><dt>Transaction</dt><dd>1 swap + 1 exact transfer, atomic</dd></dl>
      <div className="banner ok">Checked before you sign: allowed programs only, exact transfer is last, recipient matches.</div>
      <div className="row actions" style={{ marginTop: '.8rem' }}><button className="btn">Sign in your wallet</button></div></div></>);
  if (v === 'activity') return (<><h1>Activity</h1><Banner kind="info">Sample data for illustration.</Banner>
    <div className="card"><ul className="plain">
      {[['Paid 25.00 USDC', 'finalized', 'ok'], ['Deposited 100.00 USDC to Earn', 'confirmed', 'ok'], ['Invoice #1042 · 3.00 USDC', 'finalized', 'ok'], ['Paid 12.50 USDC', 'pending', 'warn']].map(([t, s, k]) => <li key={t} className="row between"><span>{t}</span><span className={`badge ${k}`}>{s}</span></li>)}</ul></div></>);
  return null;
}
