'use client';
import { useState } from 'react';
import { api, markSettled } from '@/lib/api';
import { useSession } from '@/lib/session';
import { baseToDisplay, parseUnits } from '@/lib/format';
import { Banner, Confidence, NextUp, SignInGate, Spinner, TokenIcon, errMsg, useLoad } from '@/components/ui';

const pct = (bps: number | null) => (bps === null ? 'n/a' : (bps / 100).toFixed(2) + '%');

function Inner() {
  const s = useSession(); const { address } = s;
  const mk = useLoad<any>(() => api('/v1/earn/markets'), []);
  const pos = useLoad<any>(() => api(`/v1/earn/positions?owner=${address}`), [address]);
  const wal = useLoad<any>(() => api(`/v1/wallet/${address}?currency=${s.currency}`), [address, s.currency]);
  const [action, setAction] = useState<'deposit' | 'withdraw'>('deposit'); const [amt, setAmt] = useState(''); const [full, setFull] = useState(false);
  const [intent, setIntent] = useState<any>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState<any>(null);
  const m = mk.data?.markets?.[0]; const p = pos.data?.position; const usdc = wal.data?.holdings?.find((h: any) => h.symbol === 'USDC')?.balanceBase ?? '0';
  const stopped = m && mk.data.flows && !mk.data.flows[action];

  async function review() { setErr(null); setBusy(true); setIntent(null); setDone(null);
    const base = full && action === 'withdraw' ? BigInt(p?.underlyingAssets ?? '0') : parseUnits(amt, 6);
    if (!base || base <= 0n) { setErr('Enter an amount greater than zero.'); setBusy(false); return; }
    try { setIntent(await api('/v1/earn/intents', { method: 'POST', body: { action, owner: address, amountBase: base.toString(), full: full && action === 'withdraw' } })); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } }
  async function sign() { if (!intent) return; setBusy(true); setErr(null);
    try { const r = await s.signAndSubmit(intent.intentId, intent.unsignedTransaction); setIntent(null); const poll = async () => { const t = await api(`/v1/transactions/${r.id}`); setDone(t); if (!['confirmed', 'finalized', 'failed', 'expired', 'exception'].includes(t.state)) setTimeout(poll, 3000); else { if (['confirmed', 'finalized'].includes(t.state)) markSettled(); pos.reload(); } }; poll(); }
    catch (e) { const t = errMsg(e); setErr(/reject|declin|cancel|denied/i.test(t) ? 'Signing was cancelled. Nothing was sent.' : t); } finally { setBusy(false); } }

  return (<><h1>Earn</h1><p className="muted">Put idle USDC to work in Jupiter Lend and take it back out. Earn positions are separate from your spendable money.</p>
    {mk.loading && !m && <Spinner label="Reading the market" />}{mk.err && <Banner kind="bad">{mk.err}</Banner>}
    {m && <div className="grid g3"><div className="card stat inverse"><div className="muted small">Total rate (variable)</div><div className="big">{pct(m.totalRateBps)}</div><p className="hint">Supply {pct(m.supplyRateBps)} + rewards {pct(m.rewardsRateBps)}. Not guaranteed.</p></div>
      <div className="card"><div className="muted small">Withdrawable liquidity</div><div className="big">${m.withdrawableBase ? baseToDisplay(BigInt(m.withdrawableBase), 6, 0) : 'n/a'}</div><p className="hint">Protocol-wide. Large withdrawals depend on this.</p></div>
      <div className="card"><div className="muted small">Your position</div><div className="big">{p ? baseToDisplay(p.underlyingAssets, 6, 4) : '0'} USDC</div><p className="hint">Redeemable now. <Confidence c={m.onChainVerified ? 'live' : 'stale'} label={m.onChainVerified ? 'verified on-chain' : 'unverified'} /></p></div></div>}
    {mk.data && <details className="card risks" open><summary><strong>Risks, plainly</strong><i aria-hidden>+</i></summary><ul>{mk.data.risk.map((r: string) => <li key={r}>{r}</li>)}</ul></details>}
    <div className="card"><div className="seg" role="group" aria-label="Action"><button type="button" className={action === 'deposit' ? 'on' : ''} onClick={() => { setAction('deposit'); setIntent(null); }} aria-pressed={action === 'deposit'}>Deposit</button><button type="button" className={action === 'withdraw' ? 'on' : ''} onClick={() => { setAction('withdraw'); setIntent(null); }} aria-pressed={action === 'withdraw'}>Withdraw</button></div>
      {stopped && <Banner kind="warn">{action === 'deposit' ? 'Deposits' : 'Withdrawals'} are paused right now. Other features are unaffected.</Banner>}
      <label htmlFor="ea" style={{ display: 'flex', alignItems: 'center', gap: '.5rem' }}><TokenIcon symbol="USDC" imageUrl={mk.data?.asset?.imageUrl ?? wal.data?.holdings?.find((h: any) => h.mint === mk.data?.asset?.mint)?.imageUrl} size={28} /> Amount (USDC)</label><input id="ea" className="amountfield" inputMode="decimal" value={amt} disabled={full && action === 'withdraw'} onChange={e => { setAmt(e.target.value); setIntent(null); }} placeholder="10.00" />
      <div className="hint">{action === 'deposit' ? `Wallet USDC: ${baseToDisplay(usdc, 6, 6)}` : `Redeemable: ${p ? baseToDisplay(p.underlyingAssets, 6, 6) : '0'}`}</div>
      {action === 'withdraw' && <label style={{ fontWeight: 500, display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" style={{ width: 20, minHeight: 20 }} checked={full} onChange={e => { setFull(e.target.checked); setIntent(null); }} /> Withdraw everything</label>}
      <div className="row actions" style={{ marginTop: '.7rem' }}><button className="btn" onClick={review} disabled={busy || !!stopped}>{busy && !intent ? 'Preparing…' : 'Review'}</button></div>
      {err && <Banner kind="bad">{err}</Banner>}</div>
    {intent && <div className="card" aria-live="polite"><h2 style={{ marginTop: 0 }}>Review {intent.action}</h2><dl className="kv"><dt>Amount</dt><dd><strong>{baseToDisplay(intent.amountBase, 6, 6)} USDC</strong></dd><dt>Program</dt><dd>Jupiter Lend (Earn)</dd><dt>Simulation</dt><dd>{intent.simulation.ok ? 'Passed' : 'Failed'}</dd></dl><Banner kind="info">{intent.notice} You pay the network fee.</Banner>
      <div className="row actions"><button className="btn" onClick={sign} disabled={busy}>{busy ? 'Waiting for your wallet…' : 'Sign and confirm'}</button><button className="btn secondary" onClick={() => setIntent(null)} disabled={busy}>Cancel</button></div></div>}
    {done && <div className="card" aria-live="polite"><h2 style={{ marginTop: 0 }}>Status</h2><p><span className={`badge ${['confirmed', 'finalized'].includes(done.state) ? 'ok' : ['failed', 'expired', 'exception'].includes(done.state) ? 'bad' : 'warn'}`}>{done.state}</span> {done.meaning}</p>{done.signature && <p className="small"><span className="mono">{done.signature}</span> · <a href={done.explorer} target="_blank" rel="noreferrer">Solscan</a></p>}</div>}
    <div className="honest"><div><b>Variable</b><small>The rate moves with demand. A rate you saw yesterday is not a promise.</small></div><div><b>Not insured</b><small>This is on-chain lending, not a bank account. Principal can be at risk.</small></div><div><b>Yours to withdraw</b><small>You sign every deposit and withdrawal. Availability depends on pool liquidity.</small></div></div>
    <NextUp tone="mint" kicker="Related" title="Keep a buffer for bills first" body="Earn is shown separately and never counts toward spendable money." href="/plan" cta="Check Plan" />
    <p className="cg">Rates are variable. Earn is not insured savings and TALLY does not guarantee yield.</p></>);
}
export default function Earn() { return <SignInGate why="Earn deposits and withdrawals are signed by your own wallet."><Inner /></SignInGate>; }
