'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useSession } from '@/lib/session';
import { CURRENCIES, short } from '@/lib/format';
import Logo from './Logo';
import { SlimNote } from './ui';
import MobileNav, { ICON } from './MobileNav';
import { useEffect } from 'react';

const NAV = [['/home', 'Home'], ['/money', 'My Money'], ['/pay', 'Pay'], ['/plan', 'Plan'], ['/get-paid', 'Get Paid'], ['/earn', 'Earn'], ['/activity', 'Activity']] as const;
const NAVICON: Record<string, keyof typeof ICON> = { '/home': 'home', '/money': 'money', '/pay': 'pay', '/plan': 'plan', '/get-paid': 'paid', '/earn': 'earn', '/activity': 'activity' };

export default function Shell({ children }: { children: ReactNode }) {
  const path = usePathname(); const s = useSession(); const landing = path === '/';
  useEffect(() => { // label table cells so tables can collapse into cards on phones
    const label = () => document.querySelectorAll('main table').forEach(t => { const hs = [...t.querySelectorAll('thead th')].map(h => h.textContent || ''); t.querySelectorAll('tbody tr').forEach(r => [...r.children].forEach((c, i) => { if (hs[i] && !c.getAttribute('data-label')) c.setAttribute('data-label', hs[i]); })); });
    label(); const m = document.querySelector('main'); if (!m) return; const o = new MutationObserver(label); o.observe(m, { childList: true, subtree: true }); return () => o.disconnect();
  }, [path]);
  const cur = (h: string) => (path === h || path.startsWith(h + '/') ? 'page' : undefined);
  return (<>
    <header className="top">
      <Link href="/" className="logo" aria-label="TALLY home"><Logo />Tally</Link>
      <nav className="main" aria-label="Primary">{NAV.map(([h, l]) => <Link key={h} href={h} aria-current={cur(h)}><span className="ni" aria-hidden>{ICON[NAVICON[h]]}</span>{l}</Link>)}</nav>
      <span className="spacer" />
      <span className="livepill"><span className="dot" aria-hidden />Live on Solana</span>
      <label style={{ margin: 0 }}><span className="sr">Display currency</span>
        <select aria-label="Display currency" value={s.currency} onChange={e => s.setCurrency(e.target.value)} style={{ width: 'auto', minHeight: 40, padding: '.25rem .7rem', borderRadius: 999, fontSize: '.88rem' }}>{CURRENCIES.map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select></label>
      {s.authenticated ? <Link className="btn secondary sm" href="/account">{s.address ? short(s.address) : 'Account'}</Link> : <button className="btn sm" onClick={() => s.login(path)} disabled={!s.ready}>Sign in</button>}
    </header>
    <main id="main" tabIndex={-1} className={landing ? 'wide' : undefined}>{children}</main>
    {!landing && <MobileNav />}
    {path === '/' && <div className="stickycta"><button className="btn light" onClick={() => s.authenticated ? (location.href = '/home') : s.login('/home')} disabled={!s.ready}>{s.authenticated ? 'Open my money' : 'Sign in'}</button><a className="btn secondary" href="#explore">Explore</a></div>}
    {path === '/' ? (
    <footer className="site"><div className="f-card">
      <div className="f-cta"><div><b>Ready to see your real number?</b><span>Connect a wallet and get an honest valuation in seconds.</span></div><Link href="/money" className="btn">Open My Money</Link></div>
      <div className="f-top">
        <div className="f-brand"><Link href="/" className="logo" aria-label="TALLY home"><Logo size={34} />Tally</Link>
          <p className="f-tag">See what your on-chain money is <mark>really</mark> worth.</p>
          <div className="f-badges"><span>Solana mainnet</span><span>Non-custodial</span><span>You sign everything</span></div></div>
        <nav className="f-links" aria-label="Footer"><div><h4>Product</h4>{NAV.slice(0, 4).map(([h, l]) => <Link key={h} href={h}>{l}</Link>)}</div><div><h4>Money</h4>{NAV.slice(4).map(([h, l]) => <Link key={h} href={h}>{l}</Link>)}</div>
          <div><h4>Powered by</h4><a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a><span>Jupiter</span><span>Helius</span><span>Privy</span></div></nav>
      </div>
      <div className="f-note"><b>Good to know.</b> Values are estimates from market data and live route quotes, not guarantees. Reference-currency amounts are denominations only, recipients receive USDC. Earn rates are variable and not insured. TALLY never holds your funds or keys. Not financial advice.</div>
      <div className="f-bar"><span>Market data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a></span><span className="f-marks" aria-hidden>||||</span><span>Early access · 10,000 USDC cap per transaction</span></div></div>
    </footer>
    ) : <SlimNote />}
  </>);
}
