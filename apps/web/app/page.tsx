'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { Reveal, CountUp, Frame, Walkthrough, Tilt, WordRise } from '@/components/Motion';
import { HeroPhone, PhoneFrame, ScreenMoney, ScreenInvoice, ScreenEarn, Parallax, ScrollBar, Spot } from '@/components/Phone';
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
    <ScrollBar />
    <section className="hero">
      <i className="orb a" aria-hidden /><i className="orb b" aria-hidden />
      <div>
        <span className="eyebrow in-up">Personal finance · Solana</span>
        <h1 className="in-up" style={{ '--d': '80ms' } as React.CSSProperties}>What your on-chain money is <mark>really</mark> worth.</h1>
        <p className="lead in-up" style={{ '--d': '200ms' } as React.CSSProperties}>CoinGecko shows what your assets are worth in your own currency. Live Jupiter routes show what you can actually spend. Then plan, get paid, pay exactly and earn, all signed by you.</p>
        <div className="row actions in-up" style={{ marginTop: '1.5rem', '--d': '320ms' } as React.CSSProperties}>{cta}<a className="btn secondary" href="#explore">Explore an address</a></div>
        <p className="mono-foot in-up" style={{ '--d': '440ms' } as React.CSSProperties}>Mainnet only · Non-custodial · Early-access cap 10,000 USDC per tx</p>
      </div>
      <div className="in-up" style={{ '--d': '260ms', position: 'relative' } as React.CSSProperties}>
        <HeroPhone />
      </div>
    </section>
    <div className="marquee" aria-hidden><div className="track">{[0, 1].map(k => <div key={k} style={{ display: 'flex' }}>{['CoinGecko market data', 'Jupiter swaps', 'Helius balances', 'Solana mainnet', 'You sign everything', 'Atomic swap + pay', 'Verified on-chain'].map(t => <span key={t + k}>{t}</span>)}</div>)}</div></div>

    <section className="section" aria-labelledby="h-see">
      <Reveal><span className="eyebrow">The product</span>
      <h2 id="h-see">See the gap, not just the price.</h2>
      <p className="sub">This is the real My Money screen, shown with a sample wallet. Reference value, accessible value, and the CoinGecko evidence behind every gap: pool liquidity, volume, holder concentration and volatility.</p></Reveal>
      <Reveal delay={120} className="showcase"><Frame src="/shots/money.webp" alt="TALLY My Money screen: reference value, accessible value and gap, with a table of holdings and their status" w={1650} h={1685} priority pins={[{ x: 31, y: 4, t: 'CoinGecko reference price' }, { x: 64, y: 4, t: 'Live Jupiter quote' }, { x: 95, y: 4, t: 'The gap, in plain numbers' }, { x: 94, y: 86, t: 'Why: liquidity, volume, holders, volatility' }]} /></Reveal>
      <ol className="legend">{[['CoinGecko reference price × your balance. What an ordinary wallet shows.'], ['What live Jupiter routes would deliver after slippage protection.'], ['The difference, so there are no surprises at exit.'], ['CoinGecko liquidity, volume, holder and volatility evidence for the reason.']].map(([t], i) => <li key={i}><b>{i + 1}</b><span>{t}</span></li>)}</ol>
    </section>

    <section className="section" aria-labelledby="h-phones">
      <Reveal><span className="eyebrow">In your pocket</span>
      <h2 id="h-phones"><WordRise text="Made for the phone you already use." /></h2>
      <p className="sub">Built mobile-first for everyday money, not a trading screen. Screens below use sample data.</p></Reveal>
      <div className="phones">
        <Parallax speed={0.05}><figure><PhoneFrame label="My Money screen, sample data"><ScreenMoney /></PhoneFrame><figcaption><h3>Know what you really have</h3><p>Market value beside what you can actually spend.</p></figcaption></figure></Parallax>
        <Parallax speed={-0.04} className="m2"><figure><PhoneFrame label="Get Paid request with QR code, sample data"><ScreenInvoice /></PhoneFrame><figcaption><h3>Get paid with a QR</h3><p>Share a link or code. Settlement is verified on-chain.</p></figcaption></figure></Parallax>
        <Parallax speed={0.05}><figure><PhoneFrame label="Earn screen with a growing deposit, sample data"><ScreenEarn /></PhoneFrame><figcaption><h3>Put idle USDC to work</h3><p>Deposit and withdraw. Rates are variable and stated plainly.</p></figcaption></figure></Parallax>
      </div>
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

    <section className="section" aria-labelledby="h-more">
      <Reveal><span className="eyebrow">Next on the roadmap</span>
      <h2 id="h-more"><WordRise text="More ways to manage on-chain money." /></h2>
      <p className="sub">Not built yet. These are what we plan to add, and we will say so when they ship.</p></Reveal>
      <div className="more">{[['🎯', 'Savings goals', 'Set a target in your own currency and watch the accessible balance fill it.'], ['🔔', 'Gap alerts', 'Get told when a holding’s exit value drifts far from its market price.'], ['👥', 'Shared bills', 'Split a request between friends and see who has paid, verified on-chain.'], ['🔁', 'Recurring payments', 'Schedule a bill and approve each run yourself. Never auto-signed.'], ['🏦', 'Cash-out guidance', 'Understand the real cost and route of getting from USDC to a local bank.'], ['🧾', 'Statements', 'Export a clean, reconciled history for tax time or your accountant.']].map(([ic, t, d], i) => <Reveal key={t} delay={i * 50}><Spot><span className="soon">Soon</span><div className="ic" aria-hidden>{ic}</div><h3>{t}</h3><p>{d}</p></Spot></Reveal>)}</div>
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
