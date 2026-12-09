'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/* Sample-data phone mockups built in HTML/CSS. Every figure is illustrative. */
export function PhoneFrame({ children, className = '', label }: { children: ReactNode; className?: string; label: string }) {
  return (<div className={`phone ${className}`} role="img" aria-label={label}><div className="notch" /><div className="screen">{children}</div></div>);
}

const Status = () => <div className="p-status"><b>9:41</b><span>▂▄▆ 5G ▮</span></div>;
const Tag = ({ c, children }: { c: 'ok' | 'warn' | 'bad'; children: ReactNode }) => <span className={`p-tag ${c}`}>{children}</span>;

export const ScreenMoney = () => (<div className="p-body"><Status />
  <div className="p-h">My Money</div>
  <div className="p-hero"><span>Market value</span><b className="p-count" data-to="1240">$1,240.00</b><div className="p-bar a"><i /></div>
    <span>Accessible today</span><b className="g">$968.40</b><div className="p-bar b"><i /></div></div>
  <div className="p-row"><div><b>SOL</b><small>4.2 · $630.00</small></div><Tag c="ok">Convertible</Tag></div>
  <div className="p-row"><div><b>USDC</b><small>240 · $240.00</small></div><Tag c="ok">Direct</Tag></div>
  <div className="p-row"><div><b>JUP</b><small>900 · $270.00</small></div><Tag c="warn">Thin liquidity</Tag></div>
  <div className="p-tabbar"><i className="on" /><i /><i /><i /></div></div>);

export const ScreenPay = () => (<div className="p-body"><Status />
  <div className="p-h">Pay</div>
  <div className="p-amount"><small>Amount (USDC)</small><b><span className="type">25.00</span></b></div>
  <div className="p-row hl"><div><b>USDC</b><small>Pay directly</small></div><Tag c="ok">Can pay</Tag></div>
  <div className="p-row"><div><b>SOL</b><small>≈ 0.184 SOL</small></div><Tag c="ok">Can fund</Tag></div>
  <div className="p-row"><div><b>BONK</b><small>no live route</small></div><Tag c="warn">Reference only</Tag></div>
  <div className="p-cta">Review payment</div><div className="p-tabbar"><i /><i className="on" /><i /><i /></div></div>);

export const ScreenReview = () => (<div className="p-body"><Status />
  <div className="p-h">Review</div>
  <dl className="p-kv"><dt>You pay</dt><dd>0.1842 SOL <small>max</small></dd><dt>They receive</dt><dd><b>25.00 USDC</b></dd><dt>Min. output</dt><dd>25.00 USDC</dd><dt>Network fee</dt><dd>~0.000005 SOL</dd></dl>
  <div className="p-check"><i>✓</i> Allowed programs only</div><div className="p-check"><i>✓</i> Exact transfer is last</div><div className="p-check"><i>✓</i> Recipient matches</div>
  <div className="p-cta sign">Sign in your wallet</div></div>);

export const ScreenDone = () => (<div className="p-body done"><Status />
  <svg className="p-tick" viewBox="0 0 80 80" aria-hidden><circle cx="40" cy="40" r="34" /><path d="m25 41 11 11 20-23" /></svg>
  <div className="p-big">Paid 25.00 USDC</div><div className="p-sub">Finalized on Solana</div>
  <div className="p-steps"><span className="on">Submitted</span><span className="on">Confirmed</span><span className="on">Finalized</span></div></div>);

