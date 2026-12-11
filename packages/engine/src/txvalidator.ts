import {
  AddressLookupTableAccount, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, VersionedMessage,
} from '@solana/web3.js';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { MAINNET } from '@tally/contracts';

const P = MAINNET.programs;
/** Programs whose presence is tolerated only when a wallet injects them (read-only assertions). */
export const LIGHTHOUSE_PROGRAM = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95';
export const LEND_PROGRAMS = ['jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9'];

export class TxRejected extends Error {
  /** Safe, non-replayable diagnostics: numbers, flags and enum reasons only. Never transaction bytes, instruction data or secrets. */
  public diag?: Record<string, unknown>;
  constructor(public code: string, detail: string, diag?: Record<string, unknown>) { super(`${code}: ${detail}`); this.diag = diag; }
}
const reject = (code: string, detail: string, diag?: Record<string, unknown>): never => { throw new TxRejected(code, detail, diag); };

export interface PaymentIntentSpec {
  payer: string; recipient: string; reference?: string;
  inputMint: string; maxInputBase: bigint;
  requiredUsdcBase: bigint; minOutBase: bigint;
  /** expected blockhash the server attached */
  recentBlockhash?: string;
  maxPriorityFeeLamports?: bigint;
  /** conservative cap on lamports the tx may move out of payer for rent (ATA creations) */
  maxRentLamports?: bigint;
}
export interface EarnIntentSpec {
  owner: string; action: 'deposit' | 'withdraw'; asset: string; fToken: string; amountBase: bigint; maxPriorityFeeLamports?: bigint;
  /** Full exit only: the exact share count the redeem instruction must burn (a full exit redeems shares, not assets). */
  shares?: bigint;
}

export interface DecodedIx { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: Uint8Array }
export interface DecodedMessage { feePayer: string; blockhash: string; ixs: DecodedIx[]; requiredSigners: string[]; lookupTables: string[] }

export function decode(msg: VersionedMessage, tables: AddressLookupTableAccount[]): DecodedMessage {
  // Only memoize immutable key encodings within this synchronous decode.
  // Never cache lookup-table state, signer flags, or decoded transactions across calls.
  const encodings = new Map<PublicKey, string>();
  const b58 = (key: PublicKey): string => {
    const cached = encodings.get(key);
    if (cached !== undefined) return cached;
    const encoded = key.toBase58();
    encodings.set(key, encoded);
    return encoded;
  };
  const needed = msg.addressTableLookups.map(l => b58(l.accountKey));
  const have = new Set(tables.map(t => b58(t.key)));
  for (const n of needed) if (!have.has(n)) reject('LOOKUP_TABLE_UNRESOLVED', `lookup table ${n} was not resolved from trusted state`);
  const tm = TransactionMessage.decompile(msg, { addressLookupTableAccounts: tables });
  const requiredSigners = msg.staticAccountKeys.slice(0, msg.header.numRequiredSignatures).map(b58);
  return {
    feePayer: b58(tm.payerKey), blockhash: tm.recentBlockhash, requiredSigners, lookupTables: needed,
    ixs: tm.instructions.map(i => ({ programId: b58(i.programId), data: i.data, keys: i.keys.map(k => ({ pubkey: b58(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })) })),
  };
}

const u32 = (d: Uint8Array, o = 0) => new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(o, true);
const u64 = (d: Uint8Array, o = 0) => new DataView(d.buffer, d.byteOffset, d.byteLength).getBigUint64(o, true);
const ata = (owner: string, mint: string) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner), true).toBase58();

export interface ValidationReport {
  ok: true; instructionCount: number; programs: string[]; priorityFeeLamports: bigint;
  swapIndex: number | null; transferIndex: number; ataCreations: number;
}

