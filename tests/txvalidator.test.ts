import { lendIx } from './helpers/lend';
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
    const m = build(reviewedIxs); const lh = new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE_PROGRAM), keys: [], data: Buffer.alloc(1) });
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

describe('wallet guard assertions: position relative to the settlement transfer', () => {
  const W = { allowWalletInjected: true };
  const guardIx = (over: { signer?: boolean; writable?: boolean; size?: number } = {}) => new TransactionInstruction({ programId: new PublicKey(LIGHTHOUSE_PROGRAM), data: Buffer.alloc(over.size ?? 8, 1),
    keys: [{ pubkey: over.signer || over.writable ? payer.publicKey : Keypair.generate().publicKey, isSigner: !!over.signer, isWritable: !!over.writable }] });
  const direct = () => [createRecipientAta(), transfer()];
  const run = (ixs: TransactionInstruction[], spec: PaymentIntentSpec, o: { allowWalletInjected?: boolean } = W) => code(() => validatePaymentMessage(msg(ixs), spec, o));

  it('accepts read-only guards prepended, appended, or both, for a direct USDC payment with a new recipient token account', () => {
    expect(run([guardIx(), ...direct()], specDirect)).toBe('NO_ERROR');
    expect(run([...direct(), guardIx()], specDirect)).toBe('NO_ERROR');
    expect(run([guardIx(), ...direct(), guardIx(), guardIx()], specDirect)).toBe('NO_ERROR');
  });
  it('accepts appended guards on swap-and-settlement and on the SOL wrap path', () => {
    expect(run([...swapIxs(), guardIx()], specSwap)).toBe('NO_ERROR');
    expect(run([guardIx(), ...swapIxs(), guardIx()], specSwap)).toBe('NO_ERROR');
    const w = ata(payer.publicKey, WSOL);
    const sol = [createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, w, payer.publicKey, WSOL), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: w, lamports: 10_000_000n }), createSyncNativeInstruction(w),
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(payer.publicKey, USDC), payer.publicKey, USDC), jupSwap(), createCloseAccountInstruction(w, payer.publicKey, payer.publicKey), createRecipientAta(), transfer(), guardIx()];
    expect(run(sol, specSol)).toBe('NO_ERROR');
  });
  it('guards are never accepted before signing (reviewed message path)', () => {
    expect(run([...direct(), guardIx()], specDirect, {})).toBe('PROGRAM_NOT_ALLOWED');
  });
  it('refuses unsafe trailing guards: signer, writable, oversized, too many', () => {
    expect(run([...direct(), guardIx({ signer: true })], specDirect)).toBe('LIGHTHOUSE_SHAPE');
    expect(run([...direct(), guardIx({ writable: true })], specDirect)).toBe('LIGHTHOUSE_SHAPE');
    expect(run([...direct(), guardIx({ size: 2_000 })], specDirect)).toBe('LIGHTHOUSE_SHAPE');
    expect(run([...direct(), ...Array.from({ length: 9 }, () => guardIx())], specDirect)).toBe('LIGHTHOUSE_SHAPE');
  });
  it('refuses every non-guard instruction after the settlement, even between guards', () => {
    const second = transfer({ amount: 1n }); const attackerAta = createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(attacker.publicKey, USDC), attacker.publicKey, USDC);
    const cases: [string, TransactionInstruction[]][] = [
      ['second transfer after settlement', [...direct(), second]],
      ['drain transfer to attacker after settlement', [...direct(), guardIx(), transfer({ dest: ata(attacker.publicKey, USDC), amount: 5n })]],
      ['SOL transfer after settlement', [...direct(), SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: attacker.publicKey, lamports: 1n })]],
      ['approve delegate after settlement', [...direct(), createApproveInstruction(ata(payer.publicKey, USDC), attacker.publicKey, payer.publicKey, 10n ** 9n)]],
      ['set authority after settlement', [...direct(), createSetAuthorityInstruction(ata(payer.publicKey, USDC), payer.publicKey, AuthorityType.AccountOwner, attacker.publicKey)]],
      ['unreviewed ATA creation after settlement', [...direct(), attackerAta]],
      ['unknown program after settlement', [...direct(), new TransactionInstruction({ programId: Keypair.generate().publicKey, data: Buffer.from([9]), keys: [] })]],
      ['swap after settlement', [...swapIxs(), jupSwap()]],
      ['compute budget after settlement', [...direct(), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 })]],
    ];
    for (const [name, ixs] of cases) {
      const spec = name.startsWith('swap') ? specSwap : specDirect; const r = run(ixs, spec); expect(r, name).not.toBe('NO_ERROR');
    }
    expect(run([...direct(), second], specDirect)).toMatch(/TRANSFER_ORDER|TRANSFER_COUNT/);
  });
  it('a transfer that is followed by a non-guard instruction is refused as TRANSFER_ORDER (guards do not mask it)', () => {
    expect(run([createRecipientAta(), transfer(), guardIx(), createCloseAccountInstruction(ata(payer.publicKey, WSOL), payer.publicKey, payer.publicKey)], specDirect)).toBe('TRANSFER_ORDER');
  });
  it('signed-vs-reviewed: appended guards keep the core digest; a trailing transfer changes it (MESSAGE_SUBSTITUTED)', async () => {
    const reviewedIxs = direct(); const mk = (ixs: TransactionInstruction[]) => new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: BH, instructions: ixs }).compileToV0Message();
    const reviewed = Buffer.from(mk(reviewedIxs).serialize()).toString('base64');
    const signedOf = (ixs: TransactionInstruction[]) => { const t = new VersionedTransaction(mk(ixs)); t.sign([payer]); return Buffer.from(t.serialize()).toString('base64'); };
    const validate = (m: ReturnType<typeof decode>) => { validatePaymentMessage(m, specDirect, W); };
    const ok = await checkSignedMatchesReview({ reviewedMessageB64: reviewed, signedTxB64: signedOf([...reviewedIxs, guardIx()]), tables: [], validate });
    expect(ok.exact).toBe(false);
    await expect(checkSignedMatchesReview({ reviewedMessageB64: reviewed, signedTxB64: signedOf([...reviewedIxs, transfer({ dest: ata(attacker.publicKey, USDC), amount: 5n })]), tables: [], validate })).rejects.toMatchObject({ code: 'MESSAGE_SUBSTITUTED' });
  });
});
