'use client';
import { use, useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api, ApiError, markSettled } from '@/lib/api';
import { useSession } from '@/lib/session';
import { PlanImpact } from '@/components/PlanImpact';
import { baseToDisplay, baseToFull, fiat, microUsdToDisplay, short } from '@/lib/format';
import { Banner, Spinner, TokenIcon, errMsg, useLoad } from '@/components/ui';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MEANING: Record<string, string> = { pending: 'Awaiting payment', quoted: 'Awaiting payment', submitted: 'Submitted, verifying on mainnet', confirmed: 'Paid, confirmed on mainnet', finalized: 'Paid, finalized on mainnet', expired: 'Expired', cancelled: 'Cancelled', exception: 'Needs attention', failed: 'Did not execute' };

export default function Checkout({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params); const s = useSession();
  const inv = useLoad<any>(() => api(`/v1/pay/${id}`), [id]);
  const wal = useLoad<any>(() => (s.authenticated && s.address ? api(`/v1/wallet/${s.address}?currency=${s.currency}`) : Promise.resolve(null)), [s.authenticated, s.address, s.currency]);
  const [mint, setMint] = useState(USDC); const [quote, setQuote] = useState<any>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null); const [ack, setAck] = useState(false); const [tx, setTx] = useState<any>(null); const [qr, setQr] = useState(''); const poll = useRef<ReturnType<typeof setInterval> | null>(null);
  const i = inv.data;
  const [extra, setExtra] = useState<any[]>([]);
  const [aff, setAff] = useState<any>(null); const [affBusy, setAffBusy] = useState(false); const [affErr, setAffErr] = useState<string | null>(null);
  async function checkAfford() { setAffBusy(true); setAffErr(null); try { setAff(await s.call(`/v1/affordability?currency=${s.currency}`, { method: 'POST', body: { invoiceId: id, payer: s.address } })); } catch (e) { setAffErr(errMsg(e)); } finally { setAffBusy(false); } }
  useEffect(() => { if (typeof window !== 'undefined') QRCode.toDataURL(location.href, { margin: 1, width: 192 }).then(setQr).catch(() => undefined); }, [id]);
  useEffect(() => () => { if (poll.current) clearInterval(poll.current); }, []);

  const watch = useCallback((txId: string) => {
    const tick = async () => { try { const t = await api(`/v1/transactions/${txId}`); setTx(t); if (['confirmed', 'finalized', 'failed', 'expired', 'exception'].includes(t.state)) { if (poll.current) clearInterval(poll.current); if (['confirmed', 'finalized'].includes(t.state)) markSettled(); inv.reload(); } } catch { /* keep polling */ } };
    tick(); if (poll.current) clearInterval(poll.current); poll.current = setInterval(tick, 3000);
  }, [inv]);

  async function getQuote() { setErr(null); setCode(null); setAck(false); setBusy(true); setQuote(null); try { setQuote(await api('/v1/quotes', { method: 'POST', body: { invoiceId: id, payer: s.address, inputMint: mint, slippageBps: 50 } })); } catch (e) { setErr(errMsg(e)); setCode(e instanceof ApiError ? e.code : null); } finally { setBusy(false); } }
  async function confirm() {
    if (!quote) return; setErr(null);
    if (new Date(quote.expiresAt).getTime() <= Date.now()) { setCode('INTENT_EXPIRED'); setQuote(null); return; } // never open the wallet with a stale quote
    setBusy(true);
    try { const r = await s.signAndSubmit(quote.intentId, quote.unsignedTransaction); setQuote(null); watch(r.id); }
    catch (e) {
      const m = errMsg(e); const c = e instanceof ApiError ? e.code : null; setCode(c);
      // An unknown outcome (network drop or 5xx while submitting) may have landed: never invite a second payment, check the attempt instead.
      if (!(e instanceof ApiError) || e.status >= 500) { if (!/reject|declin|cancel|denied/i.test(m)) { setQuote(null); setErr('We could not confirm whether your payment was sent. Do not pay again: checking its status now.'); watch(quote.intentId); return; } }
      setErr(/reject|declin|cancel|denied/i.test(m) ? 'Signing was cancelled. Nothing was sent and you were not charged.' : m);
    }
    finally { setBusy(false); }
  }

  const RECOVER: Record<string, { text: string; action?: 'quote' | 'status' | 'asset' }> = {
    INTENT_EXPIRED: { text: 'That quote expired before it was signed. Nothing was sent and no fee was charged.', action: 'quote' },
    BLOCKHASH_EXPIRED: { text: 'The network window for this quote closed. Nothing was sent.', action: 'quote' },
    EXPIRED: { text: 'This request has expired. Ask the sender for a new one.' }, CANCELLED: { text: 'The sender cancelled this request. Nothing was sent.' },
    ALREADY_PAID: { text: 'This request is already paid, so a second payment was blocked.' }, PAYMENT_IN_FLIGHT: { text: 'A payment for this request is already being verified. Do not pay again.', action: 'status' },
    SIMULATION_FAILED: { text: 'This asset could not cover the payment. Try another asset.', action: 'asset' }, INSUFFICIENT_FUNDS: { text: 'This asset is not enough on its own. Try another asset.', action: 'asset' },
    NO_SOL_FOR_FEES: { text: 'Add about 0.01 SOL to your wallet for network fees, then try again.' }, NO_ROUTE: { text: 'No safe conversion route right now. Try again shortly or pay with USDC.', action: 'quote' },
    TRANSFER_ORDER: { text: 'Your wallet changed the transaction in a way we cannot verify, so it was not sent and you were not charged. Get a fresh quote and approve again.', action: 'quote' },
    MESSAGE_SUBSTITUTED: { text: 'The signed transaction differed from the one you reviewed, so it was not sent. Get a fresh quote and review it again.', action: 'quote' },
    BLOCKHASH_CHANGED: { text: 'Your wallet refreshed the transaction timing, so a fresh review is needed. Nothing was sent.', action: 'quote' },
    LIGHTHOUSE_SHAPE: { text: 'Your wallet added a check we could not verify, so it was not sent and you were not charged. Get a fresh quote and approve again.', action: 'quote' },
    LIGHTHOUSE_MUTATION: { text: 'Your wallet added a step that writes data on-chain, so it was not sent and you were not charged. Get a fresh quote, or try another wallet.', action: 'quote' },
    LIGHTHOUSE_UNKNOWN: { text: 'Your wallet added a check we do not recognise, so it was not sent. Get a fresh quote and approve again.', action: 'quote' },
    LIGHTHOUSE_PRIVILEGE: { text: 'Your wallet added a check asking for extra permissions, so it was not sent and you were not charged. Get a fresh quote.', action: 'quote' },
    PROGRAM_NOT_ALLOWED: { text: 'The transaction included an action we did not prepare, so it was not sent. Get a fresh quote.', action: 'quote' },
    NETWORK_LAG: { text: 'The network was slow to recognise this quote, so it was not sent and nothing was charged. Get a fresh quote and approve again.', action: 'quote' },
    RESIMULATION_FAILED: { text: 'Your wallet modified the transaction and it no longer simulates, so it was not sent. Get a fresh quote and approve again.', action: 'quote' },
    EFFECTS_MISMATCH: { text: 'The prepared payment did not pass our safety check, so it was not offered for signing. Try again or use another asset.', action: 'quote' }, SELF_PAYMENT: { text: 'You are the recipient of this request.' },
  };
  const rec = code ? RECOVER[code] : undefined;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!quote) return; setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [quote]);
  const secsLeft = quote ? Math.max(0, Math.ceil((new Date(quote.expiresAt).getTime() - now) / 1000)) : 0;
  const quoteExpired = !!quote && secsLeft <= 0;
  const needAck = !!quote?.warnings?.some((w: any) => w.ack);
  if (inv.loading && !i) return <Spinner label="Loading payment request" />;
  if (inv.err || !i) return <><h1>Payment request</h1><Banner kind="bad">{inv.err ?? 'Payment request not found.'}</Banner></>;
  const settled = ['confirmed', 'finalized'].includes(i.state); const open = ['pending', 'quoted'].includes(i.state);
  const need = i.usdcBase ?? i.terms?.indicativeUsdcBase;
  const baseOptions: any[] = [{ mint: USDC, symbol: 'USDC', decimals: 6, imageUrl: wal.data?.holdings?.find((h: any) => h.mint === USDC)?.imageUrl ?? null, balanceBase: wal.data?.holdings?.find((h: any) => h.mint === USDC)?.balanceBase ?? '0' }, ...(wal.data?.holdings ?? []).filter((h: any) => h.mint !== USDC && h.status === 'quoted')];
  // Any asset the person picks (from the list, or via "Use X" on a sized candidate) must appear in the selector, even if it was not in the initial quoted holdings.
  const options: any[] = [...baseOptions, ...[...extra, ...(wal.data?.holdings ?? []).filter((h: any) => h.mint === mint)].filter((o: any) => !baseOptions.some(b => b.mint === o.mint)).filter((o: any, k: number, arr: any[]) => arr.findIndex(x => x.mint === o.mint) === k)];
  const surplus = (out: string, need: string) => { const x = BigInt(out) - BigInt(need); return x > 0n ? x : 0n; };
  const d = quote?.disclosure;
  const inAsset = options.find(o => o.mint === d?.inputMint);
  return (<>
    <h1>{i.title}</h1>
    <div className="card"><div className="row between"><div><div className="muted small">Recipient receives exactly</div><div className="big">{i.mode === 'usdc_fixed' ? baseToDisplay(i.usdcBase, 6, 6) : need ? '≈ ' + baseToDisplay(need, 6, 2) : 'n/a'} USDC</div>
      {i.mode === 'fiat_reference' && <p className="small muted">Requested as {fiat(i.fiatAmountMinor, i.fiatCurrency)} (reference). The exact USDC is fixed at quote time from CoinGecko’s live rate.</p>}</div>
      <span className={`badge ${settled ? 'ok' : open ? 'warn' : 'bad'}`}>{MEANING[i.state] ?? i.state}</span></div>
      {i.memo && <p>{i.memo}</p>}<dl className="kv small"><dt>To</dt><dd className="mono">{short(i.recipient)}</dd><dt>Network</dt><dd>Solana mainnet</dd><dt>Expires</dt><dd>{new Date(i.expiresAt).toLocaleString()}</dd></dl>
      <p className="hint">{i.notice}</p></div>
    {i.recovery && (<div className="card recovery" role="status" aria-live="polite"><h2 style={{ marginTop: 0 }}>{i.recovery.kind === 'network_refused' ? 'Locked while we make sure you are not charged twice' : 'Payment submitted, waiting for the network'}</h2>
      <p>{i.recovery.why}</p><p><strong>{i.recovery.nextStep}</strong></p>
      <dl className="kv small"><dt>Can you pay again now?</dt><dd>No</dd>{i.recovery.signature && <><dt>Signature</dt><dd className="mono">{short(i.recovery.signature)}</dd></>}
        <dt>Network height</dt><dd>{i.recovery.currentHeight ?? 'unknown'} (this signed copy can no longer be sent after {i.recovery.safeToReleaseAfterHeight})</dd></dl>
      <p className="hint">{i.recovery.checks}</p><div className="row actions"><button className="btn sm" onClick={() => inv.reload()}>Check again now</button></div></div>)}
    {settled && i.receipt && <Banner kind="ok"><strong>Verified on mainnet.</strong> {i.receipt.commitment} at slot {i.receipt.slot}. <a href={i.receipt.explorer} target="_blank" rel="noreferrer">View on Solscan</a><div className="mono small">{i.receipt.signature}</div></Banner>}
    {i.state === 'exception' && <Banner kind="bad">A transfer arrived that does not match this request. It has been flagged for the recipient to review; it is not treated as paid.</Banner>}
    {open && (<>
      {!s.authenticated ? <div className="card"><h2 style={{ marginTop: 0 }}>Pay this request</h2><p>Sign in to pay with USDC, SOL or another token in your wallet. You review everything before signing.</p><button className="btn" onClick={() => s.login(location.pathname)} disabled={!s.ready}>Sign in or connect wallet</button></div>
        : !s.address ? <Spinner label="Preparing your wallet" /> : tx ? null : (
        <div className="card"><h2 style={{ marginTop: 0 }}>Pay with</h2>{wal.loading && !wal.data && <Spinner label="Reading your balances" />}
          <fieldset className="afford-opts" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><legend className="sr" style={{ position: 'absolute', left: -999 }}>Asset to pay with</legend>
            {options.map(o => <label key={o.mint} style={{ display: 'flex', gap: '.6rem', alignItems: 'center', fontWeight: 500 }}><input type="radio" name="asset" style={{ width: 20, minHeight: 20 }} checked={mint === o.mint} onChange={() => { setMint(o.mint); setQuote(null); }} /> <TokenIcon symbol={o.symbol} imageUrl={o.imageUrl} size={28} /> <span><strong>{o.symbol}</strong> · balance {baseToDisplay(o.balanceBase, o.decimals)}{o.quotedMicroUsd ? ` (≈ ${microUsdToDisplay(o.quotedMicroUsd)} accessible)` : ''}</span></label>)}</fieldset>
          <div className="row actions" style={{ marginTop: '.6rem' }}><button className="btn secondary sm" onClick={checkAfford} disabled={affBusy}>{affBusy ? 'Checking live quotes…' : 'Check what can pay this exact amount'}</button></div>
          {affErr && <Banner kind="warn">{affErr}</Banner>}
          {aff && (<div className="afford" aria-live="polite"><p className="small"><strong>{aff.summary}</strong></p>
            <ul className="small afford">{aff.candidates.map((c: any) => (<li key={c.mint}><TokenIcon symbol={c.symbol} imageUrl={c.imageUrl} size={28} /><span className="afford-body"><strong>{c.symbol}</strong>: {c.class === 'direct' ? 'pays directly, no conversion' : c.class === 'individually_fundable' ? `pay at most ${baseToFull(c.maxInputBase, c.decimals)} ${c.symbol} (CoinGecko reference ${microUsdToDisplay(c.referenceCostMicroUsd)}, overhead ${microUsdToDisplay(c.overheadMicroUsd ?? '0')})` : c.class === 'insufficient' ? 'not enough on its own' : 'cannot be sized right now'}
              {c.afterPayment && <span className="muted">After paying you would have {microUsdToDisplay(c.afterPayment.accessibleMicroUsd)} against {microUsdToDisplay(c.afterPayment.upcomingCommitmentsMicroUsd)} of bills due in 30 days{c.afterPayment.commitmentsStillCovered ? '' : ' (would not cover them)'}</span>}
              {(c.class === 'direct' || c.class === 'individually_fundable') && <> <button className="linklike" onClick={() => { setExtra(p => p.some(o => o.mint === c.mint) ? p : [...p, { mint: c.mint, symbol: c.symbol, decimals: c.decimals, imageUrl: c.imageUrl, balanceBase: c.balanceBase }]); setMint(c.mint); setQuote(null); }}>Use {c.symbol}</button></>}</span></li>))}</ul>
            <p className="hint">{aff.notes[0]}</p></div>)}
          <div className="row actions" style={{ marginTop: '.8rem' }}><button className="btn" onClick={getQuote} disabled={busy}>{busy && !quote ? 'Preparing…' : 'Review payment'}</button></div>
          {err && <Banner kind="bad">{err}</Banner>}{rec && <div className="recover"><span>{rec.text}</span>{rec.action === 'quote' && <button className="btn sm" onClick={getQuote} disabled={busy}>Get a fresh quote</button>}{rec.action === 'status' && <button className="btn sm" onClick={() => inv.reload()}>Check status</button>}{rec.action === 'asset' && <span className="small muted">Pick a different asset above.</span>}</div>}</div>)}
      {quote && d && <PlanImpact usdcBase={quote.requiredUsdcBase} />}
      {quote && d && (<div className="card" aria-live="polite"><h2 style={{ marginTop: 0 }}>Review before you sign</h2>
        <dl className="kv"><dt>Recipient gets</dt><dd><strong>{baseToDisplay(quote.requiredUsdcBase, 6, 6)} USDC</strong> (exact)</dd>
          <dt>You pay at most</dt><dd><strong>{d.inputMint === USDC ? baseToFull(d.maxInputBase, 6) + ' USDC' : baseToFull(d.maxInputBase, inAsset?.decimals ?? 9) + ' ' + (inAsset?.symbol ?? 'tokens')}</strong></dd>
          <dt>Route</dt><dd>{d.route}</dd>{d.priceImpactPct && <><dt>Price impact</dt><dd>{(Number(d.priceImpactPct) * 100).toFixed(3)}%</dd></>}
          <dt>Slippage protection</dt><dd>{d.slippageBps / 100}%, enforced on-chain</dd><dt>Network fee (est.)</dt><dd>{(d.networkFeeLamportsEst / 1e9).toFixed(6)} SOL</dd>
          {(d.recipientRentLamports ?? 0) > 0 && <><dt>Recipient account rent</dt><dd>{(d.recipientRentLamports / 1e9).toFixed(6)} SOL, one-time, not refunded (the recipient has no USDC account yet)</dd></>}
          {(d.payerAccountRentLamports ?? 0) > 0 && <><dt>Your new USDC account</dt><dd>{(d.payerAccountRentLamports / 1e9).toFixed(6)} SOL deposit that stays yours and can be reclaimed by closing the account</dd></>}
          {(d.recipientRentLamports ?? 0) === 0 && (d.payerAccountRentLamports ?? 0) === 0 && <><dt>Account rent</dt><dd>none: the needed USDC accounts already exist</dd></>}
          {d.inputMint !== USDC && <><dt>Conversion surplus (stays with you)</dt><dd>about {baseToDisplay(surplus(d.expectedOutBase, d.requiredUsdcBase), 6, 6)} USDC expected (at least {baseToDisplay(surplus(d.minOutBase, d.requiredUsdcBase), 6, 6)}). The recipient gets exactly {baseToDisplay(quote.requiredUsdcBase, 6, 6)} USDC; anything extra from the conversion is returned to your wallet.</dd></>}</dl>
        {(quote.warnings ?? []).map((w: any) => <div key={w.code} className={`banner ${w.severity === 'info' ? 'info' : 'warn'}`} role="alert"><strong>{w.title}.</strong> {w.body}</div>)}
        {needAck && <label className="ackrow"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} /> <span>I have checked the recipient and amount, and I understand a Solana payment cannot be reversed.</span></label>}
        <Banner kind="info">{quote.notice} {quoteExpired ? 'This quote has expired. Get a fresh review before signing.' : `Quote valid for ${secsLeft}s more. If it runs out, you will review a fresh one.`}</Banner>
        <div className="row actions"><button className="btn" onClick={quoteExpired ? getQuote : confirm} disabled={busy || (!quoteExpired && needAck && !ack)}>{busy ? 'Waiting for your wallet…' : quoteExpired ? 'Get a fresh quote' : 'Sign and pay'}</button><button className="btn secondary" onClick={() => setQuote(null)} disabled={busy}>Cancel</button></div>
        {err && <Banner kind="bad">{err}</Banner>}</div>)}</>)}
    {tx && <div className="card" aria-live="polite"><h2 style={{ marginTop: 0 }}>Payment status</h2><p><span className={`badge ${['confirmed', 'finalized'].includes(tx.state) ? 'ok' : ['failed', 'expired', 'exception'].includes(tx.state) ? 'bad' : 'warn'}`}>{tx.state}</span> {tx.meaning}</p>
      {tx.signature && <p className="small">Signature <span className="mono">{tx.signature}</span> · <a href={tx.explorer} target="_blank" rel="noreferrer">Solscan</a></p>}
      {tx.state === 'submitted' && <p className="small muted">Do not pay again, this page updates automatically.</p>}{tx.reason && <Banner kind="bad">{tx.reason}</Banner>}</div>}
    {open && qr && <details className="card"><summary>Share or scan this request</summary><div className="qr"><img src={qr} alt="QR code for this payment request link" width={192} height={192} /></div><p className="small muted">The QR encodes this page’s link, not a raw transfer.</p></details>}
    <p className="cg">Conversion quotes by Jupiter; reference rates by CoinGecko.</p></>);
}