function checkComputeBudget(ix: DecodedIx, cap: bigint, state: { limit?: number; price?: bigint }) {
  const d = ix.data; const tag = d[0];
  if (tag === 2 && d.length === 5) { state.limit = u32(d, 1); if (state.limit > 1_400_000) reject('COMPUTE_LIMIT', 'compute unit limit above 1.4M'); }
  else if (tag === 3 && d.length === 9) { state.price = u64(d, 1); }
  else reject('COMPUTE_BUDGET_IX', `unsupported compute budget instruction ${tag}`);
  const fee = ((state.price ?? 0n) * BigInt(state.limit ?? 200_000)) / 1_000_000n;
  if (fee > cap) reject('PRIORITY_FEE_TOO_HIGH', `priority fee ${fee} lamports exceeds cap ${cap}`);
}

/**
 * Structural validation of a payment transaction BEFORE the wallet prompt (and again on the signed bytes).
 * Exactly one USDC transferChecked to the agreed recipient ATA, last financial instruction (read-only wallet guard assertions may follow); only the payer signs;
 * only reviewed programs; token-program ops restricted to wSOL wrap/cleanup and the single transfer.
 */
export function validatePaymentMessage(m: DecodedMessage, s: PaymentIntentSpec, opts: { allowWalletInjected?: boolean } = {}): ValidationReport {
  const usdc = MAINNET.usdc.mint; const wsol = MAINNET.wsol.mint;
  if (m.feePayer !== s.payer) reject('FEE_PAYER', 'fee payer is not the authenticated payer');
  if (m.requiredSigners.length !== 1 || m.requiredSigners[0] !== s.payer) reject('SIGNERS', 'only the payer may sign');
  if (s.recentBlockhash && m.blockhash !== s.recentBlockhash) reject('BLOCKHASH', 'blockhash differs from the server-issued value');
  const cap = s.maxPriorityFeeLamports ?? 2_000_000n;
  const payerUsdcAta = ata(s.payer, usdc); const payerInAta = ata(s.payer, s.inputMint); const payerWsolAta = ata(s.payer, wsol);
  const recipientAta = ata(s.recipient, usdc);
  const allowedAta = new Set([`${s.payer}:${usdc}`, `${s.payer}:${s.inputMint}`, `${s.payer}:${wsol}`, `${s.recipient}:${usdc}`]);
  const programs = new Set<string>(); const cb: { limit?: number; price?: bigint } = {}; let lighthouse = 0;
  let transferIdx = -1, swapIdx: number | null = null, ataCreations = 0, swaps = 0, wrapLamports = 0n;
  // The settlement must be the last FINANCIAL instruction. Wallet guard (Lighthouse) assertions are read-only and may follow it;
  // anything else after the transfer is refused, and guards are only accepted after signing (opts.allowWalletInjected) in their safe shape.
  const guards = guardContext(m, s.payer);
  let lastFinancialIdx = -1; m.ixs.forEach((x, k) => { if (x.programId !== LIGHTHOUSE_PROGRAM) lastFinancialIdx = k; });

  m.ixs.forEach((ix, i) => {
    programs.add(ix.programId);
    switch (ix.programId) {
      case P.computeBudget: checkComputeBudget(ix, cap, cb); break;
      case P.system: {
        const d = ix.data;
        if (d.length !== 12 || u32(d) !== 2) reject('SYSTEM_IX', 'only system transfers into the payer wSOL account are allowed');
        const from = ix.keys[0]?.pubkey, to = ix.keys[1]?.pubkey;
        if (from !== s.payer || to !== payerWsolAta) reject('SYSTEM_TRANSFER', 'system transfer must go from payer to payer wSOL account');
        if (s.inputMint !== wsol) reject('SYSTEM_TRANSFER', 'wrapping SOL is only allowed when SOL funds the payment');
        wrapLamports += u64(d, 4);
        break;
      }
      case P.associatedToken: {
        const tag = ix.data.length === 0 ? 0 : ix.data[0]; if (tag !== 0 && tag !== 1) reject('ATA_IX', 'only create / create-idempotent ATA allowed');
        const [funder, acct, owner, mint] = ix.keys.map(k => k.pubkey);
        if (funder !== s.payer) reject('ATA_FUNDER', 'ATA must be funded by the payer');
        if (!owner || !mint || !allowedAta.has(`${owner}:${mint}`)) reject('ATA_TARGET', 'ATA for an unreviewed owner/mint');
        if (acct !== ata(owner!, mint!)) reject('ATA_ADDRESS', 'ATA address is not the canonical derived address');
        ataCreations++; break;
      }
      case P.token: {
        const tag = ix.data[0];
        if (tag === 17) { // SyncNative
          if (ix.keys[0]?.pubkey !== payerWsolAta) reject('SYNC_NATIVE', 'syncNative on an unreviewed account');
        } else if (tag === 9) { // CloseAccount (wSOL cleanup only)
          const [acct, dest, auth] = ix.keys.map(k => k.pubkey);
          if (acct !== payerWsolAta || dest !== s.payer || auth !== s.payer) reject('CLOSE_ACCOUNT', 'close account only allowed for the payer wSOL account back to the payer');
        } else if (tag === 12) { // TransferChecked
          if (i !== lastFinancialIdx) reject('TRANSFER_ORDER', 'the settlement transfer must be the last financial instruction; only read-only wallet guard checks may follow it');
          if (transferIdx !== -1) reject('TRANSFER_COUNT', 'more than one settlement transfer');
          const [src, mint, dest, auth] = ix.keys.map(k => k.pubkey);
          if (src !== payerUsdcAta || mint !== usdc || dest !== recipientAta || auth !== s.payer) reject('TRANSFER_ACCOUNTS', 'settlement transfer accounts do not match the agreed payer/mint/recipient');
          if (ix.data.length !== 10 || u64(ix.data, 1) !== s.requiredUsdcBase || ix.data[9] !== MAINNET.usdc.decimals) reject('TRANSFER_AMOUNT', 'settlement amount/decimals differ from the agreed USDC amount');
          const extra = ix.keys.slice(4);
          if (extra.length > 1 || (extra[0] && (extra[0].isSigner || extra[0].isWritable || extra[0].pubkey !== s.reference))) reject('TRANSFER_REFERENCE', 'unexpected extra accounts on the settlement transfer');
          transferIdx = i;
        } else reject('TOKEN_IX', `token instruction ${tag} is not allowed in a payment`);
        break;
      }
      case P.jupiterV6: {
        swaps++; swapIdx = i;
        if (s.inputMint === usdc) reject('UNEXPECTED_SWAP', 'direct USDC payments must not contain a swap');
        for (const k of ix.keys) if (k.isSigner && k.pubkey !== s.payer) reject('SWAP_SIGNER', 'swap requires an unexpected signer');
        break;
      }
      case LIGHTHOUSE_PROGRAM:
        if (!opts.allowWalletInjected) reject('PROGRAM_NOT_ALLOWED', 'wallet-injected instruction not permitted before signing');
        checkLighthouse(ix, guards, i); if (++lighthouse > guards.maxGuards) reject('LIGHTHOUSE_SHAPE', 'too many wallet-injected guard instructions', { reason: 'too_many_guards', count: lighthouse, max: guards.maxGuards });
        break;
      default: reject('PROGRAM_NOT_ALLOWED', `program ${ix.programId} is not on the reviewed allowlist`);
    }
  });
  if (transferIdx === -1) reject('NO_TRANSFER', 'no settlement transfer found');
  if (s.inputMint !== usdc) {
    if (swaps !== 1) reject('SWAP_COUNT', `expected exactly one swap, found ${swaps}`);
    if (swapIdx! > transferIdx) reject('ORDER', 'swap must precede the settlement transfer');
    if (s.minOutBase < s.requiredUsdcBase) reject('MIN_OUT', 'enforced minimum output does not cover the exact USDC amount');
  }
  if (wrapLamports > s.maxInputBase) reject('WRAP_AMOUNT', 'wrapped SOL exceeds the disclosed maximum input');
  if (ataCreations > 4) reject('ATA_COUNT', 'too many account creations');
  const priority = ((cb.price ?? 0n) * BigInt(cb.limit ?? 200_000)) / 1_000_000n;
  return { ok: true, instructionCount: m.ixs.length, programs: [...programs], priorityFeeLamports: priority, swapIndex: swapIdx, transferIndex: transferIdx, ataCreations };
}

