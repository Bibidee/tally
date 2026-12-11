/**
 * LIVE integration tests: real CoinGecko / Helius / Jupiter / mainnet state. Read-only: nothing is signed by a funded key,
 * nothing is broadcast. Run with: npm run test:live   (needs the provider keys in the environment)
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction, VersionedMessage, PublicKey } from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { createHarness } from '../../apps/api/dev/harness';
import { services } from '../../apps/api/src/lib';
import { MAINNET } from '@tally/contracts';
import { ed25519 } from '@noble/curves/ed25519';

const live = !!(process.env.COINGECKO_API_KEY && process.env.JUPITER_API_KEY && process.env.HELIUS_API_KEY);
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
type H = Awaited<ReturnType<typeof createHarness>>;
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

async function login(h: H) {
  const kp = Keypair.generate(); const address = kp.publicKey.toBase58();
  const ch = await (await h.call('/v1/auth/challenge', { method: 'POST', json: { address } })).json() as any;
  const v = await (await h.call('/v1/auth/verify', { method: 'POST', json: { nonce: ch.nonce, address, signature: b64(ed25519.sign(new TextEncoder().encode(ch.message), kp.secretKey.slice(0, 32))) } })).json() as any;
  return { kp, address, auth: { authorization: `Bearer ${v.token}` } };
}

describe.skipIf(!live)('live: CoinGecko-led intelligence and real mainnet reads', () => {
  let h: H; let rich = ''; let richUsdc = 0n;
  beforeAll(async () => {
    h = await createHarness();
    const r = await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${BONK}/top_holders?holders=10`, { headers: { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY! } });
    rich = ((await r.json()) as any).data.attributes.holders[0].address;
    richUsdc = (await services(h.env).rpc.tokenBalances(rich)).balances.find(b => b.mint === MAINNET.usdc.mint)?.amount ?? 0n;
  });

  it('public address analysis: verified balances + CoinGecko valuation + provenance + attribution', async () => {
    const r = await h.call(`/v1/wallet/${rich}?currency=ngn`); expect(r.status).toBe(200); const v = await r.json() as any;
    expect(v.holdings.length).toBeGreaterThan(3); expect(v.attribution.text).toMatch(/CoinGecko/);
    expect(v.provenance.map((p: any) => p.source)).toEqual(expect.arrayContaining(['helius', 'coingecko']));
    expect(BigInt(v.summary.referenceTotalMicroUsd)).toBeGreaterThan(0n);
    expect(BigInt(v.summary.accessibleMicroUsd)).toBeLessThanOrEqual(BigInt(v.summary.referenceTotalMicroUsd));
    expect(v.fiatPerUsd).not.toBeNull(); expect(BigInt(v.summary.referenceTotalFiatMinor)).toBeGreaterThan(0n);
  });

  it('CoinGecko is indispensable: with the adapter disabled, valuation/flags/planning visibly degrade while Solana ownership stays', async () => {
    const { cg } = services(h.env);
    const withCg = await (await h.call(`/v1/wallet/${rich}?currency=gbp`)).json() as any;
    cg.disabled = true;
    const without = await (await h.call(`/v1/wallet/${rich}?currency=eur`)).json() as any;
    cg.disabled = false;
    // Solana ownership and balances survive
    expect(without.holdings.length).toBe(withCg.holdings.length);
    expect(without.holdings.map((x: any) => x.mint).sort()).toEqual(withCg.holdings.map((x: any) => x.mint).sort());
    // CoinGecko-derived intelligence is lost, explicitly (unknown, not zero)
    const nonUsdc = without.holdings.filter((x: any) => x.mint !== MAINNET.usdc.mint);
    expect(nonUsdc.every((x: any) => x.status === 'unpriced' && x.referenceMicroUsd === null && x.flags.includes('no_reference_price'))).toBe(true);
    expect(BigInt(without.summary.referenceTotalMicroUsd)).toBeLessThan(BigInt(withCg.summary.referenceTotalMicroUsd));
    expect(without.fiatPerUsd).toBeNull(); expect(without.summary.referenceTotalFiatMinor).toBeNull();
    expect(without.holdings.some((x: any) => x.evidence)).toBe(false);
    expect(withCg.holdings.some((x: any) => x.evidence?.poolLiquidityUsd !== undefined)).toBe(true);
    expect(without.provenance.find((p: any) => p.source === 'coingecko').confidence).toBe('unavailable');
  });

  it('naive spot valuation overstates what is actually accessible at size (amount-specific quotes)', async () => {
    const v = await (await h.call(`/v1/wallet/${rich}?currency=usd`)).json() as any;
    expect(BigInt(v.summary.quoteGapMicroUsd) + BigInt(v.summary.unquotedReferenceMicroUsd)).toBeGreaterThan(0n);
    const gapped = v.holdings.filter((x: any) => x.flags.includes('wide_quote_gap')); expect(gapped.length).toBeGreaterThan(0);
    expect(gapped[0].explanation.join(' ')).toMatch(/less than the reference value|pool depth/);
  });

  it('CoinGecko on-chain price endpoint: returns mint-keyed prices with pool reserve for known tokens, nothing for a made-up mint', async () => {
    const r = await services(h.env).cg.onchainPrices([BONK, MAINNET.earnUsdcFToken, '1nc1nerator11111111111111111111111111111111']);
    expect(r.data).not.toBeNull(); expect(Number(r.data!.get(BONK)!.priceUsd.v)).toBeGreaterThan(0); expect(r.data!.get(BONK)!.liquidityUsd).toBeGreaterThan(0);
    expect(r.data!.has('1nc1nerator11111111111111111111111111111111')).toBe(false); // unknown mint stays unknown
  });
  it('token detail exposes CoinGecko pool/holder/volatility evidence', async () => {
    const j = await (await h.call(`/v1/market/token/${BONK}`)).json() as any;
    expect(j.evidence.poolLiquidityUsd).toBeGreaterThan(0); expect(j.evidence.top10HolderPct).toBeGreaterThan(0); expect(j.evidence.rangeBps7d).toBeGreaterThan(0); expect(j.price.usd).toBeTruthy();
  });

  it('NGN-denominated request is re-priced from a timestamped CoinGecko rate and quoted with exact USDC terms (non-broadcast mainnet simulation)', async () => {
    const owner = await login(h); const inv = await (await h.call('/v1/invoices', { method: 'POST', headers: owner.auth, json: { title: 'Design work', recipient: owner.address, mode: 'fiat_reference', fiatAmountMinor: '1000000', fiatCurrency: 'ngn' } })).json() as any;
    const pub = await (await h.call(`/v1/pay/${inv.id}`)).json() as any; expect(pub.terms.indicativeUsdcBase).toBeTruthy(); expect(pub.notice).toMatch(/no fiat payout/i);
    const q = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: inv.id, payer: rich, inputMint: MAINNET.wsol.mint, slippageBps: 50 } });
    const body = await q.json() as any; expect(q.status, JSON.stringify(body)).toBe(200);
    expect(BigInt(body.requiredUsdcBase)).toBeGreaterThan(5_000_000n); expect(BigInt(body.requiredUsdcBase)).toBeLessThan(20_000_000n); // NGN 10,000 ≈ USD 7–8
    expect(body.fx.currency).toBe('ngn'); expect(body.fx.updatedAt).toBeTruthy();
    expect(BigInt(body.disclosure.minOutBase)).toBeGreaterThanOrEqual(BigInt(body.requiredUsdcBase));
    expect(body.simulation.ok).toBe(true); expect(body.disclosure.route).toBeTruthy();
    // independent decode of the transaction we are about to ask a wallet to sign
    const tx = VersionedTransaction.deserialize(Buffer.from(body.unsignedTransaction, 'base64'));
    expect(tx.message.staticAccountKeys[0]!.toBase58()).toBe(rich); expect(tx.message.header.numRequiredSignatures).toBe(1);
    const row = await h.DB.prepare('SELECT state, signature FROM payment_attempts WHERE id=?').bind(body.intentId).first<any>(); expect(row).toMatchObject({ state: 'simulated', signature: null });
    // the invoice must NOT be paid by a simulation
    expect(((await (await h.call(`/v1/pay/${inv.id}`)).json()) as any).state).toBe('quoted');
  });

  it('tampered or foreign-signed submissions are rejected before any broadcast; the attempt stays unsent', async () => {
    const owner = await login(h); const inv = await (await h.call('/v1/invoices', { method: 'POST', headers: owner.auth, json: { title: 'x', recipient: owner.address, mode: 'usdc_fixed', usdcBase: '5000000' } })).json() as any;
    const q = await (await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: inv.id, payer: rich, inputMint: MAINNET.wsol.mint, slippageBps: 50 } })).json() as any;
    expect(q.intentId, JSON.stringify(q)).toBeTruthy();
    const evil = Keypair.generate(); const bh = (await services(h.env).rpc.latestBlockhash()).blockhash;
    // (1) a different message (drain-style SOL transfer) signed by an attacker
    const drain = new VersionedTransaction(new TransactionMessage({ payerKey: evil.publicKey, recentBlockhash: bh, instructions: [SystemProgram.transfer({ fromPubkey: evil.publicKey, toPubkey: evil.publicKey, lamports: 1 })] }).compileToV0Message()); drain.sign([evil]);
    const r1 = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: b64(drain.serialize()) } }); expect(r1.status).toBe(422);
    expect(((await r1.json()) as any).error.code).toMatch(/MESSAGE_SUBSTITUTED|PROGRAM_NOT_ALLOWED|SIGNERS|FEE_PAYER/);
    // (2) the exact reviewed message but signed by the wrong key
    const reviewed = VersionedTransaction.deserialize(Buffer.from(q.unsignedTransaction, 'base64')); reviewed.signatures[0] = ed25519.sign(reviewed.message.serialize(), evil.secretKey.slice(0, 32));
    const r2 = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: b64(reviewed.serialize()) } }); expect(r2.status).toBe(422); expect(((await r2.json()) as any).error.code).toBe('BAD_SIGNATURE');
    // (3) the exact reviewed message with no signature at all
    const unsigned = await h.call('/v1/transactions/submit', { method: 'POST', json: { intentId: q.intentId, signedTransaction: q.unsignedTransaction } }); expect(unsigned.status).toBe(422);
    const row = await h.DB.prepare('SELECT state, signature FROM payment_attempts WHERE id=?').bind(q.intentId).first<any>(); expect(row).toMatchObject({ state: 'simulated', signature: null });
    expect(VersionedMessage.deserialize(Buffer.from(Buffer.from(q.unsignedTransaction, 'base64').subarray(65))).staticAccountKeys.length).toBeGreaterThan(3);
  });

  it('direct USDC payment: simulated against live state; unfunded payer gets a clear explanation, not a fake success', async () => {
    const owner = await login(h); const inv = await (await h.call('/v1/invoices', { method: 'POST', headers: owner.auth, json: { title: 'x', recipient: owner.address, mode: 'usdc_fixed', usdcBase: '1000000' } })).json() as any;
    const broke = Keypair.generate().publicKey.toBase58();
    const r = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: inv.id, payer: broke, inputMint: MAINNET.usdc.mint } }); expect(r.status).toBe(422);
    expect(((await r.json()) as any).error.code).toMatch(/NO_SOL_FOR_FEES|SIMULATION_FAILED|NO_BALANCE/);
    if (richUsdc >= 1_000_000n) {
      const ok = await h.call('/v1/quotes', { method: 'POST', json: { invoiceId: inv.id, payer: rich, inputMint: MAINNET.usdc.mint } }); const b = await ok.json() as any; expect(ok.status, JSON.stringify(b)).toBe(200);
      const tx = VersionedTransaction.deserialize(Buffer.from(b.unsignedTransaction, 'base64')); const last = tx.message.compiledInstructions.at(-1)!; const keys = tx.message.staticAccountKeys;
      expect(keys[last.programIdIndex]!.toBase58()).toBe(MAINNET.programs.token);
      const destAta = getAssociatedTokenAddressSync(new PublicKey(MAINNET.usdc.mint), new PublicKey(owner.address)).toBase58(); expect(keys[last.accountKeyIndexes[2]!]!.toBase58()).toBe(destAta);
      expect(b.disclosure.route).toBe('Direct USDC transfer'); expect(b.simulation.ok).toBe(true);
    }
  });

  it('Earn: live market (verified on-chain), position read, and a simulated validated deposit intent', async () => {
    const m = await (await h.call('/v1/earn/markets')).json() as any; const mk = m.markets[0];
    expect(mk.asset).toBe(MAINNET.usdc.mint); expect(mk.fToken).toBe(MAINNET.earnUsdcFToken); expect(mk.onChainVerified).toBe(true); expect(mk.totalRateBps).toBeGreaterThan(0); expect(m.risk.join(' ')).toMatch(/not guaranteed/i);
    const pos = await (await h.call(`/v1/earn/positions?owner=${rich}`)).json() as any; expect(pos.position.shares).toBeDefined();
    if (richUsdc >= 1_000_000n) {
      const r = await h.call('/v1/earn/intents', { method: 'POST', json: { action: 'deposit', owner: rich, amountBase: '1000000' } }); const b = await r.json() as any; expect(r.status, JSON.stringify(b)).toBe(200);
      expect(b.simulation.ok).toBe(true); expect(b.notice).toMatch(/not guaranteed/i);
    }
    const wd = await h.call('/v1/earn/intents', { method: 'POST', json: { action: 'withdraw', owner: Keypair.generate().publicKey.toBase58(), amountBase: '1000000' } }); expect(wd.status).toBe(422); expect(((await wd.json()) as any).error.code).toBe('NO_POSITION');
  });

  it('plan coverage uses verified wallet value; pending income and Earn do not increase spendable balance', async () => {
    const u = await login(h);
    await h.DB.prepare("INSERT INTO wallet_links (user_id,address,source,verified_at) VALUES (?,?, 'external_signed', '2026')").bind(`wallet:${u.address}`, rich).run(); // read-only public address for the plan demo
    for (const [t, amt, d, p] of [['Rent', '30000000', '2026-12-28', 1], ['School fees', '25000000', '2027-01-05', 1], ['Family', '20000000', '2027-01-10', 2]] as const)
      await h.call('/v1/bills', { method: 'POST', headers: u.auth, json: { title: t, amountMinor: amt, currency: 'ngn', dueDate: d, priority: p } });
    await h.call('/v1/invoices', { method: 'POST', headers: u.auth, json: { title: 'Pending', recipient: u.address, mode: 'usdc_fixed', usdcBase: '999000000000' } }).catch(() => undefined);
    const r = await h.call('/v1/plan/coverage?currency=ngn', { headers: u.auth }); const j = await r.json() as any; expect(r.status, JSON.stringify(j).slice(0, 300)).toBe(200);
    expect(j.plan.dataKnown).toBe(true); expect(j.plan.billCount).toBe(3); expect(j.plan.headline).toMatch(/bills? (is|are) covered/); expect(j.note).toMatch(/never increase spendable/);
    const allocated = j.plan.bills.reduce((a: bigint, b: any) => a + BigInt(b.allocatedMinor), 0n); expect(allocated).toBeLessThanOrEqual(BigInt(j.accessibleFiatMinor));
  });

  it('health reports live provider status, quota and attribution', async () => {
    const j = await (await h.call('/v1/health')).json() as any; expect(j.helius.ok).toBe(true); expect(j.coingecko.ok).toBe(true); expect(j.coingecko.remainingCalls).toBeGreaterThan(0); expect(j.attribution.url).toMatch(/coingecko/);
  });
}, 120_000);
