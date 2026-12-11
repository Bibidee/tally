'use client';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { baseToDisplay, ago } from '@/lib/format';
import { useState } from 'react';
import { Empty, Banner, SignInGate, Spinner, errMsg, useLoad } from '@/components/ui';
import { exceptionText } from '@/lib/labels';

const TONE = (s: string) => (['confirmed', 'finalized'].includes(s) ? 'ok' : ['failed', 'exception', 'expired'].includes(s) ? 'bad' : 'warn');
const KIND: Record<string, string> = { payment: 'Payment', earn_deposit: 'Earn deposit', earn_withdraw: 'Earn withdrawal' };
function Statement() {
  const s = useSession(); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [kinds, setKinds] = useState<string[]>(['payment', 'earn_deposit', 'earn_withdraw']); const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const toggle = (k: string) => setKinds(p => (p.includes(k) ? p.filter(x => x !== k) : [...p, k]));
  async function download() {
    setBusy(true); setMsg(null);
    try {
      if (!kinds.length) throw new Error('Choose at least one type.');
      const qs = new URLSearchParams(); if (from) qs.set('from', from); if (to) qs.set('to', to); qs.set('kind', kinds.join(',')); if (all) qs.set('status', 'all');
      const blob = await s.download(`/v1/activity/export?${qs}`); const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = `tally-statement-${from || 'start'}_${to || 'today'}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      setMsg({ ok: true, t: 'Statement downloaded.' });
    } catch (e) { setMsg({ ok: false, t: errMsg(e) }); } finally { setBusy(false); }
  }
  const T: [string, string][] = [['payment', 'Payments'], ['earn_deposit', 'Earn deposits'], ['earn_withdraw', 'Earn withdrawals']];
  return (<div className="card statement"><h2 style={{ marginTop: 0 }}>Export statement</h2>
    <p className="small muted">A CSV of every verified record in the period, not only the ones listed below: date, type, amounts, network fee, status, signature and Solscan link.</p>
    <div className="row" style={{ gap: '.8rem', flexWrap: 'wrap' }}>
      <label className="field"><span className="small">From</span><input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></label>
      <label className="field"><span className="small">To (included)</span><input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></label></div>
    <fieldset style={{ border: 0, padding: 0, margin: '.6rem 0' }}><legend className="small">Types</legend>
      {T.map(([k, l]) => <label key={k} style={{ display: 'inline-flex', gap: '.4rem', marginRight: '1rem', alignItems: 'center' }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={kinds.includes(k)} onChange={() => toggle(k)} />{l}</label>)}</fieldset>
    <label style={{ display: 'flex', gap: '.5rem', alignItems: 'center' }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={all} onChange={e => setAll(e.target.checked)} /><span className="small">Also include prepared, failed and expired attempts (not receipts)</span></label>
    <div className="row actions" style={{ marginTop: '.6rem' }}><button className="btn" onClick={download} disabled={busy}>{busy ? 'Preparing…' : 'Download CSV'}</button></div>
    {msg && <Banner kind={msg.ok ? 'info' : 'bad'}>{msg.t}</Banner>}</div>);
}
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
    <Statement /></>);
}
export default function Activity() { return <SignInGate why="Activity shows your payments, requests and Earn actions."><Inner /></SignInGate>; }
