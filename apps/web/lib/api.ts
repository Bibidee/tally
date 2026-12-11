export const API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8787').replace(/\/$/, '');
export class ApiError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

/** After a verified settlement, balance-bearing reads ask the server for data newer than that moment, so a cached pre-settlement answer is never shown. */
let settledAt = 0;
const BALANCE_READ = /^\/v1\/(wallet\/|home|plan\/coverage)/;
export function markSettled() {
  settledAt = Date.now(); if (typeof window === 'undefined') return;
  const fire = () => window.dispatchEvent(new Event('tally:settled'));
  fire(); setTimeout(fire, 5000); setTimeout(fire, 20000); // the RPC and price providers catch up within seconds; re-read twice more
}
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; token?: string | null } = {}): Promise<T> {
  if (settledAt && Date.now() - settledAt < 120_000 && (opts.method ?? 'GET') === 'GET' && BALANCE_READ.test(path)) path += (path.includes('?') ? '&' : '?') + `since=${settledAt}`;
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { method: opts.method ?? 'GET', headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
  } catch { throw new ApiError(0, 'NETWORK', 'Cannot reach TALLY right now. Check your connection; nothing was sent.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'ERROR', data?.error?.message ?? `Request failed (${res.status})`);
  return data as T;
}

export async function apiBlob(path: string, token: string | null): Promise<Blob> {
  let res: Response;
  try { res = await fetch(`${API}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }); }
  catch { throw new ApiError(0, 'NETWORK', 'Cannot reach TALLY right now. Check your connection.'); }
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw new ApiError(res.status, data?.error?.code ?? 'ERROR', data?.error?.message ?? `Request failed (${res.status})`); }
  return res.blob();
}
