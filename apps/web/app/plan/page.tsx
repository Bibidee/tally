'use client';
import { useState } from 'react';
import { useSession } from '@/lib/session';
import { CURRENCIES, fiat, parseMinor, parseUnits, baseToDisplay } from '@/lib/format';
import { Empty, Banner, SignInGate, Spinner, TokenIcon, errMsg, useLoad } from '@/components/ui';

const TONE: Record<string, string> = { covered: 'ok', tight: 'warn', at_risk: 'bad', unknown: '', paid: '' };
const LABEL: Record<string, string> = { covered: 'Covered', tight: 'Tight', at_risk: 'At risk', unknown: 'Unknown', paid: 'Paid' };


/** Create, edit and remove token earmarks for one bill or goal. Non-binding planning records: they never lock funds. */
function Earmarks({ bill, holdings, onSaved, base = 'bills', noun = 'bill' }: { bill: any; holdings: any[]; onSaved: () => void; base?: 'bills' | 'goals'; noun?: string }) {
  const s = useSession(); const [open, setOpen] = useState(false); const [rows, setRows] = useState<{ mint: string; amount: string }[]>([]); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const by = (m: string) => holdings.find(h => h.mint === m);
  async function show() { setOpen(true); setMsg(null); try { const r = await s.call(`/v1/${base}/${bill.id}/allocations`); setRows((r.items as any[]).map(i => { const h = by(i.mint); return { mint: i.mint, amount: h ? baseToDisplay(i.amount_base, h.decimals, h.decimals) : i.amount_base }; })); } catch (e) { setMsg(errMsg(e)); } }
  async function save(clear = false) {
    setBusy(true); setMsg(null); const items: { mint: string; amountBase: string }[] = [];
    if (!clear) { const seen = new Set<string>();
      for (const r of rows) { const h = by(r.mint); if (!h) { setMsg('Choose an asset for every row.'); setBusy(false); return; } if (seen.has(r.mint)) { setMsg(`${h.symbol} appears twice; combine it into one row.`); setBusy(false); return; } seen.add(r.mint);
        const base = parseUnits(r.amount, h.decimals); if (base === null || base <= 0n) { setMsg(`Enter a positive amount of ${h.symbol}.`); setBusy(false); return; }
        if (base > BigInt(h.balanceBase)) { setMsg(`You hold less ${h.symbol} than that.`); setBusy(false); return; } items.push({ mint: r.mint, amountBase: base.toString() }); } }
    try { await s.call(`/v1/${base}/${bill.id}/allocations`, { method: 'PUT', body: { items } }); setOpen(false); onSaved(); } catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  }
  if (!open) return <button className="btn sm secondary" onClick={show}>{BigInt(bill.earmarkedMinor ?? '0') > 0n || bill.earmarkNotCounted?.length ? 'Edit earmarks' : 'Earmark tokens'}</button>;
  return (<div className="earmarks" style={{ flexBasis: '100%', marginTop: '.5rem' }}>
    <p className="small muted">{`Set aside specific tokens for this ${noun}. Only value that can actually be sold to USDC counts, each token counts once across all bills and goals (bills first), and nothing is locked.`}</p>
    {rows.map((r, i) => (<div className="row" key={i} style={{ gap: '.4rem', marginBottom: '.4rem', alignItems: 'center' }}>
      {by(r.mint) && <TokenIcon symbol={by(r.mint).symbol} imageUrl={by(r.mint).imageUrl} size={30} />}
      <select aria-label="Asset" value={r.mint} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, mint: e.target.value } : x)))}><option value="">Asset…</option>{holdings.map(h => <option key={h.mint} value={h.mint}>{h.symbol} (hold {baseToDisplay(h.balanceBase, h.decimals, 4)})</option>)}</select>
      <input aria-label="Amount" inputMode="decimal" value={r.amount} onChange={e => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} placeholder="0.0" />
      <button className="btn sm secondary" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove row">✕</button></div>))}
    {rows.length < 8 && <button className="btn sm secondary" onClick={() => setRows([...rows, { mint: '', amount: '' }])}>Add token</button>}
    {msg && <Banner kind="bad">{msg}</Banner>}
    <div className="row actions" style={{ marginTop: '.5rem' }}><button className="btn sm" onClick={() => save()} disabled={busy}>Save earmarks</button><button className="btn sm secondary" onClick={() => save(true)} disabled={busy}>Clear all</button><button className="btn sm secondary" onClick={() => setOpen(false)}>Cancel</button></div></div>);
}

const GTONE: Record<string, string> = { funded: 'ok', partial: 'warn', unfunded: 'bad', unknown: '' };
const GLABEL: Record<string, string> = { funded: 'Funded', partial: 'Partly funded', unfunded: 'Not funded yet', unknown: 'Unknown' };
const SEV: Record<string, 'info' | 'warn' | 'bad'> = { info: 'info', warning: 'warn', critical: 'bad' };
const when = (d: number) => (d < 0 ? `${-d} day${d === -1 ? '' : 's'} overdue` : d === 0 ? 'due today' : `${d} day${d === 1 ? '' : 's'} left`);

