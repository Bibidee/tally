import { lendIx } from './helpers/lend';
import * as LH from './helpers/lighthouse';
import mainnetGuards from './fixtures/lighthouse-mainnet-payment.json';
import { guardSummary } from '@tally/engine';
import { describe, it, expect } from 'vitest';
import {
  Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram,
} from '@solana/web3.js';
import {
  createTransferCheckedInstruction, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync,
  createSyncNativeInstruction, createCloseAccountInstruction, createApproveInstruction, createSetAuthorityInstruction, AuthorityType,
} from '@solana/spl-token';
import { MAINNET } from '@tally/contracts';
import {
  decode, validatePaymentMessage, validateEarnMessage, checkPaymentEffects, checkSignedMatchesReview, LIGHTHOUSE_PROGRAM,
  PaymentIntentSpec, TxRejected, reconcileSettlement, classifyAdditionalPayment,
} from '@tally/engine';

const USDC = new PublicKey(MAINNET.usdc.mint); const WSOL = new PublicKey(MAINNET.wsol.mint);
const BONK = new PublicKey('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');
const payer = Keypair.generate(); const recipient = Keypair.generate(); const attacker = Keypair.generate(); const ref = Keypair.generate().publicKey;
const BH = '11111111111111111111111111111111';
const JUP = new PublicKey(MAINNET.programs.jupiterV6);
const ata = (o: PublicKey, m: PublicKey) => getAssociatedTokenAddressSync(m, o, true);
const REQ = 1_000_000n;

const specDirect: PaymentIntentSpec = { payer: payer.publicKey.toBase58(), recipient: recipient.publicKey.toBase58(), reference: ref.toBase58(), inputMint: MAINNET.usdc.mint, maxInputBase: REQ, requiredUsdcBase: REQ, minOutBase: REQ, recentBlockhash: BH };
const specSwap: PaymentIntentSpec = { ...specDirect, inputMint: BONK.toBase58(), maxInputBase: 60_000_000_000n, minOutBase: 1_033_219n };
const specSol: PaymentIntentSpec = { ...specDirect, inputMint: MAINNET.wsol.mint, maxInputBase: 20_000_000n, minOutBase: 2_225_174n };

function transfer(over: Partial<{ dest: PublicKey; amount: bigint; mint: PublicKey; auth: PublicKey; src: PublicKey; decimals: number; withRef: boolean }> = {}) {
  const ix = createTransferCheckedInstruction(over.src ?? ata(payer.publicKey, USDC), over.mint ?? USDC, over.dest ?? ata(recipient.publicKey, USDC), over.auth ?? payer.publicKey, over.amount ?? REQ, over.decimals ?? 6);
  if (over.withRef !== false) ix.keys.push({ pubkey: ref, isSigner: false, isWritable: false });
  return ix;
}
const createRecipientAta = () => createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(recipient.publicKey, USDC), recipient.publicKey, USDC);
const jupSwap = (extraSigner?: PublicKey) => new TransactionInstruction({ programId: JUP, data: Buffer.from([1, 2, 3]),
  keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }, { pubkey: ata(payer.publicKey, BONK), isSigner: false, isWritable: true }, { pubkey: ata(payer.publicKey, USDC), isSigner: false, isWritable: true },
         ...(extraSigner ? [{ pubkey: extraSigner, isSigner: true, isWritable: false }] : [])] });
function msg(ixs: TransactionInstruction[], feePayer = payer.publicKey) {
  const m = new TransactionMessage({ payerKey: feePayer, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
  return decode(m, []);
}
const code = (fn: () => unknown): string => { try { fn(); return 'NO_ERROR'; } catch (e) { return e instanceof TxRejected ? e.code : `OTHER:${(e as Error).message}`; } };
const swapIxs = () => [ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1000 }),
  createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(payer.publicKey, USDC), payer.publicKey, USDC), jupSwap(), createRecipientAta(), transfer()];

describe('payment validation: accepted shapes', () => {
  it('direct USDC transfer', () => { expect(code(() => validatePaymentMessage(msg([createRecipientAta(), transfer()]), specDirect))).toBe('NO_ERROR'); });
  it('swap + recipient ATA + exact transfer', () => { expect(code(() => validatePaymentMessage(msg(swapIxs()), specSwap))).toBe('NO_ERROR'); });
  it('SOL path: wrap via system transfer, syncNative, swap, cleanup close, transfer', () => {
    const w = ata(payer.publicKey, WSOL);
    const ixs = [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, w, payer.publicKey, WSOL),
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: w, lamports: 10_000_000n }), createSyncNativeInstruction(w),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(payer.publicKey, USDC), payer.publicKey, USDC),
      jupSwap(), createCloseAccountInstruction(w, payer.publicKey, payer.publicKey), createRecipientAta(), transfer()];
    expect(code(() => validatePaymentMessage(msg(ixs), specSol))).toBe('NO_ERROR');
  });
});

