import { Env, HttpError, nowIso } from './lib';

export interface Warning { code: string; severity: 'info' | 'warn' | 'high'; title: string; body: string; /** The payer must tick an acknowledgement before the wallet prompt. */ ack: boolean }

// control + bidi-override characters can hide the real text of a title/memo
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g;
export const cleanText = (s: string) => s.replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
const URL_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|xyz|app|co|me|link|top|click)\b)/i;
export const MIN_INVOICE_USDC_BASE = 10_000n;          // 0.01 USDC: below this is dust spam, not an invoice
export const MAX_OPEN_INVOICES = 50;
export const MAX_INVOICES_PER_HOUR = 20;
export const MAX_INVOICE_LIFETIME_SECONDS = 30 * 24 * 3600;
const LARGE = 1_000_000_000n;  // 1,000 USDC
const VERY_LARGE = 5_000_000_000n;

/** Creation-side controls. Throws a clear 4xx; returns sanitised text. */
export async function enforceInvoiceCreation(env: Env, userId: string, b: { title: string; memo?: string | null; usdcBase?: string | null; expiresInSeconds: number }) {
  const title = cleanText(b.title); const memo = b.memo ? cleanText(b.memo) : null;
  if (!title) throw new HttpError(400, 'BAD_TITLE', 'Give the request a title.');
  if (b.usdcBase && BigInt(b.usdcBase) < MIN_INVOICE_USDC_BASE) throw new HttpError(400, 'AMOUNT_TOO_SMALL', 'Requests under 0.01 USDC are not supported.');
  if (b.expiresInSeconds > MAX_INVOICE_LIFETIME_SECONDS) throw new HttpError(400, 'EXPIRY_TOO_LONG', 'A request can stay open for at most 30 days.');
  const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM invoices WHERE user_id=? AND state IN ('pending','quoted','submitted') AND expires_at > ?").bind(userId, nowIso()).first<{ n: number }>();
  if ((open?.n ?? 0) >= MAX_OPEN_INVOICES) throw new HttpError(429, 'TOO_MANY_OPEN', `You already have ${MAX_OPEN_INVOICES} open requests. Cancel or settle some first.`);
  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE actor=? AND action='invoice.created' AND at > ?").bind(userId, since).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_INVOICES_PER_HOUR) throw new HttpError(429, 'INVOICE_RATE', 'You are creating requests very quickly. Try again in a little while.');
  return { title, memo };
}

/** Pre-quote eligibility: refuse early, in plain language, before any fee or signature is involved. */
export function checkEligibility(a: { payer: string; recipient: string; inputMint: string; usdcMint: string; solLamports: bigint; restricted: { mint: string; reason: string }[] }) {
  if (a.payer === a.recipient) throw new HttpError(422, 'SELF_PAYMENT', 'You are the recipient of this request. Paying yourself would only cost fees.');
  const r = a.restricted.find(x => x.mint === a.inputMint);
  if (r) throw new HttpError(422, 'RESTRICTED_ASSET', `This asset cannot be used to pay: ${r.reason}.`);
  const MIN_SOL = 7_000n; // base fee + a priority-fee margin; rent for new accounts is checked by the simulation
  if (a.solLamports < MIN_SOL) throw new HttpError(422, 'NO_SOL_FOR_FEES', 'Your wallet needs a little SOL (about 0.01) to pay the network fee. Add some SOL and try again. Nothing was sent.');
}

/** Warnings shown at review time. Informational facts the payer should weigh, never silent blocks. */
export async function paymentWarnings(env: Env, a: { invoice: { id: string; user_id: string; recipient: string; title: string; memo: string | null; created_at: string }; payer: string; usdcBase: bigint; ataRentLamportsEst: number }): Promise<Warning[]> {
  const w: Warning[] = []; const inv = a.invoice;
  const prior = await env.DB.prepare("SELECT 1 AS x FROM payment_attempts p JOIN invoices i ON i.id=p.invoice_id WHERE p.payer=? AND i.recipient=? AND p.state IN ('confirmed','finalized') LIMIT 1").bind(a.payer, inv.recipient).first();
  if (!prior) w.push({ code: 'FIRST_TIME_RECIPIENT', severity: 'warn', ack: true, title: 'First payment to this recipient',
    body: `You have not paid ${inv.recipient.slice(0, 4)}…${inv.recipient.slice(-4)} through TALLY before. Confirm the request came from someone you trust, ideally on a channel you started. Payments on Solana cannot be reversed.` });
  if (a.ataRentLamportsEst > 0) w.push({ code: 'NEW_RECIPIENT_ACCOUNT', severity: 'info', ack: false, title: 'Recipient has no USDC account yet',
    body: `We checked on-chain: this recipient has no USDC account yet. One will be created for them and you pay its one-time rent (about ${(a.ataRentLamportsEst / 1e9).toFixed(6)} SOL). It stays with the recipient and is not refunded to you.` });
  if (a.usdcBase >= VERY_LARGE) w.push({ code: 'VERY_LARGE_PAYMENT', severity: 'high', ack: true, title: 'Very large payment', body: 'This is 5,000 USDC or more. Double check the recipient address and amount with the person who asked, using a separate channel.' });
  else if (a.usdcBase >= LARGE) w.push({ code: 'LARGE_PAYMENT', severity: 'warn', ack: true, title: 'Large payment', body: 'This is 1,000 USDC or more. Verify the recipient before you sign.' });
  const creator = await env.DB.prepare('SELECT created_at FROM users WHERE id=?').bind(inv.user_id).first<{ created_at: string }>();
  if (creator && Date.now() - Date.parse(creator.created_at) < 24 * 3600_000) w.push({ code: 'NEW_REQUESTER', severity: 'warn', ack: true, title: 'Requested by a brand-new account', body: 'The person asking for this payment joined TALLY less than a day ago. That is common for honest users and for scams, so verify them first.' });
  if (URL_RE.test(`${inv.title} ${inv.memo ?? ''}`)) w.push({ code: 'LINK_IN_REQUEST', severity: 'warn', ack: true, title: 'The request text contains a link or website',
    body: 'Scammers put fake support links in payment requests. TALLY never asks you to visit a site to “verify” a payment. Do not follow links in this text.' });
  return w;
}