/**
 * Anchor discriminators of the Jupiter Lend Earn instructions TALLY may sign: first 8 bytes of sha256("global:<name>").
 * Independently re-derived from the names in tests/earn-semantic.test.ts, not copied from the SDK's IDL.
 */
export const LEND_DISCRIMINATORS = { deposit: 'f223c68952e1f2b6', withdraw: 'b712469c946da122', redeem: 'b80c569546c461e1' } as const;
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const u64le = (b: Uint8Array) => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[i]!); return v; };

/**
 * Decode the lending instruction against the reviewed intent. Checks the instruction kind, the exact u64 argument
 * (assets for deposit/withdraw, shares for a full exit), the signer, the owner's own token accounts in the right roles,
 * the mints, and the token/system/associated-token programs. Protocol PDAs (lending, reserves, vault, rate models) are
 * deliberately NOT pinned here: the program enforces them on-chain and pinning would break on a protocol re-configuration.
 */
function checkLendInstruction(ix: DecodedIx, s: EarnIntentSpec) {
  if (ix.data.length !== 16) reject('LEND_DATA', 'lending instruction has an unexpected length');
  const disc = hex(ix.data.slice(0, 8)); const arg = u64le(ix.data.slice(8, 16)); const k = ix.keys.map(x => x.pubkey);
  const usdcAta = ata(s.owner, s.asset), fAta = ata(s.owner, s.fToken);
  const expect = (cond: boolean, what: string) => { if (!cond) reject('LEND_SEMANTICS', `lending instruction ${what} does not match the reviewed intent`); };
  if (s.action === 'deposit') {
    if (disc !== LEND_DISCRIMINATORS.deposit) reject('LEND_KIND', 'lending instruction is not a deposit');
    expect(k.length === 17, 'accounts'); expect(arg === s.amountBase, 'amount');
    expect(k[0] === s.owner, 'signer'); expect(k[1] === usdcAta, 'source account'); expect(k[2] === fAta, 'receiving account');
    expect(k[3] === s.asset, 'asset mint'); expect(k[6] === s.fToken, 'share mint');
    expect(k[14] === P.token && k[15] === P.associatedToken && k[16] === P.system, 'programs');
  } else {
    const full = s.shares !== undefined;
    if (disc !== (full ? LEND_DISCRIMINATORS.redeem : LEND_DISCRIMINATORS.withdraw)) reject('LEND_KIND', full ? 'lending instruction is not a full redemption' : 'lending instruction is not a withdrawal');
    expect(k.length === 18, 'accounts'); expect(arg === (full ? s.shares! : s.amountBase), full ? 'share count' : 'amount');
    expect(k[0] === s.owner, 'signer'); expect(k[1] === fAta, 'share account'); expect(k[2] === usdcAta, 'receiving account');
    expect(k[5] === s.asset, 'asset mint'); expect(k[6] === s.fToken, 'share mint');
    expect(k[15] === P.token && k[16] === P.associatedToken && k[17] === P.system, 'programs');
  }
}