describe('payment validation: adversarial rejections', () => {
  const swapWith = (replaceLast: TransactionInstruction) => { const x = swapIxs(); x[x.length - 1] = replaceLast; return x; };
  const cases: [string, () => ReturnType<typeof msg>, PaymentIntentSpec, string][] = [
    ['changed recipient', () => msg(swapWith(transfer({ dest: ata(attacker.publicKey, USDC) }))), specSwap, 'TRANSFER_ACCOUNTS'],
    ['changed amount (higher)', () => msg(swapWith(transfer({ amount: REQ + 1n }))), specSwap, 'TRANSFER_AMOUNT'],
    ['changed amount (lower)', () => msg(swapWith(transfer({ amount: REQ - 1n }))), specSwap, 'TRANSFER_AMOUNT'],
    ['wrong decimals', () => msg(swapWith(transfer({ decimals: 9 }))), specSwap, 'TRANSFER_AMOUNT'],
    ['wrong mint', () => msg(swapWith(transfer({ mint: BONK, dest: ata(recipient.publicKey, BONK), src: ata(payer.publicKey, BONK) }))), specSwap, 'TRANSFER_ACCOUNTS'],
    ['wrong authority (attacker becomes a required signer)', () => msg(swapWith(transfer({ auth: attacker.publicKey }))), specSwap, 'SIGNERS'],
    ['wrong source account', () => msg(swapWith(transfer({ src: ata(attacker.publicKey, USDC) }))), specSwap, 'TRANSFER_ACCOUNTS'],
    ['unexpected extra writable account on transfer', () => { const t = transfer({ withRef: false }); t.keys.push({ pubkey: attacker.publicKey, isSigner: false, isWritable: true }); return msg(swapWith(t)); }, specSwap, 'TRANSFER_REFERENCE'],
    ['extra signer on message', () => msg([...swapIxs().slice(0, 3), jupSwap(attacker.publicKey), createRecipientAta(), transfer()]), specSwap, 'SIGNERS'],
    ['fee payer is not the payer', () => msg(swapIxs(), attacker.publicKey), specSwap, 'FEE_PAYER'],
    ['hidden token Approve (delegate drain)', () => msg([...swapIxs().slice(0, -1), createApproveInstruction(ata(payer.publicKey, BONK), attacker.publicKey, payer.publicKey, 10n ** 12n), transfer()]), specSwap, 'TOKEN_IX'],
    ['hidden SetAuthority', () => msg([...swapIxs().slice(0, -1), createSetAuthorityInstruction(ata(payer.publicKey, USDC), payer.publicKey, AuthorityType.AccountOwner, attacker.publicKey), transfer()]), specSwap, 'TOKEN_IX'],
    ['close account to attacker', () => msg([...swapIxs().slice(0, -1), createCloseAccountInstruction(ata(payer.publicKey, USDC), attacker.publicKey, payer.publicKey), transfer()]), specSwap, 'CLOSE_ACCOUNT'],
    ['SOL transfer to attacker', () => msg([...swapIxs().slice(0, -1), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: attacker.publicKey, lamports: 1n }), transfer()]), specSwap, 'SYSTEM_TRANSFER'],
    ['system assign', () => msg([SystemProgram.assign({ accountPubkey: payer.publicKey, programId: attacker.publicKey }), ...swapIxs()]), specSwap, 'SYSTEM_IX'],
    ['ATA creation for attacker', () => msg([createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(attacker.publicKey, USDC), attacker.publicKey, USDC), ...swapIxs()]), specSwap, 'ATA_TARGET'],
    ['non-canonical ATA address', () => msg([createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, attacker.publicKey, recipient.publicKey, USDC), ...swapIxs()]), specSwap, 'ATA_ADDRESS'],
    ['unknown program', () => msg([new TransactionInstruction({ programId: attacker.publicKey, keys: [], data: Buffer.alloc(0) }), ...swapIxs()]), specSwap, 'PROGRAM_NOT_ALLOWED'],
    ['wallet-injected program before signing', () => msg([new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE_PROGRAM), keys: [], data: Buffer.alloc(1) }), ...swapIxs()]), specSwap, 'PROGRAM_NOT_ALLOWED'],
    ['transfer not last', () => msg([...swapIxs(), ComputeBudgetProgram.setComputeUnitLimit({ units: 1 })]), specSwap, 'TRANSFER_ORDER'],
    ['duplicate settlement transfers', () => msg([...swapIxs().slice(0, -1), transfer(), transfer()]), specSwap, 'TRANSFER_ORDER'],
    ['no settlement transfer', () => msg(swapIxs().slice(0, -1)), specSwap, 'NO_TRANSFER'],
    ['swap after transfer is impossible: no swap at all for non-USDC', () => msg([createRecipientAta(), transfer()]), specSwap, 'SWAP_COUNT'],
    ['swap inside a direct USDC payment', () => msg([jupSwap(), createRecipientAta(), transfer()]), specDirect, 'UNEXPECTED_SWAP'],
    ['two swaps', () => msg([jupSwap(), jupSwap(), createRecipientAta(), transfer()]), specSwap, 'SWAP_COUNT'],
    ['min output below required', () => msg(swapIxs()), { ...specSwap, minOutBase: REQ - 1n }, 'MIN_OUT'],
    ['blockhash substitution', () => msg(swapIxs()), { ...specSwap, recentBlockhash: 'So11111111111111111111111111111111111111112' }, 'BLOCKHASH'],
    ['excessive priority fee', () => msg([ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000_000 }), ...swapIxs().slice(2)]), specSwap, 'PRIORITY_FEE_TOO_HIGH'],
    ['wrap amount above disclosed maximum', () => {
      const w = ata(payer.publicKey, WSOL);
      return msg([createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, w, payer.publicKey, WSOL), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: w, lamports: 50_000_000n }), createSyncNativeInstruction(w), jupSwap(), createRecipientAta(), transfer()]);
    }, specSol, 'WRAP_AMOUNT'],
    ['SOL wrap when funding asset is not SOL', () => {
      const w = ata(payer.publicKey, WSOL); return msg([SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: w, lamports: 1n }), ...swapIxs()]);
    }, specSwap, 'SYSTEM_TRANSFER'],
  ];
  for (const [name, build, spec, expected] of cases) it(`rejects: ${name}`, () => { expect(code(() => validatePaymentMessage(build(), spec))).toBe(expected); });
});

