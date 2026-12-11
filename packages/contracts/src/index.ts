import { z } from 'zod';

/** Typed mainnet configuration. TALLY is mainnet-only; there is deliberately no devnet entry. */
export const MAINNET = {
  network: 'mainnet-beta',
  coingeckoNetworkId: 'solana',
  usdc: { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6, symbol: 'USDC' },
  wsol: { mint: 'So11111111111111111111111111111111111111112', decimals: 9, symbol: 'SOL' },
  programs: {
    system: '11111111111111111111111111111111',
    computeBudget: 'ComputeBudget111111111111111111111111111111',
    token: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    associatedToken: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    jupiterV6: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
    memo: 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr',
  },
  /** Tested USDC fToken (Jupiter Lend Earn). Always re-verified from live market data before use. */
  earnUsdcFToken: '9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D',
  explorer: (sig: string) => `https://solscan.io/tx/${sig}`,
} as const;

export const SOL_FEE_RESERVE_LAMPORTS = 5_000_000n; // 0.005 SOL kept back for fees/rent in affordability
export const MAX_PAYMENT_USDC_BASE = 10_000_000_000n; // initial cap: 10,000 USDC per payment (disclosed in UI)
export const QUOTE_TTL_SECONDS = 60;
export const INVOICE_DEFAULT_TTL_SECONDS = 24 * 3600;

export const base58 = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'invalid base58 address');
export const baseUnits = z.string().regex(/^[0-9]{1,24}$/, 'base units must be an unsigned integer string');
export const FiatCurrency = z.string().regex(/^[a-z]{3,5}$/);

export const BillInput = z.object({
  title: z.string().min(1).max(80),
  /** Amount in minor units of `currency` (e.g. kobo/cents, ×100). */
  amountMinor: z.string().regex(/^[0-9]{1,15}$/),
  currency: FiatCurrency,
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  priority: z.number().int().min(1).max(5).default(3),
  recurrence: z.enum(['none', 'weekly', 'monthly', 'yearly']).default('none'),
  payTo: base58.optional(),
});
export type BillInput = z.infer<typeof BillInput>;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(d => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, 'not a real date');
/** A savings goal: a non-binding planning record. It never locks funds. */
export const GoalInput = z.object({
  name: z.string().trim().min(1).max(80),
  targetMinor: z.string().regex(/^[0-9]{1,15}$/).refine(v => BigInt(v) > 0n, 'target must be above zero'),
  currency: FiatCurrency,
  deadline: isoDate,
  priority: z.number().int().min(1).max(5).default(3),
});
export type GoalInput = z.infer<typeof GoalInput>;
export const MAX_ACTIVE_GOALS = 20;

export const InvoiceInput = z.object({
  title: z.string().min(1).max(120),
  recipient: base58,
  mode: z.enum(['usdc_fixed', 'fiat_reference']),
  usdcBase: baseUnits.optional(),
  fiatAmountMinor: z.string().regex(/^[0-9]{1,15}$/).optional(),
  fiatCurrency: FiatCurrency.optional(),
  expiresInSeconds: z.number().int().min(300).max(30 * 24 * 3600).default(INVOICE_DEFAULT_TTL_SECONDS),
  memo: z.string().max(140).optional(),
});
export type InvoiceInput = z.infer<typeof InvoiceInput>;

export const QuoteRequest = z.object({
  invoiceId: z.string().min(8).max(64),
  payer: base58,
  inputMint: base58,
  slippageBps: z.number().int().min(10).max(300).default(50),
});

export const SubmitRequest = z.object({
  intentId: z.string().min(8).max(64),
  /** base64 signed VersionedTransaction */
  signedTransaction: z.string().min(1).max(4096),
});

export const EarnIntentRequest = z.object({
  action: z.enum(['deposit', 'withdraw']),
  owner: base58,
  amountBase: baseUnits,
  full: z.boolean().optional(),
});

export type DataConfidence = 'live' | 'cached' | 'stale' | 'unavailable';
export interface Provenance {
  source: 'coingecko' | 'helius' | 'jupiter' | 'derived';
  endpoint: string;
  fetchedAt: string;
  confidence: DataConfidence;
  note?: string;
}
export const COINGECKO_ATTRIBUTION = { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' } as const;

export type TxState = 'draft' | 'simulated' | 'submitted' | 'confirmed' | 'finalized' | 'failed' | 'expired' | 'exception';
export type InvoiceState = 'pending' | 'quoted' | 'submitted' | 'confirmed' | 'expired' | 'cancelled' | 'exception';