/** Gap alerts: open ones first, recently resolved ones quietly below. In-app only; nothing here moves or restricts money. */
function Alerts({ alerts }: { alerts: any[] }) {
  const open = alerts.filter(a => a.state === 'open'); const done = alerts.filter(a => a.state === 'resolved');
  if (!open.length && !done.length) return null;
  return (<section className="card alerts" aria-label="Gap alerts"><h2 style={{ marginTop: 0 }}>Gap alerts</h2>
    {open.length === 0 && <p className="small muted">Nothing needs attention. Earlier alerts have recovered.</p>}
    {open.map(a => <Banner key={a.id} kind={SEV[a.severity] ?? 'warn'}><strong>{a.title}</strong><div className="small">{a.body}</div></Banner>)}
    {done.length > 0 && <details style={{ marginTop: '.6rem' }}><summary className="small muted">Recovered recently ({done.length})</summary><ul className="plain">{done.map(a => <li key={a.id} className="small"><span className="badge ok">Resolved</span> {a.title}</li>)}</ul></details>}
    <p className="hint">Alerts are warnings only. They never lock your money or stop you spending it, and unknown market data is never treated as a shortfall.</p></section>);
}

function GoalCard({ g, data, holdings, reload }: { g: any; data: any; holdings: any[]; reload: () => void }) {
  const s = useSession(); const [edit, setEdit] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const [f, setF] = useState({ name: g.name, target: (Number(g.targetMinor ?? 0) / 100).toFixed(2), deadline: g.deadline, priority: g.priority });
  const act = async (path: string, method = 'POST') => { try { await s.call(path, { method }); reload(); } catch (e) { setMsg(errMsg(e)); } };
  async function save() { const minor = parseMinor(f.target); if (!f.name.trim() || minor === null || minor <= 0n) { setMsg('Enter a name and a positive target.'); return; }
    try { await s.call(`/v1/goals/${g.id}`, { method: 'PATCH', body: { name: f.name.trim(), targetMinor: minor.toString(), currency: g.sourceCurrency ?? s.currency, deadline: f.deadline, priority: f.priority } }); setEdit(false); setMsg(null); reload(); } catch (e) { setMsg(errMsg(e)); } }
  const pct = g.progressBps === null ? 0 : Math.max(g.progressBps > 0 ? 2 : 0, Math.round(g.progressBps / 100));
  return (<article className={`asset ${GTONE[g.status] || ''} bill goal`}>
    <div className="a-top"><span className="avatar h0" aria-hidden>{String(g.name).slice(0, 1).toUpperCase()}</span><div className="a-id"><strong>{g.name}</strong><span className="small muted">By {g.deadline} · {when(g.daysLeft)}</span></div>
      <div className="a-bal"><span className="small muted">Target</span><b>{g.targetMinor === null ? 'n/a' : fiat(g.targetMinor, data.currency)}</b></div><span className={`badge withdot ${GTONE[g.status]}`}>{GLABEL[g.status]}</span></div>
    <div className="a-meter" title={g.progressBps === null ? 'Progress unknown' : `${pct}% covered`}><div className="track"><i style={{ width: `${pct}%` }} className={pct >= 100 ? 'full' : pct >= 40 ? 'mid' : 'low'} /></div>
      <span className="small muted">{g.progressBps === null ? 'Progress unknown until market data returns' : `${fiat(g.allocatedMinor, data.currency)} of ${fiat(g.targetMinor, data.currency)} covered · ${fiat(g.remainingMinor, data.currency)} to go`}</span></div>
    <p className="bill-note">{g.explanation}{g.earmarkedMinor !== '0' && g.earmarkedMinor !== undefined && <> Earmarked tokens count {fiat(g.earmarkedMinor, data.currency)} of it.</>}</p>
    {g.earmarkNotCounted?.length > 0 && <p className="bill-note">Earmarked but not counted: {g.earmarkNotCounted.map((x: any) => `${x.symbol ?? 'a token'} (${x.reason.toLowerCase()})`).join(', ')}.</p>}
    {g.earmarkConflict && <p className="bill-note">You earmarked more of a token than you hold across your bills and goals. Bills are served first, so this goal gets what is left.</p>}
    {msg && <Banner kind="bad">{msg}</Banner>}
    {edit && <div className="grid g2" style={{ marginTop: '.6rem' }}>
      <div><label htmlFor={`gn-${g.id}`}>Name</label><input id={`gn-${g.id}`} value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></div>
      <div><label htmlFor={`gt-${g.id}`}>Target ({String(g.sourceCurrency ?? '').toUpperCase()})</label><input id={`gt-${g.id}`} inputMode="decimal" value={f.target} onChange={e => setF({ ...f, target: e.target.value })} /></div>
      <div><label htmlFor={`gd-${g.id}`}>Deadline</label><input id={`gd-${g.id}`} type="date" value={f.deadline} onChange={e => setF({ ...f, deadline: e.target.value })} /></div>
      <div><label htmlFor={`gp-${g.id}`}>Priority (1 = highest)</label><select id={`gp-${g.id}`} value={f.priority} onChange={e => setF({ ...f, priority: +e.target.value })}>{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select></div>
      <div className="row actions"><button className="btn sm" onClick={save}>Save</button><button className="btn sm secondary" onClick={() => setEdit(false)}>Cancel</button></div></div>}
    <div className="row actions" style={{ marginTop: '.7rem' }}>
      <button className="btn sm" onClick={() => act(`/v1/goals/${g.id}/complete`)}>Mark complete</button>
      <button className="btn sm secondary" onClick={() => setEdit(!edit)}>Edit</button>
      <button className="btn sm secondary" onClick={() => act(`/v1/goals/${g.id}`, 'DELETE')}>Archive</button>
      <Earmarks bill={g} holdings={holdings} onSaved={reload} base="goals" noun="goal" /></div>
  </article>);
}

function Goals({ data, holdings, reload }: { data: any; holdings: any[]; reload: () => void }) {
  const s = useSession(); const [msg, setMsg] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', target: '', currency: s.currency, deadline: new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10), priority: 3 });
  async function add(e: React.FormEvent) { e.preventDefault(); setMsg(null); const minor = parseMinor(f.target);
    if (!f.name.trim() || minor === null || minor <= 0n) { setMsg('Enter a name and a positive target.'); return; }
    try { await s.call('/v1/goals', { method: 'POST', body: { name: f.name.trim(), targetMinor: minor.toString(), currency: f.currency, deadline: f.deadline, priority: f.priority } }); setF({ ...f, name: '', target: '' }); reload(); } catch (x) { setMsg(errMsg(x)); } }
  const items: any[] = data?.goals?.items ?? [];
  return (<section aria-label="Savings goals"><h2>Savings goals</h2>
    <p className="muted">Goals are funded after your upcoming bills, from the same spendable money, so nothing is counted twice. Earn deposits, pending income and unassessed assets never count. Goals are planning records: they never lock money or ask you to sign.</p>
    {data?.goals && !data.goals.dataKnown && items.length > 0 && <Banner kind="warn">Progress can’t be calculated while market data is unavailable. Unknown is not zero.</Banner>}
    {data?.conflicts?.length > 0 && <Banner kind="warn">{data.conflicts.length === 1 ? 'One token is' : `${data.conflicts.length} tokens are`} earmarked for more than you hold. Bills are served first, then goals by priority.</Banner>}
    <div className="assets">
      {items.length === 0 && <Empty icon="🎯" title="No savings goals yet" body="Name something you are saving for, set a target and a deadline, and see how much of it your spendable money covers after your bills." />}
      {items.map(g => <GoalCard key={g.id} g={g} data={data} holdings={holdings} reload={reload} />)}</div>
    <form className="card" onSubmit={add} noValidate><h3 style={{ marginTop: 0 }}>Add a savings goal</h3>
      <div className="grid g2"><div><label htmlFor="gname">Name</label><input id="gname" value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} /></div>
        <div><label htmlFor="gtarget">Target amount</label><input id="gtarget" inputMode="decimal" value={f.target} onChange={e => setF({ ...f, target: e.target.value })} placeholder="500.00" /></div>
        <div><label htmlFor="gcur">Currency</label><select id="gcur" value={f.currency} onChange={e => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select></div>
        <div><label htmlFor="gdead">Deadline</label><input id="gdead" type="date" value={f.deadline} onChange={e => setF({ ...f, deadline: e.target.value })} /></div>
        <div><label htmlFor="gprio">Priority (1 = highest)</label><select id="gprio" value={f.priority} onChange={e => setF({ ...f, priority: +e.target.value })}>{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select></div></div>
      {msg && <Banner kind="bad">{msg}</Banner>}<div className="row actions" style={{ marginTop: '.7rem' }}><button className="btn" type="submit">Add goal</button></div>
      <p className="hint">Goals never lock or restrict your funds. You can spend any of it at any time.</p></form></section>);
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
    {data?.alerts && <Alerts alerts={data.alerts} />}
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
    {data && <Goals data={data} holdings={holdings} reload={reload} />}
    <p className="cg">Currency conversion by CoinGecko.</p></>);
}
export default function Plan() { return <SignInGate why="Plan stores your bills privately and compares them to your accessible balance."><Inner /></SignInGate>; }