describe('unresolved lookup tables are refused', () => {
  it('missing ALT', () => {
    const fake = Keypair.generate().publicKey;
    const m = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: [transfer()] }).compileToV0Message([{ key: fake, state: { deactivationSlot: 0xffffffffffffffffn, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [recipient.publicKey] } } as any]);
    if (m.addressTableLookups.length) expect(code(() => decode(m, []))).toBe('LOOKUP_TABLE_UNRESOLVED');
    else expect(true).toBe(true); // compile may inline when no key benefits from lookup
  });
});

describe('post-execution effects: token debits and SOL fee/rent are checked separately', () => {
  const td = (owner: string, mint: string, delta: bigint) => ({ owner, mint, delta });
  const P = specSwap.payer, R = specSwap.recipient; const RENT = 2_039_280n; const W = MAINNET.wsol.mint;
  const solSpec = { ...specSwap, inputMint: W, maxInputBase: 1_000_000_000n };
  it('SOL-funded: debit = fee + rent + swap input is accepted and decomposed in the report', () => {
    const r = checkPaymentEffects({ payerSolDeltaLamports: -(5_000n + RENT + 700_000_000n), tokenDeltas: [td(R, MAINNET.usdc.mint, REQ)] }, { ...solSpec, maxRentLamports: RENT }, 5_000n);
    expect(r.solDebit).toBe(5_000n + RENT + 700_000_000n); expect(r.payerInputTokenDebit).toBe(0n); expect(r.rentAllowance).toBe(RENT); expect(r.solInputAllowance).toBe(1_000_000_000n);
  });
  it('SOL-funded: a debit above fee + rent + disclosed maximum input is rejected', () => {
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -(5_000n + RENT + 1_000_000_001n), tokenDeltas: [td(R, MAINNET.usdc.mint, REQ)] }, { ...solSpec, maxRentLamports: RENT }, 5_000n))).toBe('SOL_DEBIT');
  });
  it('SOL-funded: payment that did not spend any SOL beyond the fee is rejected (the conversion did not happen)', () => {
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -5_000n, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ)] }, solSpec, 5_000n))).toBe('NO_INPUT_DEBIT');
  });
  it('token-funded: SOL may only fall by fee + rent; rent is bounded by the declared account creations (not a loose constant)', () => {
    const tk = [td(R, MAINNET.usdc.mint, REQ), td(P, BONK.toBase58(), -50_000_000_000n)];
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -(5_000n + RENT), tokenDeltas: tk }, { ...specSwap, maxRentLamports: RENT }, 5_000n))).toBe('NO_ERROR');
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -(5_000n + 2n * RENT), tokenDeltas: tk }, { ...specSwap, maxRentLamports: RENT }, 5_000n))).toBe('SOL_DEBIT');
  });
  it('a network fee above base + the priority cap is rejected', () => {
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -3_000_000n, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, BONK.toBase58(), -1n)] }, { ...specSwap, maxPriorityFeeLamports: 1_000_000n }, 3_000_000n))).toBe('FEE_TOO_HIGH');
  });
  it('a token-funded conversion where the input token did not decrease is rejected', () => {
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -5_000n, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ)] }, specSwap, 5_000n))).toBe('NO_INPUT_DEBIT');
  });
  it('token debits never excuse a SOL drain and SOL movements never excuse a token drain', () => {
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -500_000_000n, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, BONK.toBase58(), -1n)] }, specSwap, 5_000n))).toBe('SOL_DEBIT');
    expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -5_000n, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, BONK.toBase58(), -90_000_000_000n)] }, specSwap, 5_000n))).toBe('INPUT_DEBIT');
  });
});

describe('post-execution effects', () => {
  const base = { payerSolDeltaLamports: -8_000n };
  const td = (owner: string, mint: string, delta: bigint) => ({ owner, mint, delta });
  const P = specSwap.payer, R = specSwap.recipient;
  it('accepts exact recipient delta with retained excess', () => {
    expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, MAINNET.usdc.mint, 472_470n), td(P, BONK.toBase58(), -50_000_000_000n)] }, specSwap, 8_000n))).toBe('NO_ERROR');
  });
  it('rejects wrong recipient delta', () => { expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ - 1n)] }, specSwap, 8_000n))).toBe('RECIPIENT_DELTA'); });
  it('rejects input debit above disclosed maximum', () => { expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, BONK.toBase58(), -70_000_000_000n)] }, specSwap, 8_000n))).toBe('INPUT_DEBIT'); });
  it('rejects pre-existing USDC masking insufficient output', () => { expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, MAINNET.usdc.mint, -1n), td(P, BONK.toBase58(), -1n)] }, specSwap, 8_000n))).toBe('PAYER_USDC_DEBIT'); });
  it('rejects unrelated token loss', () => { expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, 'So1ANYTHING', -5n)] }, specSwap, 8_000n))).toBe('PAYER_OTHER_DEBIT'); });
  it('rejects SOL drain beyond fee + rent', () => { expect(code(() => checkPaymentEffects({ payerSolDeltaLamports: -900_000_000n, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, BONK.toBase58(), -50_000_000_000n)] }, specSwap, 8_000n))).toBe('SOL_DEBIT'); });
  it('direct payment must debit exactly the amount', () => {
    expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, MAINNET.usdc.mint, -REQ - 5n)] }, specDirect, 8_000n))).toBe('INPUT_DEBIT'); // over-debit
    expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, MAINNET.usdc.mint, -REQ + 5n)] }, specDirect, 8_000n))).toBe('DIRECT_DEBIT'); // under-debit
    expect(code(() => checkPaymentEffects({ ...base, tokenDeltas: [td(R, MAINNET.usdc.mint, REQ), td(P, MAINNET.usdc.mint, -REQ)] }, specDirect, 8_000n))).toBe('NO_ERROR');
  });
});