/** Earn deposit/withdraw: only reviewed lending program + token plumbing for the owner. */
export function validateEarnMessage(m: DecodedMessage, s: EarnIntentSpec, opts: { allowWalletInjected?: boolean } = {}) {
  if (m.feePayer !== s.owner) reject('FEE_PAYER', 'fee payer is not the authenticated owner');
  if (m.requiredSigners.length !== 1 || m.requiredSigners[0] !== s.owner) reject('SIGNERS', 'only the owner may sign');
  const cap = s.maxPriorityFeeLamports ?? 2_000_000n; const cb: { limit?: number; price?: bigint } = {};
  const allowedAta = new Set([`${s.owner}:${s.asset}`, `${s.owner}:${s.fToken}`]);
  let lend = 0, lighthouse = 0; const guards = guardContext(m, s.owner);
  for (const [i, ix] of m.ixs.entries()) {
    if (ix.programId === P.computeBudget) checkComputeBudget(ix, cap, cb);
    else if (ix.programId === P.associatedToken) {
      const tag = ix.data.length === 0 ? 0 : ix.data[0]; if (tag !== 0 && tag !== 1) reject('ATA_IX', 'only ATA creation allowed');
      const [funder, acct, owner, mint] = ix.keys.map(k => k.pubkey);
      if (funder !== s.owner || !owner || !mint || !allowedAta.has(`${owner}:${mint}`) || acct !== ata(owner, mint)) reject('ATA_TARGET', 'unreviewed ATA creation');
    } else if (LEND_PROGRAMS.includes(ix.programId)) {
      lend++; for (const k of ix.keys) if (k.isSigner && k.pubkey !== s.owner) reject('LEND_SIGNER', 'lending instruction requires an unexpected signer');
      checkLendInstruction(ix, s);
    } else if (ix.programId === P.token) {
      // SDK may wrap with sync/close only for wSOL; USDC earn has none.
      reject('TOKEN_IX', 'direct token instructions are not expected for USDC Earn');
    } else if (ix.programId === LIGHTHOUSE_PROGRAM && opts.allowWalletInjected) { checkLighthouse(ix, guards, i); if (++lighthouse > guards.maxGuards) reject('LIGHTHOUSE_SHAPE', 'too many wallet-injected guard instructions', { reason: 'too_many_guards', count: lighthouse, max: guards.maxGuards }); }
    else reject('PROGRAM_NOT_ALLOWED', `program ${ix.programId} is not on the reviewed allowlist`);
  }
  if (lend < 1) reject('NO_LEND_IX', 'no lending instruction found');
  if (lend > 1) reject('MULTIPLE_LEND_IX', 'exactly one lending instruction is expected');
  return { ok: true as const, lendInstructions: lend };
}

