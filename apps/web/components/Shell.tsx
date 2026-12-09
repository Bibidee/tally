'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useSession } from '@/lib/session';
import { CURRENCIES, short } from '@/lib/format';

const NAV = [['/home', 'Home'], ['/money', 'My Money'], ['/pay', 'Pay'], ['/plan', 'Plan'], ['/get-paid', 'Get Paid'], ['/earn', 'Earn'], ['/activity', 'Activity']] as const;

export default function Shell({ children }: { children: ReactNode }) {
  const path = usePathname(); const s = useSession();
  const cur = (h: string) => (path === h || path.startsWith(h + '/') ? 'page' : undefined);
  return (<>
    <header className="top">
      <Link href="/" className="logo" aria-label="TALLY home">TALLY</Link>
      <nav className="main" aria-label="Primary">{NAV.map(([h, l]) => <Link key={h} href={h} aria-current={cur(h)}>{l}</Link>)}</nav>
      <span className="spacer" />
      <label className="small" style={{ margin: 0 }}><span className="sr" style={{ position: 'absolute', left: -999 }}>Display currency</span>
        <select aria-label="Display currency" value={s.currency} onChange={e => s.setCurrency(e.target.value)} style={{ width: 'auto', minHeight: 36, padding: '.2rem .5rem' }}>{CURRENCIES.map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select></label>
      {s.authenticated ? <Link className="btn secondary sm" href="/account">{s.address ? short(s.address) : 'Account'}</Link> : <button className="btn sm" onClick={() => s.login(path)} disabled={!s.ready}>Sign in</button>}
    </header>
    <main id="main" tabIndex={-1}>{children}</main>
    <nav className="tabs" aria-label="Primary mobile">{NAV.slice(0, 7).map(([h, l]) => <Link key={h} href={h} aria-current={cur(h)}>{l}</Link>)}</nav>
    <footer>
      <p className="cg">Market data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a>. Execution on Solana mainnet via Jupiter. TALLY never holds your funds or keys, and every transaction is signed by you.</p>
      <p>Values are estimates from market data and live route quotes; they are not guarantees. Reference-currency amounts are denominations only — recipients receive USDC, not fiat. Not financial advice.</p>
    </footer>
  </>);
}
