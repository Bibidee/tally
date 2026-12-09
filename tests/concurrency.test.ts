import { describe, it, expect, beforeAll } from 'vitest';
import { createHarness } from '../apps/api/dev/harness';
import { reserveInvoice, releaseInvoice } from '../apps/api/src/attempts';

type H = Awaited<ReturnType<typeof createHarness>>;
const FUTURE = '2999-01-01T00:00:00.000Z';
let n = 0;

async function mkInvoice(h: H, over: Record<string, string | null> = {}) {
  const id = `inv-${++n}-${Math.random().toString(36).slice(2, 10)}`;
  const cols = { state: 'quoted', expires_at: FUTURE, cancelled_at: null, settled_signature: null, ...over };
  await h.DB.prepare('INSERT INTO invoices (id,user_id,title,recipient,mint,mode,usdc_base,reference,state,expires_at,cancelled_at,settled_signature,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, 'u1', 't', 'rcpt', 'mint', 'usdc_fixed', '1000000', `ref-${id}`, cols.state, cols.expires_at, cols.cancelled_at, cols.settled_signature, '2026', '2026').run();
  return id;
}
const state = (h: H, id: string) => h.DB.prepare('SELECT state, reserved_attempt_id AS r FROM invoices WHERE id=?').bind(id).first<{ state: string; r: string | null }>();

describe('invoice reservation: exactly one attempt may be broadcast', () => {
  let h: H;
  beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); await h.DB.exec("INSERT INTO users (id, kind, created_at, last_seen_at) VALUES ('u1','wallet','2026','2026')"); });

  it('25 concurrent attempts on one invoice: exactly one wins, all others are rejected as in flight', async () => {
    const id = await mkInvoice(h);
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => reserveInvoice(h.env, id, `att-${i}`)));
    const wins = results.filter(r => r.ok); const losses = results.filter(r => !r.ok) as Extract<typeof results[number], { ok: false }>[];
    expect(wins).toHaveLength(1); expect(losses).toHaveLength(24);
    expect(new Set(losses.map(l => l.code))).toEqual(new Set(['PAYMENT_IN_FLIGHT']));
    const s = await state(h, id); expect(s!.state).toBe('submitted'); expect(s!.r).toMatch(/^att-\d+$/);
  });

  it('the same attempt submitted twice is recognised (idempotent), not treated as a competing payment', async () => {
    const id = await mkInvoice(h); expect((await reserveInvoice(h.env, id, 'a1')).ok).toBe(true);
    const again = await reserveInvoice(h.env, id, 'a1'); expect(again.ok).toBe(false); expect((again as any).sameAttempt).toBe(true);
  });

  it('a previously prepared attempt is rejected after cancellation', async () => {
    const id = await mkInvoice(h, { state: 'cancelled', cancelled_at: '2026-01-01T00:00:00.000Z' });
    const r = await reserveInvoice(h.env, id, 'late'); expect(r.ok).toBe(false); expect((r as any).code).toBe('CANCELLED'); expect((await state(h, id))!.r).toBeNull();
  });
  it('rejected after expiry, even if the state column was never swept to expired', async () => {
    const id = await mkInvoice(h, { state: 'quoted', expires_at: '2020-01-01T00:00:00.000Z' });
    const r = await reserveInvoice(h.env, id, 'late'); expect(r.ok).toBe(false); expect((r as any).code).toBe('EXPIRED');
  });
  it('rejected after settlement', async () => {
    const id = await mkInvoice(h, { state: 'confirmed', settled_signature: `sig-${Math.random()}` });
    const r = await reserveInvoice(h.env, id, 'late'); expect(r.ok).toBe(false); expect((r as any).code).toBe('ALREADY_PAID');
  });
  it('rejected when another submission holds the invoice, and the holder is untouched', async () => {
    const id = await mkInvoice(h); await reserveInvoice(h.env, id, 'first');
    const r = await reserveInvoice(h.env, id, 'second'); expect(r.ok).toBe(false); expect((r as any).code).toBe('PAYMENT_IN_FLIGHT');
    expect((await state(h, id))!.r).toBe('first');
  });
  it('an unknown invoice is rejected', async () => { const r = await reserveInvoice(h.env, 'nope', 'x'); expect(r.ok).toBe(false); expect((r as any).code).toBe('NOT_FOUND'); });

  it('release only frees the holder; a failed first attempt lets exactly one retry win', async () => {
    const id = await mkInvoice(h); await reserveInvoice(h.env, id, 'first');
    await releaseInvoice(h.env, id, 'someone-else'); expect((await state(h, id))!.r).toBe('first');
    await releaseInvoice(h.env, id, 'first'); expect(await state(h, id)).toEqual({ state: 'pending', r: null });
    const race = await Promise.all(['r1', 'r2', 'r3', 'r4'].map(a => reserveInvoice(h.env, id, a)));
    expect(race.filter(r => r.ok)).toHaveLength(1);
  });
  it('release never reopens a settled invoice', async () => {
    const id = await mkInvoice(h); await reserveInvoice(h.env, id, 'first');
    await h.DB.prepare("UPDATE invoices SET state='confirmed', settled_signature=? WHERE id=?").bind(`sig-${Math.random()}`, id).run();
    await releaseInvoice(h.env, id, 'first'); expect((await state(h, id))!.state).toBe('confirmed');
    expect((await reserveInvoice(h.env, id, 'again')).ok).toBe(false);
  });
  it('cancel is refused once an attempt holds the invoice', async () => {
    const id = await mkInvoice(h); await reserveInvoice(h.env, id, 'first');
    const r = await h.DB.prepare("UPDATE invoices SET state='cancelled' WHERE id=? AND state IN ('pending','quoted')").bind(id).run(); expect(r.meta.changes).toBe(0);
  });
});