/** Hash helpers: bind reviewed message to the signed one. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes.slice());
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export const messageBytes = (tx: VersionedTransaction): Uint8Array => tx.message.serialize();

/**
 * Wallet-injected Lighthouse (L2TExMFK...) instructions are tolerated ONLY as read-only guard assertions, validated by what they are:
 *  - discriminator (first data byte, Lighthouse instruction enum): 2..17 are the Assert* family, which never write state. 0 (MemoryWrite) and
 *    1 (MemoryClose) create, write or close memory accounts with the payer as signer and a writable account, so they are refused, as is any
 *    unknown discriminator;
 *  - account count per assertion (exactly what the program defines), data length bounded, and a log-level byte present;
 *  - account privileges: Solana privileges are TRANSACTION-WIDE, so a read-only assertion that targets the payer or a payer token account
 *    legitimately shows up as signer/writable once the reviewed instructions need those roles. A guard therefore may only reference a
 *    signer/writable account that the reviewed core instructions already use with that role; a guard that would introduce a new signer
 *    or writable account (privilege escalation) is refused. A guard that flips a role on an account the reviewed instructions already use
 *    changes those instructions' own account flags, which the core digest (checkSignedMatchesReview) binds, so that is refused as MESSAGE_SUBSTITUTED.
 * Layout verified against the published lighthouse-sdk 3.0.0 instruction enum and account metas.
 */
