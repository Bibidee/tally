import { buildInstruction } from '@tally/engine';
import type { QuoteResult } from '@tally/engine';
import type { TransactionInstruction } from '@solana/web3.js';

export interface JupInstruction { programId: string; accounts?: { pubkey: string; isSigner?: boolean; isWritable?: boolean }[]; data?: string }
export interface JupBuildResponse {
  inputMint: string; outputMint: string; inAmount: string; outAmount: string; otherAmountThreshold: string;
  swapMode: string; slippageBps: number; priceImpactPct?: string; routePlan?: { swapInfo?: { label?: string }; percent?: number }[];
  computeBudgetInstructions?: JupInstruction[]; setupInstructions?: JupInstruction[]; otherInstructions?: JupInstruction[];
  swapInstruction: JupInstruction; cleanupInstruction?: JupInstruction | null; tipInstruction?: JupInstruction | null;
  addressesByLookupTableAddress?: Record<string, string[]>;
}

export class JupiterError extends Error { constructor(public status: number, msg: string) { super(msg); } }
/** A temporary provider problem (rate limit, timeout, 5xx, network) is NOT evidence that no route exists. */
export function classifyQuoteError(e: unknown): 'no_route' | 'temporary' { return e instanceof JupiterError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408 ? 'no_route' : 'temporary'; }

/** Jupiter Swap V2 Router /build client. Server-only: x-api-key header. ExactOut is never assumed.
 *  All requests pass through one gate that honours the gateway's sliding-window headers (x-ratelimit-remaining / -reset),
 *  retries 429s with a bounded wait, and de-duplicates identical requests for a few seconds. */
export class JupiterClient {
  private remaining = Infinity; private resetAtMs = 0; private chain: Promise<unknown> = Promise.resolve(); private cache = new Map<string, { at: number; v: unknown }>();
  public stats = { requests: 0, retried429: 0, cacheHits: 0, waitedMs: 0 };
  /** Optional comma-separated venue allowlist forwarded to Jupiter (operational control; also used for deterministic fork tests). */
  dexes?: string;
  constructor(private apiKey: string, private f: typeof fetch = fetch.bind(globalThis), private base = 'https://api.jup.ag/swap/v2',
    private sleep: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)), private now: () => number = Date.now, private cacheTtlMs = 15_000, private maxWaitMs = 12_000) {}

  private async gated(url: string): Promise<Response> {
    // serialise the *admission* decision so parallel callers cannot all see "remaining > 0" at once
    const admit = async () => {
      if (this.remaining <= 1 && this.resetAtMs > this.now()) { const w = Math.min(this.resetAtMs - this.now() + 50, this.maxWaitMs); this.stats.waitedMs += w; await this.sleep(w); this.remaining = Infinity; }
      else if (this.remaining !== Infinity) this.remaining -= 1;
    };
    const run = this.chain.then(admit, admit); this.chain = run.catch(() => undefined); await run;
    for (let attempt = 0; ; attempt++) {
      this.stats.requests++;
      const r = await this.f(url, { headers: { 'x-api-key': this.apiKey, accept: 'application/json' } });
      const rem = r.headers.get('x-ratelimit-remaining'); const reset = r.headers.get('x-ratelimit-reset');
      if (rem !== null && Number.isFinite(Number(rem))) this.remaining = Number(rem);
      if (reset !== null && Number.isFinite(Number(reset))) this.resetAtMs = Number(reset) * 1000;
      if (r.status !== 429 || attempt >= 3) return r;
      this.stats.retried429++; const wait = Math.min(Math.max(this.resetAtMs - this.now() + 100, 1000 * (attempt + 1)), this.maxWaitMs);
      this.stats.waitedMs += wait; await this.sleep(wait); this.remaining = Infinity;
    }
  }

  async getJson<T>(url: string, errLabel: string): Promise<T> {
    const hit = this.cache.get(url); if (hit && this.now() - hit.at < this.cacheTtlMs) { this.stats.cacheHits++; return hit.v as T; }
    const r = await this.gated(url);
    if (!r.ok) { let t = ''; try { t = (await r.text()).slice(0, 200); } catch { /* ignore */ } throw new JupiterError(r.status, `${errLabel} HTTP ${r.status}${t ? `: ${t}` : ''}`); }
    const j = (await r.json()) as T; this.cache.set(url, { at: this.now(), v: j }); return j;
  }

  async build(p: { inputMint: string; outputMint: string; amount: bigint; taker: string; slippageBps: number; maxAccounts?: number }): Promise<JupBuildResponse> {
    const u = new URL(`${this.base}/build`);
    u.search = new URLSearchParams({ inputMint: p.inputMint, outputMint: p.outputMint, amount: p.amount.toString(), taker: p.taker, slippageBps: String(p.slippageBps), ...(p.maxAccounts ? { maxAccounts: String(p.maxAccounts) } : {}), ...(this.dexes ? { dexes: this.dexes } : {}) }).toString();
    const j = await this.getJson<JupBuildResponse>(u.toString(), 'Jupiter build');
    if (j.swapMode && j.swapMode !== 'ExactIn') throw new JupiterError(502, `unexpected swap mode ${j.swapMode}`);
    return j;
  }

/** QuoteFn for the ExactIn solver. Returns the ENFORCED minimum (otherAmountThreshold), not the optimistic output. */
  quoteFn(p: { inputMint: string; outputMint: string; taker: string; slippageBps: number }) {
    return async (inAmount: bigint): Promise<QuoteResult> => {
      const b = await this.build({ ...p, amount: inAmount });
      return { inAmount: BigInt(b.inAmount), outAmount: BigInt(b.outAmount), minOut: BigInt(b.otherAmountThreshold) };
    };
  }
}

export function routeLabel(b: JupBuildResponse): string {
  const labels = (b.routePlan ?? []).map(r => r.swapInfo?.label).filter(Boolean) as string[];
  return [...new Set(labels)].join(' → ') || 'Jupiter Router';
}

/** Order from the reference composition: compute budget, setup, other, swap, cleanup. Tips are refused. */
export function jupiterInstructions(b: JupBuildResponse): TransactionInstruction[] {
  if (b.tipInstruction) throw new JupiterError(502, 'quote contains a tip instruction; TALLY does not pay unreviewed SOL tips');
  return [...(b.computeBudgetInstructions ?? []), ...(b.setupInstructions ?? []), ...(b.otherInstructions ?? []), b.swapInstruction, b.cleanupInstruction]
    .filter((x): x is JupInstruction => !!x).map(buildInstruction);
}