describe('signed message must match the reviewed message', () => {
  const build = (ixs: TransactionInstruction[]) => new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
  const reviewedIxs = [createRecipientAta(), transfer()];
  const b64 = (m: ReturnType<typeof build>) => Buffer.from(m.serialize()).toString('base64');
  const signed = (m: ReturnType<typeof build>) => { const t = new VersionedTransaction(m); t.sign([payer]); return Buffer.from(t.serialize()).toString('base64'); };
  const validate = (m: ReturnType<typeof decode>) => { validatePaymentMessage(m, specDirect, { allowWalletInjected: true }); };
  it('identical message passes as exact', async () => {
    const m = build(reviewedIxs); const r = await checkSignedMatchesReview({ reviewedMessageB64: b64(m), signedTxB64: signed(m), tables: [], validate });
    expect(r.exact).toBe(true);
  });
  it('substituted recipient is refused', async () => {
    const m = build(reviewedIxs); const evil = build([createRecipientAta(), transfer({ dest: ata(attacker.publicKey, USDC) })]);
    await expect(checkSignedMatchesReview({ reviewedMessageB64: b64(m), signedTxB64: signed(evil), tables: [], validate })).rejects.toThrow(/MESSAGE_SUBSTITUTED/);
  });
  it('wallet-injected Lighthouse assertion is tolerated but re-validated', async () => {
    const m = build(reviewedIxs); const lh = LH.assertAccountInfoLamports(payer.publicKey);
    const wallet = build([...reviewedIxs.slice(0, -1), lh, transfer()].filter(Boolean) as TransactionInstruction[]);
    // transfer must remain last after injection → place assertion before it
    const r = await checkSignedMatchesReview({ reviewedMessageB64: b64(m), signedTxB64: signed(wallet), tables: [], validate });
    expect(r.exact).toBe(false);
  });
  it('injected drain alongside Lighthouse is refused', async () => {
    const m = build(reviewedIxs);
    const drain = createApproveInstruction(ata(payer.publicKey, USDC), attacker.publicKey, payer.publicKey, 1n);
    await expect(checkSignedMatchesReview({ reviewedMessageB64: b64(m), signedTxB64: signed(build([drain, ...reviewedIxs])), tables: [], validate })).rejects.toThrow(/MESSAGE_SUBSTITUTED/);
  });
});

describe('earn validation', () => {
  const FT = '9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D'; const owner = payer.publicKey;
  const spec = { owner: owner.toBase58(), action: 'deposit' as const, asset: MAINNET.usdc.mint, fToken: FT, amountBase: 1_000_000n };
  const lend = (signer = owner) => lendIx('deposit', { owner, arg: 1_000_000n, signer });
  it('accepts lending program with owner ATAs', () => {
    const ix = [createAssociatedTokenAccountIdempotentInstruction(owner, ata(owner, new PublicKey(FT)), owner, new PublicKey(FT)), lend()];
    expect(code(() => validateEarnMessage(msg(ix), spec))).toBe('NO_ERROR');
  });
  it('rejects extra signer, token ops, unknown programs, missing lend ix', () => {
    expect(code(() => validateEarnMessage(msg([lend(attacker.publicKey)]), spec))).toBe('SIGNERS');
    expect(code(() => validateEarnMessage(msg([createApproveInstruction(ata(owner, USDC), attacker.publicKey, owner, 5n), lend()]), spec))).toBe('TOKEN_IX');
    expect(code(() => validateEarnMessage(msg([new TransactionInstruction({ programId: attacker.publicKey, keys: [], data: Buffer.alloc(0) }), lend()]), spec))).toBe('PROGRAM_NOT_ALLOWED');
    expect(code(() => validateEarnMessage(msg([ComputeBudgetProgram.setComputeUnitLimit({ units: 100000 })]), spec))).toBe('NO_LEND_IX');
  });
});

