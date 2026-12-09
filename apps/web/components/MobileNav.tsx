'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

const I = (d: ReactNode) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;
export const ICON = {
  home: I(<><path d="M4 11 12 4l8 7" /><path d="M6 10v9h12v-9" /></>),
  money: I(<><rect x="3" y="6" width="18" height="12" rx="3" /><circle cx="12" cy="12" r="2.5" /></>),
  pay: I(<><path d="M5 12h12" /><path d="m13 7 5 5-5 5" /></>),
  activity: I(<><path d="M4 13h4l2-6 4 12 2-6h4" /></>),
  more: I(<><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></>),
  plan: I(<><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M8 3v4M16 3v4M4 10h16" /></>),
  paid: I(<><path d="M12 4v12" /><path d="m7 11 5 5 5-5" /><path d="M5 20h14" /></>),
  earn: I(<><path d="M4 18 10 11l4 4 6-8" /><path d="M15 7h5v5" /></>),
  account: I(<><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c1-4 4-5.5 7-5.5s6 1.5 7 5.5" /></>),
};
const MORE = [['/plan', 'Plan', 'plan'], ['/get-paid', 'Get Paid', 'paid'], ['/earn', 'Earn', 'earn'], ['/account', 'Account', 'account']] as const;

export default function MobileNav() {
  const path = usePathname(); const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const cur = (h: string) => (path === h || path.startsWith(h + '/') ? 'page' : undefined);
  const moreOn = MORE.some(([h]) => cur(h));
  const Tab = ({ h, l, k }: { h: string; l: string; k: keyof typeof ICON }) => <Link href={h} aria-current={cur(h)} className="mt">{ICON[k]}<span>{l}</span></Link>;
  return (<>
    {open && <div className="sheet-bg" onClick={() => setOpen(false)} />}
    <div className={`sheet ${open ? 'open' : ''}`} role="dialog" aria-label="More" aria-hidden={!open}>
      <div className="grab" />
      <div className="sheet-grid">{MORE.map(([h, l, k]) => <Link key={h} href={h} className="sheet-item" aria-current={cur(h)}><span className="ic">{ICON[k]}</span>{l}</Link>)}</div>
    </div>
    <nav className="mnav" aria-label="Primary mobile">
      <Tab h="/home" l="Home" k="home" /><Tab h="/money" l="Money" k="money" />
      <Link href="/pay" aria-current={cur('/pay')} className="mt fab" aria-label="Pay"><span>{ICON.pay}</span></Link>
      <Tab h="/activity" l="Activity" k="activity" />
      <button type="button" className={`mt ${moreOn || open ? 'on' : ''}`} aria-expanded={open} onClick={() => setOpen(o => !o)}>{ICON.more}<span>More</span></button>
    </nav>
  </>);
}
