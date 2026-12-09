'use client';
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useSession } from '@/lib/session';
import { CURRENCIES, baseToDisplay, fiat, parseMinor, parseUnits, short } from '@/lib/format';
import { Empty, Banner, NextUp, SignInGate, Spinner, errMsg, useLoad } from '@/components/ui';

const TONE: Record<string, string> = { confirmed: 'ok', finalized: 'ok', pending: 'warn', quoted: 'warn', submitted: 'warn', exception: 'bad', expired: '', cancelled: '' };
function Share({ url }: { url: string }) { const [q, setQ] = useState(''); useEffect(() => { QRCode.toDataURL(url, { margin: 1, width: 176 }).then(setQ).catch(() => undefined); }, [url]);
  return (<div className="sharebox"><div className="qr">{q && <img src={q} alt="QR code for this payment request" width={176} height={176} />}</div><div><p className="mono small">{url}</p><button className="btn sm" onClick={() => navigator.clipboard?.writeText(url)}>Copy link</button></div></div>); }

function Inner() {
  const s = useSession(); const list = useLoad<any>(() => s.call('/v1/invoices'), [s.address]);
  const [mode, setMode] = useState<'usdc_fixed' | 'fiat_reference'>('usdc_fixed'); const [f, setF] = useState({ title: '', amount: '', cur: s.currency === 'usd' ? 'ngn' : s.currency, memo: '' });
  const [msg, setMsg] = useState<string | null>(null); const [made, setMade] = useState<string | null>(null); const [open, setOpen] = useState<string | null>(null); const [detail, setDetail] = useState<any>(null);
  async function create(e: React.FormEvent) { e.preventDefault(); setMsg(null); setMade(null);
    const body: any = { title: f.title.trim(), recipient: s.address, mode, memo: f.memo || undefined };
    if (mode === 'usdc_fixed') { const u = parseUnits(f.amount, 6); if (!u || u <= 0n) return setMsg('Enter a USDC amount greater than zero.'); body.usdcBase = u.toString(); }
    else { const m = parseMinor(f.amount); if (!m || m <= 0n) return setMsg('Enter an amount greater than zero.'); body.fiatAmountMinor = m.toString(); body.fiatCurrency = f.cur; }
    if (!body.title) return setMsg('Give the request a title.');
    try { const r = await s.call<{ id: string; url: string }>('/v1/invoices', { method: 'POST', body }); setMade(`${location.origin}/pay/${r.id}`); setF({ ...f, title: '', amount: '', memo: '' }); list.reload(); } catch (x) { setMsg(errMsg(x)); } }
  async function view(id: string) { setOpen(id); setDetail(null); try { setDetail(await s.call(`/v1/invoices/${id}`)); } catch (x) { setMsg(errMsg(x)); } }
  async function cancel(id: string) { try { await s.call(`/v1/invoices/${id}/cancel`, { method: 'POST' }); list.reload(); setOpen(null); } catch (x) { setMsg(errMsg(x)); } }
  return (<><h1>Get Paid</h1><p className="muted">Create a USDC payment request. You receive USDC to {s.address && <span className="mono">{short(s.address)}</span>}. A request is only marked paid after the payment is verified on mainnet.</p>
    <form className="card" onSubmit={create} noValidate><h2 style={{ marginTop: 0 }}>New request</h2>
      <div className="seg" role="group" aria-label="Amount type"><button type="button" className={mode === 'usdc_fixed' ? 'on' : ''} aria-pressed={mode === 'usdc_fixed'} onClick={() => setMode('usdc_fixed')}>Fixed USDC</button><button type="button" className={mode === 'fiat_reference' ? 'on' : ''} aria-pressed={mode === 'fiat_reference'} onClick={() => setMode('fiat_reference')}>Reference currency</button></div>
      <div className="grid g2"><div><label htmlFor="gt">Title</label><input id="gt" value={f.title} maxLength={120} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Design work, May" /></div>
        <div><label htmlFor="ga">{mode === 'usdc_fixed' ? 'Amount (USDC)' : 'Amount'}</label><input id="ga" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></div>
        {mode === 'fiat_reference' && <div><label htmlFor="gc">Currency</label><select id="gc" value={f.cur} onChange={e => setF({ ...f, cur: e.target.value })}>{CURRENCIES.map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select></div>}
        <div><label htmlFor="gm">Note (optional)</label><input id="gm" value={f.memo} maxLength={140} onChange={e => setF({ ...f, memo: e.target.value })} /></div></div>
      {mode === 'fiat_reference' && <p className="hint">The payer pays the USDC equivalent at a CoinGecko rate fixed at checkout. You receive USDC, never fiat.</p>}
      {msg && <Banner kind="bad">{msg}</Banner>}<div className="row actions" style={{ marginTop: '.7rem' }}><button className="btn" type="submit">Create request</button></div></form>
    {made && <div className="card made"><span className="stamp-ok">✓ Created</span><h2 style={{ marginTop: 0 }}>Request created</h2><p className="muted small">Share the link or let the payer scan the code.</p><Share url={made} /></div>}
    <h2>Your requests</h2>{list.loading && !list.data && <Spinner />}{list.err && <Banner kind="bad">{list.err}</Banner>}
    {list.data?.invoices.length === 0 && <Empty icon="↓" title="No requests yet" body="Create your first USDC request above. You get a link and a QR code to share." />}
    {list.data?.invoices.map((i: any) => <article className={`asset ${TONE[i.state] ?? ''} bill`} key={i.id}><div className="row between"><div><strong>{i.title}</strong><div className="small muted">{i.mode === 'usdc_fixed' ? `${baseToDisplay(i.usdcBase, 6, 6)} USDC` : fiat(i.fiatAmountMinor, i.fiatCurrency) + ' (reference)'}</div></div><span className={`badge withdot ${TONE[i.state] ?? ''}`}>{i.state}</span></div>
      <div className="row actions" style={{ marginTop: '.5rem' }}><button className="btn sm secondary" onClick={() => (open === i.id ? setOpen(null) : view(i.id))} aria-expanded={open === i.id}>{open === i.id ? 'Hide' : 'Details & QR'}</button>{['pending', 'quoted'].includes(i.state) && <button className="btn sm secondary" onClick={() => cancel(i.id)}>Cancel</button>}</div>
      {open === i.id && (!detail ? <Spinner label="Checking the chain" /> : <div style={{ marginTop: '.9rem' }}><Share url={`${location.origin}/pay/${i.id}`} />
        {detail.receipt && <Banner kind="ok">Verified: {detail.receipt.commitment}. <a href={`https://solscan.io/tx/${detail.receipt.signature}`} target="_blank" rel="noreferrer">Solscan</a></Banner>}
        {detail.exceptions?.length > 0 && <Banner kind="bad"><strong>Mismatched transfers detected</strong>{detail.exceptions.map((x: any) => <div key={x.signature} className="small">{x.reason}, <span className="mono">{short(x.signature)}</span></div>)}</Banner>}</div>)}</article>)}<section className="payerview" aria-label="How the payer sees it"><h3>How your payer sees it</h3>
      <div className="pv"><div className="pv-card"><span className="small muted">You receive exactly</span><b>25.00 USDC</b><span className="pv-pill">Awaiting payment</span><div className="pv-row"><span>To</span><span className="mono">7VHU…c3Kp</span></div><div className="pv-row"><span>Network</span><span>Solana mainnet</span></div><div className="pv-btn">Review payment</div></div>
        <ul><li>They pick USDC, SOL or another token they hold.</li><li>They see the exact cost and warnings before they sign.</li><li>You see Paid only after mainnet confirms it.</li></ul></div></section>
    <NextUp tone="mint" kicker="Tip" title="Send the link, not a wallet address" body="The link carries the exact amount and a unique reference, so a payment can be matched to this request." />
    </>);
}
export default function GetPaid() { return <SignInGate why="Requests are created for a wallet you’ve verified as yours."><Inner /></SignInGate>; }
