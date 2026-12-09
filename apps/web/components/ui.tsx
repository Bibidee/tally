'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { ago } from '@/lib/format';
import { useSession } from '@/lib/session';
import { ApiError } from '@/lib/api';

export const Confidence = ({ c, at, label }: { c: string; at?: string | null; label?: string }) => <span className={`badge ${c}`} title={at ? `As of ${at}` : undefined}>{label ?? c}{at ? ` · ${ago(at)}` : ''}</span>;
export const Spinner = ({ label = 'Loading' }: { label?: string }) => <span role="status" aria-live="polite"><span className="spinner" aria-hidden /> <span className="muted"> {label}…</span></span>;
export const Banner = ({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode }) => <div className={`banner ${kind}`} role={kind === 'bad' || kind === 'warn' ? 'alert' : 'status'}>{children}</div>;
export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Something went wrong. Nothing was sent.');

export function SignInGate({ children, why }: { children: ReactNode; why: string }) {
  const s = useSession();
  if (!s.ready) return <Spinner />;
  if (!s.authenticated) return (<div className="card"><h1>Sign in to continue</h1><p>{why}</p><p className="muted small">Email sign-in creates a Solana wallet only you control. Or connect Phantom, Solflare or another Solana wallet. You can also <a href="/">explore any public address</a> without signing in.</p><button className="btn" onClick={() => s.login(location.pathname + location.search)}>Sign in or connect wallet</button></div>);
  if (!s.address) return <Spinner label="Preparing your wallet" />;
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

export const Avatar = ({ sym }: { sym: string }) => { const hue = [...String(sym)].reduce((a, c) => a + c.charCodeAt(0), 0) % 5; return <span className={`avatar h${hue}`} aria-hidden>{String(sym).slice(0, 2).toUpperCase()}</span>; };
