import { describe, it, expect, beforeAll } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519';
import { Keypair } from '@solana/web3.js';
import { createHarness } from '../apps/api/dev/harness';
import { MAINNET } from '@tally/contracts';

type H = Awaited<ReturnType<typeof createHarness>>;
const ORIGIN = 'http://localhost:3000';
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

/** Sign in as an external wallet using the real challenge flow (locally generated key; no funds, no mainnet). */
async function walletLogin(h: H, kp = Keypair.generate()) {
  const address = kp.publicKey.toBase58();
  const ch = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address } })).json() as any;
  const sig = ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32));
  const res = await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address, signature: b64(sig) } });
  const body = await res.json() as any;
  return { kp, address, res, body, ch, auth: { authorization: `Bearer ${body.token}` } };
}

describe('auth: signed single-use challenge', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  it('issues a session for a valid signature and binds it to the wallet', async () => {
    const l = await walletLogin(h); expect(l.res.status).toBe(200);
    const me = await (await h.call('/v1/me', { headers: l.auth })).json() as any; expect(me.addresses).toEqual([l.address]);
  });
  it('rejects replay of the same challenge', async () => {
    const kp = Keypair.generate(); const a = kp.publicKey.toBase58();
    const ch = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address: a } })).json() as any;
    const sig = b64(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32)));
    expect((await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address: a, signature: sig } })).status).toBe(200);
    expect((await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address: a, signature: sig } })).status).toBe(401);
  });
  it('rejects a signature from a different key and a mismatched address', async () => {
    const kp = Keypair.generate(), other = Keypair.generate(); const a = kp.publicKey.toBase58();
    const ch = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address: a } })).json() as any;
    const forged = b64(ed25519.sign(new TextEncoder().encode(ch.message), other.secretKey.slice(0, 32)));
    expect((await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address: a, signature: forged } })).status).toBe(401);
    const ch2 = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address: a } })).json() as any;
    const good = b64(ed25519.sign(new TextEncoder().encode(ch2.message), kp.secretKey.slice(0, 32)));
    expect((await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch2.nonce, address: other.publicKey.toBase58(), signature: good } })).status).toBe(401);
  });
  it('refuses challenges from non-allowed origins and requires auth for private routes', async () => {
    const r = await h.call('/v1/auth/challenge', { method: 'POST', json: { address: Keypair.generate().publicKey.toBase58() }, headers: { origin: 'https://evil.example' } });
    expect(r.status).toBe(403);
    expect((await h.call('/v1/bills')).status).toBe(401); expect((await h.call('/v1/home')).status).toBe(401);
  });
  it('CORS preflight only for exact allowed origins', async () => {
    expect((await h.call('/v1/bills', { method: 'OPTIONS' })).status).toBe(204);
    expect((await h.call('/v1/bills', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })).status).toBe(403);
  });
  it('a session cannot be replayed from another origin', async () => {
    const l = await walletLogin(h); const r = await h.call('/v1/me', { headers: { ...l.auth, origin: 'https://evil.example' } }); expect(r.status).toBe(401);
  });
});

