'use client';
import { useState } from 'react';
import { useSession } from '@/lib/session';
import { CURRENCIES, fiat, parseMinor } from '@/lib/format';
import { Banner, SignInGate, Spinner, errMsg, useLoad } from '@/components/ui';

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
      <div className="card tablewrap"><table><thead><tr><th>Bill</th><th>Due</th><th className="num">Amount</th><th>Status</th><th><span className="sr" style={{ position: 'absolute', left: -999 }}>Actions</span></th></tr></thead><tbody>
        {p.bills.length === 0 && <tr><td colSpan={5} className="muted">No bills yet. Add your first below.</td></tr>}
        {p.bills.map((b: any) => <tr key={b.id}><td><strong>{b.title}</strong><div className="small muted">{b.explanation}</div></td><td>{b.dueDate}</td><td className="num">{fiat(b.amountMinor, data.currency)}</td><td><span className={`badge ${TONE[b.status]}`}>{LABEL[b.status]}</span></td>
          <td><div className="row">{b.status !== 'paid' && <button className="btn sm secondary" onClick={() => act(b.id, 'paid')}>Mark paid</button>}<button className="btn sm secondary" onClick={() => act(b.id, 'del')} aria-label={`Remove ${b.title}`}>Remove</button></div></td></tr>)}</tbody></table></div></>}
    <form className="card" onSubmit={add} noValidate><h2 style={{ marginTop: 0 }}>Add a bill</h2>
      <div className="grid g2"><div><label htmlFor="bt">Title</label><input id="bt" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={80} /></div>
        <div><label htmlFor="ba">Amount</label><input id="ba" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} placeholder="150000.00" /></div>
        <div><label htmlFor="bc">Currency</label><select id="bc" value={f.currency} onChange={e => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select></div>
        <div><label htmlFor="bd">Due date</label><input id="bd" type="date" value={f.dueDate} onChange={e => setF({ ...f, dueDate: e.target.value })} /></div>
        <div><label htmlFor="bp">Priority (1 = highest)</label><select id="bp" value={f.priority} onChange={e => setF({ ...f, priority: +e.target.value })}>{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select></div>
        <div><label htmlFor="br">Repeats</label><select id="br" value={f.recurrence} onChange={e => setF({ ...f, recurrence: e.target.value })}>{['none', 'weekly', 'monthly', 'yearly'].map(n => <option key={n}>{n}</option>)}</select></div></div>
      {msg && <Banner kind="bad">{msg}</Banner>}<div className="row actions" style={{ marginTop: '.7rem' }}><button className="btn" type="submit">Add bill</button></div>
      <p className="hint">Plans are planning records. They never lock or restrict your funds.</p></form>
    <p className="cg">Currency conversion by CoinGecko.</p></>);
}
export default function Plan() { return <SignInGate why="Plan stores your bills privately and compares them to your accessible balance."><Inner /></SignInGate>; }
