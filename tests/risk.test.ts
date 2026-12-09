import { describe, it, expect, beforeAll } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { ed25519 } from '@noble/curves/ed25519';
import { createHarness } from '../apps/api/dev/harness';
import { cleanText, checkEligibility, paymentWarnings, enforceInvoiceCreation, MAX_OPEN_INVOICES } from '../apps/api/src/risk';
import { MAINNET } from '@tally/contracts';

type H = Awaited<ReturnType<typeof createHarness>>;
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
async function login(h: H) {
  const kp = Keypair.generate(); const address = kp.publicKey.toBase58();
  const ch = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address } })).json() as any;
  const body = await (await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address, signature: b64(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))) } })).json() as any;
  return { address, auth: { authorization: `Bearer ${body.token}` }, userId: `wallet:${address}` };
}
const mk = (h: H, u: any, over: any = {}) => h.call('/v1/invoices', { method: 'POST', headers: u.auth, json: { title: 'Logo design', recipient: u.address, mode: 'usdc_fixed', usdcBase: '25000000', ...over } });

describe('invoice fraud controls (creation side)', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  it('strips hidden / bidi-override characters from title and memo', async () => {
    expect(cleanText('Pay‮gnp.exe  now​')).toBe('Paygnp.exe now'); const u = await login(h);
    const r = await mk(h, u, { title: 'Inv‮oice', memo: 'a​b' }); expect(r.status).toBe(201);
    const row = await h.DB.prepare('SELECT title, memo FROM invoices WHERE user_id=?').bind(u.userId).first<any>(); expect(row).toEqual({ title: 'Invoice', memo: 'ab' });
  });
  it('rejects dust amounts and over-long lifetimes', async () => {
    const u = await login(h);
    expect((await mk(h, u, { usdcBase: '100' })).status).toBe(400);
    expect((await mk(h, u, { expiresInSeconds: 60 * 24 * 3600 })).status).toBe(400);
  });
  it('caps open requests per user and creation rate, with plain errors', async () => {
    const u = await login(h);
    for (let i = 0; i < 20; i++) expect((await mk(h, u, { title: `r${i}` })).status).toBe(201);
    const r = await mk(h, u, { title: 'one too many' }); expect(r.status).toBe(429); expect(((await r.json()) as any).error.code).toBe('INVOICE_RATE');
    const u2 = await login(h);
    for (let i = 0; i < MAX_OPEN_INVOICES; i++) await h.DB.prepare("INSERT INTO invoices (id,user_id,title,recipient,mint,mode,usdc_base,reference,state,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").bind(`f${i}-${u2.address.slice(0, 6)}`, u2.userId, 't', u2.address, MAINNET.usdc.mint, 'usdc_fixed', '1000000', `ref-${i}-${u2.address.slice(0, 6)}`, 'pending', '2999-01-01T00:00:00.000Z', '2026', '2026').run();
    const r2 = await mk(h, u2); expect(r2.status).toBe(429); expect(((await r2.json()) as any).error.code).toBe('TOO_MANY_OPEN');
  });
  it('enforceInvoiceCreation is what the route uses (empty-after-cleaning titles are refused)', async () => {
    const u = await login(h); await expect(enforceInvoiceCreation(h.env, u.userId, { title: '​‮', expiresInSeconds: 3600 })).rejects.toMatchObject({ code: 'BAD_TITLE' });
  });
});

describe('payer eligibility is checked before any quote work', () => {
  const base = { payer: 'P', recipient: 'R', inputMint: 'M', usdcMint: MAINNET.usdc.mint, solLamports: 10_000_000n, restricted: [] as any[] };
  const code = (f: () => void) => { try { f(); return 'ok'; } catch (e: any) { return e.code; } };
  it('refuses self payment, restricted assets and a wallet with no SOL for fees; passes a normal payer', () => {
    expect(code(() => checkEligibility({ ...base, payer: 'R' }))).toBe('SELF_PAYMENT');
    expect(code(() => checkEligibility({ ...base, restricted: [{ mint: 'M', reason: 'Token-2022 asset' }] }))).toBe('RESTRICTED_ASSET');
    expect(code(() => checkEligibility({ ...base, solLamports: 1000n }))).toBe('NO_SOL_FOR_FEES');
    expect(code(() => checkEligibility(base))).toBe('ok');
  });
});