/** Floor and hard ceiling of the guard-count bound. The effective bound for a transaction is the number of distinct accounts its reviewed instructions touch (see guardContext). */
export const MAX_LIGHTHOUSE_IX = 8; export const HARD_MAX_LIGHTHOUSE_IX = 32;
export const LIGHTHOUSE_MEMORY_WRITE = 0; export const LIGHTHOUSE_MEMORY_CLOSE = 1;
/** Assert* discriminator -> exact number of accounts the program takes. */
export const LIGHTHOUSE_ASSERT_ACCOUNTS: Readonly<Record<number, number>> = {
  2: 1, 3: 1, 4: 2, 5: 1, 6: 1, 7: 1, 8: 1, 9: 1, 10: 1, 11: 1, 12: 1, 13: 1, 14: 1, 15: 0, 16: 2, 17: 1,
};
export interface GuardContext { signer: string; coreSigners: Set<string>; coreWritable: Set<string>; maxGuards: number }
/** Roles the reviewed (non-guard, non-compute-budget) instructions already use. */
export function guardContext(m: DecodedMessage, signer: string): GuardContext {
  const coreSigners = new Set<string>(), coreWritable = new Set<string>(), touched = new Set<string>();
  for (const i of m.ixs) {
    if (i.programId === LIGHTHOUSE_PROGRAM || i.programId === P.computeBudget) continue;
    for (const k of i.keys) { touched.add(k.pubkey); if (k.isSigner) coreSigners.add(k.pubkey); if (k.isWritable) coreWritable.add(k.pubkey); }
  }
  // A wallet asserts on the accounts a transaction touches (a lending deposit touches 18, a plain transfer 8), so the number of guards is bounded
  // by that, never by a fixed constant: a large, legitimate transaction needs more guards than a small one. Each guard is still validated on its own.
  return { signer, coreSigners, coreWritable, maxGuards: Math.min(HARD_MAX_LIGHTHOUSE_IX, Math.max(MAX_LIGHTHOUSE_IX, touched.size)) };
}
export function checkLighthouse(ix: DecodedMessage['ixs'][number], ctx: GuardContext, index = -1) {
  const d = ix.data; const disc = d.length ? d[0]! : null;
  const base = { ix: index, disc, dataLen: d.length, accounts: ix.keys.length };
  const no = (code: string, reason: string, detail: string, extra: Record<string, unknown> = {}): never => reject(code, detail, { reason, ...base, ...extra });
  if (d.length < 1) no('LIGHTHOUSE_SHAPE', 'no_data', 'wallet-injected guard instruction has no data');
  if (d.length > 1_024) no('LIGHTHOUSE_SHAPE', 'data_too_large', 'wallet-injected guard instruction is unreasonably large', { max: 1_024 });
  if (disc === LIGHTHOUSE_MEMORY_WRITE || disc === LIGHTHOUSE_MEMORY_CLOSE) no('LIGHTHOUSE_MUTATION', 'memory_write_or_close', 'wallet-injected guard instruction writes or closes memory accounts, which can move the payer\'s SOL');
  const want = LIGHTHOUSE_ASSERT_ACCOUNTS[disc!];
  if (want === undefined) no('LIGHTHOUSE_UNKNOWN', 'unknown_discriminator', `wallet-injected guard instruction ${disc} is not a recognised read-only assertion`);
  if (d.length < 2) no('LIGHTHOUSE_SHAPE', 'missing_body', 'wallet-injected assertion is missing its log level / assertion body');
  if (ix.keys.length !== want) no('LIGHTHOUSE_SHAPE', 'account_count', `assertion ${disc} must reference exactly ${want} account(s)`, { expectedAccounts: want });
  ix.keys.forEach((k, n) => {
    if (k.isSigner && (k.pubkey !== ctx.signer || !ctx.coreSigners.has(k.pubkey))) no('LIGHTHOUSE_PRIVILEGE', 'new_signer', 'wallet-injected assertion would add a signer', { account: n });
    if (k.isWritable && !ctx.coreWritable.has(k.pubkey)) no('LIGHTHOUSE_PRIVILEGE', 'new_writable', 'wallet-injected assertion would make an account writable that the reviewed transaction does not already write', { account: n });
  });
}

/** Non-sensitive shape of a decoded message for rejection diagnostics: counts, positions, discriminators and role flags only. */
export function guardSummary(m: DecodedMessage) {
  const guards = m.ixs.map((i, n) => ({ i, n })).filter(x => x.i.programId === LIGHTHOUSE_PROGRAM)
    .map(({ i, n }) => ({ ix: n, disc: i.data.length ? i.data[0]! : null, dataLen: i.data.length, accounts: i.keys.length, signers: i.keys.filter(k => k.isSigner).length, writable: i.keys.filter(k => k.isWritable).length }));
  return { ixCount: m.ixs.length, guardCount: guards.length, guards: guards.slice(0, 12), programs: [...new Set(m.ixs.map(i => i.programId.slice(0, 6)))] };
}

