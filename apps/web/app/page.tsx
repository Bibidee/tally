'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { IllGap, IllSwap, IllPlan, IllInvoice, IllEarn, IllActivity, IllAmount, IllReview, IllSign, IllVerified } from '@/components/Illustrations';

const TILES = [
  ['My Money', 'Know the real number', 'Reference value from CoinGecko beside what you can actually convert today — with liquidity, holder and volatility evidence behind every figure.', IllGap, 'w3'],
  ['Pay', 'Pay exactly, from anything', 'Pay a USDC request from SOL or another token. The swap and the exact USDC transfer are one atomic transaction you sign.', IllSwap, 'w3'],
  ['Plan', 'Bills in your currency', 'Add bills in NGN or any currency and see which are covered by money you can actually spend.', IllPlan, 'w3'],
  ['Get Paid', 'Request, share, verify', 'A USDC request with a QR code and public checkout link. Settlement is verified on-chain, never assumed.', IllInvoice, 'w3'],
  ['Earn', 'Put idle USDC to work', 'Deposit into Jupiter Lend and withdraw again. Rates are variable and risks are stated plainly.', IllEarn, ''],
  ['Activity', 'Every action reconciled', 'A signature alone is not a receipt. TALLY checks each action against mainnet.', IllActivity, 'w4'],
] as const;

const STEPS = [
  ['01', 'Start with the amount', 'Type what you owe, in any currency. TALLY ranks every asset by whether it can really cover it.', IllAmount],
  ['02', 'Review exact terms', 'See the route, the minimum guaranteed output and fees before anything is built. Nothing hidden.', IllReview],
  ['03', 'Sign in your own wallet', 'You sign. TALLY never holds your keys or funds, and never signs and sends for you.', IllSign],
  ['04', 'Verified on-chain', 'Status moves from pending to confirmed to finalized only when mainnet says so.', IllVerified],
] as const;

export default function Landing() {
  const s = useSession(); const r = useRouter(); const [a, setA] = useState(''); const [e, setE] = useState('');
  const go = (ev: React.FormEvent) => { ev.preventDefault(); const t = a.trim(); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) { setE('Enter a valid Solana wallet address (32–44 characters).'); return; } r.push(`/explore/${t}`); };
  const cta = s.authenticated ? <Link className="btn light" href="/home">Open my money</Link> : <button className="btn light" onClick={() => s.login('/home')} disabled={!s.ready}>Sign in</button>;
  return (<>
    <section className="hero">
      <div>
        <span className="eyebrow" style={{ color: '#BFE3A0' }}><b style={{ background: 'rgba(255,255,255,.12)', color: '#D8F2B8' }}>SOLANA</b>Personal finance</span>
        <h1>See what your on-chain money is <em>really</em> worth.</h1>
        <p className="lead">Market data from CoinGecko shows what your assets are worth in your own currency. Live Jupiter routes show what you can actually spend. Then plan, get paid, pay exactly and earn — all signed by you.</p>
        <div className="row actions" style={{ marginTop: '1.4rem' }}>{cta}<a className="btn ghost" href="#explore">Explore an address</a></div>
        <div className="chips" style={{ marginTop: '1.6rem' }}>{['CoinGecko-led values', 'Atomic swap + pay', 'Non-custodial'].map(c => <span className="chip" key={c}>{c}</span>)}</div>
        <p className="mono-foot">Mainnet only · You sign everything · Early access cap 10,000 USDC / tx</p>
      </div>
      <aside className="glass" aria-label="Illustrative example, not live data">
        <div className="k">Example · not live data</div>
        <div className="k" style={{ marginTop: '1rem' }}>Reference value</div><div className="v">$1,240.00</div>
        <div className="meter"><i style={{ width: '100%' }} /></div>
        <div className="k">Accessible today</div><div className="v" style={{ color: 'var(--lime)' }}>$968.40</div>
        <div className="meter"><i style={{ width: '78%' }} /></div>
        <div className="chips"><span className="chip">Thin liquidity: 1 asset</span><span className="chip">Concentrated holders</span></div>
      </aside>
    </section>

    <section className="section" aria-labelledby="h-features">
      <span className="eyebrow"><b>01</b>What TALLY does</span>
      <h2 id="h-features">One place for money that lives on-chain.</h2>
      <p className="sub">Six tools, one honest number. Everything is read from public data and executed only when you sign.</p>
      <div className="bento">{TILES.map(([tag, t, d, Ill, w]) => <article className={`tile ${w}`} key={tag}><div className="art"><Ill /></div><div className="body"><span className="tag">{tag}</span><h3>{t}</h3><p>{d}</p></div></article>)}</div>
    </section>

    <section className="section" aria-labelledby="h-flow">
      <span className="eyebrow"><b>02</b>How paying works</span>
      <h2 id="h-flow">Amount first. Nothing hidden.</h2>
      <div className="steps">{STEPS.map(([n, t, d, Ill]) => <article className="step" key={n}><div><span className="n">STEP {n}</span><h3>{t}</h3><p className="muted">{d}</p></div><div className="art"><Ill /></div></article>)}</div>
    </section>

    <section className="section" aria-labelledby="h-cg">
      <span className="eyebrow"><b>03</b>CoinGecko intelligence</span>
      <h2 id="h-cg">Prices are not the same as value you can use.</h2>
      <p className="sub">CoinGecko supplies the reference layer. TALLY combines it with live routes to show the gap.</p>
      <div className="stats">{[['Prices', 'In 40+ currencies, including NGN'], ['Liquidity', 'Depth and volume behind each token'], ['Holders', 'Concentration risk, flagged'], ['Volatility', 'Recent movement, in plain words']].map(([t, d]) => <div className="stat-tile" key={t}><div className="big">{t}</div><p className="muted small" style={{ margin: '.4rem 0 0' }}>{d}</p></div>)}</div>
    </section>

    <section className="section" aria-labelledby="h-trust">
      <span className="eyebrow"><b>04</b>Trust</span>
      <h2 id="h-trust">Built to be checked, not trusted.</h2>
      <ul className="checks" style={{ padding: 0 }}>{['Non-custodial: you sign every transaction', 'Transaction validated against a program allowlist before you sign', 'Exact USDC amount enforced on-chain', 'Receipts reconciled against mainnet, not assumed', 'Reference-currency amounts are denominations; recipients receive USDC', 'Estimates, not guarantees. Not financial advice.'].map(c => <li key={c}><span className="ic" aria-hidden>✓</span><span>{c}</span></li>)}</ul>
    </section>

    <section id="explore" className="section dark" aria-labelledby="h-explore">
      <span className="eyebrow" style={{ color: '#BFE3A0' }}>Read-only</span>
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