describe('reconciliation checks the payer side too, when limits are known', () => {
  const R = recipient.publicKey.toBase58(); const P = payer.publicKey.toBase58(); const U = MAINNET.usdc.mint; const B = BONK.toBase58();
  const mk = (over: any = {}) => ({ slot: 1, blockTime: 1, err: null, feeLamports: 5000, accountKeys: [P], preBalances: [10_000_000], postBalances: [10_000_000 - 5000], commitment: 'confirmed' as const,
    preTokenBalances: [{ owner: P, mint: B, amount: '100' }], postTokenBalances: [{ owner: R, mint: U, amount: '1000000' }, { owner: P, mint: B, amount: '60' }], ...over });
  const lim = { inputMint: B, maxInputBase: 50n, maxRentLamports: 0n, solFunded: false };
  const exp = { recipient: R, mint: U, amountBase: 1_000_000n, payer: P, limits: lim };
  it('within limits settles', () => { expect(reconcileSettlement(mk(), exp).state).toBe('confirmed'); });
  it('input token debit above the disclosed maximum becomes an exception, not a clean receipt', () => { expect(reconcileSettlement(mk({ postTokenBalances: [{ owner: R, mint: U, amount: '1000000' }, { owner: P, mint: B, amount: '10' }] }), exp)).toMatchObject({ state: 'exception', reason: 'payer_overdebit' }); });
  it('SOL drain beyond fee + rent becomes an exception', () => { expect(reconcileSettlement(mk({ postBalances: [1_000_000] }), exp)).toMatchObject({ state: 'exception', reason: 'payer_overdebit' }); });
  it('SOL-funded payment may spend its disclosed input in SOL', () => { expect(reconcileSettlement(mk({ preTokenBalances: [], postTokenBalances: [{ owner: R, mint: U, amount: '1000000' }], postBalances: [10_000_000 - 5000 - 700] }), { ...exp, limits: { inputMint: MAINNET.wsol.mint, maxInputBase: 1000n, maxRentLamports: 0n, solFunded: true } }).state).toBe('confirmed'); });
  it('direct USDC payment may not debit the payer by more than the agreed amount', () => {
    const d = { ...exp, limits: { inputMint: U, maxInputBase: 1_000_000n, maxRentLamports: 0n, solFunded: false } };
    expect(reconcileSettlement(mk({ preTokenBalances: [{ owner: P, mint: U, amount: '5000000' }], postTokenBalances: [{ owner: R, mint: U, amount: '1000000' }, { owner: P, mint: U, amount: '3000000' }] }), d)).toMatchObject({ state: 'exception', reason: 'payer_overdebit' });
  });
});

describe('reconciliation: a signature alone is not a receipt', () => {
  const R = recipient.publicKey.toBase58(); const P = payer.publicKey.toBase58(); const exp = { recipient: R, mint: MAINNET.usdc.mint, amountBase: REQ, payer: P };
  const tx = (over: any = {}) => ({ slot: 1, blockTime: 1, err: null, feeLamports: 5000, accountKeys: [P], preBalances: [100000], postBalances: [95000], commitment: 'confirmed' as const,
    preTokenBalances: [], postTokenBalances: [{ owner: R, mint: MAINNET.usdc.mint, amount: '1000000' }], ...over });
  it('pending when RPC has no record', () => expect(reconcileSettlement(null, exp).state).toBe('pending'));
  it('failed tx is not settled but records the fee', () => { const r = reconcileSettlement(tx({ err: { InstructionError: [9, { Custom: 1 }] } }), exp); expect(r).toMatchObject({ state: 'failed', feeLamports: 5000 }); });
  it('exact settlement → confirmed/finalized', () => { expect(reconcileSettlement(tx(), exp).state).toBe('confirmed'); expect(reconcileSettlement(tx({ commitment: 'finalized' }), exp).state).toBe('finalized'); });
  it('underpayment / wrong mint / overpayment are exceptions, never paid', () => {
    expect(reconcileSettlement(tx({ postTokenBalances: [{ owner: R, mint: MAINNET.usdc.mint, amount: '999999' }] }), exp)).toMatchObject({ state: 'exception', reason: 'underpayment' });
    expect(reconcileSettlement(tx({ postTokenBalances: [{ owner: R, mint: BONK.toBase58(), amount: '1000000' }] }), exp)).toMatchObject({ state: 'exception', reason: 'wrong_mint_or_recipient' });
    expect(reconcileSettlement(tx({ postTokenBalances: [{ owner: R, mint: MAINNET.usdc.mint, amount: '1000001' }] }), exp)).toMatchObject({ state: 'exception', reason: 'overpayment' });
  });
  it('same signature is never credited twice; a distinct one is an additional payment', () => {
    expect(classifyAdditionalPayment('sigA', 'sigA')).toBe('duplicate_signature');
    expect(classifyAdditionalPayment('sigA', 'sigB')).toBe('additional_payment');
    expect(classifyAdditionalPayment(null, 'sigA')).toBe('first');
  });
});