export const ScreenInvoice = () => (<div className="p-body"><Status />
  <div className="p-h">Get Paid</div><div className="p-amount"><small>Request</small><b>3.00 USDC</b></div>
  <svg className="p-qr" viewBox="0 0 21 21" shapeRendering="crispEdges" aria-hidden>{[[0, 0], [14, 0], [0, 14]].map(([x, y]) => <g key={`${x}${y}`}><rect x={x} y={y} width="7" height="7" /><rect x={x + 1} y={y + 1} width="5" height="5" fill="#fff" /><rect x={x + 2} y={y + 2} width="3" height="3" /></g>)}
    {[[9, 1], [11, 3], [9, 5], [8, 8], [10, 9], [12, 8], [14, 10], [16, 9], [18, 11], [9, 11], [11, 13], [9, 15], [12, 16], [15, 14], [17, 16], [19, 14], [14, 18], [18, 19], [10, 19], [8, 17]].map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="1.6" height="1.6" />)}</svg>
  <div className="p-cta ghost">Share link</div><div className="p-tag ok c">Waiting · verified on-chain when paid</div></div>);

export const ScreenEarn = () => (<div className="p-body"><Status />
  <div className="p-h">Earn</div><div className="p-amount"><small>Deposited</small><b>100.00 USDC</b></div>
  <svg className="p-chart" viewBox="0 0 200 90" preserveAspectRatio="none" aria-hidden><polyline points="0,80 30,74 70,62 110,50 150,32 200,12" /><polygon points="0,80 30,74 70,62 110,50 150,32 200,12 200,90 0,90" /></svg>
  <div className="p-row"><div><b>Rate</b><small>variable, not guaranteed</small></div><Tag c="warn">Variable</Tag></div>
  <div className="p-cta">Withdraw anytime</div><div className="p-tabbar"><i /><i /><i /><i className="on" /></div></div>);

/** Hero phone: cycles through real flow states with a pop-in toast. */
export function HeroPhone() {
  const screens = [<ScreenMoney key="m" />, <ScreenPay key="p" />, <ScreenReview key="r" />, <ScreenDone key="d" />];
  const toasts = ['Gap spotted: −$271.60', '3 assets can cover it', 'Exact amount guaranteed', 'Verified on-chain ✓'];
  const [i, setI] = useState(0);
  useEffect(() => { if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; const t = setInterval(() => setI(x => (x + 1) % 4), 3600); return () => clearInterval(t); }, []);
  return (<div className="hp"><PhoneFrame label="Animated example of the TALLY app flow, sample data"><div key={i} className="p-swap">{screens[i]}</div></PhoneFrame>
    <div key={`t${i}`} className="toast">{toasts[i]}</div>
    <div className="dots" aria-hidden>{[0, 1, 2, 3].map(k => <i key={k} className={k === i ? 'on' : ''} />)}</div></div>);
}

/** Moves children at different speeds while scrolling (parallax). */
export function Parallax({ children, speed = 0.1, className = '' }: { children: ReactNode; speed?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return; let raf = 0;
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const r = el.getBoundingClientRect(); const mid = r.top + r.height / 2 - innerHeight / 2; el.style.transform = `translateY(${Math.max(-45, Math.min(45, -mid * speed)).toFixed(1)}px)`; }); };
    on(); addEventListener('scroll', on, { passive: true }); addEventListener('resize', on); return () => { removeEventListener('scroll', on); removeEventListener('resize', on); cancelAnimationFrame(raf); }; }, [speed]);
  return <div ref={ref} className={className} style={{ willChange: 'transform' }}>{children}</div>;
}

/** Thin progress bar showing scroll position. */
export function ScrollBar() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const on = () => { const h = document.documentElement.scrollHeight - innerHeight; if (ref.current) ref.current.style.transform = `scaleX(${h > 0 ? scrollY / h : 0})`; }; on(); addEventListener('scroll', on, { passive: true }); return () => removeEventListener('scroll', on); }, []);
  return <div className="scrollbar" aria-hidden><div ref={ref} /></div>;
}

/** Cursor spotlight on a card. */
export function Spot({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  return <div ref={ref} className={`spot ${className}`} onPointerMove={e => { const r = ref.current!.getBoundingClientRect(); ref.current!.style.setProperty('--x', `${e.clientX - r.left}px`); ref.current!.style.setProperty('--y', `${e.clientY - r.top}px`); }}>{children}</div>;
}
