'use client';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { fiat, microUsdToDisplay, ago } from '@/lib/format';
import { Banner, Confidence, SignInGate, Spinner, useLoad } from '@/components/ui';

function Inner() {
  const s = useSession(); const { data, err, loading, reload } = useLoad<any>(() => s.call(`/v1/home?currency=${s.currency}`), [s.currency, s.address]);
  const v = data?.views?.[0];
  return (<><h1>Home</h1>{loading && !data && <Spinner label="Checking your money" />}{err && <Banner kind="bad">{err}</Banner>}
    {data && (<>
      <div className="card stat inverse"><div className="muted small">Spendable as USDC today</div><div className="big">{fiat(data.accessibleFiatMinor, s.currency)}</div>
        {v && <p className="small muted">Market reference {fiat(v.summary.referenceTotalFiatMinor, s.currency)} · {v.provenance.slice(0, 3).map((p: any, i: number) => <Confidence key={i} c={p.confidence} label={p.source} at={p.fetchedAt} />)}</p>}</div>
      <div className="card"><h2 style={{ marginTop: 0 }}>Bills</h2><p><strong>{data.plan.headline}</strong></p>{data.plan.bills.length === 0 ? <p className="muted">No bills yet. <Link href="/plan">Add one</Link> to see coverage.</p> : <p className="small muted">{data.plan.bills.filter((b: any) => ['covered','tight'].includes(b.status)).length} of {data.plan.bills.length} covered. <Link href="/plan">Open Plan</Link></p>}</div>
      <div className="grid g2"><div className="card"><h3 style={{ marginTop: 0 }}>Pending income</h3>{data.pendingIncome.length === 0 ? <p className="muted">None. <Link href="/get-paid">Create a payment request</Link>.</p> : <ul className="plain">{data.pendingIncome.map((i: any) => <li key={i.id}><Link href="/get-paid">{i.title}</Link> <span className="badge warn">awaiting payment</span></li>)}</ul>}<p className="hint">Pending requests are never counted as spendable.</p></div>
        <div className="card"><h3 style={{ marginTop: 0 }}>Earn</h3>{data.earnPositions.length === 0 ? <p className="muted">No USDC deposited. <Link href="/earn">See current rate</Link>.</p> : data.earnPositions.map((p: any, i: number) => <p key={i}>Position active · <Link href="/earn">Manage</Link></p>)}<p className="hint">Earn positions are shown separately from spendable money.</p></div></div>
      {data.notifications?.length > 0 && <div className="card"><h3 style={{ marginTop: 0 }}>Notifications</h3><ul className="plain">{data.notifications.map((n: any) => <li key={n.id}><strong>{n.title}</strong> <span className="muted small">{ago(n.created_at)}</span><div className="small">{n.body}</div></li>)}</ul></div>}
      <div className="row actions"><Link className="btn" href="/pay">Can I afford it?</Link><Link className="btn secondary" href="/money">My Money details</Link><button className="btn secondary" onClick={reload}>Refresh</button></div>
      <p className="cg">Market data by CoinGecko.</p></>)}</>);
}
export default function Home() { return <SignInGate why="Home combines your balances, bills, pending income and Earn position."><Inner /></SignInGate>; }
