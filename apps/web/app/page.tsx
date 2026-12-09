'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { Reveal, CountUp, Frame, Walkthrough, Tilt } from '@/components/Motion';
import { VizGap, VizPay, VizPlan, VizInvoice, VizEarn, VizActivity } from '@/components/Illustrations';

const FEATS = [
  ['My Money', 'Know the real number', 'Reference value from CoinGecko beside what you can actually convert today, with liquidity, holder and volatility evidence behind each figure.', VizGap],
  ['Pay', 'Pay exactly, from anything', 'Pay a USDC request from SOL or another token. The swap and the exact transfer are one atomic transaction you sign.', VizPay],
  ['Plan', 'Bills in your currency', 'Add bills in NGN or any currency and see which are covered by money you can actually spend.', VizPlan],
  ['Get Paid', 'Request, share, verify', 'A USDC request with a QR code and public checkout link. Settlement is verified on-chain, never assumed.', VizInvoice],
  ['Earn', 'Put idle USDC to work', 'Deposit into Jupiter Lend and withdraw again. Rates are variable and risks are stated plainly.', VizEarn],
  ['Activity', 'Every action reconciled', 'A signature alone is not a receipt. TALLY checks each action against mainnet.', VizActivity],
] as const;

const WALK = [
  { n: '1', title: 'Start with the amount', body: 'Type what you owe, in any currency. TALLY ranks every asset by whether it can really cover it, using live routes rather than just prices.', check: 'Ranked by what you can actually spend', src: '/shots/pay.webp', alt: 'TALLY Pay screen: an amount of 25 USDC with assets ranked by whether they can cover it', w: 1650, h: 840 },
  { n: '2', title: 'Review the exact terms', body: 'See the route, the guaranteed minimum output and the fee before anything is built. The recipient receives exactly the amount, in USDC.', check: 'Exact amount, minimum output, fee: all shown', src: '/shots/review.webp', alt: 'TALLY review screen listing what you pay, what the recipient receives and the checks run before signing', w: 1650, h: 840 },
  { n: '3', title: 'Sign in your own wallet', body: 'You approve in your wallet. TALLY validates the transaction against a program allowlist first, and never holds your keys or funds.', check: 'Validated before you sign · Non-custodial', src: '/shots/review.webp', alt: 'The sign-in-your-wallet button on the review screen, after checks have passed', w: 1650, h: 840 },
  { n: '4', title: 'Verified on-chain', body: 'Status moves from pending to confirmed to finalized only when mainnet says so. A signature alone is never treated as a receipt.', check: 'Reconciled against mainnet', src: '/shots/activity.webp', alt: 'TALLY activity list showing payments with finalized, confirmed and pending status', w: 1650, h: 840 },
] as const;

export default function Landing() {
  const s = useSession(); const r = useRouter(); const [a, setA] = useState(''); const [e, setE] = useState('');
  const go = (ev: React.FormEvent) => { ev.preventDefault(); const t = a.trim(); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) { setE('Enter a valid Solana wallet address (32–44 characters).'); return; } r.push(`/explore/${t}`); };
  const cta = s.authenticated ? <Link className="btn light" href="/home">Open my money</Link> : <button className="btn light" onClick={() => s.login('/home')} disabled={!s.ready}>Sign in</button>;
  return (<>
    <section className="hero">
      <i className="orb a" aria-hidden /><i className="orb b" aria-hidden />
      <div>
        <span className="eyebrow in-up">Personal finance · Solana</span>
        <h1 className="in-up" style={{ '--d': '80ms' } as React.CSSProperties}>What your on-chain money is <mark>really</mark> worth.</h1>
        <p className="lead in-up" style={{ '--d': '200ms' } as React.CSSProperties}>CoinGecko shows what your assets are worth in your own currency. Live Jupiter routes show what you can actually spend. Then plan, get paid, pay exactly and earn, all signed by you.</p>
        <div className="row actions in-up" style={{ marginTop: '1.5rem', '--d': '320ms' } as React.CSSProperties}>{cta}<a className="btn secondary" href="#explore">Explore an address</a></div>
        <p className="mono-foot in-up" style={{ '--d': '440ms' } as React.CSSProperties}>Mainnet only · Non-custodial · Early-access cap 10,000 USDC per tx</p>
      </div>
      <Tilt><div className="in-up" style={{ '--d': '260ms' } as React.CSSProperties}><aside className="receipt" aria-label="Illustrative example, not live data">
        <span className="stamp">Example</span>
        <div className="tag"><span>TALLY · Wallet summary</span><span>Not live data</span></div>
        <div className="line"><span>Reference value</span><b><CountUp to={1240} prefix="$" /></b></div>
        <div className="bars"><i className="a" style={{ width: '100%' }} /><i className="b" style={{ width: '78%' }} /></div>
        <div className="line"><span>Accessible today</span><b><CountUp to={968.4} prefix="$" /></b></div>
        <div className="gap"><span>Gap</span><b>−<CountUp to={271.6} prefix="$" /></b></div>
        <div className="chips" style={{ marginTop: '1rem' }}><span className="chip">Thin liquidity · 1 asset</span><span className="chip">Concentrated holders</span></div>
      </aside></div></Tilt>
    </section>
    <div className="marquee" aria-hidden><div className="track">{[0, 1].map(k => <div key={k} style={{ display: 'flex' }}>{['CoinGecko market data', 'Jupiter swaps', 'Helius balances', 'Solana mainnet', 'You sign everything', 'Atomic swap + pay', 'Verified on-chain'].map(t => <span key={t + k}>{t}</span>)}</div>)}</div></div>

    <section className="section" aria-labelledby="h-see">
      <Reveal><span className="eyebrow">The product</span>
      <h2 id="h-see">See the gap, not just the price.</h2>
      <p className="sub">This is the real My Money screen, shown with a sample wallet. Reference value, accessible value and the reason for every gap.</p></Reveal>
      <Reveal delay={120} className="showcase"><Frame src="/shots/money.webp" alt="TALLY My Money screen: reference value, accessible value and gap, with a table of holdings and their status" w={1650} h={960} priority /><span className="float-chip c1">CoinGecko reference</span><span className="float-chip c2">Live Jupiter quote</span></Reveal>
    </section>

    <section className="section" aria-labelledby="h-features">
      <span className="eyebrow">What TALLY does</span>
      <h2 id="h-features">One ledger for money that lives on-chain.</h2>
      <p className="sub">Six tools, one honest number. Everything is read from public data and executed only when you sign. Figures below are examples.</p>
      <div className="feat">{FEATS.map(([tag, t, d, Viz], i) => <Reveal className="row3" key={tag} delay={i * 40}><span className="no">{String(i + 1).padStart(2, '0')} / {tag}</span><div><h3>{t}</h3><p>{d}</p></div><div className="viz"><Viz /></div></Reveal>)}</div>
    </section>

    <section className="section" aria-labelledby="h-flow">
      <Reveal><span className="eyebrow">How paying works</span>
      <h2 id="h-flow">Amount first. Nothing hidden.</h2></Reveal>
      <Walkthrough steps={WALK as any} />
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
