'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useSession } from '@/lib/session';
import { CURRENCIES, short } from '@/lib/format';
import Logo from './Logo';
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
    <footer className="site">
      <div className="cols">
        <div><Link href="/" className="logo" style={{ fontSize: '1.05rem' }}><Logo size={24} />Tally</Link><p>Personal finance for on-chain money. Solana mainnet only.</p></div>
        <div><p className="cg">Market data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a>. Swaps by Jupiter. Balances by Helius. TALLY never holds your funds or keys, every transaction is signed by you.</p></div>
        <div><p>Values are estimates from market data and live route quotes, not guarantees. Reference-currency amounts are denominations only, recipients receive USDC. Earn rates are variable and not insured. Not financial advice.</p></div>
      </div>
    </footer>
  </>);
}
