'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { useWallets, useSignTransaction } from '@privy-io/react-auth/solana';
import { api, apiBlob, ApiError } from './api';
import { b64ToBytes, bytesToB64 } from './format';
import { pickSigningWallet, SignerError } from './wallet';

interface Ctx {
  ready: boolean; authenticated: boolean; email: string | null; addresses: string[]; address: string | null; setAddress: (a: string) => void;
  currency: string; setCurrency: (c: string) => void;
  login: (returnTo?: string) => void; logout: () => Promise<void>;
  call: <T = any>(path: string, opts?: { method?: string; body?: unknown }) => Promise<T>;
  /** Authenticated file download (for example the CSV statement): returns the bytes as a Blob. */
  download: (path: string) => Promise<Blob>;
  /** Sign a server-prepared transaction with the user's wallet and submit the SIGNED bytes for validation + broadcast. */
  signAndSubmit: (intentId: string, unsignedB64: string) => Promise<{ id: string; state: string; signature: string | null }>;
  exportWallet?: undefined;
}
const stub: Ctx = { ready: true, authenticated: false, email: null, addresses: [], address: null, setAddress() {}, currency: 'usd', setCurrency() {}, login() {}, async logout() {},
  async call() { throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'); }, async download() { throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'); }, async signAndSubmit() { throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'); } };
const S = createContext<Ctx>(stub);
export const useSession = () => useContext(S);

export function SessionProvider({ children }: { children: ReactNode }) {
  const { ready, authenticated, user, login: privyLogin, logout: privyLogout, getAccessToken } = usePrivy();
  const { wallets } = useWallets(); const { signTransaction } = useSignTransaction();
  const [addresses, setAddresses] = useState<string[]>([]); const [address, setAddr] = useState<string | null>(null);
  const [currency, setCur] = useState('usd'); const synced = useRef(false);

  useEffect(() => { const c = localStorage.getItem('tally:currency'); if (c) setCur(c); const a = localStorage.getItem('tally:address'); if (a) setAddr(a); }, []);
  const setCurrency = useCallback((c: string) => { setCur(c); localStorage.setItem('tally:currency', c); }, []);
  const setAddress = useCallback((a: string) => { setAddr(a); localStorage.setItem('tally:address', a); }, []);

  const token = useCallback(async () => (await getAccessToken()) ?? null, [getAccessToken]);
  const call = useCallback(async <T,>(path: string, opts: { method?: string; body?: unknown } = {}) => api<T>(path, { ...opts, token: authenticated ? await token() : null }), [authenticated, token]);

  // After login: sync linked Solana wallets server-side (the server verifies the Privy token and reads linked wallets itself).
  // A first sign-in creates the embedded wallet asynchronously, so the first sync can legitimately return no wallets.
  // Re-sync whenever Privy reports a different set of linked wallets, and retry while none exist yet.
  const walletKey = ((user?.linkedAccounts ?? []) as any[]).filter(a => a?.type === 'wallet').map(a => String(a.address)).sort().join(',') + '|' + wallets.map(w => w.address).sort().join(',');
  const [tries, setTries] = useState(0); const syncing = useRef(false);
  useEffect(() => {
    if (!ready || !authenticated || syncing.current) return; syncing.current = true;
    (async () => { try { const r = await api<{ addresses: string[] }>('/v1/auth/privy', { method: 'POST', token: await token() });
      setAddresses(r.addresses); setAddr(p => (p && r.addresses.includes(p) ? p : r.addresses[0] ?? null));
      if (!r.addresses.length) { setTimeout(() => setTries(t => (t < 12 ? t + 1 : t)), 1500); return; }
      synced.current = true; const rt = sessionStorage.getItem('tally:return'); if (rt) { sessionStorage.removeItem('tally:return'); if (rt !== location.pathname + location.search) location.assign(rt); }
    } catch { setTimeout(() => setTries(t => (t < 12 ? t + 1 : t)), 2000); } finally { syncing.current = false; } })();
  }, [ready, authenticated, token, walletKey, tries]);
  useEffect(() => { if (!authenticated) { synced.current = false; setAddresses([]); } }, [authenticated]);

  const login = useCallback((returnTo?: string) => { if (returnTo) sessionStorage.setItem('tally:return', returnTo); privyLogin(); }, [privyLogin]);
  const logout = useCallback(async () => { await privyLogout(); setAddresses([]); }, [privyLogout]);

  const signAndSubmit: Ctx['signAndSubmit'] = useCallback(async (intentId, unsignedB64) => {
    let w; try { w = pickSigningWallet(wallets, address); } catch (e) { if (e instanceof SignerError) throw new ApiError(0, e.code, e.message); throw e; }
    const { signedTransaction } = await signTransaction({ transaction: b64ToBytes(unsignedB64), wallet: w, chain: 'solana:mainnet' });
    return api('/v1/transactions/submit', { method: 'POST', body: { intentId, signedTransaction: bytesToB64(signedTransaction) } });
  }, [wallets, address, signTransaction]);

  const email = (user?.email?.address as string | undefined) ?? null;
  const download = useCallback(async (path: string) => apiBlob(path, authenticated ? await token() : null), [authenticated, token]);
  const value = useMemo<Ctx>(() => ({ ready, authenticated, email, addresses, address, setAddress, currency, setCurrency, login, logout, call, download, signAndSubmit }),
    [ready, authenticated, email, addresses, address, setAddress, currency, setCurrency, login, logout, call, download, signAndSubmit]);
  return <S.Provider value={value}>{children}</S.Provider>;
}
