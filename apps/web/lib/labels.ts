/** Consumer-friendly wording for internal enums. Never show a raw status code to a person. */
export type Tone = 'ok' | 'warn' | 'bad' | '';

const HOLDING: Record<string, [Tone, string]> = {
  direct_usdc: ['ok', 'Ready to spend'], direct: ['ok', 'Ready to spend'],
  quoted: ['ok', 'Can convert to USDC'],
  unquoted: ['warn', 'Market price only'], earn_position: ['', 'In Earn, not spendable'],
  unassessed: ['', 'Not checked yet'], dust: ['', 'Too small to check'],
  unpriced: ['bad', 'No price found'],
};
export const holdingStatus = (status: string, conversion?: string): [Tone, string] => (conversion && CONVERSION[conversion]) || HOLDING[status] || ['', 'Status unavailable'];

/** What we know about turning a holding into USDC. The raw states (not_checked, no_route, ...) are never shown to people. */
const CONVERSION: Record<string, [Tone, string]> = {
  ready: ['ok', 'Ready to spend'],
  quoted: ['ok', 'Can convert to USDC'],
  not_checked: ['', 'Small balance, not checked'],
  not_checked_budget: ['', 'Not checked in this refresh'],
  price_unavailable: ['warn', 'No market price found'],
  price_provider_error: ['warn', 'Price lookup failed, try again'],
  quote_provider_error: ['warn', 'Quote service busy, try again'],
  no_route: ['bad', 'No swap route right now'],
  earn_position: ['', 'In Earn, not spendable'],
};
/** One sentence explaining each state without alarming people about things nobody has measured. */
export const CONVERSION_HELP: Record<string, string> = {
  not_checked: 'Worth under $0.50 at the market price, so TALLY did not request a live quote. That is not a finding that it cannot be sold.',
  not_checked_budget: 'Skipped in this refresh to stay within the live quote limit. That is not a finding that it cannot be sold.',
  price_unavailable: 'Neither CoinGecko price source lists this token, so its value is unknown (not zero).',
  price_provider_error: 'The price service had a temporary problem. The value is unknown for now, not zero.',
  quote_provider_error: 'The quote service had a temporary problem. This is not a finding that the token cannot be sold.',
  no_route: 'Jupiter found no swap route for the full balance at this moment.',
  earn_position: 'Your Earn deposit. Withdraw it on the Earn page to turn it back into USDC.',
};
/** States where a person can ask for a live conversion quote on demand. */
export const CHECKABLE = new Set(['not_checked', 'not_checked_budget', 'quote_provider_error', 'no_route']);

/** Why a payment attempt needs attention, in plain language (the stored reason is an internal code). */
export function exceptionText(reason: string | null | undefined): string | null {
  if (!reason) return null;
  const r = String(reason);
  if (r.startsWith('rpc_rejected')) return 'The network refused this payment. It is being re-checked before it can be retried, so you are not charged twice.';
  if (r.startsWith('onchain_error')) return 'The network processed this payment but it did not succeed. Check the details on the explorer.';
  if (r.startsWith('superseded')) return 'A newer quote replaced this one.';
  if (r === 'duplicate_payment_confirmed') return 'This request was already paid, so this extra payment is flagged for review.';
  if (r.startsWith('additional_payment')) return 'An additional payment arrived for a request that was already paid. It is flagged for review.';
  if (r === 'partial_or_mismatched_transfer') return 'A transfer arrived that does not match the requested amount. It is flagged for review.';
  if (r.startsWith('recovery')) return 'We are double-checking this payment before releasing it.';
  return 'This needs a quick review. Nothing further is needed from you right now.';
}