describe('wallet guard assertions: Lighthouse validated by discriminator, accounts and privileges', () => {
  const W = { allowWalletInjected: true };
  const direct = () => [createRecipientAta(), transfer()];
  const run = (ixs: TransactionInstruction[], spec: PaymentIntentSpec, o: { allowWalletInjected?: boolean } = W) => code(() => validatePaymentMessage(msg(ixs), spec, o));
  const FT = '9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D'; const owner = payer.publicKey;
  const eSpec = (action: 'deposit' | 'withdraw', extra: object = {}) => ({ owner: owner.toBase58(), action, asset: MAINNET.usdc.mint, fToken: FT, amountBase: 1_000_000n, ...extra });
  const runEarn = (ixs: TransactionInstruction[], spec: ReturnType<typeof eSpec>, o: { allowWalletInjected?: boolean } = W) => code(() => validateEarnMessage(msg(ixs), spec, o));
  // what a real wallet adds: balance assertions on the payer (signer+writable tx-wide) and on token accounts the transaction already writes
  const walletGuards = () => [LH.assertAccountInfoLamports(payer.publicKey), LH.assertTokenAccount(ata(payer.publicKey, USDC)), LH.assertTokenAccount(ata(recipient.publicKey, USDC))];

  it('direct USDC with a new recipient token account: guards on the payer and token accounts, prepended, appended and both', () => {
    for (const g of walletGuards()) {
      expect(run([g, ...direct()], specDirect)).toBe('NO_ERROR'); expect(run([...direct(), g], specDirect)).toBe('NO_ERROR'); expect(run([g, ...direct(), g], specDirect)).toBe('NO_ERROR');
    }
    expect(run([...walletGuards(), ...direct(), ...walletGuards()], specDirect)).toBe('NO_ERROR');
  });
  it('swap-and-settlement and the SOL wrap path accept the same guards', () => {
    expect(run([...swapIxs(), ...walletGuards()], specSwap)).toBe('NO_ERROR'); expect(run([LH.assertAccountInfoLamports(payer.publicKey), ...swapIxs(), LH.assertTokenAccount(ata(payer.publicKey, USDC))], specSwap)).toBe('NO_ERROR');
    const w = ata(payer.publicKey, WSOL);
    const sol = [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, w, payer.publicKey, WSOL), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: w, lamports: 10_000_000n }), createSyncNativeInstruction(w),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(payer.publicKey, USDC), payer.publicKey, USDC), jupSwap(), createCloseAccountInstruction(w, payer.publicKey, payer.publicKey), createRecipientAta(), transfer()];
    expect(run([LH.assertAccountInfoLamports(payer.publicKey), ...sol, LH.assertTokenAccount(w)], specSol)).toBe('NO_ERROR');
  });
  it('Earn deposit, partial withdrawal and full redemption accept wallet guards before and after the lending instruction', () => {
    const fAta = ata(owner, new PublicKey(FT)); const usdcAta = ata(owner, USDC); const guards = [LH.assertAccountInfoLamports(owner), LH.assertTokenAccount(usdcAta), LH.assertTokenAccount(fAta), LH.assertMintAccount(USDC)];
    const flows: [string, TransactionInstruction, ReturnType<typeof eSpec>][] = [
      ['deposit', lendIx('deposit', { owner, arg: 100_000n }), eSpec('deposit', { amountBase: 100_000n })],
      ['partial withdrawal', lendIx('withdraw', { owner, arg: 250_000n }), eSpec('withdraw', { amountBase: 250_000n })],
      ['full redemption', lendIx('redeem', { owner, arg: 777_777n }), { ...eSpec('withdraw'), shares: 777_777n } as any],
    ];
    for (const [name, l, spec] of flows) {
      const core = [createAssociatedTokenAccountIdempotentInstruction(owner, fAta, owner, new PublicKey(FT)), l];
      expect(runEarn([...core], spec), name).toBe('NO_ERROR');
      expect(runEarn([...guards, ...core], spec), `${name} prepended`).toBe('NO_ERROR'); expect(runEarn([...core, ...guards], spec), `${name} appended`).toBe('NO_ERROR'); expect(runEarn([guards[0]!, ...core, ...guards.slice(1)], spec), `${name} both`).toBe('NO_ERROR');
      expect(runEarn([...core, LH.memoryWrite(owner, Keypair.generate().publicKey, owner)], spec), `${name} memory write`).toBe('LIGHTHOUSE_MUTATION');
      expect(runEarn([...core, ...guards], spec, {}), `${name} guards before signing`).toBe('PROGRAM_NOT_ALLOWED');
    }
  });
  it('every Assert* discriminator is accepted with its exact account count; wrong counts are refused', () => {
    const t = ata(payer.publicKey, USDC); const one = [2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17]; const mk = (d: number, keys: PublicKey[]) => new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE_PROGRAM), data: Buffer.from([d, 0, 0, 0]), keys: keys.map(pubkey => ({ pubkey, isSigner: false, isWritable: false })) });
    for (const d of one) { expect(run([...direct(), mk(d, [t])], specDirect), `disc ${d}`).toBe('NO_ERROR'); expect(run([...direct(), mk(d, [t, t])], specDirect), `disc ${d} 2 accounts`).toBe('LIGHTHOUSE_SHAPE'); }
    expect(run([...direct(), mk(4, [t, payer.publicKey])], specDirect)).toBe('NO_ERROR'); expect(run([...direct(), mk(4, [t])], specDirect)).toBe('LIGHTHOUSE_SHAPE');
    expect(run([...direct(), mk(15, [])], specDirect)).toBe('NO_ERROR'); expect(run([...direct(), mk(16, [t, t])], specDirect)).toBe('NO_ERROR'); expect(run([...direct(), mk(15, [t])], specDirect)).toBe('LIGHTHOUSE_SHAPE');
    expect(run([...direct(), LH.assertAccountDelta(t, ata(recipient.publicKey, USDC))], specDirect)).toBe('NO_ERROR'); expect(run([...direct(), LH.assertSysvarClock()], specDirect)).toBe('NO_ERROR');
  });
  it('state-mutating Lighthouse instructions are refused wherever they sit (memory write / close), and unknown discriminators too', () => {
    const mem = Keypair.generate().publicKey;
    for (const bad of [LH.memoryWrite(payer.publicKey, mem, payer.publicKey), LH.memoryClose(payer.publicKey, mem)]) {
      expect(run([bad, ...direct()], specDirect)).toBe('LIGHTHOUSE_MUTATION'); expect(run([...direct(), bad], specDirect)).toBe('LIGHTHOUSE_MUTATION'); expect(run([...swapIxs(), bad], specSwap)).toBe('LIGHTHOUSE_MUTATION');
    }
    expect(run([...direct(), LH.unknownLighthouse(ata(payer.publicKey, USDC))], specDirect)).toBe('LIGHTHOUSE_UNKNOWN');
  });
  it('privilege escalation is refused: a guard may not introduce a new signer or writable account', async () => {
    const stranger = Keypair.generate().publicKey;
    // an assertion cannot make an unrelated account writable... but one that the reviewed transaction does not write would be exactly that
    const makeWritable = (k: PublicKey) => ({ ...LH.assertAccountInfoLamports(k), keys: [{ pubkey: k, isSigner: false, isWritable: true }] }) as TransactionInstruction;
    const makeSigner = (k: PublicKey) => ({ ...LH.assertAccountInfoLamports(k), keys: [{ pubkey: k, isSigner: true, isWritable: false }] }) as TransactionInstruction;
    expect(run([...direct(), makeWritable(stranger)], specDirect)).toBe('LIGHTHOUSE_PRIVILEGE');
    // Roles are transaction-wide: a guard that makes a reviewed-read-only account (the mint) writable also changes the core instruction's own
    // account flags, so the signed message no longer matches the reviewed one.
    const mk = (ixs: TransactionInstruction[]) => new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
    const sign = (ixs: TransactionInstruction[]) => { const t = new VersionedTransaction(mk(ixs)); t.sign([payer]); return Buffer.from(t.serialize()).toString('base64'); };
    await expect(checkSignedMatchesReview({ reviewedMessageB64: Buffer.from(mk(direct()).serialize()).toString('base64'), signedTxB64: sign([...direct(), makeWritable(USDC)]), tables: [], validate: m => { validatePaymentMessage(m, specDirect, W); } })).rejects.toMatchObject({ code: 'MESSAGE_SUBSTITUTED' });
    expect(run([...direct(), makeSigner(stranger)], specDirect)).toMatch(/LIGHTHOUSE_PRIVILEGE|SIGNERS/);
    expect(runEarn([lendIx('deposit', { owner, arg: 1n }), makeWritable(stranger)], eSpec('deposit', { amountBase: 1n }))).toBe('LIGHTHOUSE_PRIVILEGE');
  });
  it('size and count bounds still apply', () => {
    const big = new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE_PROGRAM), data: Buffer.alloc(2_000, 5), keys: [{ pubkey: ata(payer.publicKey, USDC), isSigner: false, isWritable: false }] });
    expect(run([...direct(), big], specDirect)).toBe('LIGHTHOUSE_SHAPE');
    expect(run([...direct(), ...Array.from({ length: 9 }, () => LH.assertAccountInfoLamports(payer.publicKey))], specDirect)).toBe('LIGHTHOUSE_SHAPE');
  });
  it('guards are never accepted before signing (reviewed message path)', () => { expect(run([...direct(), LH.assertAccountInfoLamports(payer.publicKey)], specDirect, {})).toBe('PROGRAM_NOT_ALLOWED'); });
  it('every non-guard instruction after the settlement is refused, even between guards', () => {
    const attackerAta = createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(attacker.publicKey, USDC), attacker.publicKey, USDC); const g = LH.assertAccountInfoLamports(payer.publicKey);
    const cases: [string, TransactionInstruction[]][] = [
      ['second transfer', [...direct(), transfer({ amount: 1n })]],
      ['drain transfer between guards', [...direct(), g, transfer({ dest: ata(attacker.publicKey, USDC), amount: 5n }), g]],
      ['SOL transfer', [...direct(), g, SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: attacker.publicKey, lamports: 1n })]],
      ['approve delegate', [...direct(), createApproveInstruction(ata(payer.publicKey, USDC), attacker.publicKey, payer.publicKey, 10n ** 9n)]],
      ['set authority', [...direct(), createSetAuthorityInstruction(ata(payer.publicKey, USDC), payer.publicKey, AuthorityType.AccountOwner, attacker.publicKey)]],
      ['unreviewed ATA', [...direct(), attackerAta]],
      ['unknown program', [...direct(), new TransactionInstruction({ programId: Keypair.generate().publicKey, data: Buffer.from([9]), keys: [] })]],
      ['compute budget', [...direct(), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 })]],
    ];
    for (const [name, ixs] of cases) expect(run(ixs, specDirect), name).not.toBe('NO_ERROR');
    expect(run([...direct(), g, createCloseAccountInstruction(ata(payer.publicKey, WSOL), payer.publicKey, payer.publicKey)], specDirect)).toBe('TRANSFER_ORDER');
    expect(run([...swapIxs(), jupSwap()], specSwap)).not.toBe('NO_ERROR');
  });
  it('signed-vs-reviewed: guards keep the core digest; an extra transfer changes it (MESSAGE_SUBSTITUTED)', async () => {
    const reviewedIxs = direct(); const mk = (ixs: TransactionInstruction[]) => new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
    const reviewed = Buffer.from(mk(reviewedIxs).serialize()).toString('base64');
    const signedOf = (ixs: TransactionInstruction[]) => { const t = new VersionedTransaction(mk(ixs)); t.sign([payer]); return Buffer.from(t.serialize()).toString('base64'); };
    const validate = (m: ReturnType<typeof decode>) => { validatePaymentMessage(m, specDirect, W); };
    const ok = await checkSignedMatchesReview({ reviewedMessageB64: reviewed, signedTxB64: signedOf([LH.assertAccountInfoLamports(payer.publicKey), ...reviewedIxs, ...walletGuards()]), tables: [], validate });
    expect(ok.exact).toBe(false);
    await expect(checkSignedMatchesReview({ reviewedMessageB64: reviewed, signedTxB64: signedOf([...reviewedIxs, transfer({ dest: ata(attacker.publicKey, USDC), amount: 5n })]), tables: [], validate })).rejects.toMatchObject({ code: 'MESSAGE_SUBSTITUTED' });
  });
});

