import { AddressLookupTableAccount, PublicKey, VersionedTransaction } from '@solana/web3.js';
import type { FetchedTx } from '@tally/engine';

export class RpcError extends Error { constructor(public method: string, public rpcCode: number | null, msg: string) { super(`${method}: ${msg}`); } }

/** Production-only trusted mainnet RPC (Helius). The key is server-side; this module must never run in the browser. */
export class MainnetRpc {
  constructor(private url: string, private f: typeof fetch = fetch.bind(globalThis)) {}
  static fromHeliusKey(key: string, f?: typeof fetch) { return new MainnetRpc(`https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(key)}`, f); }
  private id = 0;
  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const r = await this.f(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }) });
    if (!r.ok) throw new RpcError(method, null, `HTTP ${r.status}`);
    const j = (await r.json()) as { result?: T; error?: { code: number; message: string } };
    if (j.error) throw new RpcError(method, j.error.code, j.error.message);
    return j.result as T;
  }
  async health() { const slot = await this.call<number>('getSlot', [{ commitment: 'confirmed' }]); return { slot }; }
  async solBalance(address: string): Promise<bigint> { const r = await this.call<{ value: number }>('getBalance', [address, { commitment: 'confirmed' }]); return BigInt(r.value); }

  /** Verified base-unit balances from chain (classic SPL Token program; Token-2022 accounts are surfaced as restricted). */
  async tokenBalances(owner: string): Promise<{ balances: { mint: string; amount: bigint; decimals: number; account: string }[]; restricted: { mint: string; reason: string }[] }> {
    const balances: { mint: string; amount: bigint; decimals: number; account: string }[] = []; const restricted: { mint: string; reason: string }[] = [];
    const progs: [string, boolean][] = [['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', false], ['TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', true]];
    for (const [prog, t22] of progs) {
      const r = await this.call<{ value: { pubkey: string; account: { data: { parsed: { info: { mint: string; state: string; tokenAmount: { amount: string; decimals: number } } } } } }[] }>(
        'getTokenAccountsByOwner', [owner, { programId: prog }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
      for (const a of r.value) {
        const i = a.account.data.parsed.info; const amt = BigInt(i.tokenAmount.amount); if (amt === 0n) continue;
        if (t22) { restricted.push({ mint: i.mint, reason: 'Token-2022 asset: not supported for conversion' }); continue; }
        if (i.state !== 'initialized') { restricted.push({ mint: i.mint, reason: `token account is ${i.state}` }); continue; }
        balances.push({ mint: i.mint, amount: amt, decimals: i.tokenAmount.decimals, account: a.pubkey });
      }
    }
    return { balances, restricted };
  }

  async latestBlockhash(commitment: 'confirmed' | 'finalized' = 'confirmed') {
    const r = await this.call<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment }]); return r.value;
  }
  async blockHeight(): Promise<number> { return this.call<number>('getBlockHeight', [{ commitment: 'confirmed' }]); }

  /** Resolve address lookup tables from trusted chain state (never from the quote provider's claims). */
  async lookupTables(keys: string[]): Promise<AddressLookupTableAccount[]> {
    if (!keys.length) return [];
    const r = await this.call<{ value: ({ data: [string, string] } | null)[] }>('getMultipleAccounts', [keys, { encoding: 'base64', commitment: 'confirmed' }]);
    return r.value.map((acc, i) => {
      if (!acc) throw new RpcError('getMultipleAccounts', null, `lookup table ${keys[i]} not found`);
      return new AddressLookupTableAccount({ key: new PublicKey(keys[i]!), state: AddressLookupTableAccount.deserialize(Buffer.from(acc.data[0], 'base64')) });
    });
  }

  /** Simulate the exact message without sigVerify; request post-state for payer + recipient token accounts. */
  async simulate(tx: VersionedTransaction, accounts: string[]) {
    return this.simulateSerializedRetrying(Buffer.from(tx.serialize()).toString('base64'), accounts);
  }

  /**
   * Simulate the identical bytes again ONLY when the node answers `BlockhashNotFound`. That answer means the node that served the
   * simulation had not yet seen a blockhash fetched from another node at `confirmed` commitment (measured at about 6% of requests).
   * Nothing is relaxed: same bytes, same parameters (no blockhash replacement, no signature skipping beyond the existing sigVerify:false),
   * any other error is returned immediately, and after `attempts` tries the last answer is returned as a failure.
   */
  async simulateSerializedRetrying(b64: string, accounts: string[], o: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> } = {}) {
    const attempts = o.attempts ?? 3, delayMs = o.delayMs ?? 400, sleep = o.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
    let res = await this.simulateSerialized(b64, accounts);
    for (let i = 1; i < attempts && res.value.err === 'BlockhashNotFound'; i++) { await sleep(delayMs); res = await this.simulateSerialized(b64, accounts); }
    return res;
  }

  /** Internal preparation path: simulate the same base64 bytes returned for wallet review. */
  async simulateSerialized(b64: string, accounts: string[]) {
    return this.call<{ value: { err: unknown; logs: string[] | null; unitsConsumed?: number; accounts?: ({ lamports: number; data: [string, string]; owner: string } | null)[] } }>(
      'simulateTransaction', [b64, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: false, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: accounts } }]);
  }

  /** Raw lamports + SPL token amount (classic token account layout) for each address; missing accounts are reported as zero. */
  async accountStates(addresses: string[]): Promise<{ lamports: bigint; tokenAmount: bigint | null }[]> {
    const r = await this.call<{ value: ({ lamports: number; data: [string, string] } | null)[] }>('getMultipleAccounts', [addresses, { encoding: 'base64', commitment: 'confirmed' }]);
    return r.value.map(a => decodeAccountState(a));
  }

  /** Controlled signed-bytes submission with RPC preflight retained. */
  async sendSigned(signedB64: string): Promise<string> {
    return this.call<string>('sendTransaction', [signedB64, { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }]);
  }
  async signatureStatus(sig: string) {
    const r = await this.call<{ value: ({ slot: number; err: unknown; confirmationStatus?: string } | null)[] }>('getSignatureStatuses', [[sig], { searchTransactionHistory: true }]); return r.value[0] ?? null;
  }
  async signaturesForAddress(address: string, limit = 20) {
    return this.call<{ signature: string; err: unknown; slot: number; blockTime: number | null; confirmationStatus?: string }[]>('getSignaturesForAddress', [address, { limit, commitment: 'confirmed' }]);
  }

  /** Fetch a landed transaction in the shape reconcileSettlement expects. Owners are resolved by RPC (jsonParsed balances). */
  async fetchTx(sig: string, commitment: 'confirmed' | 'finalized'): Promise<FetchedTx | null> {
    const r = await this.call<any>('getTransaction', [sig, { encoding: 'json', maxSupportedTransactionVersion: 0, commitment }]);
    if (!r) return null;
    const keys: string[] = [...r.transaction.message.accountKeys, ...(r.meta?.loadedAddresses?.writable ?? []), ...(r.meta?.loadedAddresses?.readonly ?? [])];
    const conv = (xs: any[]) => (xs ?? []).map(x => ({ owner: x.owner, mint: x.mint, amount: x.uiTokenAmount.amount }));
    return { slot: r.slot, blockTime: r.blockTime, err: r.meta?.err ?? null, feeLamports: r.meta?.fee ?? 0, accountKeys: keys,
      preTokenBalances: conv(r.meta?.preTokenBalances), postTokenBalances: conv(r.meta?.postTokenBalances),
      preBalances: r.meta?.preBalances ?? [], postBalances: r.meta?.postBalances ?? [], commitment };
  }
}

/** Decode lamports and (when the account looks like an SPL token account) its amount from RPC base64 account data. */
export function decodeAccountState(a: { lamports: number; data: [string, string] } | null | undefined): { lamports: bigint; tokenAmount: bigint | null } {
  if (!a) return { lamports: 0n, tokenAmount: 0n };
  const raw = Buffer.from(a.data[0], 'base64');
  return { lamports: BigInt(a.lamports), tokenAmount: raw.length >= 72 ? raw.readBigUInt64LE(64) : null };
}
