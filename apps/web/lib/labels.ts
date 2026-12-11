/** Consumer-friendly wording for internal enums. Never show a raw status code to a person. */
export type Tone = 'ok' | 'warn' | 'bad' | '';

const HOLDING: Record<string, [Tone, string]> = {
  direct_usdc: ['ok', 'Ready to spend'], direct: ['ok', 'Ready to spend'],
  quoted: ['ok', 'Can convert to USDC'],
  unquoted: ['warn', 'Market price only'],
  unassessed: ['', 'Not checked yet'], dust: ['', 'Too small to check'],
  unpriced: ['bad', 'No price found'],
};
export const holdingStatus = (status: string): [Tone, string] => HOLDING[status] ?? ['', 'Status unavailable'];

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
