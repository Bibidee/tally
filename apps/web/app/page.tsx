'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { VizGap, VizPay, VizPlan, VizInvoice, VizEarn, VizActivity } from '@/components/Illustrations';

const FEATS = [
  ['My Money', 'Know the real number', 'Reference value from CoinGecko beside what you can actually convert today, with liquidity, holder and volatility evidence behind each figure.', VizGap],
  ['Pay', 'Pay exactly, from anything', 'Pay a USDC request from SOL or another token. The swap and the exact transfer are one atomic transaction you sign.', VizPay],
  ['Plan', 'Bills in your currency', 'Add bills in NGN or any currency and see which are covered by money you can actually spend.', VizPlan],
  ['Get Paid', 'Request, share, verify', 'A USDC request with a QR code and public checkout link. Settlement is verified on-chain, never assumed.', VizInvoice],
  ['Earn', 'Put idle USDC to work', 'Deposit into Jupiter Lend and withdraw again. Rates are variable and risks are stated plainly.', VizEarn],
  ['Activity', 'Every action reconciled', 'A signature alone is not a receipt. TALLY checks each action against mainnet.', VizActivity],
] as const;

const FLOW = [
  ['Amount', 'Type what you owe, in any currency. Assets are ranked by whether they can really cover it.', 'Ranked'],
  ['Review', 'See the route, guaranteed minimum output and fees before anything is built.', 'Exact terms'],
  ['Sign', 'You sign in your own wallet. TALLY never holds keys or funds.', 'You sign'],
  ['Verify', 'Pending, confirmed, finalized: only when mainnet says so.', 'On-chain'],
] as const;

export default function Landing() {
  const s = useSession(); const r = useRouter(); const [a, setA] = useState(''); const [e, setE] = useState('');
  const go = (ev: React.FormEvent) => { ev.preventDefault(); const t = a.trim(); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) { setE('Enter a valid Solana wallet address (32–44 characters).'); return; } r.push(`/explore/${t}`); };
  const cta = s.authenticated ? <Link className="btn light" href="/home">Open my money</Link> : <button className="btn light" onClick={() => s.login('/home')} disabled={!s.ready}>Sign in</button>;
  return (<>
    <section className="hero">
      <div>
        <span className="eyebrow">Personal finance · Solana</span>
        <h1>What your on-chain money is <mark>really</mark> worth.</h1>
        <p className="lead">CoinGecko shows what your assets are worth in your own currency. Live Jupiter routes show what you can actually spend. Then plan, get paid, pay exactly and earn, all signed by you.</p>
        <div className="row actions" style={{ marginTop: '1.5rem' }}>{cta}<a className="btn secondary" href="#explore">Explore an address</a></div>
        <p className="mono-foot">Mainnet only · Non-custodial · Early-access cap 10,000 USDC per tx</p>
      </div>
      <aside className="receipt" aria-label="Illustrative example, not live data">
        <span className="stamp">Example</span>
        <div className="tag"><span>TALLY · Wallet summary</span><span>Not live data</span></div>
        <div className="line"><span>Reference value</span><b>$1,240.00</b></div>
        <div className="bars"><i className="a" style={{ width: '100%' }} /><i className="b" style={{ width: '78%' }} /></div>
        <div className="line"><span>Accessible today</span><b>$968.40</b></div>
        <div className="gap"><span>Gap</span><b>−$271.60</b></div>
        <div className="chips" style={{ marginTop: '1rem' }}><span className="chip">Thin liquidity · 1 asset</span><span className="chip">Concentrated holders</span></div>
      </aside>
    </section>
    <div className="rule" aria-hidden />

    <section className="section" aria-labelledby="h-features">
      <span className="eyebrow">What TALLY does</span>
      <h2 id="h-features">One ledger for money that lives on-chain.</h2>
      <p className="sub">Six tools, one honest number. Everything is read from public data and executed only when you sign. Figures below are examples.</p>
      <div className="feat">{FEATS.map(([tag, t, d, Viz], i) => <div className="row3" key={tag}><span className="no">{String(i + 1).padStart(2, '0')} / {tag}</span><div><h3>{t}</h3><p>{d}</p></div><div className="viz"><Viz /></div></div>)}</div>
    </section>

    <section className="section" aria-labelledby="h-flow">
      <span className="eyebrow">How paying works</span>
      <h2 id="h-flow">Amount first. Nothing hidden.</h2>
      <div className="flow">{FLOW.map(([t, d, st], i) => <div key={t}><span className="n">{i + 1}</span><h3>{t}</h3><p>{d}</p><span className="state">{st}</span></div>)}</div>
    </section>

    <section className="section" aria-labelledby="h-cg">
      <span className="eyebrow">CoinGecko intelligence</span>
      <h2 id="h-cg">A price is not the same as value you can use.</h2>
      <p className="sub">CoinGecko supplies the reference layer. TALLY combines it with live routes to show the gap.</p>
      <div className="stats">{[['Prices', 'In 40+ currencies, including NGN'], ['Liquidity', 'Depth and volume behind each token'], ['Holders', 'Concentration risk, flagged'], ['Volatility', 'Recent movement, in plain words']].map(([t, d]) => <div className="stat-tile" key={t}><div className="big">{t}</div><p className="muted small" style={{ margin: '.4rem 0 0' }}>{d}</p></div>)}</div>
    </section>

    <section className="section" aria-labelledby="h-trust">
      <span className="eyebrow">Trust</span>
      <h2 id="h-trust">Built to be checked, not trusted.</h2>
      <ul className="checks">{['Non-custodial: you sign every transaction', 'Transactions validated against a program allowlist before you sign', 'Exact USDC amount enforced on-chain', 'Receipts reconciled against mainnet, not assumed', 'Reference-currency amounts are denominations; recipients receive USDC', 'Estimates, not guarantees. Not financial advice.'].map(c => <li key={c}><span className="ic" aria-hidden>✓</span><span>{c}</span></li>)}</ul>
    </section>

    <section id="explore" className="section dark" aria-labelledby="h-explore">
      <span className="eyebrow">Read-only</span>
      <h2 id="h-explore">Explore any public address.</h2>
      <p className="sub">No sign-in. See how CoinGecko-led analysis values a wallet.</p>
      <form onSubmit={go} noValidate style={{ marginTop: '1.4rem', maxWidth: 560 }}>
        <label htmlFor="addr">Solana address</label>
        <input id="addr" value={a} onChange={x => { setA(x.target.value); setE(''); }} autoComplete="off" spellCheck={false} aria-invalid={!!e} aria-describedby="addr-e" placeholder="Paste a wallet address" />
        <div id="addr-e" className="hint" role={e ? 'alert' : undefined} style={e ? { color: '#FFB4AE' } : undefined}>{e || 'Public blockchain data only. Nothing is stored.'}</div>
        <div className="row actions" style={{ marginTop: '.8rem' }}><button className="btn light" type="submit">Analyse address</button></div>
      </form>
    </section>
  </>);
}
