'use client';
import { useState } from 'react';
import { useSession } from '@/lib/session';
import { CURRENCIES, fiat, parseMinor, parseUnits, baseToDisplay } from '@/lib/format';
import { Empty, Banner, NextUp, SignInGate, Spinner, TokenIcon, errMsg, useLoad } from '@/components/ui';

const TONE: Record<string, string> = { covered: 'ok', tight: 'warn', at_risk: 'bad', unknown: '', paid: '' };
const LABEL: Record<string, string> = { covered: 'Covered', tight: 'Tight', at_risk: 'At risk', unknown: 'Unknown', paid: 'Paid' };


/** Create, edit and remove token earmarks for one bill. Non-binding planning records: they never lock funds. */
function Earmarks({ bill, holdings, onSaved }: { bill: any; holdings: any[]; onSaved: () => void }) {
  const s = useSession(); const [open, setOpen] = useState(false); const [rows, setRows] = useState<{ mint: string; amount: string }[]>([]); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const by = (m: string) => holdings.find(h => h.mint === m);
  async function show() { setOpen(true); setMsg(null); try { const r = await s.call(`/v1/bills/${bill.id}/allocations`); setRows((r.items as any[]).map(i => { const h = by(i.mint); return { mint: i.mint, amount: h ? baseToDisplay(i.amount_base, h.decimals, h.decimals) : i.amount_base }; })); } catch (e) { setMsg(errMsg(e)); } }
  async function save(clear = false) {
    setBusy(true); setMsg(null); const items: { mint: string; amountBase: string }[] = [];
    if (!clear) { const seen = new Set<string>();
      for (const r of rows) { const h = by(r.mint); if (!h) { setMsg('Choose an asset for every row.'); setBusy(false); return; } if (seen.has(r.mint)) { setMsg(`${h.symbol} appears twice; combine it into one row.`); setBusy(false); return; } seen.add(r.mint);
        const base = parseUnits(r.amount, h.decimals); if (base === null || base <= 0n) { setMsg(`Enter a positive amount of ${h.symbol}.`); setBusy(false); return; }
        if (base > BigInt(h.balanceBase)) { setMsg(`You hold less ${h.symbol} than that.`); setBusy(false); return; } items.push({ mint: r.mint, amountBase: base.toString() }); } }
    try { await s.call(`/v1/bills/${bill.id}/allocations`, { method: 'PUT', body: { items } }); setOpen(false); onSaved(); } catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  }
  if (!open) return <button className="btn sm secondary" onClick={show}>{BigInt(bill.earmarkedMinor ?? '0') > 0n ? 'Edit earmarks' : 'Earmark tokens'}</button>;
  return (<div className="earmarks" style={{ flexBasis: '100%', marginTop: '.5rem' }}>
    <p className="small muted">Set aside specific tokens for this bill. Only value that can actually be sold to USDC counts, each token counts once across all bills, and nothing is locked.</p>
    {rows.map((r, i) => (<div className="row" key={i} style={{ gap: '.4rem', marginBottom: '.4rem', alignItems: 'center' }}>
      {by(r.mint) && <TokenIcon symbol={by(r.mint).symbol} imageUrl={by(r.mint).imageUrl} size={30} />}
      <select aria-label="Asset" value={r.mint} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, mint: e.target.value } : x)))}><option value="">Asset…</option>{holdings.map(h => <option key={h.mint} value={h.mint}>{h.symbol} (hold {baseToDisplay(h.balanceBase, h.decimals, 4)})</option>)}</select>
      <input aria-label="Amount" inputMode="decimal" value={r.amount} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} placeholder="0.0" />
      <button className="btn sm secondary" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove row">✕</button></div>))}
    {rows.length < 8 && <button className="btn sm secondary" onClick={() => setRows([...rows, { mint: '', amount: '' }])}>Add token</button>}
    {msg && <Banner kind="bad">{msg}</Banner>}
    <div className="row actions" style={{ marginTop: '.5rem' }}><button className="btn sm" onClick={() => save()} disabled={busy}>Save earmarks</button><button className="btn sm secondary" onClick={() => save(true)} disabled={busy}>Clear all</button><button className="btn sm secondary" onClick={() => setOpen(false)}>Cancel</button></div></div>);
}

