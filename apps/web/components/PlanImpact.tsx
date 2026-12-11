'use client';
import { useEffect, useState } from 'react';
import { useSession } from '@/lib/session';
import { fiat } from '@/lib/format';

const LABEL: Record<string, string> = { covered: 'covered', tight: 'covered, thin buffer', at_risk: 'at risk', funded: 'funded', partial: 'partly funded', unfunded: 'not funded', unknown: 'unknown' };

/**
 * "What would this payment do to my bills and goals?" An estimate from your own plan, shown BEFORE you sign.
 * Planning information only: it never blocks, delays or changes the payment, and nothing is locked.
 */
export function PlanImpact({ usdcBase }: { usdcBase: string | null }) {
  const s = useSession(); const [res, setRes] = useState<any>(null); const [failed, setFailed] = useState(false);
  useEffect(() => {
    setRes(null); setFailed(false); if (!s.authenticated || !usdcBase || !/^[0-9]{1,15}$/.test(usdcBase) || BigInt(usdcBase) === 0n) return;
    let live = true; const t = setTimeout(() => { s.call(`/v1/plan/impact?currency=${s.currency}`, { method: 'POST', body: { requiredUsdcBase: usdcBase } }).then(r => { if (live) setRes(r); }).catch(() => { if (live) setFailed(true); }); }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [usdcBase, s.authenticated, s.currency]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.authenticated || !usdcBase) return null;
  if (failed) return <p className="small muted">Plan impact is unavailable right now. This does not affect your payment.</p>;
  if (!res) return null;
  const im = res.impact; if (!im) return null;
  if (!im.known) return <div className="card impact"><h3 style={{ marginTop: 0 }}>Effect on your plan</h3><p className="small muted">{im.reason}</p></div>;
  const qualifier = res.confidence === 'ok' ? '' : ' Some market data is incomplete, so this is a rough estimate.';
  return (<div className="card impact" aria-live="polite"><h3 style={{ marginTop: 0 }}>Effect on your plan</h3>
    {im.changes.length === 0 ? <p className="small">This payment of about {fiat(im.spendFiatMinor, res.currency)} does not change the coverage of your upcoming bills or savings goals.{qualifier}</p>
      : <><p className="small">Paying about {fiat(im.spendFiatMinor, res.currency)} would change:{qualifier}</p>
        <ul className="plain">{im.changes.map((c: any) => <li key={`${c.type}-${c.id}`} className="small"><strong>{c.title}</strong> <span className="muted">({c.type})</span>: {LABEL[c.from] ?? c.from} → <strong>{LABEL[c.to] ?? c.to}</strong>{BigInt(c.shortfallAfterMinor) > 0n && <> · {fiat(c.shortfallAfterMinor, res.currency)} short</>}</li>)}</ul></>}
    <p className="hint">{im.note}</p></div>);
}