describe('bills and invoices (private records stay private)', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  it('bill CRUD is scoped to the owner', async () => {
    const a = await walletLogin(h), b = await walletLogin(h);
    const c = await h.call('/v1/bills', { method: 'POST', headers: a.auth, json: { title: 'Rent', amountMinor: '30000000', currency: 'ngn', dueDate: '2026-12-28', priority: 1 } }); expect(c.status).toBe(201);
    const id = ((await c.json()) as any).id;
    expect(((await (await h.call('/v1/bills', { headers: a.auth })).json()) as any).bills).toHaveLength(1);
    expect(((await (await h.call('/v1/bills', { headers: b.auth })).json()) as any).bills).toHaveLength(0);
    expect((await h.call(`/v1/bills/${id}`, { method: 'PATCH', headers: b.auth, json: { title: 'hijack' } })).status).toBe(404);
    expect((await h.call(`/v1/bills/${id}`, { method: 'DELETE', headers: a.auth })).status).toBe(200);
    expect(((await (await h.call('/v1/bills', { headers: a.auth })).json()) as any).bills).toHaveLength(0);
  });
  it('validates bill input', async () => {
    const a = await walletLogin(h);
    expect((await h.call('/v1/bills', { method: 'POST', headers: a.auth, json: { title: '', amountMinor: '-5', currency: 'ngn', dueDate: 'tomorrow' } })).status).toBe(400);
  });
  it('invoices require a verified recipient wallet', async () => {
    const a = await walletLogin(h);
    const bad = await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'x', recipient: Keypair.generate().publicKey.toBase58(), mode: 'usdc_fixed', usdcBase: '1000000' } }); expect(bad.status).toBe(403);
    const ok = await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'Logo design', recipient: a.address, mode: 'usdc_fixed', usdcBase: '25000000' } }); expect(ok.status).toBe(201);
    const { id, url } = await ok.json() as any; expect(id.length).toBeGreaterThanOrEqual(30); expect(url).toContain(`/pay/${id}`);
    const pub = await (await h.call(`/v1/pay/${id}`)).json() as any;
    expect(pub).toMatchObject({ title: 'Logo design', recipient: a.address, usdcBase: '25000000', state: 'pending', usdcMint: MAINNET.usdc.mint });
    expect(JSON.stringify(pub)).not.toMatch(/user_id|privy|email|wallet:/);
  });
  it('rejects amounts above the cap and malformed modes', async () => {
    const a = await walletLogin(h);
    expect((await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'x', recipient: a.address, mode: 'usdc_fixed', usdcBase: '99999999999999' } })).status).toBe(400);
    expect((await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'x', recipient: a.address, mode: 'fiat_reference' } })).status).toBe(400);
  });
  it('cancel works before settlement; settled invoices are never erased', async () => {
    const a = await walletLogin(h); const { id } = await (await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'x', recipient: a.address, mode: 'usdc_fixed', usdcBase: '1000000' } })).json() as any;
    expect((await h.call(`/v1/invoices/${id}/cancel`, { method: 'POST', headers: a.auth })).status).toBe(200);
    expect(((await (await h.call(`/v1/pay/${id}`)).json()) as any).state).toBe('cancelled');
    const q = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: Keypair.generate().publicKey.toBase58(), inputMint: MAINNET.usdc.mint } }); expect(q.status).toBe(409);
    const id2 = ((await (await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'y', recipient: a.address, mode: 'usdc_fixed', usdcBase: '1000000' } })).json()) as any).id;
    await h.DB.prepare("UPDATE invoices SET state='confirmed', settled_signature='sigX' WHERE id=?").bind(id2).run();
    expect((await h.call(`/v1/invoices/${id2}/cancel`, { method: 'POST', headers: a.auth })).status).toBe(409);
    expect((await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id2, payer: Keypair.generate().publicKey.toBase58(), inputMint: MAINNET.usdc.mint } })).status).toBe(409);
  });
  it('an Earn deposit (jlUSDC) is rejected as a payment funding asset by the backend, before any pricing or RPC', async () => {
    const a = await walletLogin(h); const { id } = await (await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'x', recipient: a.address, mode: 'usdc_fixed', usdcBase: '1000000' } })).json() as any;
    for (const path of ['/v1/quotes', '/v1/simulate']) {
      const r = await h.call(path, { method: 'POST', json: { invoiceId: id, payer: Keypair.generate().publicKey.toBase58(), inputMint: MAINNET.earnUsdcFToken } });
      expect(r.status).toBe(422); expect(((await r.json()) as any).error.code).toBe('EARN_POSITION_NOT_SPENDABLE');
    }
  });
  it('expired invoices reject new authorization', async () => {
    const a = await walletLogin(h); const { id } = await (await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'x', recipient: a.address, mode: 'usdc_fixed', usdcBase: '1000000' } })).json() as any;
    await h.DB.prepare("UPDATE invoices SET expires_at='2020-01-01T00:00:00.000Z' WHERE id=?").bind(id).run();
    expect(((await (await h.call(`/v1/pay/${id}`)).json()) as any).state).toBe('expired');
    expect((await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: Keypair.generate().publicKey.toBase58(), inputMint: MAINNET.usdc.mint } })).status).toBe(409);
  });
  it('an in-flight submitted payment blocks a second quote (no accidental duplicate)', async () => {
    const a = await walletLogin(h); const { id } = await (await h.call('/v1/invoices', { method: 'POST', headers: a.auth, json: { title: 'x', recipient: a.address, mode: 'usdc_fixed', usdcBase: '1000000' } })).json() as any;
    await h.DB.prepare("INSERT INTO payment_attempts (id,kind,invoice_id,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,signature,created_at,expires_at,updated_at) VALUES ('att1','payment',?,'p','{}','m','d','b',1,'submitted','sig1','2026','2999','2026')").bind(id).run();
    const q = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: id, payer: Keypair.generate().publicKey.toBase58(), inputMint: MAINNET.usdc.mint } });
    expect(q.status).toBe(409); expect(((await q.json()) as any).error.code).toBe('PAYMENT_IN_FLIGHT');
  });
  it('account deletion removes private records', async () => {
    const a = await walletLogin(h); await h.call('/v1/bills', { method: 'POST', headers: a.auth, json: { title: 'Rent', amountMinor: '100', currency: 'ngn', dueDate: '2026-12-28' } });
    expect((await h.call('/v1/me', { method: 'DELETE', headers: a.auth })).status).toBe(200);
    const left = await h.DB.prepare('SELECT COUNT(*) AS n FROM bills WHERE user_id=?').bind(`wallet:${a.address}`).first<{ n: number }>(); expect(left!.n).toBe(0);
  });
});