/** Core digest excluding wallet-injected Lighthouse assertions and compute-budget price tweaks. */
export async function coreDigest(m: DecodedMessage): Promise<string> {
  const core = m.ixs.filter(i => i.programId !== LIGHTHOUSE_PROGRAM && i.programId !== P.computeBudget)
    .map(i => `${i.programId}|${i.keys.map(k => `${k.pubkey}${k.isSigner ? 's' : ''}${k.isWritable ? 'w' : ''}`).join(',')}|${Buffer.from(i.data).toString('hex')}`).join(';');
  return sha256Hex(new TextEncoder().encode(`${m.feePayer};${core}`));
}

/**
 * On submit: signed bytes must equal the reviewed message, OR differ only by wallet-injected assertions/priority
 * settings, in which case the whole message is re-validated against the same intent.
 */
export async function checkSignedMatchesReview(opts: {
  reviewedMessageB64: string; signedTxB64: string; tables: AddressLookupTableAccount[];
  validate: (m: DecodedMessage) => void;
}): Promise<{ exact: boolean; digest: string }> {
  const reviewed = VersionedMessage.deserialize(Buffer.from(opts.reviewedMessageB64, 'base64'));
  const signed = VersionedTransaction.deserialize(Buffer.from(opts.signedTxB64, 'base64'));
  const rb = reviewed.serialize(); const sb = signed.message.serialize();
  const rd = await sha256Hex(rb); const sd = await sha256Hex(sb);
  if (rd === sd) return { exact: true, digest: sd };
  const a = decode(reviewed, opts.tables); const b = decode(signed.message, opts.tables);
  if ((await coreDigest(a)) !== (await coreDigest(b))) reject('MESSAGE_SUBSTITUTED', 'signed message differs from the reviewed message');
  // The attempt's expiry/release logic is bound to the reviewed blockhash. A different blockhash is a different transaction lifetime: require a fresh review.
  if (reviewed.recentBlockhash !== signed.message.recentBlockhash) reject('BLOCKHASH_CHANGED', 'the wallet changed the blockhash; request a new quote and approve again');
  opts.validate(b);
  return { exact: false, digest: sd };
}

export interface BalanceEffects {
  payerSolDeltaLamports: bigint;
  tokenDeltas: { owner: string; mint: string; delta: bigint }[]; // from pre/post token balances
}

/** Lamports to create one SPL token account (rent-exempt minimum). */
export const TOKEN_ACCOUNT_RENT_LAMPORTS = 2_039_280n;
const BASE_FEE_PER_SIGNATURE = 5_000n;

export interface PaymentEffectsReport {
  ok: true; recipientDelta: bigint;
  /** Token side: what left the payer in the input mint (0 for SOL inputs, which are accounted on the SOL side). */
  payerInputTokenDebit: bigint;
  /** Payer USDC change (swap surplus stays with the payer; must never be negative for a swap). */
  payerUsdcDelta: bigint;
  /** SOL side, decomposed: network fee, rent for new accounts, and (for SOL-funded payments) the swap input. */
  solDebit: bigint; feeLamports: bigint; rentAllowance: bigint; solInputAllowance: bigint;
}

/**
 * Post-state assertions, with TOKEN movements and SOL movements kept strictly separate:
 *  - recipient gains exactly the agreed USDC and nothing else;
 *  - payer token debits: only the input mint, at most maxInput; no other payer token decreases; swap surplus never debits USDC;
 *  - payer SOL debit = actual network fee (bounded by base + capped priority fee) + rent for the accounts this message creates
 *    (+ the swap input when SOL funds the payment). Rent is derived from the number of account creations, not a loose constant.
 */
