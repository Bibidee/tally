'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useSession } from '@/lib/session';

export default function Landing() {
  const s = useSession(); const r = useRouter(); const [a, setA] = useState(''); const [e, setE] = useState('');
  const go = (ev: React.FormEvent) => { ev.preventDefault(); const t = a.trim(); if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t)) { setE('Enter a valid Solana wallet address (32–44 characters).'); return; } r.push(`/explore/${t}`); };
  return (<>
    <section className="hero"><h1>See what your on-chain money is really worth.</h1>
      <p className="lead">TALLY is personal finance for money on Solana. Market data from CoinGecko shows what your assets are worth in your own currency; live Jupiter routes show what you can actually spend. Then plan bills, get paid, pay exactly, and earn — all signed by you.</p>
      <div className="row actions" style={{ marginTop: '1rem' }}>{s.authenticated ? <Link className="btn" href="/home">Open my money</Link> : <button className="btn" onClick={() => s.login('/home')} disabled={!s.ready}>Sign in with email or wallet</button>}<a className="btn secondary" href="#explore">Explore an address</a></div></section>
    <section className="grid g3" aria-label="What TALLY does">
      {[['My Money', 'Reference value vs. what you can actually convert — with CoinGecko liquidity, holder and volatility evidence behind every number.'], ['Pay exactly', 'Pay any USDC request from SOL or another token. The swap and the exact USDC transfer are one atomic transaction you sign.'], ['Plan', 'Add bills in NGN or any currency and see which are covered by money you can actually spend today.'], ['Get Paid', 'Create a USDC request with a QR code and a public checkout link. Settlement is verified on-chain, never assumed.'], ['Earn', 'Deposit idle USDC into Jupiter Lend and withdraw it again, with rates and risk stated plainly.'], ['Activity', 'Every action reconciled against mainnet. A signature alone is not a receipt.']].map(([t, d]) => <div className="card" key={t}><h3>{t}</h3><p className="muted">{d}</p></div>)}
    </section>
    <section id="explore" className="card"><h2>Explore any public address</h2><p className="muted">Read-only. No sign-in. See how CoinGecko-led analysis values a wallet.</p>
      <form onSubmit={go} noValidate><label htmlFor="addr">Solana address</label><input id="addr" value={a} onChange={x => { setA(x.target.value); setE(''); }} autoComplete="off" spellCheck={false} aria-invalid={!!e} aria-describedby="addr-e" placeholder="e.g. a wallet address" />
        <div id="addr-e" className="hint" role={e ? 'alert' : undefined} style={e ? { color: 'var(--bad)' } : undefined}>{e || 'Public blockchain data only. Nothing is stored.'}</div><div className="row actions" style={{ marginTop: '.6rem' }}><button className="btn" type="submit">Analyse address</button></div></form></section>
    <p className="small muted">TALLY operates on Solana mainnet only. Real funds move only when you review and sign. Early access: payments are capped at 10,000 USDC per transaction.</p>
  </>);
}