describe('review-time warnings', () => {
  let h: H; beforeAll(async () => { h = await createHarness({ COINGECKO_API_KEY: 'x', JUPITER_API_KEY: 'x', HELIUS_API_KEY: 'x' }); });
  const seed = async (over: { memo?: string | null; userCreated?: string; title?: string } = {}) => {
    const uid = `u-${Math.random().toString(36).slice(2, 8)}`; const recip = Keypair.generate().publicKey.toBase58(); const payer = Keypair.generate().publicKey.toBase58(); const id = `i-${uid}`;
    await h.DB.prepare('INSERT INTO users (id, kind, created_at, last_seen_at) VALUES (?,?,?,?)').bind(uid, 'wallet', over.userCreated ?? '2020-01-01T00:00:00.000Z', '2026').run();
    await h.DB.prepare('INSERT INTO invoices (id,user_id,title,memo,recipient,mint,mode,usdc_base,reference,state,expires_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id, uid, over.title ?? 'Design', over.memo ?? null, recip, MAINNET.usdc.mint, 'usdc_fixed', '1000000', `ref-${uid}`, 'quoted', '2999-01-01T00:00:00.000Z', '2026', '2026').run();
    return { invoice: { id, user_id: uid, recipient: recip, title: over.title ?? 'Design', memo: over.memo ?? null, created_at: '2026' }, payer, uid };
  };
  const codes = (w: any[]) => w.map(x => x.code);
  it('first-time recipient requires acknowledgement; a prior confirmed payment to the same recipient clears it', async () => {
    const s = await seed(); const w = await paymentWarnings(h.env, { ...s, usdcBase: 1_000_000n, ataRentLamportsEst: 0 });
    expect(codes(w)).toContain('FIRST_TIME_RECIPIENT'); expect(w.find(x => x.code === 'FIRST_TIME_RECIPIENT')!.ack).toBe(true);
    await h.DB.prepare("INSERT INTO payment_attempts (id,kind,invoice_id,payer,spec_json,message_b64,message_digest,blockhash,last_valid_block_height,state,created_at,expires_at,updated_at) VALUES (?,'payment',?,?,'{}','m','d','b',1,'confirmed','2026','2999','2026')").bind(`a-${s.uid}`, s.invoice.id, s.payer).run();
    expect(codes(await paymentWarnings(h.env, { ...s, usdcBase: 1_000_000n, ataRentLamportsEst: 0 }))).not.toContain('FIRST_TIME_RECIPIENT');
  });
  it('flags large and very large payments, new requester accounts, links in text, and new recipient accounts', async () => {
    const s = await seed({ userCreated: new Date().toISOString(), memo: 'verify at secure-pay.xyz now' });
    const c = codes(await paymentWarnings(h.env, { ...s, usdcBase: 6_000_000_000n, ataRentLamportsEst: 2_039_280 }));
    expect(c).toEqual(expect.arrayContaining(['FIRST_TIME_RECIPIENT', 'VERY_LARGE_PAYMENT', 'NEW_REQUESTER', 'LINK_IN_REQUEST', 'NEW_RECIPIENT_ACCOUNT'])); expect(c).not.toContain('LARGE_PAYMENT');
    expect(codes(await paymentWarnings(h.env, { ...s, usdcBase: 1_500_000_000n, ataRentLamportsEst: 0 }))).toContain('LARGE_PAYMENT');
  });
  it('an established requester, a plain memo and a small amount produce only the first-time notice', async () => {
    const s = await seed({ memo: 'March invoice' }); expect(codes(await paymentWarnings(h.env, { ...s, usdcBase: 5_000_000n, ataRentLamportsEst: 0 }))).toEqual(['FIRST_TIME_RECIPIENT']);
  });
});
