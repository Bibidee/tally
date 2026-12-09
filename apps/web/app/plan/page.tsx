'use client';
import { useState } from 'react';
import { useSession } from '@/lib/session';
import { CURRENCIES, fiat, parseMinor } from '@/lib/format';
import { Empty, Banner, NextUp, SignInGate, Spinner, errMsg, useLoad } from '@/components/ui';

const TONE: Record<string, string> = { covered: 'ok', tight: 'warn', at_risk: 'bad', unknown: '', paid: '' };
const LABEL: Record<string, string> = { covered: 'Covered', tight: 'Tight', at_risk: 'At risk', unknown: 'Unknown', paid: 'Paid' };

function Inner() {
  const s = useSession(); const { data, err, loading, reload } = useLoad<any>(() => s.call(`/v1/plan/coverage?currency=${s.currency}`), [s.currency, s.address]);
  const [f, setF] = useState({ title: '', amount: '', currency: s.currency, dueDate: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), priority: 3, recurrence: 'none' }); const [msg, setMsg] = useState<string | null>(null);
  async function add(e: React.FormEvent) { e.preventDefault(); setMsg(null); const minor = parseMinor(f.amount);
    if (!f.title.trim() || minor === null || minor <= 0n) { setMsg('Enter a title and a positive amount.'); return; }
    try { await s.call('/v1/bills', { method: 'POST', body: { title: f.title.trim(), amountMinor: minor.toString(), currency: f.currency, dueDate: f.dueDate, priority: f.priority, recurrence: f.recurrence } }); setF({ ...f, title: '', amount: '' }); reload(); } catch (x) { setMsg(errMsg(x)); } }
  const act = async (id: string, kind: 'paid' | 'del') => { try { await (kind === 'paid' ? s.call(`/v1/bills/${id}/paid`, { method: 'POST' }) : s.call(`/v1/bills/${id}`, { method: 'DELETE' })); reload(); } catch (x) { setMsg(errMsg(x)); } };
  const p = data?.plan;
  return (<><h1>Plan</h1><p className="muted">Bills are served by due date, then priority, against money you can actually spend as USDC today. Pending invoices and Earn deposits are never counted.</p>
    {loading && !data && <Spinner label="Calculating coverage" />}{err && <Banner kind="bad">{err}</Banner>}
    {p && <><div className="card"><h2 style={{ marginTop: 0 }}>{p.headline}</h2>{p.dataKnown && <p className="small muted">Spendable {fiat(data.accessibleFiatMinor, data.currency)} · left after bills {fiat(p.availableAfterBillsMinor, data.currency)}</p>}
      {!p.dataKnown && <Banner kind="warn">Coverage can’t be calculated while market data is unavailable. Unknown is not zero.</Banner>}</div>
      <div className="assets">
        {p.bills.length === 0 && <Empty icon="▦" title="No bills yet" body="Add rent, data, school fees or anything you pay regularly and see which ones your spendable money covers." />}
        {p.bills.map((b: any) => (<article className={`asset ${TONE[b.status] || ''} bill`} key={b.id}>
          <div className="a-top"><span className="avatar h0" aria-hidden>{String(b.title).slice(0, 1).toUpperCase()}</span><div className="a-id"><strong>{b.title}</strong><span className="small muted">Due {b.dueDate}</span></div>
            <div className="a-bal"><span className="small muted">Amount</span><b>{fiat(b.amountMinor, data.currency)}</b></div><span className={`badge withdot ${TONE[b.status]}`}>{LABEL[b.status]}</span></div>
          {b.explanation && <p className="bill-note">{b.explanation}</p>}
          <div className="row actions" style={{ marginTop: '.7rem' }}>{b.status !== 'paid' && <button className="btn sm" onClick={() => act(b.id, 'paid')}>Mark paid</button>}<button className="btn sm secondary" onClick={() => act(b.id, 'del')} aria-label={`Remove ${b.title}`}>Remove</button></div>
        </article>))}</div></>}
    <form className="card" onSubmit={add} noValidate><h2 style={{ marginTop: 0 }}>Add a bill</h2>
      <div className="grid g2"><div><label htmlFor="bt">Title</label><input id="bt" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={80} /></div>
        <div><label htmlFor="ba">Amount</label><input id="ba" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} placeholder="150000.00" /></div>
        <div><label htmlFor="bc">Currency</label><select id="bc" value={f.currency} onChange={e => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select></div>
        <div><label htmlFor="bd">Due date</label><input id="bd" type="date" value={f.dueDate} onChange={e => setF({ ...f, dueDate: e.target.value })} /></div>
        <div><label htmlFor="bp">Priority (1 = highest)</label><select id="bp" value={f.priority} onChange={e => setF({ ...f, priority: +e.target.value })}>{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select></div>
        <div><label htmlFor="br">Repeats</label><select id="br" value={f.recurrence} onChange={e => setF({ ...f, recurrence: e.target.value })}>{['none', 'weekly', 'monthly', 'yearly'].map(n => <option key={n}>{n}</option>)}</select></div></div>
      {msg && <Banner kind="bad">{msg}</Banner>}<div className="row actions" style={{ marginTop: '.7rem' }}><button className="btn" type="submit">Add bill</button></div>
      <p className="hint">Plans are planning records. They never lock or restrict your funds.</p></form>
    {p && p.bills.filter((b: any) => b.status !== 'paid').length > 0 && (<section className="next30" aria-label="Next 30 days"><h3>Next 30 days</h3>
      <ol>{p.bills.filter((b: any) => b.status !== 'paid').sort((a: any, b: any) => a.dueDate.localeCompare(b.dueDate)).slice(0, 6).map((b: any) => (<li key={b.id} className={TONE[b.status] || ''}><span className="n30-d">{new Date(b.dueDate + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span><span className="n30-t">{b.title}</span><b>{fiat(b.amountMinor, data.currency)}</b>{BigInt(b.shortfallMinor) > 0n ? <em>{fiat(b.shortfallMinor, data.currency)} short</em> : <em className="ok">covered</em>}</li>))}</ol>
      {data.plan.incompleteNote && <p className="small muted">{data.plan.incompleteNote}</p>}</section>)}
    <NextUp kicker="Soon" tone="soon" title="Savings goals and gap alerts" body="Set a target, get warned before a bill is at risk. Not available yet." />
    <p className="cg">Currency conversion by CoinGecko.</p></>);
}
export default function Plan() { return <SignInGate why="Plan stores your bills privately and compares them to your accessible balance."><Inner /></SignInGate>; }