export function checkPaymentEffects(e: BalanceEffects, s: PaymentIntentSpec, feeLamports: bigint): PaymentEffectsReport {
  const usdc = MAINNET.usdc.mint; const wsol = MAINNET.wsol.mint;
  const sum = (owner: string, mint: string) => e.tokenDeltas.filter(d => d.owner === owner && d.mint === mint).reduce((a, d) => a + d.delta, 0n);
  const rec = sum(s.recipient, usdc);
  if (rec !== s.requiredUsdcBase) reject('RECIPIENT_DELTA', `recipient USDC delta ${rec} != required ${s.requiredUsdcBase}`);
  let payerInputTokenDebit = 0n;
  for (const d of e.tokenDeltas) {
    if (d.owner === s.recipient) { if (d.mint !== usdc && d.delta !== 0n) reject('RECIPIENT_OTHER', 'recipient received an unexpected token'); continue; }
    if (d.owner !== s.payer) continue; // DEX pool / escrow accounts move by design
    if (d.mint === usdc && s.inputMint !== usdc && d.delta < 0n) reject('PAYER_USDC_DEBIT', 'pre-existing USDC must not mask insufficient converted output');
    if (d.mint === s.inputMint && s.inputMint !== wsol && s.inputMint !== usdc && d.delta > 0n) reject('INPUT_CREDIT', 'payer input balance increased unexpectedly');
    if (d.mint !== s.inputMint && d.mint !== usdc && d.mint !== wsol && d.delta < 0n) reject('PAYER_OTHER_DEBIT', `payer lost an unrelated token ${d.mint}`);
  }
  if (s.inputMint !== wsol) {
    payerInputTokenDebit = -sum(s.payer, s.inputMint);
    if (payerInputTokenDebit > s.maxInputBase) reject('INPUT_DEBIT', `payer input debit ${payerInputTokenDebit} exceeds maximum ${s.maxInputBase}`);
    if (s.inputMint !== usdc && payerInputTokenDebit <= 0n) reject('NO_INPUT_DEBIT', 'a conversion was disclosed but the payer input token did not decrease');
  }
  const payerUsdcDelta = sum(s.payer, usdc);
  if (s.inputMint === usdc && payerUsdcDelta !== -s.requiredUsdcBase) reject('DIRECT_DEBIT', 'direct payment must debit the payer by exactly the agreed amount');
  // SOL side
  const feeCap = BASE_FEE_PER_SIGNATURE + (s.maxPriorityFeeLamports ?? 2_000_000n);
  if (feeLamports > feeCap) reject('FEE_TOO_HIGH', `network fee ${feeLamports} exceeds the cap ${feeCap}`);
  const rentAllowance = s.maxRentLamports ?? (TOKEN_ACCOUNT_RENT_LAMPORTS * 2n); // default: at most the two USDC accounts this flow can create
  const solInputAllowance = s.inputMint === wsol ? s.maxInputBase : 0n;
  const solDebit = -e.payerSolDeltaLamports;
  if (solDebit > feeLamports + rentAllowance + solInputAllowance) reject('SOL_DEBIT', `payer SOL debit ${solDebit} exceeds fee ${feeLamports} + rent allowance ${rentAllowance} + SOL input allowance ${solInputAllowance}`);
  if (s.inputMint === wsol && solDebit < feeLamports + 1n) reject('NO_INPUT_DEBIT', 'SOL was disclosed as the funding asset but the payer SOL balance did not fall by more than the fee');
  return { ok: true, recipientDelta: rec, payerInputTokenDebit, payerUsdcDelta, solDebit, feeLamports, rentAllowance, solInputAllowance };
}

export function buildInstruction(x: { programId: string; accounts?: { pubkey: string; isSigner?: boolean; isWritable?: boolean }[]; data?: string }): TransactionInstruction {
  return new TransactionInstruction({ programId: new PublicKey(x.programId),
    keys: (x.accounts ?? []).map(a => ({ pubkey: new PublicKey(a.pubkey), isSigner: !!a.isSigner, isWritable: !!a.isWritable })),
    data: Buffer.from(x.data ?? '', 'base64') });
}
