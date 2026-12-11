import { HttpError, type Env } from './lib';
import { MAINNET } from '@tally/contracts';
import type { Principal } from './auth';

/** CSV with spreadsheet formula-injection protection. Invoice titles and memos are written by OTHER people, so every text cell is neutralised. */
const FORMULA_START = /^[\s\u0000-\u001f\u007f​-‏‪-‮⁠﻿]*[=+\-@|%]/;
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'number' ? String(v) : v;
  s = s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁠﻿]/g, '').replace(/[\r\n\t]+/g, ' ');
  if (FORMULA_START.test(s)) s = `'${s}`; // a leading apostrophe makes Excel, Sheets and LibreOffice treat the cell as text
  return /[",]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csvRow = (cells: (string | number | null | undefined)[]) => cells.map(csvCell).join(',');
/** Trusted numeric formatting only (digits, one dot, optional leading minus): these are never run through the neutraliser. */
const dec = (base: string | null, decimals: number) => { if (base === null || base === undefined) return ''; const n = BigInt(base), neg = n < 0n, a = neg ? -n : n, d = 10n ** BigInt(decimals); return (neg ? '-' : '') + (a / d).toString() + (decimals ? '.' + (a % d).toString().padStart(decimals, '0') : ''); };
const raw = (s: string) => ({ raw: s });

export const HEADER = ['date_utc', 'type', 'direction', 'status', 'usdc_amount', 'paid_with', 'usdc_change_wallet', 'shares_change', 'network_fee_sol', 'description', 'signature', 'explorer_url', 'slot', 'attempt_id'];
const TYPE: Record<string, string> = { payment: 'Payment', earn_deposit: 'Earn deposit', earn_withdraw: 'Earn withdrawal' };
const KNOWN: Record<string, string> = { [MAINNET.usdc.mint]: 'USDC', [MAINNET.wsol.mint]: 'SOL' };
const MAX_ROWS = 20_000, PAGE = 1000; // D1 on the Free plan allows 50 queries per invocation: 20 pages max

export interface ExportQuery { from?: string; to?: string; kinds?: string[]; status?: 'verified' | 'all' }
export function parseExportQuery(q: { from?: string; to?: string; kind?: string; status?: string }): Required<Pick<ExportQuery, 'kinds' | 'status'>> & { fromIso: string; toIso: string } {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (q.from && !day.test(q.from)) throw new HttpError(400, 'BAD_DATE', 'Use dates like 2026-12-01.'); if (q.to && !day.test(q.to)) throw new HttpError(400, 'BAD_DATE', 'Use dates like 2026-12-31.');
  const fromIso = q.from ? `${q.from}T00:00:00.000Z` : '0000-01-01T00:00:00.000Z';
  const toIso = q.to ? new Date(Date.parse(`${q.to}T00:00:00.000Z`) + 86_400_000).toISOString() : '9999-12-31T00:00:00.000Z'; // inclusive end day
  if (Number.isNaN(Date.parse(fromIso)) || Number.isNaN(Date.parse(toIso))) throw new HttpError(400, 'BAD_DATE', 'That date does not exist.');
  if (fromIso >= toIso) throw new HttpError(400, 'BAD_RANGE', 'The start date must be before the end date.');
  const kinds = (q.kind ? q.kind.split(',') : Object.keys(TYPE)).filter(k => k in TYPE); if (!kinds.length) throw new HttpError(400, 'BAD_KIND', 'Choose payment, earn_deposit or earn_withdraw.');
  return { fromIso, toIso, kinds, status: q.status === 'all' ? 'all' : 'verified' };
}

export async function buildStatement(env: Env, p: Principal, q: { from?: string; to?: string; kind?: string; status?: string }): Promise<{ csv: string; rows: number }> {
  if (!p.addresses.length) return { csv: '﻿' + csvRow(HEADER) + '\r\n', rows: 0 };
  const { fromIso, toIso, kinds, status } = parseExportQuery(q);
  const ph = p.addresses.map(() => '?').join(','), kph = kinds.map(() => '?').join(',');
  // effective time = the block time of the verified receipt, else when the attempt was created
  const eff = "COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', rc.block_time, 'unixepoch'), a.created_at)";
  const sql = `SELECT a.id, a.kind, a.state, a.signature, a.payer, a.spec_json, a.exception_reason, i.title AS title, i.user_id AS inv_user, rc.commitment, rc.slot, rc.fee_lamports, rc.recipient_delta_base, rc.asset_delta_base, rc.share_delta_base, ${eff} AS at
    FROM payment_attempts a LEFT JOIN invoices i ON i.id=a.invoice_id LEFT JOIN transaction_receipts rc ON rc.signature=a.signature
    WHERE (a.payer IN (${ph}) OR i.user_id=?) AND a.kind IN (${kph}) AND ${eff} >= ? AND ${eff} < ? ${status === 'verified' ? "AND rc.commitment IN ('confirmed','finalized')" : ''}
      AND (${eff} > ? OR (${eff} = ? AND a.id > ?)) ORDER BY ${eff} ASC, a.id ASC LIMIT ${PAGE}`;
  const out: string[] = ['﻿' + csvRow(HEADER)]; let curAt = '', curId = '', total = 0;
  for (let page = 0; page < MAX_ROWS / PAGE + 1; page++) {
    const r = await env.DB.prepare(sql).bind(...p.addresses, p.id, ...kinds, fromIso, toIso, curAt, curAt, curId).all<any>();
    for (const x of r.results) {
      if (++total > MAX_ROWS) throw new HttpError(413, 'TOO_MANY_ROWS', `That period has more than ${MAX_ROWS.toLocaleString('en-US')} records. Choose a shorter date range.`);
      const mine = p.addresses.includes(x.payer); let paidWith = '';
      try { const m = JSON.parse(x.spec_json)?.inputMint; if (typeof m === 'string') paidWith = KNOWN[m] ?? m; } catch { /* opaque spec */ }
      const verified = x.commitment === 'confirmed' || x.commitment === 'finalized';
      let direction = '', amount = '', walletUsdc = '', shares = '';
      if (x.kind === 'payment') { direction = mine ? 'out' : 'in'; amount = dec(x.recipient_delta_base, 6); }
      else { direction = x.kind === 'earn_deposit' ? 'out' : 'in'; amount = x.asset_delta_base === null ? '' : dec((BigInt(x.asset_delta_base) < 0n ? -BigInt(x.asset_delta_base) : BigInt(x.asset_delta_base)).toString(), 6); walletUsdc = dec(x.asset_delta_base, 6); shares = dec(x.share_delta_base, 6); }
      const cells: (string | number | null | { raw: string })[] = [x.at, TYPE[x.kind] ?? x.kind, direction, verified ? x.commitment : x.state, raw(amount), x.kind === 'payment' && mine ? paidWith : '', raw(walletUsdc), raw(shares),
        raw(mine && x.fee_lamports ? dec(x.fee_lamports, 9) : ''), x.title ?? (x.exception_reason ?? ''), x.signature ?? '', x.signature ? MAINNET.explorer(x.signature) : '', x.slot ?? '', x.id];
      out.push(cells.map(c => (typeof c === 'object' && c !== null ? c.raw : csvCell(c as any))).join(','));
      curAt = x.at; curId = x.id;
    }
    if (r.results.length < PAGE) break;
  }
  return { csv: out.join('\r\n') + '\r\n', rows: total };
}
