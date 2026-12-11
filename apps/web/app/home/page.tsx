'use client';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { fiat, microUsdToDisplay, ago } from '@/lib/format';
import { Banner, NextUp, SignInGate, Sources, Spinner, useLoad } from '@/components/ui';

function Inner() {
  const s = useSession(); const { data, err, loading, reload } = useLoad<any>(() => s.call(`/v1/home?currency=${s.currency}`), [s.currency, s.address]);
  const v = data?.views?.[0];
  return (<><h1>Home</h1>{loading && !data && <Spinner label="Checking your money" />}{err && <Banner kind="bad">{err}</Banner>}
    {data && (<>
      <div className="card stat inverse"><div className="muted small">Estimated spendable as USDC today</div><div className="big">{fiat(data.accessibleFiatMinor, s.currency)}</div>
        {v && <p className="small muted">Market reference {fiat(v.summary.referenceTotalFiatMinor, s.currency)}</p>}{v && <Sources dark items={v.provenance} />}</div>
      <div className="quick">
        <Link className="q" href="/pay"><span className="qi">→</span><b>Pay</b><small>Can I afford it?</small></Link>
        <Link className="q" href="/get-paid"><span className="qi">↓</span><b>Get Paid</b><small>New request</small></Link>
        <Link className="q" href="/earn"><span className="qi">↗</span><b>Earn</b><small>Put USDC to work</small></Link>
        <Link className="q" href="/money"><span className="qi">◎</span><b>My Money</b><small>See the gap</small></Link>
      </div>
      <div className="grid g3 tiles">
        <Link href="/plan" className="tile-card"><span className="tc-k">Bills</span><b>{data.plan.headline}</b>{data.plan.bills.length === 0 ? <small>No bills yet. Add one to see coverage.</small> : <small>{data.plan.bills.filter((b: any) => ['covered','tight'].includes(b.status)).length} of {data.plan.bills.length} covered</small>}<span className="tc-go">Open Plan →</span></Link>
        <div className="tile-card"><span className="tc-k">Pending income</span>{data.pendingIncome.length === 0 ? <><b>None</b><small>Create a payment request to get paid.</small></> : <ul className="plain">{data.pendingIncome.map((i: any) => <li key={i.id}><Link href="/get-paid">{i.title}</Link> <span className="badge warn">awaiting payment</span></li>)}</ul>}<small className="hint">Never counted as spendable.</small></div>
        <Link href="/earn" className="tile-card"><span className="tc-k">Earn</span>{data.earnPositions.length === 0 ? <><b>No USDC deposited</b><small>See the current rate.</small></> : <b>Position active</b>}<small className="hint">Shown separately from spendable money.</small><span className="tc-go">Manage →</span></Link>
      </div>
      {data.notifications?.length > 0 && <div className="card"><h3 style={{ marginTop: 0 }}>Notifications</h3><ul className="plain">{data.notifications.map((n: any) => <li key={n.id}><strong>{n.title}</strong> {n.resolved_at && <span className="badge ok">Resolved</span>} <span className="muted small">{ago(n.created_at)}</span><div className="small">{n.body}</div></li>)}</ul></div>}
      {(() => { const risk = data.plan.bills.find((b: any) => b.status === 'at_risk'); const tight = data.plan.bills.find((b: any) => b.status === 'tight');
        if (risk) return <NextUp tone="amber" title={`${risk.title} is ${fiat(risk.shortfallMinor, s.currency)} short`} body="See what is covered, what is not, and what you could set aside." href="/plan" cta="Open Plan" />;
        if (tight) return <NextUp tone="amber" title={`${tight.title} is covered, with little buffer`} body="A price move could tip it. Check the plan." href="/plan" cta="Open Plan" />;
        if (data.plan.bills.length === 0) return <NextUp title="Add your first bill" body="Plan checks it against what you can really spend, not the market number." href="/plan" cta="Add a bill" />;
        if (data.pendingIncome.length > 0) return <NextUp tone="mint" title={`${data.pendingIncome.length} request${data.pendingIncome.length > 1 ? 's' : ''} waiting to be paid`} body="Share the link or QR again, or check what has landed." href="/get-paid" cta="Open Get Paid" />;
        return <NextUp tone="mint" title="Everything is covered" body="Idle USDC can earn a variable rate. Not insured, and always shown separately." href="/earn" cta="See Earn" />; })()}
      <div className="row actions"><button className="btn secondary" onClick={reload}>Refresh</button></div></>)}</>);
}
export default function Home() { return <SignInGate why="Home combines your balances, bills, pending income and Earn position."><Inner /></SignInGate>; }