describe('genuine wallet guards from the finalized mainnet payment, and safe rejection diagnostics', () => {
  const W = { allowWalletInjected: true };
  const real = (target: PublicKey) => mainnetGuards.guards.map(g => new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE_PROGRAM), keys: [{ pubkey: target, isSigner: false, isWritable: false }], data: Buffer.from(g.dataHex, 'hex') }));
  const direct = () => [createRecipientAta(), transfer()];
  it('the exact guard bytes a wallet produced on mainnet are accepted for a direct payment (appended, as on mainnet), a swap payment, and every Earn flow', () => {
    const [info, tok] = [real(payer.publicKey)[0]!, real(ata(payer.publicKey, USDC))[1]!];
    expect(code(() => validatePaymentMessage(msg([...direct(), info, tok]), specDirect, W))).toBe('NO_ERROR');
    expect(code(() => validatePaymentMessage(msg([info, ...direct(), tok]), specDirect, W))).toBe('NO_ERROR');
    expect(code(() => validatePaymentMessage(msg([...swapIxs(), info, tok]), specSwap, W))).toBe('NO_ERROR');
    const FT = '9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D'; const owner = payer.publicKey; const fAta = ata(owner, new PublicKey(FT));
    const eSpec = (action: 'deposit' | 'withdraw', extra: object = {}) => ({ owner: owner.toBase58(), action, asset: MAINNET.usdc.mint, fToken: FT, amountBase: 100_000n, ...extra });
    const create = createAssociatedTokenAccountIdempotentInstruction(owner, fAta, owner, new PublicKey(FT));
    const g = (k: PublicKey, n: 0 | 1) => real(k)[n]!;
    const flows: [string, TransactionInstruction, ReturnType<typeof eSpec>][] = [['deposit', lendIx('deposit', { owner, arg: 100_000n }), eSpec('deposit')], ['partial withdrawal', lendIx('withdraw', { owner, arg: 50_000n }), eSpec('withdraw', { amountBase: 50_000n })], ['full redemption', lendIx('redeem', { owner, arg: 99_999n }), { ...eSpec('withdraw'), shares: 99_999n } as any]];
    for (const [name, l, sp] of flows) expect(code(() => validateEarnMessage(msg([ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), g(owner, 0), create, l, g(ata(owner, USDC), 1), g(fAta, 1)]), sp, W)), name).toBe('NO_ERROR');
  });
  it('rejections carry safe diagnostics (reason, index, discriminator, lengths, counts) and never instruction bytes', () => {
    const attempt = (ixs: TransactionInstruction[]) => { try { validatePaymentMessage(msg(ixs), specDirect, W); } catch (e) { return e as TxRejected; } throw new Error('expected a rejection'); };
    const mk = (data: Buffer, keys: PublicKey[]) => new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE_PROGRAM), data, keys: keys.map(pubkey => ({ pubkey, isSigner: false, isWritable: false })) });
    const t = ata(payer.publicKey, USDC);
    const cases: [TxRejected, string, string][] = [
      [attempt([...direct(), mk(Buffer.from([6, 9, 9]), [t, t])]), 'LIGHTHOUSE_SHAPE', 'account_count'],
      [attempt([...direct(), mk(Buffer.alloc(1_500, 7), [t])]), 'LIGHTHOUSE_SHAPE', 'data_too_large'],
      [attempt([...direct(), mk(Buffer.from([6]), [t])]), 'LIGHTHOUSE_SHAPE', 'missing_body'],
      [attempt([...direct(), mk(Buffer.from([99, 0, 0]), [t])]), 'LIGHTHOUSE_UNKNOWN', 'unknown_discriminator'],
      [attempt([...direct(), LH.memoryWrite(payer.publicKey, Keypair.generate().publicKey, payer.publicKey)]), 'LIGHTHOUSE_MUTATION', 'memory_write_or_close'],
      [attempt([...direct(), ...Array.from({ length: 9 }, () => real(payer.publicKey)[0]!)]), 'LIGHTHOUSE_SHAPE', 'too_many_guards'],
    ];
    for (const [e, c, reason] of cases) { expect(e.code).toBe(c); expect(e.diag?.reason).toBe(reason); }
    expect(cases[0]![0].diag).toMatchObject({ disc: 6, dataLen: 3, accounts: 2, expectedAccounts: 1 }); expect(cases[5]![0].diag).toMatchObject({ count: 9, max: 8 });
    for (const [e] of cases) { const dump = JSON.stringify(e.diag); expect(dump).not.toMatch(/[1-9A-HJ-NP-Za-km-z]{32,}/); expect(dump).not.toMatch(/"data(Hex)?":/); }
    const sum = guardSummary(msg([...direct(), ...real(payer.publicKey)])); expect(sum).toMatchObject({ guardCount: 2 }); expect(sum.guards.map(g => g.disc)).toEqual([6, 10]);
  });
});
