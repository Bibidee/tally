'use client';
import { useState } from 'react';
import { useExportWallet } from '@privy-io/react-auth/solana';
import { useSession } from '@/lib/session';
import { CURRENCIES } from '@/lib/format';
import { Banner, SignInGate, errMsg } from '@/components/ui';

function Inner() {
  const s = useSession(); const { exportWallet } = useExportWallet(); const [msg, setMsg] = useState<string | null>(null); const [confirm, setConfirm] = useState(false);
  async function setCur(c: string) { s.setCurrency(c); try { await s.call('/v1/me/preferences', { method: 'PUT', body: { currency: c } }); } catch { /* local preference still applies */ } }
  async function del() { try { await s.call('/v1/me', { method: 'DELETE' }); await s.logout(); location.assign('/'); } catch (e) { setMsg(errMsg(e)); } }
  return (<><h1>Account</h1>
    <div className="card"><h2 style={{ marginTop: 0 }}>Sign-in</h2><p>{s.email ?? 'Wallet sign-in'}</p><div className="grid">{s.addresses.map(a => <label key={a} style={{ fontWeight: 500, display: 'flex', gap: 8, alignItems: 'center' }}><input type="radio" name="w" style={{ width: 20, minHeight: 20 }} checked={a === s.address} onChange={() => s.setAddress(a)} /><span className="mono small">{a}</span></label>)}</div>
      <div className="row actions" style={{ marginTop: '.6rem' }}><button className="btn secondary" onClick={() => s.logout()}>Sign out</button></div></div>
    <div className="card"><h2 style={{ marginTop: 0 }}>Display currency</h2><label htmlFor="cur" className="sr" style={{ position: 'absolute', left: -999 }}>Currency</label><select id="cur" value={s.currency} onChange={e => setCur(e.target.value)}>{CURRENCIES.map(c => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select><p className="hint">Conversion uses CoinGecko rates and is for display and planning only.</p></div>
    <div className="card"><h2 style={{ marginTop: 0 }}>Recovery & export</h2><p>Your embedded wallet is controlled by you. TALLY never sees your key. Export it to keep a backup or move to another wallet app.</p>
      <div className="row actions"><button className="btn secondary" onClick={() => exportWallet(s.address ? { address: s.address } : undefined).catch(e => setMsg(errMsg(e)))}>Export wallet key</button></div><p className="hint">Only available for embedded wallets. Never share your key with anyone, including TALLY.</p></div>
    <div className="card"><h2 style={{ marginTop: 0 }}>Security</h2><ul><li>Every transaction is shown to you and signed in your wallet.</li><li>TALLY validates the exact signed bytes before sending.</li><li>No spending permissions, delegations or background signing.</li></ul></div>
    <div className="card"><h2 style={{ marginTop: 0 }}>Delete my TALLY data</h2><p>Removes your bills, requests metadata and preferences from TALLY. Blockchain transactions cannot be erased and your wallet is unaffected.</p>
      {!confirm ? <button className="btn danger" onClick={() => setConfirm(true)}>Delete my data…</button> : <div className="row actions"><button className="btn danger" onClick={del}>Yes, delete permanently</button><button className="btn secondary" onClick={() => setConfirm(false)}>Keep my data</button></div>}</div>
    {msg && <Banner kind="bad">{msg}</Banner>}</>);
}
export default function Account() { return <SignInGate why="Manage your sign-in, currency and data."><Inner /></SignInGate>; }
