'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { baseToDisplay, microUsdToDisplay, parseUnits } from '@/lib/format';
import { PlanImpact } from '@/components/PlanImpact';
import { TokenIcon, Banner, NextUp, SignInGate, Spinner, useLoad } from '@/components/ui';

/** Amount-first: which of MY assets could fund this payment, honestly ranked by what Jupiter would actually deliver. */
function Inner() {
  const { address, currency } = useSession(); const r = useRouter();
  const [amt, setAmt] = useState(''); const [link, setLink] = useState('');
  const { data, err, loading } = useLoad<any>(() => api(`/v1/wallet/${address}?currency=${currency}`), [address, currency]);
  const need = parseUnits(amt, 6); const needMicro = need ?? 0n;
  const rows = (data?.holdings ?? []).map((h: any) => {
    const q = h.quotedMicroUsd === null ? null : BigInt(h.quotedMicroUsd); const ref = h.referenceMicroUsd === null ? null : BigInt(h.referenceMicroUsd);
    let cls: [string, string];
    if (!need) cls = ['', 'n/a']; else if (h.symbol === 'USDC' || h.status === 'direct_usdc' || h.status === 'direct') cls = BigInt(h.balanceBase) >= need ? ['ok', 'Pay directly'] : ['bad', 'Not enough'];
    else if (h.status === 'earn_position') cls = ['', 'In Earn, not spendable'];
    else if (q === null) cls = ref !== null && ref >= needMicro ? ['warn', 'Market price only, not checked for conversion'] : ['bad', 'Not enough'];
    else cls = q >= needMicro ? ['ok', 'Can fund (indicative)'] : ['bad', 'Not enough after slippage'];
    return { h, cls };
  }).filter((x: any) => need === null || x.cls[0] !== 'bad' || true);
  const fundable = rows.filter((x: any) => x.cls[0] === 'ok').length;
  const ID = /([A-Za-z0-9_-]{8,64})\/?$/;
  return (<><h1>Can I afford it?</h1><p className="muted">Start with the amount. TALLY shows which of your assets can actually cover it, using live conversion quotes, not just market prices.</p>
    <div className="card"><label htmlFor="amt">Amount to pay (USDC)</label><input id="amt" inputMode="decimal" value={amt} onChange={e => setAmt(e.target.value)} placeholder="25.00" aria-describedby="amt-h" />
      <div id="amt-h" className="hint">Recipients receive exactly this much USDC. Indicative only, the exact route and cost are quoted and simulated at checkout.</div>
      {amt && need === null && <div className="hint" role="alert" style={{ color: 'var(--bad)' }}>Enter a number with up to 6 decimals.</div>}</div>
    {need !== null && need > 0n && <PlanImpact usdcBase={need.toString()} />}
    {loading && !data && <Spinner label="Checking your assets" />}{err && <Banner kind="bad">{err}</Banner>}
    {data && need !== null && need > 0n && <>
      <Banner kind={fundable ? 'ok' : 'warn'}>{fundable ? `${fundable} of your assets can cover ${amt} USDC.` : `None of your quoted assets clearly cover ${amt} USDC right now.`}</Banner>
      <div className="assets">{rows.map(({ h, cls }: any) => { const q = h.quotedMicroUsd === null ? null : Number(h.quotedMicroUsd); const pct = q === null || !needMicro ? 0 : Math.max(2, Math.min(100, Math.round((q / Number(needMicro)) * 100)));
        return (<article className={`asset ${cls[0]}`} key={h.mint}>
          <div className="a-top"><TokenIcon symbol={h.symbol} imageUrl={h.imageUrl} /><div className="a-id"><strong>{h.symbol}</strong><span className="small muted">{cls[0] === 'ok' ? 'Can cover this payment' : cls[0] === 'warn' ? 'Not confirmed by a live quote' : 'Cannot cover this payment'}</span></div>
            <div className="a-bal"><span className="small muted">Balance</span><b>{baseToDisplay(h.balanceBase, h.decimals)}</b></div><span className={`badge withdot ${cls[0]}`}>{cls[1]}</span></div>
          <div className="a-vals"><div><span className="small muted">Accessible</span><b>{h.quotedMicroUsd === null ? 'n/a' : microUsdToDisplay(h.quotedMicroUsd)}</b></div><div><span className="small muted">Needed</span><b>{amt || '0'} USDC</b></div>
            <div className="a-meter"><div className="track"><i style={{ width: `${pct}%` }} className={pct >= 100 ? 'full' : pct >= 60 ? 'mid' : 'low'} /></div><span className="small muted">{q === null ? 'No live quote' : `Covers ${pct}% of the amount`}</span></div></div>
        </article>); })}</div></>}
    <section className="safety" aria-label="What you sign"><h3>What you sign, every time</h3><ul>
      <li><b>Exact USDC out</b><small>The recipient gets the amount asked for, enforced on-chain.</small></li>
      <li><b>A capped cost</b><small>You see the most you can pay, the route and the fee first.</small></li>
      <li><b>Your wallet decides</b><small>Nothing moves until you approve it in your own wallet.</small></li></ul></section>
    <NextUp tone="mint" kicker="After you pay" title="Watch it settle" body="Every payment is checked against mainnet before it counts as paid." href="/activity" cta="Open Activity" />
    <div className="card"><h2 style={{ marginTop: 0 }}>Have a payment request?</h2><p className="muted small">Paste a TALLY payment link to review and pay it.</p>
      <form onSubmit={e => { e.preventDefault(); const m = link.trim().match(ID); if (m) r.push(`/pay/${m[1]}`); }}><label htmlFor="lnk">Payment link</label><input id="lnk" value={link} onChange={e => setLink(e.target.value)} placeholder="https://…/pay/…" /><div className="row actions" style={{ marginTop: '.6rem' }}><button className="btn" type="submit" disabled={!link.trim()}>Open request</button></div></form></div></>);
}
export default function PayHome() { return <SignInGate why="To check what you can afford, TALLY needs your wallet’s holdings."><Inner /></SignInGate>; }
