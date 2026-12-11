'use client';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { baseToDisplay, ago } from '@/lib/format';
import { Empty, Banner, NextUp, SignInGate, Spinner, useLoad } from '@/components/ui';
import { exceptionText } from '@/lib/labels';

const TONE = (s: string) => (['confirmed', 'finalized'].includes(s) ? 'ok' : ['failed', 'exception', 'expired'].includes(s) ? 'bad' : 'warn');
const KIND: Record<string, string> = { payment: 'Payment', earn_deposit: 'Earn deposit', earn_withdraw: 'Earn withdrawal' };
function Inner() {
  const s = useSession(); const { data, err, loading, reload } = useLoad<any>(() => s.call('/v1/activity'), [s.address]);
  return (<><h1>Activity</h1><p className="muted">Every action is checked against mainnet. “Prepared” means nothing was sent; only verified transactions count as receipts.</p>
    {loading && !data && <Spinner />}{err && <Banner kind="bad">{err}</Banner>}
    {data?.items.length === 0 && <Empty icon="↯" title="Nothing here yet" body="Every payment, request and Earn action you make will show up here, checked against mainnet."><Link className="btn" href="/pay">Can I afford it?</Link><Link className="btn secondary" href="/get-paid">Get paid</Link></Empty>}
    {data?.items.length > 0 && (() => { const n = (f: (s: string) => boolean) => data.items.filter((x: any) => f(x.state)).length; return (<div className="recon"><div><b>{n(s => ['confirmed', 'finalized'].includes(s))}</b><span>Verified on mainnet</span></div><div><b>{n(s => s === 'submitted')}</b><span>Waiting for the network</span></div><div className={n(s => ['failed', 'exception', 'expired'].includes(s)) ? 'bad' : ''}><b>{n(s => ['failed', 'exception', 'expired'].includes(s))}</b><span>Needs a look</span></div></div>); })()}
    {data?.items.length > 0 && <ol className="timeline">{data.items.map((x: any) => <li key={x.id} className={`tl ${TONE(x.state)}`}><span className="tl-dot" aria-hidden />
      <div className="tl-card"><div className="row between"><div><strong>{KIND[x.kind] ?? x.kind}</strong>{x.invoice_title ? ` · ${x.invoice_title}` : ''}<div className="small muted">{ago(x.created_at)}{x.fee_lamports ? ` · fee ${(Number(x.fee_lamports) / 1e9).toFixed(6)} SOL` : ''}{x.recipient_delta_base ? ` · recipient +${baseToDisplay(x.recipient_delta_base, 6, 6)} USDC` : ''}</div></div>
        <span className={`badge withdot ${TONE(x.state)}`}>{x.label}</span></div>{x.exception_reason && <div className="small" style={{ color: 'var(--bad)' }}>{exceptionText(x.exception_reason)}</div>}{x.explorer && <a className="small" href={x.explorer} target="_blank" rel="noreferrer">View on Solscan ↗</a>}</div></li>)}</ol>}
    <div className="row actions"><button className="btn secondary" onClick={reload}>Refresh</button></div>
    <NextUp kicker="Soon" tone="soon" title="Export statements" body="Download a clean record of verified payments. Not available yet." /></>);
}
export default function Activity() { return <SignInGate why="Activity shows your payments, requests and Earn actions."><Inner /></SignInGate>; }
