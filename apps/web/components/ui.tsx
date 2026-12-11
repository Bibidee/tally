'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { ago } from '@/lib/format';
import { useSession } from '@/lib/session';
import { ApiError } from '@/lib/api';

export const Confidence = ({ c, at, label }: { c: string; at?: string | null; label?: string }) => <span className={`badge ${c}`} title={at ? `As of ${at}` : undefined}>{label ?? c}{at ? ` · ${ago(at)}` : ''}</span>;
export const Spinner = ({ label = 'Loading' }: { label?: string }) => <span role="status" aria-live="polite"><span className="spinner" aria-hidden /> <span className="muted"> {label}…</span></span>;
export const Banner = ({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode }) => <div className={`banner ${kind}`} role={kind === 'bad' || kind === 'warn' ? 'alert' : 'status'}>{children}</div>;
export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong. Nothing was sent.');

function WalletWait() {
  const [slow, setSlow] = useState(false); useEffect(() => { const t = setTimeout(() => setSlow(true), 20000); return () => clearTimeout(t); }, []);
  if (!slow) return <Spinner label="Preparing your wallet" />;
  return (<div className="card"><h2 style={{ marginTop: 0 }}>Your wallet is taking longer than usual</h2><p>Signing in worked, but we could not find a Solana wallet for your account yet. This is usually a short delay while the wallet is created. Nothing was sent and no funds are at risk.</p><button className="btn" onClick={() => location.reload()}>Try again</button></div>);
}

export function SignInGate({ children, why }: { children: ReactNode; why: string }) {
  const s = useSession();
  if (!s.ready) return <Spinner />;
  if (!s.authenticated) return (<div className="card"><h1>Sign in to continue</h1><p>{why}</p><p className="muted small">Email sign-in creates a Solana wallet only you control. Or connect Phantom, Solflare or another Solana wallet. You can also <a href="/">explore any public address</a> without signing in.</p><button className="btn" onClick={() => s.login(location.pathname + location.search)}>Sign in or connect wallet</button></div>);
  if (!s.address) return <WalletWait />;
  return <>{children}</>;
}

/** Generic data hook with explicit loading/error and manual refresh. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null); const [err, setErr] = useState<string | null>(null); const [loading, setLoading] = useState(true); const [n, setN] = useState(0);
  useEffect(() => { let on = true; setLoading(true); fn().then(d => { if (on) { setData(d); setErr(null); } }).catch(e => { if (on) setErr(errMsg(e)); }).finally(() => on && setLoading(false)); return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, err, loading, reload: () => setN(x => x + 1) };
}

/**
 * Token logo resolved by mint address (the URL comes from CoinGecko token info, resolved server-side by mint, never by symbol).
 * Falls back to initials when the image is missing, invalid or fails to load.
 */
export function TokenIcon({ symbol, imageUrl, size = 46 }: { symbol: string; imageUrl?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false); const hue = [...String(symbol)].reduce((a, c) => a + c.charCodeAt(0), 0) % 5;
  const ok = !!imageUrl && !failed && /^https:\/\//i.test(imageUrl);
  const dim = { width: size, height: size, borderRadius: Math.round(size * 0.3), fontSize: size < 30 ? '.62rem' : undefined };
  if (ok) return <span className="avatar tok" style={dim} aria-hidden><img src={imageUrl!} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} /></span>;
  return <span className={`avatar h${hue}`} style={dim} aria-hidden>{String(symbol).slice(0, 2).toUpperCase()}</span>;
}
export const Avatar = ({ sym }: { sym: string }) => { const hue = [...String(sym)].reduce((a, c) => a + c.charCodeAt(0), 0) % 5; return <span className={`avatar h${hue}`} aria-hidden>{String(sym).slice(0, 2).toUpperCase()}</span>; };

const SRC: Record<string, [string, string]> = { coingecko: ['CoinGecko', 'Prices, liquidity, holders'], jupiter: ['Jupiter', 'Live swap quotes'], helius: ['Helius', 'On-chain balances'] };
/** Data-source health strip: one card per source, de-duplicated, with a live dot. */
export function Sources({ items, dark = false }: { items: { source: string; confidence: string; fetchedAt?: string | null }[]; dark?: boolean }) {
  const [mounted, setMounted] = useState(false); useEffect(() => setMounted(true), []); // relative time depends on the clock: render it only after mount so server and client markup agree
  const seen = new Map<string, { source: string; confidence: string; fetchedAt?: string | null }>();
  for (const it of items ?? []) { const k = String(it.source).toLowerCase(); if (!seen.has(k)) seen.set(k, it); }
  const list = [...seen.values()]; if (list.length === 0) return null;
  return (<div className={`sources ${dark ? 'on-dark' : ''}`} aria-label="Data sources">
    <span className="sources-k">Data sources</span>
    <ul>{list.map(it => { const k = String(it.source).toLowerCase(); const [name, role] = SRC[k] ?? [it.source.charAt(0).toUpperCase() + it.source.slice(1), 'Data']; const c = ['live', 'cached', 'stale'].includes(it.confidence) ? it.confidence : 'live';
      return (<li key={k} className={`src ${c}`} title={mounted && it.fetchedAt ? `As of ${it.fetchedAt}` : undefined}><span className="pulse" aria-hidden /><div><b>{name}</b><small>{role}</small></div><em>{c}{mounted && it.fetchedAt ? `, ${ago(it.fetchedAt)}` : ''}</em></li>); })}</ul></div>);
}

/** Friendly empty state with an illustrated badge and optional actions. */
export function Empty({ icon = '✦', title, body, children }: { icon?: string; title: string; body: string; children?: ReactNode }) {
  return (<div className="empty"><div className="empty-art" aria-hidden><span>{icon}</span><i /><i /><i /></div><h3>{title}</h3><p>{body}</p>{children && <div className="row actions" style={{ justifyContent: 'center' }}>{children}</div>}</div>);
}

/** The next useful thing to do, shown at the bottom of a page instead of dead space. */
export function NextUp({ kicker = 'Do next', title, body, href, cta, tone = 'ink' }: { kicker?: string; title: string; body?: string; href?: string; cta?: string; tone?: 'ink' | 'amber' | 'mint' | 'soon' }) {
  const inner = (<><span className="nu-k">{kicker}</span><b>{title}</b>{body && <small>{body}</small>}{cta && <span className="nu-go">{cta} <i aria-hidden>→</i></span>}</>);
  return href ? <a className={`nextup ${tone}`} href={href}>{inner}</a> : <div className={`nextup ${tone}`}>{inner}</div>;
}
/** One quiet line that replaces the full footer inside the app. */
export const SlimNote = ({ children }: { children?: ReactNode }) => <p className="slimnote">{children ?? <>Values are estimates from market data and live quotes, not guarantees. TALLY never holds your funds or keys. Market data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko</a>.</>}</p>;
