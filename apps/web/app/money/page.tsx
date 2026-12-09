'use client';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import Portfolio from '@/components/Portfolio';
import { Banner, SignInGate, Spinner, useLoad } from '@/components/ui';

function Inner() {
  const { address, addresses, setAddress, currency } = useSession();
  const { data, err, loading, reload } = useLoad(() => api(`/v1/wallet/${address}?currency=${currency}`), [address, currency]);
  return (<><h1>My Money</h1>
    {addresses.length > 1 && <label>Wallet<select value={address ?? ''} onChange={e => setAddress(e.target.value)}>{addresses.map(a => <option key={a}>{a}</option>)}</select></label>}
    <p className="mono small muted">{address}</p>
    {loading && !data && <Spinner label="Valuing your holdings" />}{err && <Banner kind="bad">{err}</Banner>}
    {data && <Portfolio v={data} cur={currency} />}<div className="row actions"><button className="btn secondary" onClick={reload} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button></div></>);
}
export default function Money() { return <SignInGate why="Your balances are public on-chain, but My Money needs to know which wallet is yours."><Inner /></SignInGate>; }
