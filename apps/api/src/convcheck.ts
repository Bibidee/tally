import type { CheckedQuotes } from '@tally/adapters';
import type { Env } from './lib';

/** How long an on-demand check stays valid. Short, because a quote is a live price; it is also tied to the exact balance measured. */
export const CHECK_TTL_MS = 5 * 60_000;
export const MAX_MINTS_PER_CHECK = 3;

export async function loadChecks(env: Env, address: string): Promise<CheckedQuotes> {
  const out: CheckedQuotes = new Map(); const since = new Date(Date.now() - CHECK_TTL_MS).toISOString();
  const r = await env.DB.prepare('SELECT mint, balance_base, out_base, error_kind, error_detail FROM conversion_checks WHERE address=? AND checked_at>=?').bind(address, since).all<any>();
  for (const x of r.results) out.set(x.mint, x.out_base !== null ? { balanceBase: BigInt(x.balance_base), out: BigInt(x.out_base) } : { balanceBase: BigInt(x.balance_base), err: x.error_detail ?? 'check failed', kind: x.error_kind === 'no_route' ? 'no_route' : 'temporary' });
  return out;
}
export async function saveCheck(env: Env, address: string, mint: string, balanceBase: bigint, r: { out?: bigint; kind?: 'no_route' | 'temporary'; detail?: string }) {
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO conversion_checks (address, mint, balance_base, out_base, error_kind, error_detail, checked_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(address, mint) DO UPDATE SET balance_base=excluded.balance_base, out_base=excluded.out_base, error_kind=excluded.error_kind, error_detail=excluded.error_detail, checked_at=excluded.checked_at')
      .bind(address, mint, balanceBase.toString(), r.out !== undefined ? r.out.toString() : null, r.kind ?? null, r.detail?.slice(0, 160) ?? null, now),
    env.DB.prepare('DELETE FROM conversion_checks WHERE checked_at < ?').bind(new Date(Date.now() - 24 * 3600_000).toISOString()),
  ]);
}