describe('release controls: per-flow, never a blanket shutdown', () => {
  it('an emergency stop pauses only that flow and says so', async () => {
    const h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x', EMERGENCY_STOP_EARN_DEPOSIT: '1' } as any);
    const dep = await h.call('/v1/earn/intents', { method: 'POST', json: { action: 'deposit', owner: Keypair.generate().publicKey.toBase58(), amountBase: '1000000' } });
    expect(dep.status).toBe(503); expect(((await dep.json()) as any).error.message).toMatch(/withdrawals remain available/);
    const health = await (await h.call('/v1/health')).json() as any; expect(health.flows).toEqual({ pay: true, earnDeposit: false, earnWithdraw: true });
  });
  it('defaults ship every validated flow ON with stops inactive', async () => {
    const h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' });
    expect(h.env.EMERGENCY_STOP_PAY ?? '0').toBe('0'); expect(h.env.FLOW_PAY ?? 'on').toBe('on');
  });
});

describe('submit refuses anything that is not the reviewed, signed intent', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  it('unknown intent / garbage payload / expired intent never reach the network', async () => {
    expect((await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: 'nope-nope-nope', signedTransaction: 'AAAA' } })).status).toBe(404);
    await h.DB.prepare("INSERT INTO payment_attempts (id,kind,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,created_at,expires_at,updated_at) VALUES ('exp-intent-1','payment','p','{}','m','d','b',1,'simulated','2026','2020-01-01T00:00:00.000Z','2026')").run();
    const r = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: 'exp-intent-1', signedTransaction: 'AAAA' } }); expect(r.status).toBe(410);
    const st = await h.DB.prepare("SELECT state FROM payment_attempts WHERE id='exp-intent-1'").first<{ state: string }>(); expect(st!.state).toBe('expired');
  });
  it('transaction status explains that a simulation is not a receipt', async () => {
    await h.DB.prepare("INSERT INTO payment_attempts (id,kind,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,created_at,expires_at,updated_at) VALUES ('sim-intent-1','payment','p','{}','m','d','b',1,'simulated','2026','2999','2026')").run();
    const j = await (await h.call('/v1/transactions/sim-intent-1')).json() as any; expect(j.state).toBe('simulated'); expect(j.receipt).toBeNull(); expect(j.meaning).toMatch(/not a receipt/);
  });
});

describe('recurring bills: marking paid rolls the due date, once', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  const mk = async (a: Awaited<ReturnType<typeof walletLogin>>, rec: string, dueDate: string) => ((await (await h.call('/v1/bills', { method: 'POST', headers: a.auth, json: { title: 'x', amountMinor: '1000', currency: 'usd', dueDate, priority: 2, recurrence: rec } })).json()) as any).id as string;
  const row = (id: string) => h.DB.prepare('SELECT due_date, paid_at, anchor_date FROM bills WHERE id=?').bind(id).first<{ due_date: string; paid_at: string | null; anchor_date: string }>();
  it('monthly: advances from the original anchor (no drift), stays unpaid for the new period, releases earmarks', async () => {
    const a = await walletLogin(h); const id = await mk(a, 'monthly', '2027-01-31');
    await h.DB.prepare("INSERT INTO bill_allocations (bill_id, mint, amount_base, updated_at) VALUES (?,?,?,?)").bind(id, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', '5', 'x').run();
    const r1 = await h.call(`/v1/bills/${id}/paid`, { method: 'POST', headers: a.auth, json: { expectedDueDate: '2027-01-31' } }); expect(((await r1.json()) as any).nextDueDate).toBe('2027-02-28');
    expect(await row(id)).toMatchObject({ due_date: '2027-02-28', paid_at: null, anchor_date: '2027-01-31' });
    expect((await h.DB.prepare('SELECT COUNT(*) AS c FROM bill_allocations WHERE bill_id=?').bind(id).first<{ c: number }>())!.c).toBe(0);
    const r2 = await h.call(`/v1/bills/${id}/paid`, { method: 'POST', headers: a.auth, json: { expectedDueDate: '2027-02-28' } }); expect(((await r2.json()) as any).nextDueDate).toBe('2027-03-31');
  });
  it('a double click (stale expected date) does not skip a period', async () => {
    const a = await walletLogin(h); const id = await mk(a, 'weekly', '2027-01-04');
    expect((await h.call(`/v1/bills/${id}/paid`, { method: 'POST', headers: a.auth, json: { expectedDueDate: '2027-01-04' } })).status).toBe(200);
    const dup = await h.call(`/v1/bills/${id}/paid`, { method: 'POST', headers: a.auth, json: { expectedDueDate: '2027-01-04' } }); expect(dup.status).toBe(409);
    expect((await row(id))!.due_date).toBe('2027-01-11');
  });
  it('one-off bills are marked paid, and another user cannot touch them', async () => {
    const a = await walletLogin(h), b = await walletLogin(h); const id = await mk(a, 'none', '2027-01-04');
    expect((await h.call(`/v1/bills/${id}/paid`, { method: 'POST', headers: b.auth, json: {} })).status).toBe(404);
    expect((await h.call(`/v1/bills/${id}/paid`, { method: 'POST', headers: a.auth, json: {} })).status).toBe(200); expect((await row(id))!.paid_at).not.toBeNull();
  });
});
