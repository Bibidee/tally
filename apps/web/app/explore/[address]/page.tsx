'use client';
import { use } from 'react';
import { api } from '@/lib/api';
import { short } from '@/lib/format';
import { useSession } from '@/lib/session';
import Portfolio from '@/components/Portfolio';
import { Banner, Spinner, useLoad } from '@/components/ui';

export default function Explore({ params }: { params: Promise<{ address: string }> }) {
  const { address } = use(params); const { currency } = useSession();
  const { data, err, loading, reload } = useLoad(() => api(`/v1/wallet/${address}?currency=${currency}`), [address, currency]);
  return (<><h1>Public address</h1><p className="mono muted">{address}</p><p className="small muted">Read-only view of {short(address)} — you are not signed in as this wallet.</p>
    {loading && <Spinner label="Reading the chain and CoinGecko" />}{err && <Banner kind="bad">{err}</Banner>}
    {data && <Portfolio v={data} cur={currency} />}<div className="row actions"><button className="btn secondary" onClick={reload} disabled={loading}>Refresh</button></div></>);
}