function Inner() {
  const s = useSession(); const { data, err, loading, reload } = useLoad<any>(() => s.call(`/v1/plan/coverage?currency=${s.currency}`), [s.currency, s.address]);
  const [f, setF] = useState({ title: '', amount: '', currency: s.currency, dueDate: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10), priority: 3, recurrence: 'none' }); const [msg, setMsg] = useState<string | null>(null);
  async function add(e: React.FormEvent) { e.preventDefault(); setMsg(null); const minor = parseMinor(f.amount);
    if (!f.title.trim() || minor === null || minor <= 0n) { setMsg('Enter a title and a positive amount.'); return; }
    try { await s.call('/v1/bills', { method: 'POST', body: { title: f.title.trim(), amountMinor: minor.toString(), currency: f.currency, dueDate: f.dueDate, priority: f.priority, recurrence: f.recurrence } }); setF({ ...f, title: '', amount: '' }); reload(); } catch (x) { setMsg(errMsg(x)); } }
  const act = async (id: string, kind: 'paid' | 'del', due?: string) => { try { await (kind === 'paid' ? s.call(`/v1/bills/${id}/paid`, { method: 'POST', body: { expectedDueDate: due } }) : s.call(`/v1/bills/${id}`, { method: 'DELETE' })); reload(); } catch (x) { setMsg(errMsg(x)); } };
  const p = data?.plan;
  const holdings: any[] = Object.values(((data?.views ?? []) as any[]).flatMap(v => v.holdings as any[]).reduce((m: Record<string, any>, h: any) => { m[h.mint] = m[h.mint] ? { ...m[h.mint], balanceBase: (BigInt(m[h.mint].balanceBase) + BigInt(h.balanceBase)).toString() } : { mint: h.mint, symbol: h.symbol, imageUrl: h.imageUrl ?? null, decimals: h.decimals, balanceBase: h.balanceBase }; return m; }, {}));
  return (<><h1>Plan</h1><p className="muted">Bills are served by due date, then priority, against money you can actually spend as USDC today. Pending invoices and Earn deposits are never counted.</p>
    {loading && !data && <Spinner label="Calculating coverage" />}{err && <Banner kind="bad">{err}</Banner>}
    {p && <><div className="card"><h2 style={{ marginTop: 0 }}>{p.headline}</h2>{p.dataKnown && <p className="small muted">Estimated spendable {fiat(data.accessibleFiatMinor, data.currency)} (each asset quoted on its own; not a guaranteed combined amount) · left after bills {fiat(p.availableAfterBillsMinor, data.currency)}</p>}
      {!p.dataKnown && <Banner kind="warn">Coverage can’t be calculated while market data is unavailable. Unknown is not zero.</Banner>}</div>
      <div className="assets">
        {p.bills.length === 0 && <Empty icon="▦" title="No bills yet" body="Add rent, data, school fees or anything you pay regularly and see which ones your spendable money covers." />}
        {p.bills.map((b: any) => (<article className={`asset ${TONE[b.status] || ''} bill`} key={b.id}>
          <div className="a-top"><span className="avatar h0" aria-hidden>{String(b.title).slice(0, 1).toUpperCase()}</span><div className="a-id"><strong>{b.title}</strong><span className="small muted">Due {b.dueDate}</span></div>
            <div className="a-bal"><span className="small muted">Amount</span><b>{fiat(b.amountMinor, data.currency)}</b></div><span className={`badge withdot ${TONE[b.status]}`}>{LABEL[b.status]}</span></div>
          {b.explanation && <p className="bill-note">{b.explanation}</p>}
          <div className="row actions" style={{ marginTop: '.7rem' }}>{b.status !== 'paid' && <button className="btn sm" onClick={() => act(b.id, 'paid', b.dueDate)}>Mark paid</button>}{b.status !== 'paid' && <Earmarks bill={b} holdings={holdings} onSaved={reload} />}<button className="btn sm secondary" onClick={() => act(b.id, 'del')} aria-label={`Remove ${b.title}`}>Remove</button></div>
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
    {data?.timeline30?.length > 0 && (<section className="next30" aria-label="Next 30 days"><h3>Next 30 days</h3>
      <p className="small muted">Every due date in the next 30 days, including each repeat of weekly and monthly bills{data.upcoming30Minor ? <> · {fiat(data.upcoming30Minor, data.currency)} in total</> : null}. Overdue bills are listed first.</p>
      <ol>{data.timeline30.map((t: any, i: number) => (<li key={`${t.billId}-${t.date}-${i}`} className={t.overdue ? 'bad' : TONE[t.status] || ''}><span className="n30-d">{t.overdue ? 'Overdue' : new Date(t.date + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span><span className="n30-t">{t.title}</span><b>{fiat(t.amountMinor, data.currency)}</b>{t.status === 'unknown' ? <em>coverage unknown</em> : t.status === 'at_risk' ? <em>at risk</em> : t.status === 'tight' ? <em>tight</em> : <em className="ok">covered</em>}</li>))}</ol>
      {data.plan.incompleteNote && <p className="small muted">{data.plan.incompleteNote}</p>}</section>)}
    <NextUp kicker="Soon" tone="soon" title="Savings goals and gap alerts" body="Set a target, get warned before a bill is at risk. Not available yet." />
    <p className="cg">Currency conversion by CoinGecko.</p></>);
}
export default function Plan() { return <SignInGate why="Plan stores your bills privately and compares them to your accessible balance."><Inner /></SignInGate>; }
